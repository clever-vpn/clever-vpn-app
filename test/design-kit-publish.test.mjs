import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const workflow = readFileSync(new URL('../.github/workflows/template-release.yml', import.meta.url), 'utf8');

test('template-release 用 Bitwarden SM 取 R2 token，R2 token 不进 GitHub Secrets', () => {
  assert.match(workflow, /bitwarden\/sm-action@v3\.0\.0/);
  assert.match(workflow, /access_token: \$\{\{ secrets\.BW_SM_ACCESS_TOKEN \}\}/);
  assert.match(workflow, /vars\.BW_SECRET_ID_DESIGN_KIT_R2_API_TOKEN/);
  assert.match(workflow, /vars\.CLOUDFLARE_ACCOUNT_ID/);
  assert.match(workflow, /vars\.DESIGN_KIT_R2_BUCKET/);
  assert.match(workflow, /vars\.DESIGN_KIT_PUBLIC_BASE_URL/);
  assert.doesNotMatch(workflow, /secrets\.BW_SECRET_ID_DESIGN_KIT_R2_API_TOKEN/);
  assert.doesNotMatch(workflow, /secrets\.(?:CLOUDFLARE_API_TOKEN|DESIGN_KIT_R2_API_TOKEN|R2_ACCESS_KEY_ID|R2_SECRET_ACCESS_KEY)/);
  assert.doesNotMatch(workflow, /DESIGN_KIT_R2_API_TOKEN\s*:/);
});

test('design-kit 随 template-v* 发布，先发布再建 Release，并只跑上游', () => {
  assert.match(workflow, /design-kit:[\s\S]*?needs: tag/);
  assert.match(workflow, /release:[\s\S]*?needs: \[tag, design-kit\]/);
  assert.match(workflow, /DESIGN_KIT_PLATFORM_REF: \$\{\{ needs\.tag\.outputs\.tag \}\}/);
  assert.match(workflow, /DESIGN_KIT_PLATFORM_SHA: \$\{\{ needs\.tag\.outputs\.sha \}\}/);
  assert.match(workflow, /node scripts\/publish-design-kit\.mjs/);
  assert.match(workflow, /github\.repository == 'clever-vpn\/clever-vpn-app'/);
});

test('设计 kit 不发布内部 probe/demo 或 mock-data', () => {
  assert.doesNotMatch(workflow, /fixture-probe\.html.*r2|r2 .*fixture-probe\.html/);
  assert.doesNotMatch(workflow, /mock-data\.json/);
});


test('publish-design-kit 有可测试的 dry-run 入口，不访问 R2', () => {
  const manifest = JSON.parse(readFileSync(new URL('../design-kit/manifest.json', import.meta.url), 'utf8'));
  const result = spawnSync(process.execPath, ['scripts/publish-design-kit.mjs', '--dry-run'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: {
      ...process.env,
      DESIGN_KIT_PLATFORM_REF: manifest.platformRef,
      DESIGN_KIT_PLATFORM_SHA: manifest.platformSha || '',
      DESIGN_KIT_PUBLIC_BASE_URL: 'https://design-kit.example.test',
      DESIGN_KIT_R2_BUCKET: 'design-kit-test',
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /dry-run: /);
  assert.match(result.stdout, /manifest\.json/);
  assert.match(result.stdout, /index\.json/);
});
