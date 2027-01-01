import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

/**
 * app/web/api.js 的「app 本地缓存」语义。
 *
 * 这里用 vm + 假 localStorage/fetch 跑真实源码，钉住四件事：
 *   1. 有缓存且未失效 ⇒ 不联网（再旧也不自动清/自动拉）；
 *   2. 业务 invalidate ⇒ 保留数据、下次 load 才拉；
 *   3. 手动 force ⇒ 强制拉；失败有缓存回退；
 *   4. code / session_token 不落盘；401/换 token 清缓存。
 *
 * 真值/命令端点（quote/order/claim/redeem/登录）不在这层，测试只断言它没被暴露。
 */

const SRC = readFileSync(new URL('../sdk/web/api.js', import.meta.url), 'utf8');

function memoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
    _map: map,
  };
}

function makeApi(fetchImpl, opts = {}) {
  const storage = memoryStorage();
  const calls = [];
  const fetch = async (url, opts2) => {
    calls.push({ url: String(url), opts: opts2 });
    const res = await fetchImpl(String(url), opts2, calls.length);
    return {
      status: res.status == null ? 200 : res.status,
      text: async () => (typeof res.body === 'string' ? res.body : JSON.stringify(res.body)),
    };
  };

  const window = { BRAND: { crm: { base: 'https://crm.test' } } };
  if (opts.bridge) window.bridge = opts.bridge;
  const sandbox = {
    window,
    localStorage: storage,
    fetch,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
    URL,
  };
  // 需要钉时间语义时注入可控时钟；不传则用 vm 里的真实 Date。
  if (opts.now) sandbox.Date = { now: opts.now };
  const ctx = createContext(sandbox);
  runInContext(SRC, ctx);
  return { Api: window.Api, storage, calls, window };
}

function cacheKeys(storage) {
  return [...storage._map.keys()].filter((k) => k.startsWith('app.crm.v2.'));
}

test('缓存未失效：即使 at 是 30 天前也不联网，只标记 stale', async () => {
  const { Api, storage, calls } = makeApi(() => ({ status: 200, body: { crm_id: 'x' } }));

  const first = await Api.cached.load('meta');
  assert.equal(first.fromCache, false);
  assert.equal(calls.length, 1);

  const key = cacheKeys(storage)[0];
  assert.ok(key, '应写入 app.crm.v2.*');
  const entry = JSON.parse(storage.getItem(key));
  entry.at = Date.now() - 30 * 24 * 60 * 60 * 1000;
  storage.setItem(key, JSON.stringify(entry));

  const second = await Api.cached.load('meta');
  assert.equal(second.fromCache, true);
  assert.equal(second.stale, true, '超过提示阈值只标记 stale');
  assert.equal(calls.length, 1, '不应因为旧而自动联网');
});

test('业务失效：invalidate 保留旧数据并标 dirty，下次 load 才拉，成功清除 dirty', async () => {
  let version = 0;
  const { Api } = makeApi(() => {
    version += 1;
    return { status: 200, body: { value: version } };
  });

  const first = await Api.cached.load('plans');
  assert.equal(first.data.value, 1);

  Api.cached.invalidate('plans');
  const dirty = Api.cached.read('plans');
  assert.equal(dirty.dirty, true);
  assert.equal(dirty.data.value, 1, '失效不删除旧数据');
  assert.equal(dirty.at, first.at, '失效不伪装成刚刚同步');

  const second = await Api.cached.load('plans');
  assert.equal(second.fromCache, false);
  assert.equal(second.changed, true);
  assert.equal(second.data.value, 2);
  assert.equal(Api.cached.read('plans').dirty, false);
});

test('at 只取一次：落盘的 at 就是返回的 at（跨毫秒不会差 1ms）', async () => {
  // 确定性时钟：每读一次 Date.now() 前进 1ms，等价于 CI 上恰好跨毫秒边界。
  // 以前 load 落盘和返回值各取一次时间，invalidate 保留 hit.at 后断言就会随机差 1ms。
  let clock = 1_000;
  const { Api } = makeApi(() => ({ status: 200, body: { ok: true } }), { now: () => clock++ });

  const first = await Api.cached.load('plans');
  const stored = Api.cached.read('plans');
  assert.equal(stored.at, first.at, '落盘的 at 必须就是返回的 at');
  assert.equal(typeof first.at, 'number');
});

test('手动刷新 force：即使 fresh 也联网；内容不变 changed=false', async () => {
  const { Api, calls } = makeApi(() => ({ status: 200, body: { ok: true } }));

  await Api.cached.load('me');
  assert.equal(calls.length, 1);

  const again = await Api.cached.load('me', { force: true });
  assert.equal(calls.length, 2, 'force 必须联网');
  assert.equal(again.fromCache, false);
  assert.equal(again.changed, false, '内容相同不重绘');
});

test('无缓存失败抛错；有缓存失败回退 stale，不删缓存', async () => {
  let down = true;
  const { Api } = makeApi(() => {
    if (down) throw new Error('down');
    return { status: 200, body: { ok: true } };
  });

  await assert.rejects(() => Api.cached.load('me'));

  down = false;
  await Api.cached.load('me');
  down = true;

  const r = await Api.cached.load('me', { force: true });
  assert.equal(r.fromCache, true);
  assert.ok(r.error);
  assert.equal(Api.cached.read('me').data.ok, true, '失败不删缓存');
});

