import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChannelStates } from '../scripts/release-channel-state.mjs';

const base = {
  version: 'v1.0.3',
  at: '2026-12-06T00:00:00Z',
  env: {
    WANT_WINDOWS_DIRECT: 'false',
    WANT_WINDOWS_STORE: 'false',
    WANT_ANDROID_DIRECT: 'false',
    WANT_ANDROID_STORE: 'false',
    WANT_APPLE_DIRECT: 'false',
    WANT_APPLE_STORE: 'false',
    WANT_IOS: 'false',
  },
};

test('自动商店没有资产也算 uploaded', () => {
  const states = buildChannelStates({
    ...base,
    files: [],
    env: { ...base.env, WANT_APPLE_STORE: 'true', APPLE_STORE_RESULT: 'success', WANT_IOS: 'true', IOS_RESULT: 'success' },
  });
  assert.deepEqual(
    states.map((s) => [s.platform, s.channel, s.outcome, s.artifacts]),
    [
      ['apple', 'store', 'uploaded', []],
      ['ios', 'store', 'uploaded', []],
    ],
  );
  assert.equal(states[0].store.provider, 'app_store_connect');
});

test('直发必须有安装包', () => {
  const missing = buildChannelStates({
    ...base,
    files: [],
    env: { ...base.env, WANT_WINDOWS_DIRECT: 'true', WINDOWS_RESULT: 'success' },
  });
  assert.equal(missing[0].outcome, 'failed');

  const ok = buildChannelStates({
    ...base,
    files: ['clever-vpn-app-windows-v1.0.3.msi', 'Setup.exe'],
    env: { ...base.env, WANT_WINDOWS_DIRECT: 'true', WINDOWS_RESULT: 'success' },
  });
  assert.equal(ok[0].outcome, 'built');
  assert.deepEqual(ok[0].artifacts, ['Setup.exe', 'clever-vpn-app-windows-v1.0.3.msi']);
});

test('Android 商店配了 Play 自动上传 ⇒ uploaded；否则 manual', () => {
  const auto = buildChannelStates({
    ...base,
    files: ['clever-vpn-app-android-v1.0.3.aab'],
    env: {
      ...base.env,
      WANT_ANDROID_STORE: 'true',
      ANDROID_RESULT: 'success',
      ANDROID_STORE_UPLOADED: 'true',
    },
  });
  assert.equal(auto[0].outcome, 'uploaded');
});

test('手工商店有包才是 manual；job 失败是 failed', () => {
  const manual = buildChannelStates({
    ...base,
    files: ['clever-vpn-app-android-v1.0.3.aab'],
    env: { ...base.env, WANT_ANDROID_STORE: 'true', ANDROID_RESULT: 'success' },
  });
  assert.equal(manual[0].outcome, 'manual');

  const failed = buildChannelStates({
    ...base,
    files: ['clever-vpn-app-android-v1.0.3.aab'],
    env: { ...base.env, WANT_ANDROID_STORE: 'true', ANDROID_RESULT: 'failure' },
  });
  assert.equal(failed[0].outcome, 'failed');
});

test('未选中的渠道不写；名字固定', () => {
  const states = buildChannelStates({
    ...base,
    files: [],
    env: { ...base.env, WANT_ANDROID_DIRECT: 'true', ANDROID_RESULT: 'success' },
  });
  assert.equal(states.length, 1);
  assert.equal(states[0].platform, 'android');
  assert.equal(states[0].channel, 'direct');
  assert.equal(states[0].outcome, 'failed');
});
