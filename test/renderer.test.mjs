import assert from 'node:assert/strict';
import test from 'node:test';
import { appJs, brandJs, brandPayload, logoUrlOf, settingsPayload, RENDERER_VERSION } from '../renderer/index.mjs';

/**
 * 共享 renderer 的 golden：studio 预览与 app 构建都只认这一份。
 * 这里锁住白名单、logo URL 规则和 `_brand.js` 的字节形状。
 */
test('renderer：只取白名单字段，平台参数不泄漏', () => {
  const payload = brandPayload({
    name: '牛油果 VPN',
    short_name: '牛油果',
    tagline: '快',
    color: '#12AB34',
    logo: 'assets/logo.svg',
    crm: { base: 'https://crm.example.com', id: 'tenant-1' },
    links: { terms: 'https://x/t', privacy: 'https://x/p', support: 'https://x/s', website: 'https://x/w' },
    bundle_id: 'com.evil.app',
    kit_version: '9.9.9',
  }, { crm: { base: 'https://crm.example.com', id: 'tenant-1' } });
  assert.deepEqual(payload, {
    name: '牛油果 VPN',
    short_name: '牛油果',
    tagline: '快',
    color: '#12AB34',
    logo: '_brand-logo.svg',
    crm: { base: 'https://crm.example.com', id: 'tenant-1' },
    links: {
      terms: 'https://x/t',
      privacy: 'https://x/p',
      support: 'https://x/s',
      website: 'https://x/w',
    },
  });
  const js = brandJs({ name: 'A', color: '#000000', bundle_id: 'com.evil' });
  assert.ok(!js.includes('com.evil'));
  assert.ok(!js.includes('bundle_id'));
});

test('renderer：logo 按产物 URL 规则落盘', () => {
  assert.equal(logoUrlOf('assets/logo.svg'), '_brand-logo.svg');
  assert.equal(logoUrlOf('assets/logo.png'), '_brand-logo.png');
  assert.equal(logoUrlOf('web/logo.png'), 'logo.png');
  assert.equal(logoUrlOf('icon.png'), '');
  assert.equal(logoUrlOf('../logo.png'), '');
});

test('renderer：_brand.js 是固定、可执行的一行赋值', () => {
  const app = { name: 'A', short_name: 'A', tagline: '', color: '#000000', logo: 'assets/logo.svg', crm: {}, links: {} };
  const js = brandJs(app, { logoUrl: '_brand-logo.svg' });
  assert.ok(js.startsWith(`/* 由 clever-vpn-app renderer 从 settings.json 生成，请勿手改 */\nwindow.BRAND = {`));
  assert.ok(js.endsWith(';\n'));
  assert.doesNotThrow(() => new Function('window', js));
  assert.equal(RENDERER_VERSION, '2');
});


test('renderer：settings.theme 进 window.SETTINGS，缺省 system/空色', () => {
  assert.deepEqual(settingsPayload({ name: 'A' }), {
    theme: { preset: 'system', colors: { accent: '', background: '', surface: '', text: '' } },
  });
  const js = appJs({
    name: 'A',
    color: '#000000',
    theme: { preset: 'dark', colors: { accent: '#0ea5e9' } },
  });
  assert.ok(js.includes('window.SETTINGS = {'));
  assert.ok(js.includes('"preset": "dark"'));
  assert.ok(js.includes('"accent": "#0ea5e9"'));
  assert.ok(!js.includes('kit_version'));
});
