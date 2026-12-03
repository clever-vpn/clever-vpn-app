/* AppData@1：app 展示数据的标准接口。
 *
 * 页面只认识 peek/get/save/invalidate 与业务事件，不接触 localStorage、缓存键、
 * dirty/force 或 TTL。底层仍是 api.js 里的 app 本地 CRM 缓存：
 *   - 没有 TTL 淘汰；时间只产生 stale 提示；
 *   - 匿名/登录 plans 由缓存 scope 自动隔离；
 *   - subscription 的 expires_at 只在读取时触发重新校验，不设定时器。
 *
 * 真值/命令仍走 Api 原始方法：subscription() 含 code，quote/createOrder/order/claim/redeem
 * 和登录都不能经过这里。
 */
(function () {
  'use strict';

  var Api = window.Api;
  if (!Api || !Api.cached) return;

  function scopeOf(name) {
    if (name === 'meta') return 'instance';
    if (name === 'plans' && !Api.hasToken()) return 'anonymous';
    return 'session';
  }

  function businessExpired(name, data) {
    if (name !== 'subscription' || !data || data.status !== 'active' || !data.expires_at) return false;
    var at = Date.parse(data.expires_at);
    return isFinite(at) && at <= Date.now();
  }

  function metaOf(name, r) {
    var reason = r.staleReason || (r.dirty ? 'dirty' : null);
    if (!reason && businessExpired(name, r.data)) reason = 'business_expired';
    return {
      updatedAt: r.at,
      ageMs: r.age,
      stale: !!reason || !!r.stale,
      staleReason: reason,
      dirty: !!r.dirty,
      scope: scopeOf(name),
      fromCache: !!r.fromCache,
      changed: !!r.changed,
    };
  }

  function peek(name) {
    var r;
    try { r = Api.cached.read(name); } catch (e) { r = null; }
    if (!r) return null;
    return { data: r.data, meta: metaOf(name, r) };
  }

  function get(name, opts) {
    var force = !!(opts && opts.refresh);
    var hit = peek(name);
    // 订阅已过 expires_at：读取时重新校验；离线时 load 会回退旧快照。
    if (hit && businessExpired(name, hit.data)) force = true;
    return Api.cached.load(name, { force: force }).then(function (r) {
      return { data: r.data, meta: metaOf(name, r), error: r.error };
    });
  }

  function save(name, data) {
    if (data == null) return peek(name);
    Api.cached.remember(name, data); // remember 内做 cleanValue：code/token 不落盘
    return peek(name);
  }

  function invalidate(name) { Api.cached.invalidate(name); }

  function resource(name) {
    return {
      peek: function () { return peek(name); },
      get: function (opts) { return get(name, opts); },
      save: function (data) { return save(name, data); },
      invalidate: function () { invalidate(name); },
    };
  }

  window.AppData = {
    meta: resource('meta'),
    me: resource('me'),
    subscription: resource('subscription'),
    plans: resource('plans'),
    orders: resource('orders'),
    gifts: resource('gifts'),

    sessionChanged: function () { Api.cached.clear(); },
    paymentSucceeded: function () {
      Api.cached.invalidate('subscription', 'plans', 'orders', 'gifts');
    },
    claimSucceeded: function () { Api.cached.invalidate('gifts', 'subscription'); },
    orderCreated: function () { Api.cached.invalidate('orders'); },
  };
})();
