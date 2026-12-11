import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

/**
 * shells/apple/ci/check-ios-profile.py 的判决逻辑。
 *
 * 为什么要有它：包名（app.lock.json → bundle_id.ios）和 iOS profile 是两份独立配置。
 * 包名一换，App Group 跟着变成 group.<新包名>，Xcode 在 archive 阶段连报三行英文，
 * 看着像"偶发失败"。这个 checker 在 archive 前把 profile 与包名对一遍。
 *
 * 这里用合成的解码后 plist（`security cms -D -i` 的产物格式）跑真实脚本；不需要 macOS。
 */

const PYTHON = 'python3';
const SCRIPT = fileURLToPath(new URL('../shells/apple/ci/check-ios-profile.py', import.meta.url));
const BUNDLE = 'win.cleverpanel.bolinwu';
const TEAM = 'MK7X98FMYX';

const hasPython = (() => {
  const probe = spawnSync(PYTHON, ['-c', 'import plistlib'], { encoding: 'utf8' });
  return probe.status === 0;
})();

function plist({ name, appId, groups = [], team = TEAM }) {
  const groupXml = groups.map((g) => `<string>${g}</string>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Name</key><string>${name}</string>
<key>TeamIdentifier</key><array><string>${team}</string></array>
<key>Entitlements</key><dict>
<key>application-identifier</key><string>${appId}</string>
<key>com.apple.security.application-groups</key><array>${groupXml}</array>
</dict>
</dict></plist>`;
}

function runCheck(files, bundle = BUNDLE, team = TEAM) {
  const dir = mkdtempSync(join(tmpdir(), 'ios-profile-check-'));
  try {
    const app = join(dir, 'app.plist');
    const ext = join(dir, 'ext.plist');
    writeFileSync(app, files.app);
    writeFileSync(ext, files.ext);
    return spawnSync(
      PYTHON,
      [SCRIPT, '--app-profile', app, '--ext-profile', ext, '--bundle-id', bundle, '--team-id', team],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function goodProfiles(bundle = BUNDLE) {
  return {
    app: plist({ name: 'app test', appId: `${TEAM}.${bundle}`, groups: [`group.${bundle}`] }),
    ext: plist({
      name: 'ext test',
      appId: `${TEAM}.${bundle}.network-extension`,
      groups: [`group.${bundle}`],
    }),
  };
}

test('profile 与包名一致：通过', { skip: !hasPython && '没有 python3' }, () => {
  const r = runCheck(goodProfiles());
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /一致/);
  assert.match(r.stdout, /win\.cleverpanel\.bolinwu/);
});

test('主 App profile 是旧包名：拦下并给出两条修法', { skip: !hasPython && '没有 python3' }, () => {
  const files = goodProfiles();
  files.app = plist({
    name: 'clever-vpn-app ios wubolin test',
    appId: `MK7X98FMYX.com.wubolin.clevervpn.test`,
    groups: ['group.com.wubolin.clevervpn.test'],
  });
  const r = runCheck(files);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /不一致/);
  assert.match(r.stderr, /com\.wubolin\.clevervpn\.test/);
  assert.match(r.stderr, new RegExp(`期望 MK7X98FMYX\\.${BUNDLE.replace(/\./g, '\\.')}`));
  assert.match(r.stderr, /描述文件是签名真相/);
  assert.match(r.stderr, /把包名改成描述文件里的 com\.wubolin\.clevervpn\.test/);
  assert.match(r.stderr, /或者上传一份与当前包名匹配的描述文件/);
});

test('profile 缺 App Group：拦下', { skip: !hasPython && '没有 python3' }, () => {
  const files = goodProfiles();
  files.app = plist({ name: 'app test', appId: `${TEAM}.${BUNDLE}` });
  const r = runCheck(files);
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`不含 App Group group\\.${BUNDLE.replace(/\./g, '\\.')}`));
});

test('扩展 profile 包名不对：拦下', { skip: !hasPython && '没有 python3' }, () => {
  const files = goodProfiles();
  files.ext = plist({
    name: 'ext test',
    appId: `${TEAM}.${BUNDLE}`,
    groups: [`group.${BUNDLE}`],
  });
  const r = runCheck(files);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /network-extension/);
});

test('通配 profile：说明需要精确 App ID', { skip: !hasPython && '没有 python3' }, () => {
  const files = goodProfiles();
  files.app = plist({ name: 'wildcard', appId: `${TEAM}.*`, groups: [`group.${BUNDLE}`] });
  const r = runCheck(files);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /通配/);
});

test('Team ID 不一致：拦下', { skip: !hasPython && '没有 python3' }, () => {
  const files = goodProfiles();
  files.ext = plist({
    name: 'ext test',
    appId: `${TEAM}.${BUNDLE}.network-extension`,
    groups: [`group.${BUNDLE}`],
    team: 'OTHERTEAM01',
  });
  const r = runCheck(files);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /TeamIdentifier = \['OTHERTEAM01'\]/);
});
