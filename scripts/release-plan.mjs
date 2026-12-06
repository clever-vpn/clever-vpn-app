#!/usr/bin/env node
/**
 * `app-release` 的 studio 模式选平台/渠道（`targets` 输入）。
 *
 * 为什么单独成脚本：平台×渠道矩阵有 7 个格子、每格的材料组合都不一样，写在 YAML 的
 * bash 里既难读也难测。这里是一个纯函数 + 一个很薄的 CLI：
 *   - 纯函数给 `node --test` 用；
 *   - CLI 只负责读 env、写 `$GITHUB_OUTPUT`/`$GITHUB_STEP_SUMMARY`。
 *
 * 口径（契约 `shared/app-release-params.md` §2.2）：
 *   - studio 模式：参数不足 = **跳过该 target + warning**，不让整条流水线失败；
 *     零个 target 可构建才失败（studio 已在派发前过滤，正常不会发生）。
 *   - 手动模式（`targets` 为空）不走这里，仍是 `app-release.yml` 里的 platform/channel 逻辑。
 */

import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const PLATFORMS = ['android', 'apple', 'windows', 'ios'];
export const CHANNELS = ['direct', 'store'];

/** 每个平台的构建入口（“已实现”的唯一判据，与 `test/shell-workflows.test.mjs` 一致） */
export const CI_ENTRY = {
  android: 'shells/android/ci/build.sh',
  apple: 'shells/apple/ci/build.sh',
  windows: 'shells/windows/ci/build.ps1',
  ios: 'shells/apple/ci/build.sh',
};

/** 每个 平台×渠道 需要存在的键（secrets / variables 在 workflow 里都注入成 env） */
export const REQUIRED = {
  'android:direct': [
    'ANDROID_KEYSTORE_BASE64',
    'ANDROID_KEYSTORE_PASSWORD',
    'ANDROID_KEY_ALIAS',
    'ANDROID_KEY_PASSWORD',
  ],
  'android:store': [
    'ANDROID_KEYSTORE_BASE64',
    'ANDROID_KEYSTORE_PASSWORD',
    'ANDROID_KEY_ALIAS',
    'ANDROID_KEY_PASSWORD',
  ],
  'apple:direct': [
    'APPLE_CERT_P12_BASE64',
    'APPLE_CERT_PASSWORD',
    'APPLE_PROFILE_APP_BASE64',
    'APPLE_PROFILE_SYSEXT_BASE64',
    'APPLE_ASC_KEY_P8_BASE64',
    'APPLE_TEAM_ID',
    'APPLE_ASC_KEY_ID',
    'APPLE_ASC_ISSUER_ID',
  ],
  'apple:store': [
    'APPLE_DIST_CERT_P12_BASE64',
    'APPLE_DIST_CERT_PASSWORD',
    'APPLE_MAS_PROFILE_APP_BASE64',
    'APPLE_MAS_PROFILE_EXT_BASE64',
    'APPLE_ASC_KEY_P8_BASE64',
    'APPLE_TEAM_ID',
    'APPLE_ASC_KEY_ID',
    'APPLE_ASC_ISSUER_ID',
  ],
  'ios:store': [
    'APPLE_DIST_CERT_P12_BASE64',
    'APPLE_DIST_CERT_PASSWORD',
    'APPLE_IOS_PROFILE_APP_BASE64',
    'APPLE_IOS_PROFILE_EXT_BASE64',
    'APPLE_ASC_KEY_P8_BASE64',
    'APPLE_TEAM_ID',
    'APPLE_ASC_KEY_ID',
    'APPLE_ASC_ISSUER_ID',
  ],
  // 未签名也能直发（MSI + Setup.exe）
  'windows:direct': [],
  'windows:store': ['WINDOWS_STORE_IDENTITY_NAME', 'WINDOWS_STORE_PUBLISHER'],
};

const emptyWants = () => ({
  android_direct: false,
  android_store: false,
  apple_direct: false,
  apple_store: false,
  windows_direct: false,
  windows_store: false,
  ios: false,
});

/**
 * 解析 `targets` 输入。返回 `{targets}` 或 `{error}`。
 * 非法 target 是**编程错误**（studio 不会发），直接报错，不做静默跳过。
 */
