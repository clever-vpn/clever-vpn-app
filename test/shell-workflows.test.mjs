import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 发布矩阵的一致性：每加一个平台，必须同时有
 *   ① `shells/<dir>/ci/build.*`（产物入口）
 *   ② `.github/workflows/_shell-<dir>.yml`（可复用工作流）
 *   ③ `app-release.yml` 里的 `platform` 选项、`want_<platform>`、产物后缀与 `expect`
 *
 * 少了任何一项的表现是"选项在、跑起来什么都没出"——静默失败最难查，所以用测试钉住。
 */
const REPO = fileURLToPath(new URL('..', import.meta.url));
const release = readFileSync(join(REPO, '.github/workflows/app-release.yml'), 'utf8');

const PLATFORMS = [
  { platform: 'android', dir: 'android', entry: 'shells/android/ci/build.sh', suffix: 'apk' },
  { platform: 'apple', dir: 'macos', entry: 'shells/apple/ci/build.sh', suffix: 'dmg' },
  { platform: 'windows', dir: 'windows', entry: 'shells/windows/ci/build.ps1', suffix: 'msi' },
  { platform: 'ios', dir: 'ios', entry: 'shells/apple/ci/build.sh', suffix: 'ipa' },
];

for (const p of PLATFORMS) {
  test(`${p.platform}：壳入口 + 工作流 + 发布矩阵齐全`, () => {
    assert.ok(existsSync(join(REPO, p.entry)), `缺 ${p.entry}`);
    assert.ok(
      existsSync(join(REPO, `.github/workflows/_shell-${p.dir}.yml`)),
      `缺 _shell-${p.dir}.yml`,
    );
    assert.match(release, new RegExp(`^\\s+- ${p.platform}$`, 'm'), `platform 选项缺 ${p.platform}`);
    assert.ok(release.includes(`want_${p.platform}`), `缺 want_${p.platform}`);
    assert.ok(release.includes(`-name '*.${p.suffix}'`), `release 不收集 .${p.suffix}`);
    if (p.platform === 'apple') {
      // direct 和 store 共用 apple platform，但产物/expect 分开
      assert.ok(release.includes('want_apple_direct'), '缺 want_apple_direct');
      assert.ok(release.includes('want_apple_store'), '缺 want_apple_store');
      assert.ok(release.includes("-name '*.pkg'"), 'release 不收集 .pkg');
      assert.ok(release.includes('expect "$WANT_APPLE_DIRECT"'), 'release 缺 expect apple direct');
      assert.ok(release.includes('expect "$WANT_APPLE_STORE"'), 'release 缺 expect apple store');
    } else {
      assert.ok(
        release.includes(`expect "$WANT_${p.platform.toUpperCase()}"`),
        `release 缺 expect ${p.platform}`,
      );
    }
  });
}

test('iOS 只在签名材料齐了才进 all（不把别人的发布变红）', () => {
  assert.match(release, /IOS_SECRETS_OK/, '缺签名材料探测');
  assert.match(release, /want_ios/, '缺 want_ios');
  assert.ok(release.includes('APPLE_IOS_PROFILE_APP_BASE64'), '缺 iOS 扩展 profile 检查');
});


test('macOS 直发与 App Store 两种模式都在', () => {
  assert.ok(existsSync(join(REPO, 'shells/apple/ci/build-macos-store.sh')), '缺 macos-store 脚本');
  const build = readFileSync(join(REPO, 'shells/apple/ci/build.sh'), 'utf8');
  assert.ok(build.includes('macos-store'), 'build.sh 没分发 macos-store');
  const wf = readFileSync(join(REPO, '.github/workflows/_shell-macos.yml'), 'utf8');
  assert.match(wf, /mode/, '_shell-macos.yml 缺 mode 输入');
  assert.ok(wf.includes('APPLE_MAS_PROFILE_APP_BASE64'), '缺 MAS app profile secret');
  assert.ok(wf.includes('APPLE_MAS_PROFILE_EXT_BASE64'), '缺 MAS 扩展 profile secret');
});

