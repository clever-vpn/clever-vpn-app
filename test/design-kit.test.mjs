import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { BRIDGE_METHODS } from '../scripts/lib/web-check.mjs';
import { DESIGN_BRIDGE, DESIGN_SCHEMA, runtimeProfiles, validateDesignDoc } from '../scripts/lib/design-kit-states.mjs';

const kitRoot = new URL('../design-kit/', import.meta.url);
const readJson = (path) => JSON.parse(readFileSync(new URL(path, kitRoot), 'utf8'));
const doc = readJson('states.json');
const fixtures = readJson('fixtures.json');
const reference = readJson('reference.json');
const flows = readJson('flows.json');
const manifest = readJson('manifest.json');
const dataJs = readFileSync(new URL('../sdk/web/data.js', import.meta.url), 'utf8');

test('states.json 为 design-mock@3 + bridge@6，17 个 profile', () => {
  validateDesignDoc(doc);
  assert.equal(doc.schema, DESIGN_SCHEMA);
  assert.equal(doc.bridge, DESIGN_BRIDGE);
  assert.equal(Object.keys(doc.profiles).length, 17);
  assert.equal(doc.profilesAreExamples, true);
  assert.ok(doc.requiredUiStates.some((s) => s.id === 'loading'));
  assert.ok(doc.requiredUiStates.some((s) => s.id === 'offline'));
  assert.equal(doc.paymentChannels.source, 'bridge.capabilities().store');
  assert.ok(doc.requiredUiStates.some((s) => s.id === 'payment-channel'));
  assert.ok(doc.requiredUiStates.some((s) => s.id === 'store-unavailable'));
  for (const name of ['network-down', 'network-down-unknown', 'active-unactivated', 'connect-error-expired', 'connect-error-frozen']) {
    assert.ok(doc.profiles[name], `缺少 profile ${name}`);
    assert.equal(typeof doc.profiles[name].design, 'string');
  }
});

test('CRM 不可达不抹掉缓存订阅：network-down active、unknown 才 unknown', () => {
  const p = runtimeProfiles(doc);
  assert.equal(p['network-down'].entitlement, 'active');
  assert.equal(p['network-down'].overlays.crm, 'unreachable');
  assert.equal(p['network-down-unknown'].entitlement, 'unknown');
  const down = fixtures.profiles['network-down'];
  assert.deepEqual(down.resources.subscription, { ref: 'subscription.active', source: 'cache', error: 'service_unavailable' });
  assert.equal(down.bridge.state.ref, 'bridge.state.network-error');
  assert.equal(fixtures.profiles['network-down-unknown'].resources.subscription.error, 'service_unavailable');
  assert.equal(fixtures.profiles['network-down-unknown'].resources.subscription.source, 'unavailable');
  assert.equal(fixtures.profiles['network-down-unknown'].resources.subscription.ref, undefined);
});

test('激活独立于订阅；非 active 不撤销激活；会话丢失才撤销', () => {
  const p = runtimeProfiles(doc);
  for (const name of ['expired', 'exhausted', 'frozen']) {
    assert.equal(p[name].entitlement, 'none');
    assert.equal(p[name].axes.activation, 'activated');
    const resource = fixtures.profiles[name].resources.subscription.ref;
    assert.equal(fixtures.catalog[resource].data.status, 'inactive');
  }
  assert.equal(p['active-unactivated'].entitlement, 'active');
  assert.equal(p['active-unactivated'].axes.activation, 'unactivated');
  assert.equal(p['session-invalid'].axes.activation, 'unactivated');
  assert.equal(fixtures.profiles['anonymous'].bridge.state.ref, 'bridge.state.disconnected-unactivated');
});

test('fixtures 是共享 catalog + profile 引用，样例有语义、无全量快照', () => {
  assert.equal(fixtures.schema, 'clever-vpn-app/design-fixtures@1');
  assert.equal(fixtures.bridge, 6);
  assert.equal(Object.keys(fixtures.catalog).length, 30);
  assert.equal(Object.keys(fixtures.profiles).length, 17);
  assert.ok(fixtures.howToRead.catalog);
  assert.ok(fixtures.howToRead.environments);
  assert.ok(fixtures.legend.ref);
  for (const [id, variant] of Object.entries(fixtures.catalog)) {
    assert.ok(variant.label, `${id} 缺 label`);
    assert.ok(variant.description, `${id} 缺 description`);
    assert.ok(variant.when, `${id} 缺 when`);
    assert.ok('data' in variant, `${id} 缺 data`);
  }
  for (const [name, profile] of Object.entries(fixtures.profiles)) {
    assert.equal(profile.state, name);
    assert.ok(profile.note);
    assert.ok(profile.entitlement);
    assert.ok(profile.resources);
    for (const value of Object.values(profile.resources)) {
      assert.equal('data' in value, false, `${name} 资源不得内联 data`);
      if (value.ref) assert.ok(fixtures.catalog[value.ref], `${name} 引用不存在的 ${value.ref}`);
      assert.ok(value.ref || value.error, `${name} 资源必须有 ref 或 error`);
    }
    for (const value of Object.values(profile.bridge)) {
      assert.ok(value.ref && fixtures.catalog[value.ref], `${name} bridge 引用不存在的 ${value.ref}`);
    }
  }
  assert.ok(fixtures.examples.meWithoutEmail.description);
  assert.equal(fixtures.examples.meWithoutEmail.data.user.email, null);
  assert.deepEqual(fixtures.examples.ordersEmpty.data, { items: [] });
  assert.deepEqual(fixtures.examples.giftsEmpty.data, { items: [] });
  assert.equal(fixtures.examples.webNoStore.data.store, null);
  assert.equal(fixtures.examples.storeCancelled.data.status, 'cancelled');
  assert.equal(fixtures.environments.web.capabilities.ref, 'bridge.capabilities.bridge6');
  assert.equal(fixtures.environments.apple.store, 'apple');
  assert.equal(fixtures.environments.google.store, 'google');
  assert.equal(fixtures.catalog['bridge.capabilities.apple'].data.store, 'apple');
  assert.equal(fixtures.catalog['storeProducts.apple'].data.products.length, 2);
  assert.equal(fixtures.catalog['storeProducts.google'].data.products[0].displayPrice, 'US$4.99');
  assert.equal(fixtures.catalog['storeProducts.apple'].data.products[0].displayPrice, '$4.99');
});

