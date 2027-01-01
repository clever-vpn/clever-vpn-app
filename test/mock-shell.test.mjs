import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { BRIDGE_METHODS } from '../scripts/lib/web-check.mjs';

/**
 * 模拟壳（shells/mock/bridge.js）是仓库里最接近"壳"的东西：Studio 预览与 CI 冒烟都用它。
 * 它必须实现闸门白名单里的每一个方法 —— 这条测试就是两者之间的合同。
 */

const MOCK = fileURLToPath(new URL('../shells/mock/bridge.js', import.meta.url));
const SOURCE = readFileSync(MOCK, 'utf8');

function run(config, scenario) {
  const context = vm.createContext({
    window: {},
    navigator: { userAgent: 'Mozilla/5.0 (Test) Chrome/120' },
    console,
    fetch: () => Promise.reject(new Error('mock 不该发网络请求')),
  });
  if (config !== undefined) context.window.__MOCK_SHELL_CONFIG = config;
  if (scenario !== undefined) context.window.__MOCK_SCENARIO = scenario;
  vm.runInContext(SOURCE, context, { filename: 'shells/mock/bridge.js' });
  return context.window;
}

test('mock 的方法集合 == 闸门白名单（一个不多、一个不少）', () => {
  const win = run();
  assert.deepEqual([...Object.keys(win.bridge)].sort(), [...BRIDGE_METHODS].sort());
  for (const name of BRIDGE_METHODS) assert.equal(typeof win.bridge[name], 'function', `${name} 必须是函数`);
});

test('activation 读取当前 key，activate/deactivate 更新', async () => {
  const win = run({ activated: false });
  let act = await win.bridge.activation();
  assert.equal(act.activated, false);
  assert.equal(act.key, null);
  await win.bridge.activate('CURRENT-KEY');
  act = await win.bridge.activation();
  assert.equal(act.activated, true);
  assert.equal(act.key, 'CURRENT-KEY');
  await win.bridge.deactivate();
  act = await win.bridge.activation();
  assert.equal(act.activated, false);
  assert.equal(act.key, null);
});

test('mock 不提供白名单以外的方法（页面只能走 bridge）', () => {
  const win = run();
  for (const name of ['readFile', 'exec', 'postMessage', 'send']) {
    assert.equal(win.bridge[name], undefined, `${name} 不该出现在 bridge 上`);
  }
});

test('capabilities 返回 bridge@6 与平台', async () => {
  const win = run();
  const caps = await win.bridge.capabilities();
  assert.equal(caps.bridge, '6');
  assert.equal(caps.store, null);
  assert.ok(['windows', 'macos', 'android', 'ios'].includes(caps.platform));
});

test('store 配置：capabilities/商品/购买/待处理都按商店返回', async () => {
  const win = run({ store: 'apple' });
  const caps = await win.bridge.capabilities();
  assert.equal(caps.store, 'apple');
  const out = await win.bridge.storeProducts({ productIds: ['acme.month', 'acme.year'] });
  assert.equal(out.products.length, 2);
  assert.ok(out.products.every((p) => p.displayPrice && p.currency));
  const purchased = await win.bridge.storePurchase({ productId: 'acme.month', accountToken: 'u' });
  assert.equal(purchased.status, 'purchased');
  assert.equal(purchased.platform, 'apple');
  assert.ok(purchased.receipt);
  await win.bridge.storeFinish({ transactionId: purchased.transactionId });
  const pending = await win.bridge.storePending();
  assert.equal(pending.purchases.length, 0);
});

test('非商店环境：store 为空，购买被拒', async () => {
  const win = run();
  const caps = await win.bridge.capabilities();
  assert.equal(caps.store, null);
  await assert.rejects(() => win.bridge.storePurchase({ productId: 'x', accountToken: 'u' }));
});

test('appInfo 返回版本与构建号', async () => {
  const win = run();
  const info = await win.bridge.appInfo();
  assert.equal(typeof info.version, 'string');
  assert.equal(typeof info.build, 'string');
});

test('场景 expired：状态直接是 error + EXPIRED（预览/冒烟引用同一套语义）', async () => {
  const win = run(undefined, 'expired');
  const state = await win.bridge.state();
  assert.equal(state.status, 'error');
  assert.equal(state.error.code, 'EXPIRED');
});

test('shell:false 时不定义 window.bridge（让 shell-guard.js 接管）', () => {
  const win = run({ shell: false });
  assert.equal(win.bridge, undefined);
  assert.equal(typeof win.__callsByMethod, 'function', '测试钩子仍然可用');
});

test('调用的方法会被记录（冒烟靠它断言"UI 真的按契约走"）', async () => {
  const win = run();
  await win.bridge.state();
  await win.bridge.lines();
  assert.deepEqual([...win.__callsByMethod()], ['state', 'lines']);
});