export function parseTargets(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { targets: [] };
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: 'targets 不是合法 JSON' };
  }
  if (!Array.isArray(data) || data.length === 0) return { error: 'targets 必须是非空数组' };

  const seen = new Set();
  const targets = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') return { error: 'targets 的元素必须是 {platform, channel}' };
    const platform = String(item.platform ?? '');
    const channel = String(item.channel ?? '');
    if (!PLATFORMS.includes(platform)) return { error: `未知平台 ${platform}` };
    if (!CHANNELS.includes(channel)) return { error: `未知渠道 ${channel}` };
    if (platform === 'ios' && channel === 'direct') return { error: 'iOS 没有直发渠道' };
    const key = `${platform}:${channel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({ platform, channel });
  }
  if (targets.length === 0) return { error: 'targets 去重后为空' };
  return { targets };
}

/** 某个 target 缺哪些键（空数组 = 材料齐全）；`env` 只读、不做格式校验（格式在 studio 侧判） */
export function missingKeys(target, env = {}) {
  const keys = REQUIRED[`${target.platform}:${target.channel}`] ?? [];
  return keys.filter((key) => !String(env[key] ?? '').trim());
}

/**
 * studio 模式规划。
 *
 * @param {object} input
 * @param {{platform:string,channel:string}[]} input.targets
 * @param {Record<string,string|undefined>} [input.env]
 * @param {(path:string)=>boolean} [input.exists]
 * @param {string} [input.root] 用于拼 ci 入口的仓库根
 * @returns {{wants:object, skipped:{platform,channel,missing:string[],reason:string}[], androidChannel:string, error:string|null}}
 */
export function planTargets({ targets, env = {}, exists = existsSync, root = process.cwd() }) {
  const wants = emptyWants();
  const skipped = [];
  const existingEntries = new Map();
  const entryExists = (platform) => {
    if (!existingEntries.has(platform)) {
      existingEntries.set(platform, Boolean(exists(join(root, CI_ENTRY[platform]))));
    }
    return existingEntries.get(platform);
  };

  for (const target of targets) {
    if (!entryExists(target.platform)) {
      skipped.push({
        platform: target.platform,
        channel: target.channel,
        missing: [CI_ENTRY[target.platform]],
        reason: '该平台尚未实现（缺构建入口）',
      });
      continue;
    }
    const missing = missingKeys(target, env);
    if (missing.length > 0) {
      skipped.push({ platform: target.platform, channel: target.channel, missing, reason: '发布材料不全' });
      continue;
    }
    if (target.platform === 'ios') wants.ios = true;
    else wants[`${target.platform}_${target.channel}`] = true;
  }

  const anyWanted = Object.values(wants).some(Boolean);
  const androidChannel =
    wants.android_direct && wants.android_store ? 'all' : wants.android_store ? 'store' : 'direct';

  return {
    wants,
    skipped,
    androidChannel,
    error: anyWanted ? null : '所选渠道当前都没有可构建项：本次不产生产物，也不建 release。',
  };
}

/** 写 `$GITHUB_OUTPUT`（一行一个 key=value） */
function writeOutputs(path, wants, androidChannel, skipped) {
  const lines = [
    `want_android_direct=${wants.android_direct}`,
    `want_android_store=${wants.android_store}`,
    `want_apple_direct=${wants.apple_direct}`,
    `want_apple_store=${wants.apple_store}`,
    `want_windows_direct=${wants.windows_direct}`,
    `want_windows_store=${wants.windows_store}`,
    `want_ios=${wants.ios}`,
    `android_channel=${androidChannel}`,
    `skipped=${JSON.stringify(skipped)}`,
  ];
  // 多行值用 heredoc，避免 JSON 里的换行把 output 截断（这里 JSON 是单行，仍统一处理）
  appendFileSync(path, lines.join('\n') + '\n');
}

function summary(wants, skipped) {
  const ready = Object.entries(wants)
    .filter(([, value]) => value)
    .map(([key]) => key);
  const lines = [
    '### 发布目标（studio 模式）',
    '',
    `- 将生成：${ready.length ? ready.join('、') : '（无）'}`,
  ];
  for (const item of skipped) {
    lines.push(`- 跳过 ${item.platform}/${item.channel}：${item.reason}（缺 ${item.missing.join('、')}）`);
  }
  return lines.join('\n') + '\n';
}

/** CLI：只在 workflow 里用；被 `node --test` import 时不执行 */
if (process.argv[1] && process.argv[1].endsWith('release-plan.mjs')) {
  const parsed = parseTargets(process.env.TARGETS);
  if (parsed.error) {
    console.error(`::error::${parsed.error}`);
    process.exit(1);
  }
  const result = planTargets({
    targets: parsed.targets,
    env: process.env,
    root: process.env.GITHUB_WORKSPACE || process.cwd(),
  });
  for (const item of result.skipped) {
    console.log(
      `::warning::跳过 ${item.platform}/${item.channel}：${item.reason}（缺 ${item.missing.join('、')}）`,
    );
  }
  if (result.error) {
    console.error(`::error::${result.error}`);
    process.exit(1);
  }
  if (process.env.GITHUB_OUTPUT) {
    writeOutputs(process.env.GITHUB_OUTPUT, result.wants, result.androidChannel, result.skipped);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(result.wants, result.skipped));
  }
  console.log(JSON.stringify({ wants: result.wants, skipped: result.skipped }, null, 2));
}
