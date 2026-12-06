import assert from 'node:assert/strict';
import { test } from 'node:test';

import { missingKeys, parseTargets, planTargets, REQUIRED } from '../scripts/release-plan.mjs';

/**
 * `targets` 模式的规划矩阵。
 *
 * 这些用例钉住三件事：
 *  1. 材料不全 = 跳过该 target（不失败），其余 target 照常；
 *  2. 零可用才失败；
 *  3. iOS 只有商店、未知平台/渠道是编程错误。
 */

const ALL_ENV = {
  ANDROID_KEYSTORE_BASE64: 'x',
  ANDROID_KEYSTORE_PASSWORD: 'x',
  ANDROID_KEY_ALIAS: 'x',
  ANDROID_KEY_PASSWORD: 'x',
  APPLE_CERT_P12_BASE64: 'x',
  APPLE_CERT_PASSWORD: 'x',
  APPLE_PROFILE_APP_BASE64: 'x',
  APPLE_PROFILE_SYSEXT_BASE64: 'x',
  APPLE_DIST_CERT_P12_BASE64: 'x',
  APPLE_DIST_CERT_PASSWORD: 'x',
  APPLE_IOS_PROFILE_APP_BASE64: 'x',
  APPLE_IOS_PROFILE_EXT_BASE64: 'x',
  APPLE_MAS_PROFILE_APP_BASE64: 'x',
  APPLE_MAS_PROFILE_EXT_BASE64: 'x',
  APPLE_ASC_KEY_P8_BASE64: 'x',
  APPLE_TEAM_ID: 'TEAM123456',
  APPLE_ASC_KEY_ID: 'KEY1234567',
  APPLE_ASC_ISSUER_ID: '00000000-0000-0000-0000-000000000000',
  WINDOWS_STORE_IDENTITY_NAME: 'Acme.VPN',
  WINDOWS_STORE_PUBLISHER: 'CN=Acme',
};

const ALL_TARGETS = [
  { platform: 'android', channel: 'direct' },
  { platform: 'android', channel: 'store' },
  { platform: 'apple', channel: 'direct' },
  { platform: 'apple', channel: 'store' },
  { platform: 'windows', channel: 'direct' },
  { platform: 'windows', channel: 'store' },
  { platform: 'ios', channel: 'store' },
];

const run = (targets, env = ALL_ENV, exists = () => true) =>
  planTargets({ targets, env, exists, root: '/repo' });

test('parseTargets：合法输入去重并保留形状', () => {
  const parsed = parseTargets(
    JSON.stringify([
      { platform: 'android', channel: 'direct' },
      { platform: 'android', channel: 'direct' },
      { platform: 'ios', channel: 'store' },
    ]),
  );
  assert.equal(parsed.error, undefined);
  assert.deepEqual(parsed.targets, [
    { platform: 'android', channel: 'direct' },
    { platform: 'ios', channel: 'store' },
  ]);
});

test('parseTargets：空输入返回空数组（手动模式）', () => {
  assert.deepEqual(parseTargets(''), { targets: [] });
  assert.deepEqual(parseTargets('   '), { targets: [] });
});

test('parseTargets：非法 JSON / 未知平台 / 未知渠道 / iOS 直发都是错误', () => {
  assert.match(parseTargets('{').error, /JSON/);
  assert.match(parseTargets(JSON.stringify([{ platform: 'web', channel: 'direct' }])).error, /未知平台/);
  assert.match(parseTargets(JSON.stringify([{ platform: 'android', channel: 'beta' }])).error, /未知渠道/);
  assert.match(parseTargets(JSON.stringify([{ platform: 'ios', channel: 'direct' }])).error, /iOS/);
});

test('材料齐全：7 个渠道全部可构建，android 走 all', () => {
  const result = run(ALL_TARGETS);
  assert.equal(result.error, null);
  assert.deepEqual(result.wants, {
    android_direct: true,
    android_store: true,
    apple_direct: true,
    apple_store: true,
    windows_direct: true,
    windows_store: true,
    ios: true,
  });
  assert.deepEqual(result.skipped, []);
  assert.equal(result.androidChannel, 'all');
});

