import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * 模板默认链接：必须是平台公开页，且不能是空。
 * 这些值让设置/账户/欢迎/登录的入口在「新建草稿」后立即可见；
 * 发布构建会再警告一次「仍是模板默认」，租户必须换成自己的。
 */
const settings = JSON.parse(readFileSync(new URL('../app/settings.json', import.meta.url), 'utf8'));

test('模板默认链接：条款/隐私/支持/官网都有平台公开页', () => {
  assert.deepEqual(settings.links, {
    terms: 'https://www.clever-vpn.org/terms',
    privacy: 'https://www.clever-vpn.org/privacy',
    support: 'https://www.clever-vpn.org/contact',
    website: 'https://www.clever-vpn.org',
  });
});
