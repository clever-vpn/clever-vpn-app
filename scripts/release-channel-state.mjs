#!/usr/bin/env node
/**
 * 收尾 job 用：给本次选中的渠道各写一个固定名字的状态文件。
 *
 * 目的：让 Release 的 assets 自己就能回答“这个版本每个渠道最后是什么状态”，
 * 不依赖额外的 manifest 台账，也不产生 run/attempt 历史文件。
 *
 * 真实产物仍由 workflow 收集；本脚本只写 channel-<platform>-<channel>.json：
 *   - 直发：必须有安装包 → built；否则 failed
 *   - 手工商店：必须有商店包 → manual；否则 failed
 *   - 自动商店（Apple/iOS）：job 成功即 uploaded，可以没有真实资产
 * 未选中的渠道不写、也不删已有状态（补发只更新本次渠道）。
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CHANNELS = [
  { platform: 'windows', channel: 'direct', want: 'WANT_WINDOWS_DIRECT', result: 'WINDOWS_RESULT', ext: /\.(msi|exe)$/i, mode: 'built' },
  { platform: 'windows', channel: 'store', want: 'WANT_WINDOWS_STORE', result: 'WINDOWS_RESULT', ext: /\.msixbundle$/i, mode: 'manual' },
  { platform: 'android', channel: 'direct', want: 'WANT_ANDROID_DIRECT', result: 'ANDROID_RESULT', ext: /\.apk$/i, mode: 'built' },
  { platform: 'android', channel: 'store', want: 'WANT_ANDROID_STORE', result: 'ANDROID_RESULT', ext: /\.aab$/i, mode: 'manual' },
  { platform: 'apple', channel: 'direct', want: 'WANT_APPLE_DIRECT', result: 'APPLE_DIRECT_RESULT', ext: /\.dmg$/i, mode: 'built' },
  { platform: 'apple', channel: 'store', want: 'WANT_APPLE_STORE', result: 'APPLE_STORE_RESULT', ext: /\.pkg$/i, mode: 'uploaded' },
  { platform: 'ios', channel: 'store', want: 'WANT_IOS', result: 'IOS_RESULT', ext: /\.ipa$/i, mode: 'uploaded' },
];

const STORE_PROVIDER = {
  'apple:store': 'app_store_connect',
  'ios:store': 'app_store_connect',
  'android:store': 'google_play',
  'windows:store': 'partner_center',
};

export function buildChannelStates({ version, at, files, env }) {
  const selected = CHANNELS.filter((item) => String(env[item.want] ?? '') === 'true');
  return selected.map((item) => {
    const artifacts = files.filter((name) => item.ext.test(name)).sort();
    const success = String(env[item.result] ?? '') === 'success';
    let outcome;
    if (!success) outcome = 'failed';
    else if (item.mode === 'uploaded') outcome = 'uploaded';
    else if (item.platform === 'android' && item.channel === 'store' && String(env.ANDROID_STORE_UPLOADED ?? '') === 'true') {
      outcome = 'uploaded';
    } else outcome = artifacts.length > 0 ? item.mode : 'failed';
    const state = {
      version,
      platform: item.platform,
      channel: item.channel,
      outcome,
      artifacts,
      at,
    };
    if (item.channel === 'store') {
      state.store = { provider: STORE_PROVIDER[`${item.platform}:${item.channel}`] };
    }
    return state;
  });
}

export function writeChannelStates(outDir, version, at, env) {
  const files = readdirSync(outDir).filter((name) => !name.startsWith('channel-'));
  const states = buildChannelStates({ version, at, files, env });
  for (const state of states) {
    writeFileSync(join(outDir, `channel-${state.platform}-${state.channel}.json`), JSON.stringify(state, null, 2) + '\n');
  }
  return states;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outDir = process.env.OUT_DIR || 'out';
  const version = process.env.VERSION || '';
  const at = process.env.AT || new Date().toISOString();
  if (!version) {
    console.error('缺 VERSION（发布 tag）');
    process.exit(1);
  }
  const states = writeChannelStates(outDir, version, at, process.env);
  for (const state of states) {
    console.log(`channel-${state.platform}-${state.channel}: ${state.outcome}${state.artifacts.length ? ' · ' + state.artifacts.join(',') : ''}`);
  }
}