test('缺 Android keystore：只跳过 Android，两个渠道都不构建', () => {
  const env = { ...ALL_ENV };
  delete env.ANDROID_KEYSTORE_BASE64;
  const result = run(ALL_TARGETS, env);
  assert.equal(result.wants.android_direct, false);
  assert.equal(result.wants.android_store, false);
  assert.equal(result.wants.apple_direct, true);
  assert.equal(result.skipped.length, 2);
  assert.deepEqual(
    result.skipped.map((s) => `${s.platform}/${s.channel}`).sort(),
    ['android/direct', 'android/store'],
  );
  assert.match(result.skipped[0].reason, /材料不全/);
  assert.ok(result.skipped[0].missing.includes('ANDROID_KEYSTORE_BASE64'));
});

test('缺 Apple 直发证书：只跳过 macOS 直发，商店与 iOS 不受影响', () => {
  const env = { ...ALL_ENV };
  delete env.APPLE_CERT_P12_BASE64;
  const result = run(ALL_TARGETS, env);
  assert.equal(result.wants.apple_direct, false);
  assert.equal(result.wants.apple_store, true);
  assert.equal(result.wants.ios, true);
});

test('缺 Windows 商店变量：只跳过商店，直发仍可构建（未签名）', () => {
  const env = { ...ALL_ENV };
  delete env.WINDOWS_STORE_PUBLISHER;
  const result = run(ALL_TARGETS, env);
  assert.equal(result.wants.windows_direct, true);
  assert.equal(result.wants.windows_store, false);
  assert.deepEqual(result.skipped.map((s) => s.platform + '/' + s.channel), ['windows/store']);
});

test('Windows 直发没有 PFX 也可用（未签名是合法直发）', () => {
  const env = { ...ALL_ENV };
  delete env.WINDOWS_PFX_BASE64;
  const result = run([{ platform: 'windows', channel: 'direct' }], env);
  assert.equal(result.wants.windows_direct, true);
  assert.equal(result.error, null);
});

test('缺构建入口：跳过并注明“尚未实现”', () => {
  const result = run([{ platform: 'ios', channel: 'store' }], ALL_ENV, (path) => !path.includes('apple'));
  assert.equal(result.wants.ios, false);
  assert.equal(result.skipped.length, 1);
  assert.match(result.skipped[0].reason, /尚未实现/);
});

test('零个可用渠道才报错', () => {
  const result = run([{ platform: 'ios', channel: 'store' }], {}, () => true);
  assert.equal(result.error === null, false);
  assert.match(result.error, /都没有可构建项/);
  assert.equal(result.skipped.length, 1);
});

test('只选 Android 直发：android_channel=direct', () => {
  const result = run([{ platform: 'android', channel: 'direct' }]);
  assert.equal(result.androidChannel, 'direct');
  assert.equal(result.wants.android_store, false);
});

test('只选 Android 商店：android_channel=store', () => {
  const result = run([{ platform: 'android', channel: 'store' }]);
  assert.equal(result.androidChannel, 'store');
  assert.equal(result.wants.android_direct, false);
});

test('missingKeys 把空串/空白视同缺失', () => {
  const missing = missingKeys(
    { platform: 'android', channel: 'direct' },
    { ANDROID_KEYSTORE_BASE64: ' ', ANDROID_KEYSTORE_PASSWORD: 'x' },
  );
  assert.ok(missing.includes('ANDROID_KEYSTORE_BASE64'));
  assert.ok(!missing.includes('ANDROID_KEYSTORE_PASSWORD'));
});

test('REQUIRED 覆盖 7 个平台×渠道格子', () => {
  assert.deepEqual(Object.keys(REQUIRED).sort(), [
    'android:direct',
    'android:store',
    'apple:direct',
    'apple:store',
    'ios:store',
    'windows:direct',
    'windows:store',
  ]);
});
