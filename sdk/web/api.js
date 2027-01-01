/* CRM 客户端（契约：clever-vpn-docs 的 clients）。
 *
 * 三条纪律（照契约 §0）：
 *   1. 只渲染：能不能买、多少钱、什么状态，全部读服务端字段，不推导。
 *   2. 错误信封的 message 是整句中文，直接展示；这里不改写、不翻译。
 *   3. 凭据只有 session_token：localStorage + Authorization: Bearer；401 只清凭据。
 */
(function () {
  'use strict';

  var KEY = 'app.session';
  var API = '/api/app/v1';
  var TIMEOUT = 15000;

  // ── app 本地缓存 ─────────────────────────────────────────────
  // 定位：这是 app 的本地数据，不是页面临时缓存。跨页面/重启保留；
  // 不按时间过期。只有业务标记失效（invalidate）或用户手动刷新（force）
  // 才重新同步；时间只用于 UI 提示“可能不是最新”。
  // 写入前递归删除 code / session_token / turnstile_token。
  var CACHE_PREFIX = 'app.crm.v2.';
  var LEGACY_CACHE_PREFIX = 'app.crm.v1.';
  var CACHE_HINT_AFTER = {
    meta: 7 * 24 * 60 * 60 * 1000,
    me: 7 * 24 * 60 * 60 * 1000,
    subscription: 15 * 60 * 1000,
    plans: 24 * 60 * 60 * 1000,
    orders: 60 * 60 * 1000,
    gifts: 60 * 60 * 1000,
  };
  // 只包展示读取。真值/命令（/quote、/orders 创建、/orders/{code}、claim、redeem、
  // 登录）一律走 Api 的原始方法；不要按 GET/POST 推断能不能缓存。
  // scope：instance = 实例公开；identity = 有会话按用户、无会话按匿名。
  // 页面不选 scope，AppData 负责；登录/登出/token 变化清空所有 CRM 展示缓存。
  var CACHE_READS = {
    meta: { path: '/meta', auth: false, hintAfter: CACHE_HINT_AFTER.meta, scope: 'instance' },
    me: { path: '/me', hintAfter: CACHE_HINT_AFTER.me, scope: 'identity' },
    subscription: { path: '/subscription', hintAfter: CACHE_HINT_AFTER.subscription, scope: 'identity' },
    plans: { path: '/plans', hintAfter: CACHE_HINT_AFTER.plans, scope: 'identity' },
    orders: { path: '/orders?limit=20', hintAfter: CACHE_HINT_AFTER.orders, scope: 'identity' },
    gifts: { path: '/me/gifts', hintAfter: CACHE_HINT_AFTER.gifts, scope: 'identity' },
  };

  var token = null;
  try { token = localStorage.getItem(KEY) || null; } catch (e) { token = null; }
  clearLegacyCache();

  function base() {
    var b = window.BRAND && window.BRAND.crm && window.BRAND.crm.base;
    return typeof b === 'string' ? b : '';
  }

  function available() { return !!base(); }

  function url(path) { return base() + API + path; }

  function hasToken() { return !!token; }

  // 会话丢失 = 撤销壳的激活（401 / 显式退出 / 启动无 token / 换身份）。
  // 订阅非 active 不在这里处理：那只是 Web 连接门禁，不能撤销客户级激活码。
  var shellDrop = null;
  function dropShellActivation() {
    if (shellDrop) return shellDrop;
    var b = window.bridge;
    if (!b || window.__SHELL_MISSING__) return Promise.resolve();
    shellDrop = (async function () {
      try {
        var st = await b.state();
        if (st && (st.status === 'connected' || st.status === 'connecting')) await b.disconnect();
      } catch (e) { /* 壳不可用/已断开都算撤销成功 */ }
      try { await b.deactivate(); } catch (e) { /* 同上 */ }
    })();
    shellDrop.then(function () { shellDrop = null; }, function () { shellDrop = null; });
    return shellDrop;
  }

  function waitForShellDrop() { return shellDrop || Promise.resolve(); }

  function setToken(t) {
    var prev = token;
    var next = t || null;
    var changed = next !== prev;
    token = next;
    try { token ? localStorage.setItem(KEY, token) : localStorage.removeItem(KEY); } catch (e) { /* 隐私模式下忽略 */ }
    // 换身份 = 旧缓存不再属于当前用户；只在这个安全边界删数据。
    if (changed) {
      clearCache();
      // null → 新 token 是登录，不撤销；旧 token → 清空/换身份才是会话丢失。
      if (prev) dropShellActivation();
    }
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function defaultMessage(status) {
    if (status === 401) return '登录已失效，请重新登录';
    if (status === 403) return '没有权限执行这个操作';
    if (status === 404) return '内容不存在';
    if (status === 429) return '操作太频繁，请稍后再试';
    if (status >= 500) return '服务暂时不可用，请稍后重试';
    return '请求失败，请稍后重试';
  }

  // CRM 传输：有壳走 bridge.crmRequest（libbox 里做优选 IP → A 记录 → 域名），
  // 无壳（本地开发 / Studio 预览 / Site / 旧壳）回退浏览器 fetch。
  // 两条路都返回同形 {status, body}，call() 的超时/重试/401/信封逻辑因此不用分叉。
  function bridgeCrmRequest(method, path, headers, bodyText, timeout) {
    if (!window.bridge || typeof window.bridge.crmRequest !== 'function') return null;
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('timeout')); }, timeout + 1000);
      window.bridge.crmRequest({
        method: method,
        path: path,
        headers: headers,
        body: bodyText,
        timeoutMs: timeout,
      }).then(function (res) {
        clearTimeout(timer);
        if (!res || typeof res.status !== 'number' || typeof res.body !== 'string') {
          reject(new Error('invalid bridge response'));
          return;
        }
        resolve({ status: res.status, body: res.body });
      }, function (err) {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  async function fetchCrmRequest(method, path, headers, bodyText, signal) {
    var res = await fetch(url(path), {
      method: method,
      headers: headers,
      body: bodyText,
      signal: signal,
      cache: 'no-store',
    });
    return { status: res.status, body: await res.text() };
  }

  async function transport(method, path, headers, bodyText, signal, timeout) {
    var bridged = bridgeCrmRequest(method, path, headers, bodyText, timeout);
    if (bridged) return bridged;
    return fetchCrmRequest(method, path, headers, bodyText, signal);
  }

  async function call(method, path, body, opts) {
    var o = opts || {};
    await waitForShellDrop();
    var headers = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (o.auth !== false && token) headers.authorization = 'Bearer ' + token;

    var bodyText = body === undefined ? undefined : JSON.stringify(body);
    var retries = method === 'GET' && o.retry !== false ? 2 : 0;
    var attempt = 0;

    for (;;) {
      var ac = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = ac ? setTimeout(function () { ac.abort(); }, TIMEOUT) : null;
      try {
        var res = await transport(method, path, headers, bodyText, ac ? ac.signal : undefined, TIMEOUT);
        if (timer) clearTimeout(timer);
        var text = res.body;
        var data = null;
        if (text) {
          try { data = JSON.parse(text); } catch (e) { data = null; }
        }
        if (res.status === 401) {
          setToken(null);
          await waitForShellDrop();
        }
        if (res.status < 200 || res.status >= 300) {
          var env = (data && data.error) || {};
          throw {
            code: env.code || 'service_unavailable',
            message: env.message || defaultMessage(res.status),
            status: res.status,
          };
        }
        if (data === null) {
          throw { code: 'service_unavailable', message: '服务返回了无法识别的内容，请稍后重试', status: res.status };
        }
        return data;
      } catch (e) {
        if (timer) clearTimeout(timer);
        if (e && typeof e.code === 'string' && typeof e.status === 'number') throw e;
        if (attempt < retries) {
          attempt += 1;
          await sleep(250 * attempt);
          continue;
        }
        throw { code: 'service_unavailable', message: '网络不可用，请检查连接后重试', status: 0 };
      }
    }
  }

  // ── 缓存实现 ────────────────────────────────────────────────
  var cacheInflight = {};

  function hashString(s) {
    var h = 5381;
    s = String(s || '');
    for (var i = 0; i < s.length; i += 1) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  function cacheScope(name) {
    var def = CACHE_READS[name];
    var who = def && def.scope === 'instance'
      ? 'instance'
      : (token ? 'u' + hashString(token) : 'anon');
    return CACHE_PREFIX + hashString(base() || '-') + '.' + who + '.';
  }

  function cacheKey(name) { return cacheScope(name) + name; }

  // 只保留展示字段：激活码/会话 token 不落盘，嵌套的旧 /me.subscription 也清掉。
  function cleanValue(value) {
    if (Array.isArray(value)) return value.map(cleanValue);
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).forEach(function (k) {
        if (k === 'code' || k === 'session_token' || k === 'turnstile_token') return;
        out[k] = cleanValue(value[k]);
      });
      return out;
    }
    return value;
  }

  function readCache(name) {
    var def = CACHE_READS[name];
    if (!def) return null;
    try {
      var raw = localStorage.getItem(cacheKey(name));
      if (!raw) return null;
      var entry = JSON.parse(raw);
      if (!entry || typeof entry !== 'object' || entry.data == null || typeof entry.at !== 'number') {
        localStorage.removeItem(cacheKey(name));
        return null;
      }
      var age = Math.max(0, Date.now() - entry.at);
      var staleReason = entry.dirty
        ? 'dirty'
        : (def.hintAfter > 0 && age > def.hintAfter ? 'age' : null);
      return {
        data: entry.data,
        at: entry.at,
        age: age,
        dirty: !!entry.dirty,
        stale: !!staleReason,
        staleReason: staleReason,
      };
    } catch (e) {
      return null;
    }
  }

  function writeCache(name, data, dirty, at) {
    try {
      localStorage.setItem(cacheKey(name), JSON.stringify({
        at: typeof at === 'number' ? at : Date.now(),
        dirty: !!dirty,
        data: cleanValue(data),
      }));
    } catch (e) { /* 隐私模式 / 配额满：降级纯网络 */ }
  }

  function clearPrefix(prefix) {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i += 1) {
        var k = localStorage.key(i);
        if (k && k.indexOf(prefix) === 0) keys.push(k);
      }
      keys.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) { /* 忽略 */ }
  }

  function clearCache() {
    clearPrefix(CACHE_PREFIX);
    clearPrefix(LEGACY_CACHE_PREFIX);
  }

  // v1 只有 authScope、没有 instance/identity 的区分；升级后不再读取，顺手清掉。
  function clearLegacyCache() { clearPrefix(LEGACY_CACHE_PREFIX); }

  // 读展示缓存：同步、不联网。页面先画它，再按 missing/dirty/force 决定是否 load。
  function readCached(name) {
    if (!available()) return null;
    return readCache(name);
  }

  /**
   * 取展示数据。
   * - 缓存存在且未被业务失效、不是 force ⇒ 直接返回缓存，不联网；
   * - 缓存缺失 / dirty / force ⇒ GET；
   * - 失败但有缓存 ⇒ 返回旧数据 + error，不抛（页面显示 offline）；
   * - 失败且无缓存 ⇒ 抛（页面显示错误块）。
   * 返回 {data, at, age, dirty, stale, staleReason, fromCache, changed, error?}
   */
  function loadCached(name, opts) {
    var def = CACHE_READS[name];
    if (!def) return Promise.reject({ code: 'invalid_request', message: '未知缓存资源：' + name, status: 0 });
    if (!available()) {
      return Promise.reject({ code: 'service_unavailable', message: '当前版本未开通在线服务', status: 0 });
    }

    var o = opts || {};
    var hit = readCache(name);
    if (hit && !hit.dirty && !o.force) {
      return Promise.resolve({
        data: hit.data,
        at: hit.at,
        age: hit.age,
        dirty: false,
        stale: hit.stale,
        staleReason: hit.staleReason,
        fromCache: true,
        changed: false,
      });
    }
    if (cacheInflight[name]) return cacheInflight[name];

    var p = call('GET', def.path, undefined, { auth: def.auth !== false, retry: false })
      .then(function (data) {
        var cleaned = cleanValue(data);
        var changed = !hit || JSON.stringify(hit.data) !== JSON.stringify(cleaned);
        // at 只取一次：落盘的与返回的必须是同一个值，否则 invalidate 保留 hit.at 后
        // 页面拿到的 at 会比持久化的多 1ms（CI 上偶尔跨毫秒边界就抖）。
        var at = Date.now();
        writeCache(name, cleaned, false, at);
        return {
          data: cleaned,
          at: at,
          age: 0,
          dirty: false,
          stale: false,
          staleReason: null,
          fromCache: false,
          changed: changed,
        };
      })
      .catch(function (err) {
        // 401 已在 call() 里清 token/缓存；这里只把错误交回页面。
        if (err && err.status === 401) throw err;
        if (hit) {
          return {
            data: hit.data,
            at: hit.at,
            age: hit.age,
            dirty: hit.dirty,
            stale: true,
            staleReason: hit.staleReason,
            fromCache: true,
            changed: false,
            error: err,
          };
        }
        throw err;
      });

    cacheInflight[name] = p;
    p.then(function () { delete cacheInflight[name]; }, function () { delete cacheInflight[name]; });
    return p;
  }

  function invalidateCache() {
    var names = Array.prototype.slice.call(arguments);
    names.forEach(function (name) {
      if (!CACHE_READS[name]) return;
      var hit = readCache(name);
      if (hit) writeCache(name, hit.data, true, hit.at); // 保留 at，不假装刚同步过
    });
  }

  var qs = function (o) {
    var parts = Object.keys(o || {})
      .filter(function (k) { return o[k] !== undefined && o[k] !== null && o[k] !== ''; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(o[k]); });
    return parts.length ? '?' + parts.join('&') : '';
  };

  // 启动时没有 token = 没有会话；清掉上一次可能遗留的壳激活。
  if (!token) dropShellActivation();

  window.Api = {
    available: available,
    hasToken: hasToken,
    setToken: setToken,
    clearToken: function () { setToken(null); },
    base: base,

    // app 本地展示缓存（见文件顶部策略）。真值/命令不要走这里：
    //   subscription() 原始接口含 code，激活必须用它；
    //   order(code) 是支付轮询；quote/createOrder/claim/redeem 是命令/真值。
    cached: {
      read: readCached,
      load: loadCached,
      refresh: function (name) { return loadCached(name, { force: true }); },
      invalidate: invalidateCache,
      remember: function (name, data) {
        if (!CACHE_READS[name] || data == null || !available()) return;
        writeCache(name, cleanValue(data), false);
      },
      clear: clearCache,
      resources: Object.keys(CACHE_READS),
    },

    meta: function () { return call('GET', '/meta', undefined, { auth: false }); },

    // F1 身份
    sendCode: function (email, turnstileToken) {
      var body = { email: email };
      if (turnstileToken) body.turnstile_token = turnstileToken;
      return call('POST', '/auth/send-code', body, { auth: false });
    },
    verify: function (payload) { return call('POST', '/auth/verify', payload, { auth: false }); },
    logout: function () { return call('POST', '/auth/logout', {}).catch(function () { /* 登出幂等，失败也清本地 */ }); },

    // F2 身份与权益
    me: function () { return call('GET', '/me'); },
    // 原始订阅：含 code，只用于激活/连接失败分类；绝不写入缓存/日志。
    subscription: function () { return call('GET', '/subscription'); },

    // F3 目录 / 报价 / 订单
    plans: function () { return call('GET', '/plans', undefined, { retry: false }); },
    quote: function (planId, promoCode) {
      var body = { plan_id: planId };
      if (promoCode) body.promo_code = promoCode;
      return call('POST', '/quote', body, { retry: false });
    },
    orders: function (limit, cursor) { return call('GET', '/orders' + qs({ limit: limit, cursor: cursor })); },
    createOrder: function (payload) { return call('POST', '/orders', payload, { retry: false }); },
    iapOrder: function (payload) { return call('POST', '/orders/iap', payload, { retry: false }); },
    // 单笔订单：支付轮询必须每次走这里，不能读展示缓存。
    order: function (code) { return call('GET', '/orders/' + encodeURIComponent(code)); },

    // F5 促销与领取（三个入口同形）
    gifts: function (promotionId) { return call('GET', '/me/gifts' + qs({ promotion_id: promotionId })); },
    claim: function (action) {
      // claim_action 由服务端给（/me/gifts/12/claim 或 /me/rewards/88/claim）；只接受这两种形状
      if (!/^\/me\/(gifts|rewards)\/\d+\/claim$/.test(String(action || ''))) {
        return Promise.reject({ code: 'invalid_request', message: '领取入口无效，请刷新页面重试', status: 0 });
      }
      return call('POST', action, {}, { retry: false });
    },
    redeem: function (code) { return call('POST', '/redeem', { code: code }, { retry: false }); },
  };
})();
