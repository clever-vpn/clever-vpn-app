import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

/**
 * shells/apple/ci/check-ios-profile-secrets.sh 的端到端：
 * base64 的 .mobileprovision → openssl 解 CMS → 比对 app.lock.json 的 bundle_id.ios。
 *
 * 这里用 openssl 现场签两份**合成**描述文件（不是真 Apple profile），只验证
 * 「解码 + 比对 + 报错话术」这条链路；真 profile 的结构由 check-ios-profile.py 的单测覆盖。
 */

const SCRIPT = fileURLToPath(new URL('../shells/apple/ci/check-ios-profile-secrets.sh', import.meta.url));
const TEAM = 'MK7X98FMYX';
const PROFILE_APP = 'com.wubolin.clevervpn.test';

const hasCms = (() => {
  const probe = spawnSync('openssl', ['cms', '-help'], { encoding: 'utf8' });
  return probe.status === 0 || /cms/i.test(String(probe.stdout || '') + String(probe.stderr || ''));
})();

function profilePlist({ name, appId, groups }) {
  const groupXml = groups.map((g) => `<string>${g}</string>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Name</key><string>${name}</string>
<key>TeamIdentifier</key><array><string>${TEAM}</string></array>
<key>Entitlements</key><dict>
<key>application-identifier</key><string>${appId}</string>
<key>com.apple.security.application-groups</key><array>${groupXml}</array>
</dict>
</dict></plist>`;
}

function signProfile(dir, tag, plist) {
  const text = join(dir, `${tag}.plist`);
  const der = join(dir, `${tag}.mobileprovision`);
  writeFileSync(text, plist);
  const r = spawnSync(
    'openssl',
    ['cms', '-sign', '-binary', '-nodetach', '-in', text, '-signer', join(dir, 'c.pem'), '-inkey', join(dir, 'k.pem'), '-outform', 'DER', '-out', der],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, r.stderr);
  // 与 CI secret 同口径：`base64 < profile.mobileprovision`（单行）
  const b64 = spawnSync('openssl', ['base64', '-A', '-in', der], { encoding: 'utf8' });
  assert.equal(b64.status, 0, b64.stderr);
  return b64.stdout.trim();
}

function run(dir, env) {
  return spawnSync('bash', [SCRIPT], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function setup(dir) {
  const key = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=e2e'], { encoding: 'utf8' });
  assert.equal(key.status, 0, key.stderr);
}

function appLock(dir, bundle) {
  writeFileSync(
    join(dir, 'app.lock.json'),
    JSON.stringify({ template: { version: 'main', sha: '' }, bundle_id: { ios: bundle } }),
  );
}

test('描述文件与包名一致：通过', { skip: !hasCms && '本机 openssl 没有 cms' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ios-profile-secrets-'));
  try {
    setup(dir);
    appLock(dir, PROFILE_APP);
    const app = signProfile(dir, 'app', profilePlist({ name: 'ios app', appId: `${TEAM}.${PROFILE_APP}`, groups: [`group.${PROFILE_APP}`] }));
    const ext = signProfile(dir, 'ext', profilePlist({ name: 'ios ext', appId: `${TEAM}.${PROFILE_APP}.network-extension`, groups: [`group.${PROFILE_APP}`] }));
    const r = run(dir, {
      APPLE_IOS_PROFILE_APP_BASE64: app,
      APPLE_IOS_PROFILE_EXT_BASE64: ext,
      APPLE_TEAM_ID: TEAM,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /一致/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('包名与描述文件不一致：验证阶段报错，并给出「以描述文件为准」的建议包名', { skip: !hasCms && '本机 openssl 没有 cms' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ios-profile-secrets-'));
  try {
    setup(dir);
    // 本次真实故障：包名是 win.cleverpanel.bolinwu，描述文件是 com.wubolin.clevervpn.test
    appLock(dir, 'win.cleverpanel.bolinwu');
    const app = signProfile(dir, 'app', profilePlist({ name: 'ios app', appId: `${TEAM}.${PROFILE_APP}`, groups: [`group.${PROFILE_APP}`] }));
    const ext = signProfile(dir, 'ext', profilePlist({ name: 'ios ext', appId: `${TEAM}.${PROFILE_APP}.network-extension`, groups: [`group.${PROFILE_APP}`] }));
    const r = run(dir, {
      APPLE_IOS_PROFILE_APP_BASE64: app,
      APPLE_IOS_PROFILE_EXT_BASE64: ext,
      APPLE_TEAM_ID: TEAM,
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /描述文件与包名不一致/);
    assert.match(r.stderr, /描述文件是签名真相/);
    assert.match(r.stderr, new RegExp(`把包名改成描述文件里的 ${PROFILE_APP.replace(/\./g, '\\.')}`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('不是有效的描述文件：说清是 CMS 解码失败', { skip: !hasCms && '本机 openssl 没有 cms' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ios-profile-secrets-'));
  try {
    appLock(dir, PROFILE_APP);
    const r = run(dir, {
      APPLE_IOS_PROFILE_APP_BASE64: Buffer.from('not a profile').toString('base64'),
      APPLE_IOS_PROFILE_EXT_BASE64: Buffer.from('not a profile').toString('base64'),
      APPLE_TEAM_ID: TEAM,
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /不是有效的 \.mobileprovision/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
