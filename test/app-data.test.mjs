import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const dataSrc = readFileSync(new URL('../sdk/web/data.js', import.meta.url), 'utf8');
const apiSrc = readFileSync(new URL('../sdk/web/api.js', import.meta.url), 'utf8');

function memoryStorage() {
  const map = new Map();
  return {
    map,
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
  };
}

function loadAppData(api) {
  const window = { Api: api };
  const ctx = vm.createContext({ window, Date, isFinite, console });
  vm.runInContext(dataSrc, ctx);
  return window.AppData;
}

function fakeApi({ hasToken = false, snapshots = {}, results = {} } = {}) {
  const calls = [];
  const saved = [];
  const invalidated = [];
  let token = hasToken;
  return {
    calls,
    saved,
    invalidated,
    hasToken: () => token,
    setToken: (v) => { token = !!v; },
    cached: {
      read(name) { return snapshots[name] ? { ...snapshots[name] } : null; },
      load(name, opts) {
        calls.push({ name, opts });
        const result = results[name] || snapshots[name];
        return result ? Promise.resolve({ ...result }) : Promise.reject({ code: 'network', message: 'down', status: 0 });
      },
      remember(name, data) { saved.push({ name, data }); snapshots[name] = { data, at: Date.now(), age: 0, dirty: false, stale: false, staleReason: null, fromCache: false, changed: true }; },
      invalidate() { invalidated.push([...arguments]); },
      clear() { invalidated.push(['clear']); },
    },
  };
}

test('AppData: peek 同步、get cache-first、refresh 强制', async () => {
  const api = fakeApi({ snapshots: { subscription: { data: { status: 'active' }, at: 1000, age: 5, dirty: false, stale: false, staleReason: null, fromCache: true, changed: false } } });
  const app = loadAppData(api);
  const hit = app.subscription.peek();
  assert.equal(hit.data.status, 'active');
  assert.equal(hit.meta.updatedAt, 1000);
  assert.equal(hit.meta.scope, 'session');

  const fresh = await app.subscription.get();
  assert.equal(fresh.data.status, 'active');
  assert.equal(api.calls[0].opts.force, false);

  await app.subscription.get({ refresh: true });
  assert.equal(api.calls[1].opts.force, true);
});

test('AppData: save 只回填本地，business_expired 读取时强制刷新', async () => {
  const api = fakeApi({ snapshots: { subscription: { data: { status: 'active', expires_at: '2020-01-01T00:00:00Z' }, at: 1000, age: 5, dirty: false, stale: false, staleReason: null, fromCache: true, changed: false } } });
  const app = loadAppData(api);
  const hit = app.subscription.peek();
  assert.equal(hit.meta.staleReason, 'business_expired');

  await app.subscription.get();
  assert.equal(api.calls[0].opts.force, true);

  const raw = { status: 'active', expires_at: '2030-01-01T00:00:00Z', code: 'SECRET' };
  app.subscription.save(raw);
  assert.equal(api.saved.at(-1).name, 'subscription');
  assert.equal(api.saved.at(-1).data.code, 'SECRET'); // 脱敏由 Api.cached 负责
});

test('AppData: plans 匿名/登录 scope 与业务事件', () => {
  const api = fakeApi({ snapshots: { plans: { data: [], at: 1, age: 0, dirty: false, stale: false, staleReason: null, fromCache: true, changed: false } } });
  const app = loadAppData(api);
  assert.equal(app.plans.peek().meta.scope, 'anonymous');
  api.setToken('t');
  assert.equal(app.plans.peek().meta.scope, 'session');

  app.paymentSucceeded();
  assert.deepEqual(api.invalidated[0], ['subscription', 'plans', 'orders', 'gifts']);
  app.claimSucceeded();
  assert.deepEqual(api.invalidated[1], ['gifts', 'subscription']);
  app.orderCreated();
  assert.deepEqual(api.invalidated[2], ['orders']);
});

function loadApi(store, token = '') {
  const window = { BRAND: { crm: { base: 'https://crm.example.test' } } };
  const ctx = vm.createContext({
    window,
    localStorage: store,
    setTimeout,
    clearTimeout,
    console,
    AbortController,
    Headers,
    fetch: () => { throw new Error('network not expected'); },
  });
  vm.runInContext(apiSrc, ctx);
  if (token) window.Api.setToken(token);
  return window.Api;
}