test('project.yml 的占位符都能被 project.sh 替换', () => {
  const proj = readFileSync(join(REPO, 'shells/apple/project.yml'), 'utf8');
  const sh = readFileSync(join(REPO, 'shells/apple/ci/project.sh'), 'utf8');
  const keys = [...new Set(proj.match(/__[A-Z0-9_]+__/g) ?? [])];
  assert.ok(keys.length > 0, 'project.yml 没有占位符？');
  for (const key of keys) {
    assert.ok(sh.includes(`"${key}"`), `project.sh 缺 ${key}`);
  }
});

test('Android：split APK + Play 上传可选（未配置也能手工上传 AAB）', () => {
  const gradle = readFileSync(join(REPO, 'shells/android/app/build.gradle.kts'), 'utf8');
  assert.ok(gradle.includes('arm64-v8a') && gradle.includes('armeabi-v7a'), 'gradle 没拆 ABI');
  const build = readFileSync(join(REPO, 'shells/android/ci/build.sh'), 'utf8');
  assert.ok(build.includes('clever-vpn-app-android-$RELEASE_TAG-$abi.apk'), 'APK 命名没带 ABI');
  assert.ok(build.includes('.aab'), '没产出 AAB');
  const wf = readFileSync(join(REPO, '.github/workflows/_shell-android.yml'), 'utf8');
  assert.ok(wf.includes('upload-google-play'), '缺可选上传步骤');
  assert.ok(wf.includes('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64'), '缺 Play service account 开关');
  assert.ok(wf.includes('手工上传'), '缺手工上传提示');
});

test('Windows：三 arch MSI + Setup.exe', () => {
  const ps = readFileSync(join(REPO, 'shells/windows/ci/build.ps1'), 'utf8');
  assert.ok(ps.includes("'ARM64'") && ps.includes('win-arm64'), '缺 ARM64');
  assert.ok(ps.includes('SetupInstaller.wixproj'), '缺 Setup 构建');
  assert.ok(existsSync(join(REPO, 'shells/windows/setup/Bundle.wxs')), '缺 Bundle.wxs');
  const bundle = readFileSync(join(REPO, 'shells/windows/setup/Bundle.wxs'), 'utf8');
  assert.equal((bundle.match(/<MsiPackage/g) ?? []).length, 3, 'Setup 必须链 3 个 MSI');
  assert.ok(bundle.includes('LicenseUrl'), 'Setup 必须有 LicenseUrl（WiX 校验要求）');
  const wf = readFileSync(join(REPO, '.github/workflows/_shell-windows.yml'), 'utf8');
  assert.ok(wf.includes('WINDOWS_DOWNLOAD_BASE_URL'), '缺下载地址变量');
});

test('Windows MSIX：清单模板 + 资产脚本 + 可选的 Store 身份', () => {
  assert.ok(existsSync(join(REPO, 'shells/windows/src/CleverVpn.App/Package.appxmanifest.template')));
  assert.ok(existsSync(join(REPO, 'shells/windows/ci/make-msix-assets.ps1')));
  const tpl = readFileSync(join(REPO, 'shells/windows/src/CleverVpn.App/Package.appxmanifest.template'), 'utf8');
  assert.ok(tpl.includes('runFullTrust') && tpl.includes('$targetnametoken$'));
  const ps = readFileSync(join(REPO, 'shells/windows/ci/build.ps1'), 'utf8');
  assert.ok(ps.includes('msixbundle'), '缺 msixbundle');
  assert.ok(ps.includes('WindowsPackageType=MSIX'));
  const wf = readFileSync(join(REPO, '.github/workflows/_shell-windows.yml'), 'utf8');
  assert.ok(wf.includes('WINDOWS_STORE_IDENTITY_NAME'), '缺 Store identity 变量');
});


test('app-release Apple 支持 direct/store 渠道', () => {
  assert.match(release, /^\s+channel:$/m, '缺 channel 输入');
  assert.match(release, /want_apple_direct/, '缺 want_apple_direct');
  assert.match(release, /want_apple_store/, '缺 want_apple_store');
  assert.match(release, /testflight: true/, 'store 没有启用 TestFlight');
  assert.doesNotMatch(release, /testflight\.yml/, '不应再依赖独立 testflight workflow');
});