test('code / session_token 不落盘（含嵌套）', async () => {
  const { Api, storage } = makeApi(() => ({
    status: 200,
    body: {
      status: 'active',
      code: 'ACT-KEY-MUST-NOT-RENDER',
      session_token: 'sess-test',
      nested: { code: 'NESTED', order_code: 'ord_1' },
    },
  }));

  await Api.cached.load('subscription');
  const dump = JSON.stringify([...storage._map.entries()]);
  assert.ok(!dump.includes('ACT-KEY-MUST-NOT-RENDER'), '激活码不能落盘');
  assert.ok(!dump.includes('sess-test'), '会话 token 不能落盘');

  const hit = Api.cached.read('subscription');
  assert.equal(hit.data.code, undefined);
  assert.equal(hit.data.session_token, undefined);
  assert.equal(hit.data.nested.code, undefined);
  assert.equal(hit.data.nested.order_code, 'ord_1', 'order_code 不是激活码');
});

test('401：清 token + 清缓存；换 token：清缓存', async () => {
  const { Api, storage } = makeApi(() => ({
    status: 401,
    body: { error: { code: 'unauthorized', message: '登录已失效' } },
  }));

  Api.setToken('tok-a');
  await assert.rejects(() => Api.cached.load('me'));
  assert.equal(Api.hasToken(), false);
  assert.equal(storage.length, 0);

  const okApi = makeApi(() => ({ status: 200, body: { ok: true } }));
  okApi.Api.setToken('tok-a');
  await okApi.Api.cached.load('me');
  assert.ok(cacheKeys(okApi.storage).length > 0);
  okApi.Api.setToken('tok-b');
  assert.equal(cacheKeys(okApi.storage).length, 0, '换身份必须清缓存');
});

test('缓存层只暴露展示资源；真值/命令端点不在 cached 上', async () => {
  const { Api } = makeApi(() => ({ status: 200, body: {} }));

  // resources 来自 vm 上下文，先转成宿主数组再比较（跨 realm 的 Array 原型不同）。
  assert.deepEqual(Array.from(Api.cached.resources).sort(), [
    'gifts', 'me', 'meta', 'orders', 'plans', 'subscription',
  ]);
  for (const name of ['order', 'quote', 'createOrder', 'claim', 'redeem', 'sendCode', 'verify', 'logout']) {
    assert.equal(Api.cached[name], undefined, `${name} 不应有缓存入口`);
  }
  assert.equal(typeof Api.order, 'function', '原始 order(code) 仍然存在');
  assert.equal(typeof Api.subscription, 'function', '原始 subscription() 仍然存在');
});


function fakeShellBridge(status = 'connected') {
  const calls = [];
  const bridge = {
    calls,
    state: async () => { calls.push('state'); return { status }; },
    disconnect: async () => { calls.push('disconnect'); },
    deactivate: async () => { calls.push('deactivate'); },
  };
  return bridge;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('会话丢失撤销：启动无 token / 401 / 显式清 token / 换身份 → disconnect + deactivate', async () => {
  const startupBridge = fakeShellBridge('connected');
  makeApi(() => ({ status: 200, body: {} }), { bridge: startupBridge });
  await tick();
  assert.deepEqual(startupBridge.calls, ['state', 'disconnect', 'deactivate'], '启动无 token 要撤销壳激活');

  const loginBridge = fakeShellBridge('connected');
  const login = makeApi(() => ({ status: 401, body: { error: { code: 'unauthorized', message: '登录已失效' } } }), {});
  login.window.bridge = loginBridge; // 模块启动时无壳，之后才接入；模拟页面运行中拿到壳
  login.Api.setToken('tok-a');       // null → 新 token 是登录，不撤销
  await tick();
  assert.deepEqual(loginBridge.calls, [], '登录不应撤销');

  await assert.rejects(() => login.Api.cached.load('me'));
  await tick();
  assert.deepEqual(loginBridge.calls, ['state', 'disconnect', 'deactivate'], '401 要清 token/缓存并撤销激活');

  const clearBridge = fakeShellBridge('disconnected');
  const clear = makeApi(() => ({ status: 200, body: {} }), {});
  clear.window.bridge = clearBridge;
  clear.Api.setToken('tok-a');
  clear.Api.setToken('tok-b');
  await tick();
  assert.deepEqual(clearBridge.calls, ['state', 'deactivate'], '换身份撤销壳激活');
});

test('订阅非 active / 503 不撤销激活；缓存非 active 也不撤销', async () => {
  const bridge = fakeShellBridge('connected');
  const { Api, window } = makeApi((url) => {
    if (String(url).endsWith('/subscription')) {
      return { status: 200, body: { status: 'inactive', reason: 'expired', code: 'ACT-KEY-MUST-NOT-RENDER' } };
    }
    return { status: 503, body: { error: { code: 'service_unavailable', message: 'down' } } };
  });
  window.bridge = bridge;
  Api.setToken('tok-a');
  const sub = await Api.subscription();
  assert.equal(sub.status, 'inactive');
  await assert.rejects(() => Api.cached.load('me'));
  await tick();
  assert.deepEqual(bridge.calls, [], '订阅非 active / CRM 503 不能撤销客户级激活');

  const cacheBridge = fakeShellBridge('connected');
  const cache = makeApi(() => ({ status: 200, body: { status: 'active', reason: null } }));
  cache.window.bridge = cacheBridge;
  cache.Api.setToken('tok-a');
  await cache.Api.cached.load('subscription');
  assert.deepEqual(cacheBridge.calls, [], '缓存 active 也不撤销');
});