test('fixtures 不包含内部缓存时间、激活码或 token', () => {
  const text = JSON.stringify(fixtures);
  for (const bad of ['updatedAt', 'ageMs', 'fromCache', 'session_token', 'ACT-KEY', 'ticket']) {
    assert.equal(text.includes(bad), false, `fixtures 不应包含 ${bad}`);
  }
  for (const name of ['network-down', 'connecting', 'connected']) {
    assert.ok(fixtures.profiles[name]);
  }
  const bridgeState = fixtures.catalog['bridge.state.connected'].data;
  assert.equal(bridgeState.since, null);
  assert.equal(bridgeState.bytesIn, 0);
});

test('reference 覆盖 22 个 bridge 方法、Api、AppData 与字段语义', () => {
  assert.equal(reference.schema, 'clever-vpn-app/design-reference@1');
  assert.equal(reference.bridge.version, 6);
  assert.deepEqual(reference.bridge.methods.map((m) => m.name).sort(), [...BRIDGE_METHODS].sort());
  assert.ok(reference.security.some((line) => line.includes('激活码')));
  assert.equal(reference.paymentChannels.source, 'bridge.capabilities().store');
  assert.deepEqual(Object.keys(reference.paymentChannels.modes), ['web', 'apple', 'google']);
  assert.ok(reference.displayRules.some((line) => line.includes('绝不回退 web')));
  assert.ok(reference.fields.storeProduct.some((f) => f.name === 'displayPrice'));
  assert.ok(reference.bridge.methods.some((m) => m.name === 'testLine'));
  assert.ok(reference.fields.lineTest.some((f) => f.name === 'status'));
  assert.ok(reference.displayRules.some((line) => line.includes('status_text')));
  assert.ok(reference.displayRules.some((line) => line.includes('不撤销激活')));
  assert.ok(reference.api.methods.some((m) => m.name === 'sendCode'));
  assert.ok(reference.api.methods.some((m) => m.name === 'subscription'));
  const dataResources = [...dataJs.matchAll(/^\s*(\w+): resource\('([^']+)'\)/gm)].map((m) => m[2]);
  assert.deepEqual(reference.appData.resources.map((r) => r.name), dataResources);
  assert.ok(reference.fields.subscription.some((f) => f.name === 'code'));
  assert.ok(reference.fields.me.some((f) => f.name === 'user.email' && f.type.includes('null')));
});

test('flows 覆盖全局规则和主要动作，不规定页面名/数量', () => {
  assert.equal(flows.schema, 'clever-vpn-app/design-flows@1');
  assert.ok(flows.global.invariants.some((line) => line.includes('不调用 bridge.deactivate')));
  assert.ok(flows.global.invariants.some((line) => line.includes('CRM 不可达')));
  for (const group of ['auth', 'connection', 'lines', 'subscription', 'purchase', 'account', 'settings']) {
    assert.ok(flows.groups[group], `缺少 flow group ${group}`);
  }
  assert.ok(flows.groups.connection.actions.offlineFallback);
  assert.ok(flows.groups.payment.actions.detectChannel);
  assert.ok(flows.groups.payment.actions.displayPlans);
  assert.ok(flows.groups.purchase.actions.storePurchase);
  assert.ok(flows.groups.purchase.actions.storePurchase.calls.includes('Api.iapOrder'));
  assert.ok(flows.groups.purchase.actions.storePurchase.calls.some((x) => x.startsWith('bridge.storeFinish')));
  assert.ok(flows.groups.purchase.actions.createOrder.errors.some((x) => x.includes('store 模式不得调用')));
  assert.doesNotMatch(JSON.stringify(flows), /index\.html|account\.html|plans\.html/);
});

test('manifest 为 design-kit@3，列出公开文件并逐个校验字节与 SHA-256', () => {
  assert.equal(manifest.schema, 'clever-vpn-app/design-kit@3');
  assert.equal(manifest.version, '2027.01.01');
  assert.equal(manifest.bridge, 6);
  assert.ok(manifest.platformRef);
  assert.deepEqual(manifest.read.required, ['README.md', 'states.json', 'flows.json', 'reference.json']);
  assert.deepEqual(manifest.read.recommended, ['fixtures.json']);
  assert.deepEqual(manifest.read['runtime-only'], ['mock-runtime.js']);
  assert.deepEqual(manifest.files.map((f) => f.path), ['README.md', 'states.json', 'flows.json', 'reference.json', 'fixtures.json', 'mock-runtime.js']);
  for (const file of manifest.files) {
    const bytes = readFileSync(new URL(file.path, kitRoot));
    assert.equal(file.bytes, bytes.byteLength, `${file.path} bytes`);
    assert.equal(file.sha256, createHash('sha256').update(bytes).digest('hex'), `${file.path} sha256`);
  }
  assert.equal(existsSync(new URL('mock-data.json', kitRoot)), false);
});