test('Api.cached: v2 scope（meta instance / plans anon 与 user）', () => {
  const store = memoryStorage();
  const api = loadApi(store);
  api.cached.remember('meta', { crm_id: 'x' });
  api.cached.remember('plans', [{ plan_id: 'p' }]);
  const keys = Array.from(store.map.keys());
  assert.ok(keys.some((k) => k.includes('.instance.meta')));
  assert.ok(keys.some((k) => k.includes('.anon.plans')));

  api.setToken('secret-token');
  api.cached.remember('plans', [{ plan_id: 'user' }]);
  const after = Array.from(store.map.keys());
  assert.ok(after.some((k) => k.includes('.u') && k.endsWith('.plans')));
  assert.ok(!store.map.has(keys.find((k) => k.endsWith('.anon.plans'))));
});

test('Api.cached: 写入去 code/token；旧 v1 启动清理', () => {
  const store = memoryStorage();
  store.setItem('app.crm.v1.old.x', '{}');
  const api = loadApi(store);
  assert.ok(!Array.from(store.map.keys()).some((k) => k.startsWith('app.crm.v1.')));

  api.cached.remember('subscription', {
    status: 'active',
    code: 'ACT-SECRET',
    session_token: 'SESSION-SECRET',
    nested: { turnstile_token: 'TURNSTILE-SECRET', ok: true },
  });
  const hit = api.cached.read('subscription');
  assert.equal(hit.data.code, undefined);
  assert.equal(hit.data.session_token, undefined);
  assert.equal(hit.data.nested.turnstile_token, undefined);
  assert.equal(hit.data.nested.ok, true);
});

test('页面不直接触碰缓存内部；每个页面都加载 data.js', () => {
  const pages = [
    'account.html', 'index.html', 'lines.html', 'login.html', 'logs.html',
    'plans.html', 'redeem.html', 'region.html', 'settings.html', 'split.html', 'welcome.html',
  ];
  for (const page of pages) {
    const html = readFileSync(new URL(`../app/web/${page}`, import.meta.url), 'utf8');
    assert.ok(!html.includes('Api.cached'), `${page} 仍在使用 Api.cached`);
    assert.ok(!html.includes('app.crm.'), `${page} 仍在使用缓存键`);
    assert.ok(html.includes('src="data.js"'), `${page} 没有加载 data.js`);
    assert.ok(html.includes('src="shell-guard.js"'), `${page} 没有加载 shell-guard.js`);
    assert.ok(!html.includes('src="bridge.js"'), `${page} 仍加载旧 bridge.js`);
    assert.ok(html.indexOf('src="data.js"') < html.indexOf('src="ui.js"'), `${page} data.js 必须在 ui.js 之前`);
  }
});

test('SDK 类型与实现：AppData 资源、AppApi 方法都存在', () => {
  const app = loadAppData(fakeApi());
  assert.deepEqual(
    Object.keys(app).sort(),
    ['claimSucceeded', 'gifts', 'me', 'meta', 'orderCreated', 'orders', 'paymentSucceeded', 'plans', 'sessionChanged', 'subscription'],
  );

  const store = memoryStorage();
  const api = loadApi(store);
  const dts = readFileSync(new URL('../sdk/app-api.d.ts', import.meta.url), 'utf8');
  const start = dts.indexOf('export interface AppApi {');
  assert.ok(start >= 0);
  const section = dts.slice(start, dts.indexOf('\n}', start));
  const names = [];
  for (const line of section.split('\n')) {
    const m = /^\s{2}([A-Za-z_$][\w$]*)(?:\?)?\s*\(/.exec(line);
    if (m) names.push(m[1]);
  }
  assert.ok(names.length > 0);
  for (const name of names) assert.equal(typeof api[name], 'function', `Api.${name} 不存在`);
});

test('平台 SDK 只在 sdk/web，且语法可解析', () => {
  for (const file of ['api.js', 'data.js', 'shell-guard.js']) {
    const path = new URL(`../sdk/web/${file}`, import.meta.url);
    assert.equal(existsSync(path), true, `缺少 sdk/web/${file}`);
    assert.doesNotThrow(() => new vm.Script(readFileSync(path, 'utf8'), { filename: file }));
    assert.equal(existsSync(new URL(`../app/web/${file}`, import.meta.url)), false, `app/web/${file} 不应存在`);
  }
});
