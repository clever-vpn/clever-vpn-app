import { test, expect } from '@playwright/test';
import { FROZEN_BANNED, MOCK_SHELL_CONFIG, openPage, createScenario, mockCrm, useBrand, BRAND, BRAND_ALT } from './harness.mjs';

/**
 * web/ 的行为门禁：假壳 + 假 CRM + 真 Chromium。
 *
 * 覆盖：11 页加载、登录 → 订阅 → 购买（stub 收银台）→ 兑换、连接四态、
 *      线路切换确认、设置/分流/地区、主题与四档视口截图、品牌替换、离线启动。
 * 不覆盖：真隧道、真机 WebView 差异（属于真机验收）。
 */

const PAGES = [
  { id: 'welcome', path: '/welcome.html', auth: false, scenario: { session: 'anon' }, ready: '.welcome-brand' },
  { id: 'login', path: '/login.html', auth: false, scenario: { session: 'anon' }, ready: '#step1' },
  { id: 'index', path: '/index.html', ready: '#recent .row' },
  { id: 'lines', path: '/lines.html', ready: '#list .row' },
  { id: 'plans', path: '/plans.html', ready: '[data-plan]' },
  { id: 'account', path: '/account.html', ready: '#email' },
  { id: 'settings', path: '/settings.html', ready: '#protocols [data-p]' },
  { id: 'split', path: '/split.html', ready: '#swIp' },
  { id: 'region', path: '/region.html', ready: '#list .row' },
  { id: 'redeem', path: '/redeem.html', ready: '#gifts' },
  { id: 'logs', path: '/logs.html', ready: '#clear' },
];

const VIEWPORTS = [
  // 手机竖屏锁定（Android screenOrientation / iOS 只声明 Portrait），所以没有横屏档。
  { name: '360x640', width: 360, height: 640 },
  // 桌面窗口可以拉伸到这个宽度（窗口不是手机），820 断点仍要正确。
  { name: '820x1180', width: 820, height: 1180 },
  { name: '393x852', width: 393, height: 852, keyOnly: true },
  // 高屏手机：手机是整屏，竖向空间更多，不能出现"下半屏空着"。
  { name: '430x932', width: 430, height: 932, keyOnly: true },
];
const KEY_PAGES = new Set(['welcome', 'login', 'index', 'plans', 'settings', 'redeem']);

/**
 * 「填满视口」的硬约束（手机是整屏、桌面是可拉伸窗口，两种都不能留白）：
 *   · 文档至少覆盖一屏（租户删掉 html/body 高度会被抓）；
 *   · body 背景不透明（否则下半屏是白板）；
 *   · 有底部栏的页面，底栏贴住视口底边；
 *   · 认证页（welcome / login）根元素撑满整屏。
 */
async function expectFillsViewport(page, where) {
  const m = await page.evaluate(() => {
    const de = document.documentElement;
    const tabs = document.querySelector('.tabs');
    const auth = document.querySelector('.welcome, .login-page');
    return {
      scrollH: de.scrollHeight,
      innerH: window.innerHeight,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      tabsBottom: tabs ? tabs.getBoundingClientRect().bottom : null,
      authH: auth ? auth.getBoundingClientRect().height : null,
    };
  });
  expect(m.scrollH, `${where}：页面没有覆盖视口`).toBeGreaterThanOrEqual(m.innerH - 1);
  expect(/^rgba\([^)]*,\s*0(\.\d+)?\)$/.test(m.bodyBg), `${where}：body 背景是透明的（下半屏会是白板）`).toBe(false);
  if (m.tabsBottom !== null) {
    expect(Math.abs(m.tabsBottom - m.innerH), `${where}：底栏没有贴住视口底部`).toBeLessThanOrEqual(1);
  }
  if (m.authH !== null) {
    expect(m.authH, `${where}：认证页没有撑满整屏`).toBeGreaterThanOrEqual(m.innerH - 1);
  }
}

for (const p of PAGES) {
  test(`${p.id}：加载无 console error / 无横向溢出 / 有 studio 锚点`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const errors = await openPage(page, p.path, {
      auth: p.auth !== false,
      scenario: createScenario(p.scenario || {}),
    });
    await expect(page.locator(p.ready).first()).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${p.id} 出现横向滚动`).toBeLessThanOrEqual(1);
    await expectFillsViewport(page, `${p.id} @ 360x640`);
    expect(await page.locator('[data-studio-id]').count()).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test(`${p.id}：四档视口 × 深浅主题截图`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const errors = await openPage(page, p.path, {
      auth: p.auth !== false,
      scenario: createScenario(p.scenario || {}),
    });
    await expect(page.locator(p.ready).first()).toBeVisible();

    for (const vp of VIEWPORTS) {
      if (vp.keyOnly && !KEY_PAGES.has(p.id)) continue;
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${p.id} 在 ${vp.name} 出现横向滚动`).toBeLessThanOrEqual(1);
      await expectFillsViewport(page, `${p.id} @ ${vp.name}`);
      for (const scheme of ['light', 'dark']) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(350);   // 等 0.25s 的颜色过渡走完，别把中间帧归档
        await page.screenshot({
          path: testInfo.outputPath(`${p.id}-${vp.name}-${scheme}.png`),
          fullPage: true,
        });
      }
    }
    expect(errors).toEqual([]);
  });
}

/**
 * 顶部安全区（iOS 满屏 WebView 的状态栏/刘海，iPhone 13 = 47pt）：
 *   Chromium 的 env() 恒为 0，所以用 --safe-top 模拟，断言「顶栏背景仍从屏幕顶开始，
 *   但里面的控件整体落在安全区之下」——控件落进那 47pt 就会压住时间/电池且点不动。
 *
 *   这一条是**系统层**契约（`sdk/design/system.css`，构建时追加到 app.css 末尾）：
 *   租户的 app.css 可以是旧模板/自己写的，只要系统层注入了 --safe-top，
 *   顶栏就会被压回 44pt + 安全区。这里测的是合成后的 CSS（test/serve.mjs 与构建同口径）。
 */
const TOPBAR_PAGES = PAGES.filter((p) => p.id !== 'welcome' && p.id !== 'login');

for (const p of TOPBAR_PAGES) {
  test(`${p.id}：顶部安全区不压状态栏`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }); // iPhone 13
    await openPage(page, p.path, {
      auth: p.auth !== false,
      scenario: createScenario(p.scenario || {}),
    });
    await expect(page.locator(p.ready).first()).toBeVisible();

    const css = await page.evaluate(() => fetch('app.css').then((r) => r.text()));
    expect(css, `${p.id}：合成后的 app.css 缺少系统层 --safe-top（sdk/design/system.css 没注入？）`).toMatch(
      /--safe-top:\s*env\(safe-area-inset-top/,
    );

    // 没有安全区时（桌面 / Android）必须还是 44pt，别把 44+安全区写成总高就忘了默认值
    const base = await page.evaluate(() => document.querySelector('.topbar').getBoundingClientRect().height);
    expect(base, `${p.id}：没有安全区时顶栏应保持 44pt`).toBeCloseTo(44, 0);

    const m = await page.evaluate(() => {
      document.documentElement.style.setProperty('--safe-top', '47px');
      const bar = document.querySelector('.topbar');
      const rects = [...bar.querySelectorAll('a, button'), bar.querySelector('h1')]
        .filter((el) => el.getClientRects().length > 0) // 隐藏的动作位（hidden）不占位
        .map((el) => el.getBoundingClientRect());
      const barRect = bar.getBoundingClientRect();
      return {
        barTop: barRect.top,
        barH: barRect.height,
        tops: rects.map((r) => r.top),
        bottoms: rects.map((r) => r.bottom),
      };
    });
    expect(m.barTop, `${p.id}：顶栏背景没有从屏幕顶开始`).toBe(0);
    expect(m.barH, `${p.id}：顶栏总高应为 44pt 内容 + 47pt 安全区`).toBeCloseTo(91, 0);
    for (const top of m.tops) {
      expect(top, `${p.id}：控件/标题进了状态栏安全区`).toBeGreaterThanOrEqual(46.5);
    }
    for (const bottom of m.bottoms) {
      expect(bottom, `${p.id}：控件/标题超出了顶栏`).toBeLessThanOrEqual(91.5);
    }
  });
}

test('顶部安全区：租户的 .topbar 覆盖被系统层压住', async ({ page }) => {
  // 旧模板的 app.css 就是 `.topbar { height: 44px; padding-top: 0 }`。
  // 系统层选择器 `body .topbar` 优先级更高 ⇒ studio 改不坏这一条。
  await page.setViewportSize({ width: 390, height: 844 });
  await openPage(page, '/index.html', { scenario: createScenario() });
  await expect(page.locator('#recent .row').first()).toBeVisible();

  const m = await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = '.topbar { height: 44px; padding-top: 0; }';
    document.head.appendChild(style);
    document.documentElement.style.setProperty('--safe-top', '47px');
    const bar = document.querySelector('.topbar').getBoundingClientRect();
    const button = document.querySelector('.topbar a[aria-label="设置"]').getBoundingClientRect();
    return { barH: bar.height, buttonTop: button.top };
  });
  expect(m.barH, '系统层应把顶栏压回 44pt + 安全区').toBeCloseTo(91, 0);
  expect(m.buttonTop, '按钮不能被租户的 .topbar 覆盖顶进状态栏').toBeGreaterThanOrEqual(46.5);
});

// ── 登录 → 订阅 ─────────────────────────────────────────────

test('登录：发码 → 验证码 → 主界面（会话落 localStorage）', async ({ page }) => {
  const errors = await openPage(page, '/login.html', { auth: false, scenario: createScenario({ session: 'none' }) });
  await expect(page.locator('#trialNote')).toHaveText('注册即送 7 天');

  await page.fill('#email', 'user@example.test');
  await page.click('#btnSend');
  await expect(page.locator('#step2')).toBeVisible();
  await expect(page.locator('#sentEmail')).toHaveText('user@example.test');

  await page.fill('#code', '123456');
  await page.click('#btnVerify');
  await page.waitForURL('**/index.html');
  expect(await page.evaluate(() => localStorage.getItem('app.session'))).toBe('sess_test');
  expect(errors).toEqual([]);
});

test('登录：错误码整句来自服务端信封', async ({ page }) => {
  await openPage(page, '/login.html', { auth: false, scenario: createScenario({ session: 'none' }) });
  await page.route('**/api/app/v1/auth/send-code', (route) =>
    route.fulfill({
      status: 429,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: { code: 'too_many_requests', message: '操作太频繁，请 1 分钟后再试' } }),
    }),
  );
  await page.fill('#email', 'user@example.test');
  await page.click('#btnSend');
  await expect(page.locator('#err')).toHaveText('操作太频繁，请 1 分钟后再试');
});

// ── 连接状态机 ──────────────────────────────────────────────

test('连接：激活 → 连接 → 已连接 → 断开；激活码不进 DOM', async ({ page }) => {
  const errors = await openPage(page, '/index.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#pwr')).toHaveAttribute('data-s', 'disconnected');

  await expect(page.locator('#sync')).toHaveCount(0);
  await expect(page.locator('#subbar')).toHaveCount(0);
  await page.click('#pwr');
  await expect(page.locator('body')).not.toContainText('已订阅');
  await expect(page.locator('#label')).toHaveText('已连接');
  await expect(page.locator('#time')).toBeVisible();
  await expect(page.locator('#stats')).toBeVisible();
  await expect(page.locator('#pwr')).toHaveAttribute('aria-pressed', 'true');

  const calls = await page.evaluate(() => window.__calls());
  expect(calls.map((c) => c.method)).toEqual(expect.arrayContaining(['activate', 'connect', 'on', 'state']));
  expect(calls.find((c) => c.method === 'activate').key).toBe('ACT-KEY-MUST-NOT-RENDER');
  expect(await page.content()).not.toContain('ACT-KEY-MUST-NOT-RENDER');

  await page.click('#pwr');
  await expect(page.locator('#label')).toHaveText('未连接');
  expect(await page.evaluate(() => window.__callsByMethod())).toContain('disconnect');
  expect(errors).toEqual([]);
});

for (const [code, title] of [
  ['EXPIRED', '订阅已到期'],
  ['FROZEN', '账号暂时不可用'],
  ['DEVICE_LIMIT', '设备数已达上限'],
  ['NETWORK', '网络不可达'],
  ['INTERNAL', '连接失败'],
]) {
  test(`错误码 ${code}：有文案与出口`, async ({ page }) => {
    await openPage(page, '/index.html', { scenario: createScenario({ session: 'active' }) });
    await page.evaluate((c) => window.__setShell({ status: 'error', error: { code: c, message: 'x' } }), code);
    const notice = page.locator('#notice');
    await expect(notice).toContainText(title);
    await expect(notice.locator('.act')).toBeVisible();
    if (code === 'FROZEN') expect(await notice.innerText()).not.toMatch(FROZEN_BANNED);
    if (code === 'EXPIRED') await expect(notice.locator('a.act')).toHaveAttribute('href', 'plans.html');
  });
}

test('离线启动：已登录 + CRM 不可达时页面照常开，已激活的隧道能连上', async ({ page }) => {
  const errors = await openPage(page, '/index.html', { scenario: createScenario({ session: 'active' }), offline: true });
  await page.evaluate(() => window.__activate());
  await page.click('#pwr');
  await expect(page.locator('#label')).toHaveText('已连接');
  expect(errors.filter((e) => !e.includes('net::ERR_FAILED'))).toEqual([]);
});

test('登录门禁：无 token 访问主界面 → 欢迎页（即使隧道已激活）', async ({ page }) => {
  await openPage(page, '/index.html', {
    auth: false,
    shell: { ...MOCK_SHELL_CONFIG, activated: true },
    scenario: createScenario({ session: 'active' }),
  });
  await expect(page).toHaveURL(/welcome\.html/);
});

test('会话丢失：已登录但 /subscription 401 → 清 token + deactivate', async ({ page }) => {
  await openPage(page, '/index.html', {
    scenario: createScenario({ session: 'active' }),
    shell: { ...MOCK_SHELL_CONFIG, activated: true, activationKey: 'ACT-KEY-MUST-NOT-RENDER' },
  });
  await page.route('**/api/app/v1/subscription', (route) =>
    route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unauthorized', message: '登录已失效' } }) }),
  );
  await page.evaluate(() => window.Api.subscription().catch(() => null));
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('app.activated') || 'false') === false);
  const methods = await page.evaluate(() => window.__callsByMethod());
  expect(methods).toContain('deactivate');
  expect(await page.evaluate(() => window.Api.hasToken())).toBe(false);
});

test('无订阅点连接 → 不 connect，显示订阅提示', async ({ page }) => {
  await openPage(page, '/index.html', { scenario: createScenario({ session: 'none' }) });
  await page.click('#pwr');
  await expect(page.locator('#notice')).toContainText('未订阅');
  expect(page.url()).toContain('index.html');
  const methods = await page.evaluate(() => window.__callsByMethod());
  expect(methods).not.toContain('connect');
  expect(methods).not.toContain('deactivate');
});

test('当前激活码与订阅 code 相同：连接前不调用 activate', async ({ page }) => {
  await openPage(page, '/index.html', {
    scenario: createScenario({ session: 'active' }),
    shell: { ...MOCK_SHELL_CONFIG, activated: true, activationKey: 'ACT-KEY-MUST-NOT-RENDER' },
  });
  await page.click('#pwr');
  await expect(page.locator('#label')).toHaveText('已连接');
  const methods = await page.evaluate(() => window.__callsByMethod());
  expect(methods).toContain('connect');
  expect(methods).not.toContain('activate');
});

test('订阅 code 变化：当前激活码不同时才调用 activate', async ({ page }) => {
  await openPage(page, '/index.html', {
    scenario: createScenario({ session: 'active' }),
    shell: { ...MOCK_SHELL_CONFIG, activated: true, activationKey: 'OLD-KEY' },
  });
  await page.click('#pwr');
  await expect(page.locator('#label')).toHaveText('已连接');
  const calls = await page.evaluate(() => window.__calls());
  const activate = calls.find((c) => c.method === 'activate');
  expect(activate && activate.key).toBe('ACT-KEY-MUST-NOT-RENDER');
});

test('离线且有缓存 active：保持激活，壳可连接', async ({ page }) => {
  await openPage(page, '/index.html', {
    scenario: createScenario({ session: 'active' }),
    shell: { ...MOCK_SHELL_CONFIG, activated: true },
  });
  await page.click('#pwr');
  await expect(page.locator('#label')).toHaveText('已连接');
  await page.click('#pwr');
  await expect(page.locator('#label')).toHaveText('未连接');
  await page.route('**/api/app/v1/**', (route) => route.abort());
  await page.click('#pwr');
  await expect(page.locator('#label')).toHaveText('已连接');
});

test('离线且有缓存 expired：不 connect、不 deactivate，仍提示订阅不可用', async ({ page }) => {
  await openPage(page, '/index.html', {
    scenario: createScenario({ session: 'expired' }),
    shell: { ...MOCK_SHELL_CONFIG, activated: true },
  });
  await page.click('#pwr');
  await expect(page.locator('#notice')).toContainText('订阅已到期');
  await page.route('**/api/app/v1/**', (route) => route.abort());
  await page.click('#pwr');
  await expect(page.locator('#notice')).toContainText('订阅已到期');
  const methods = await page.evaluate(() => window.__callsByMethod());
  expect(methods).not.toContain('connect');
  expect(methods).not.toContain('deactivate');
  expect(await page.evaluate(() => window.bridge.state().then((s) => s.activated))).toBe(true);
});

test('离线且没有订阅缓存、壳未激活：不能激活/连接', async ({ page }) => {
  await openPage(page, '/index.html', { scenario: createScenario({ session: 'active' }), offline: true });
  await page.click('#pwr');
  await expect(page.locator('#notice')).toContainText('无法获取订阅信息');
  const methods = await page.evaluate(() => window.__callsByMethod());
  expect(methods).not.toContain('connect');
});

test('开通中点连接 → 显示正在开通，不去套餐页', async ({ page }) => {
  await openPage(page, '/index.html', { scenario: createScenario({ session: 'provisioning' }) });
  await page.click('#pwr');
  await expect(page.locator('#notice')).toContainText('正在开通');
  expect(page.url()).toContain('index.html');
});

test('账户页：不展示日志；入口齐全；刷新按钮可用', async ({ page }) => {
  await openPage(page, '/account.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#email')).toHaveText('user@example.test');
  await expect(page.locator('#diag')).toHaveCount(0);
  await expect(page.locator('#recentLogs')).toHaveCount(0);
  await expect(page.locator('a[data-link="website"]')).toBeVisible();
  await expect(page.locator('a[data-link="support"]')).toBeVisible();
  expect(await page.content()).not.toContain('ACT-KEY-MUST-NOT-RENDER');
  await page.click('#refreshSub');
  await expect(page.locator('.toast').last()).toContainText('已刷新');
});

test('账户刷新：订阅非 active 不调用 activate', async ({ page }) => {
  await openPage(page, '/account.html', {
    scenario: createScenario({ session: 'expired' }),
    shell: { ...MOCK_SHELL_CONFIG, activated: true, activationKey: 'ACT-KEY-MUST-NOT-RENDER' },
  });
  await page.click('#refreshSub');
  await expect(page.locator('.toast').last()).toContainText('已刷新');
  const methods = await page.evaluate(() => window.__callsByMethod());
  expect(methods).not.toContain('activate');
  expect(await page.evaluate(() => window.bridge.state().then((s) => s.activated))).toBe(true);
});

test('连接页：未订阅只给未订阅提示，没有同步条/已订阅', async ({ page }) => {
  await openPage(page, '/account.html', { scenario: createScenario({ session: 'none' }) });
  await expect(page.locator('#cta')).toContainText('还没有订阅');

  await page.goto('/index.html');
  await expect(page.locator('#notice')).toContainText('未订阅');
  await expect(page.locator('#sync')).toHaveCount(0);
  await expect(page.locator('#subbar')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('已订阅');
});

test('登录后同步订阅并激活', async ({ page }) => {
  await openPage(page, '/login.html', { auth: false, scenario: createScenario({ session: 'active' }) });
  await page.fill('#email', 'user@example.test');
  await page.click('#btnSend');
  await page.fill('#code', '123456');
  await page.click('#btnVerify');
  await expect(page).toHaveURL(/index\.html/);
  // 登录页的调用记录随导航清空；壳的激活状态落在 localStorage（mock 与真壳同形）
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('app.activated') || 'false'))).toBe(true);
});

test('无壳：fail-closed 守卫，不伪造线路/连接', async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('app.session', 'sess_mock');
      localStorage.setItem('app.session.seeded', '1');
      localStorage.setItem('app.activated', 'true');
    } catch (e) {}
  });
  await mockCrm(page, createScenario({ session: 'active' }));
  await useBrand(page, BRAND);
  await page.goto('/index.html');
  expect(await page.evaluate(() => window.__SHELL_MISSING__)).toBe(true);
  await expect(page.locator('#shell-guard')).toBeVisible();
  await expect(page.locator('#shell-guard')).toContainText('缺少系统组件');
  const err = await page.evaluate(() => window.bridge.connect().then(() => null, (e) => e));
  expect(err && err.code).toBe('INTERNAL');
  await expect(page.locator('#label')).not.toHaveText('已连接');
});

test('CRM 传输：有壳时走 bridge.crmRequest', async ({ page }) => {
  await openPage(page, '/index.html', { scenario: createScenario({ session: 'active' }) });
  // 点连接前会刷新订阅；请求走 bridge.crmRequest。
  await page.click('#pwr');
  const methods = await page.evaluate(() => window.__callsByMethod());
  expect(methods).toContain('crmRequest');
});

// ── 线路 ────────────────────────────────────────────────────

test('线路：搜索 + 未连接随手切 + 已连接要确认', async ({ page }) => {
  await openPage(page, '/lines.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#list .row')).toHaveCount(6);

  await page.fill('#q', '日本');
  await expect(page.locator('#list .row')).toHaveCount(1);
  await page.fill('#q', '');

  await page.click('#list [data-pick="2"]');
  await expect(page.locator('#list [data-pick="2"]')).toHaveAttribute('aria-checked', 'true');

  await page.evaluate(() => window.__setShell({ status: 'connected', since: Date.now(), line: { id: 2, label: '日本 01' } }));
  await expect(page.locator('#dc')).toBeVisible();
  await page.click('#list [data-pick="3"]');
  await expect(page.locator('.sheet')).toBeVisible();
  await page.click('.sheet [data-act="ok"]');
  await expect(page.locator('#list [data-pick="3"]')).toHaveAttribute('aria-checked', 'true');
  const calls = await page.evaluate(() => window.__callsByMethod());
  expect(calls).toContain('disconnect');
  expect(calls).toContain('setLine');
});

// ── 套餐与购买 ──────────────────────────────────────────────

test('套餐：只渲染服务端字段，不可买的有整句原因', async ({ page }) => {
  await openPage(page, '/plans.html', { scenario: createScenario({ session: 'active' }) });
  const month = page.locator('[data-studio-id="plans.card.p_month"]');
  await expect(month).toContainText('¥12.00');
  await expect(month).toContainText('续订 8 折');
  await expect(month).not.toContainText('首单');
  await expect(month).toContainText('每月 100 GB · 1 台设备');
  await expect(month.locator('s')).toContainText('¥15.00');
  await expect(month.locator('button')).toHaveText('续订');

  const year = page.locator('[data-studio-id="plans.card.p_year"]');
  await expect(year.locator('button')).toHaveText('升级到年付');

  const blocked = page.locator('[data-studio-id="plans.card.p_blocked"]');
  await expect(blocked.locator('button')).toBeDisabled();
  await expect(blocked).toContainText('已有订阅只能续订或升级');
});

test('购买：选择支付方式 → 下单 → 打开收银台 → 轮询到已支付', async ({ page }) => {
  const sc = createScenario({ session: 'active', payPending: true });
  await openPage(page, '/plans.html', { scenario: sc });
  await page.click('[data-studio-id="plans.card.p_month"] button');

  await expect(page.locator('.sheet')).toBeVisible();
  await page.click('.sheet [data-act="alipay"]');
  await expect(page.locator('.sheet')).toContainText('应付 ¥12.00');
  await page.click('.sheet [data-act="ok"]');

  await expect(page.locator('#paybox')).toContainText('等待支付');
  const opened = await page.evaluate(() => window.__calls().filter((c) => c.method === 'open').pop());
  expect(opened.url).toBe('https://pay.acme.example/o/ord_new');
  expect(sc.lastOrder).toEqual({ order_code: 'ord_new', plan_id: 'p_month', method: 'alipay' });

  sc.paid = true;   // 用户在系统浏览器里付完款
  await expect(page.locator('#paybox')).toContainText('订阅已生效');
  await expect(page.locator('#paybox')).toContainText('去连接');

  // 支付轮询是 GET，但必须走原始 /orders/{code}，不能读展示缓存。
  const calls = await page.evaluate(() => window.__calls().filter((c) => c.method === 'crmRequest'));
  expect(calls.some((c) => c.req.path === '/quote')).toBe(true);
  expect(calls.some((c) => c.req.path === '/orders')).toBe(true);
  expect(calls.some((c) => c.req.path === '/orders/ord_new')).toBe(true);
});

test('商店：显示商店价而不是 Plan 价，购买走 IAP → 订阅生效', async ({ page }) => {
  const sc = createScenario({ session: 'active' });
  await openPage(page, '/plans.html', {
    scenario: sc,
    shell: { ...MOCK_SHELL_CONFIG, store: 'apple' },
  });
  const month = page.locator('[data-studio-id="plans.card.p_month"]');
  await expect(month).toContainText('$4.99');
  await expect(month).not.toContainText('¥12.00');
  await expect(month).not.toContainText('续订 8 折');
  await expect(month.locator('button')).toHaveText('在 App Store 购买');
  // 商店模式不能出现网页支付方式选择（更不能用 Plan 价/支付宝微信）
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('#cards')).not.toContainText('支付宝');
  await expect(page.locator('#cards')).not.toContainText('微信');
  const blocked = page.locator('[data-studio-id="plans.card.p_blocked"]');
  await expect(blocked.locator('button')).toBeDisabled();
  await expect(blocked).toContainText('当前商店未上架');

  await month.locator('button').click();
  await expect(page.locator('#paybox')).toContainText('订阅已生效');
  await expect(page.locator('#paybox')).toContainText('去连接');

  const calls = await page.evaluate(() => window.__calls());
  const paths = calls.filter((c) => c.method === 'crmRequest').map((c) => c.req.path);
  expect(paths).toContain('/orders/iap');
  expect(paths).not.toContain('/quote');
  expect(paths).not.toContain('/orders');
  expect(calls.some((c) => c.method === 'storePurchase')).toBe(true);
  expect(calls.some((c) => c.method === 'storeFinish')).toBe(true);
  expect(sc.lastOrder.method).toBe('apple');
});

test('商店：Google Play 的商店价与 CTA', async ({ page }) => {
  const sc = createScenario({ session: 'active' });
  await openPage(page, '/plans.html', {
    scenario: sc,
    shell: { ...MOCK_SHELL_CONFIG, store: 'google' },
  });
  const month = page.locator('[data-studio-id="plans.card.p_month"]');
  await expect(month).toContainText('US$4.99');
  await expect(month.locator('button')).toHaveText('在 Google Play 购买');
});

test('购买：匿名可看套餐，点击购买 → 登录', async ({ page }) => {
  await openPage(page, '/plans.html', { auth: false, scenario: createScenario({ session: 'anon' }) });
  await expect(page.locator('[data-studio-id="plans.card.p_month"] button')).toHaveText('登录后订阅');
  await page.click('[data-studio-id="plans.card.p_month"] button');
  await page.waitForURL('**/login.html?next=plans.html');
});

// ── 账户 / 设置 / 分流 / 地区 / 兑换 ─────────────────────────

test('账户：邮箱 / 订阅 / 订单；退出登录清凭据并回欢迎页', async ({ page }) => {
  await openPage(page, '/account.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#email')).toHaveText('user@example.test');
  await expect(page.locator('#sub')).toContainText('已订阅');
  await expect(page.locator('#orders')).toContainText('月付');
  await expect(page.locator('#orders')).toContainText('¥12.00');
  await expect(page.locator('#orders .row')).toHaveCount(5);
  await expect(page.locator('#orders')).toContainText('待支付');
  await expect(page.locator('#orders')).toContainText('已退款');
  await expect(page.locator('#orders')).toContainText('已关闭');
  await expect(page.locator('a[href="settings.html"]')).toBeVisible();
  await expect(page.locator('a[href="redeem.html"]')).toBeVisible();
  await expect(page.locator('a[data-link="website"]')).toBeVisible();
  await expect(page.locator('a[data-link="support"]')).toBeVisible();

  await page.locator('#logout').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.click('#logout');
  await page.click('.sheet [data-act="ok"]');
  await expect(page).toHaveURL(/welcome\.html$/);
  expect(await page.evaluate(() => localStorage.getItem('app.session'))).toBeNull();
});

test('设置：协议就地生效；主题三态落盘；连接信息不编造地址', async ({ page }) => {
  await openPage(page, '/settings.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#protocols .opt')).toHaveCount(6);
  await page.click('#protocols [data-p="tcpStable"]');
  const proto = await page.evaluate(() => window.__calls().filter((c) => c.method === 'setProtocol').pop());
  expect(proto.protocol).toBe('tcpStable');

  await page.click('#themes [data-t="dark"]');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('app.theme'))).toBe('dark');

  await expect(page.locator('#vRelay')).toHaveText('有');
  await expect(page.locator('#vUpstream')).toHaveText('无');
  await expect(page.locator('a[href="logs.html"]')).toBeVisible();
  await expect(page.locator('a[data-link="terms"]')).toBeVisible();
  await expect(page.locator('a[data-link="privacy"]')).toBeVisible();
  // 版本来自 bridge.appInfo()，不是页面注入的常量
  await expect(page.locator('#vVersion')).toHaveText('v0.0.0');
});

test('法务小字：欢迎/登录有服务条款与隐私政策', async ({ page }) => {
  await openPage(page, '/welcome.html', { auth: false, scenario: createScenario({ session: 'anon' }) });
  await expect(page.locator('[data-legal]')).toContainText('服务条款');
  await expect(page.locator('[data-legal]')).toContainText('隐私政策');

  await openPage(page, '/login.html', { auth: false, scenario: createScenario({ session: 'none' }) });
  await expect(page.locator('[data-legal]')).toContainText('服务条款');
  await expect(page.locator('[data-legal]')).toContainText('隐私政策');
});

test('设置：租户 preset=dark 时深色并高亮；选跟随系统后 reload 不被 preset 覆盖', async ({ page }) => {
  await openPage(page, '/settings.html', {
    scenario: createScenario({ session: 'active' }),
    settings: { theme: { preset: 'dark', colors: {} } },
  });

  // 没有用户选择时，租户 preset 是实际主题，设置页也显示"深色"
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#themes [data-t="dark"]')).toHaveAttribute('aria-checked', 'true');

  await page.click('#themes [data-t="auto"]');
  expect(await page.evaluate(() => localStorage.getItem('app.theme'))).toBe('auto');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');

  // 显式存 auto：reload 后不再被租户 preset 覆盖
  await page.reload();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#themes [data-t="auto"]')).toHaveAttribute('aria-checked', 'true');
});

test('分流：开关 + IP/域名落盘；带 . 的写成后缀', async ({ page }) => {
  await openPage(page, '/split.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#ipText')).toBeDisabled();
  await page.click('#swIp');
  await expect(page.locator('#ipText')).toBeEnabled();
  await page.fill('#ipText', '10.0.0.0/8\n192.168.0.0/16');
  await page.click('#swDomain');
  await page.fill('#domainText', 'example.com\n.cdn.example.com');
  await page.waitForTimeout(700);

  const call = await page.evaluate(() => window.__calls().filter((c) => c.method === 'setSplit').pop());
  expect(call.split.ip.enable).toBe(true);
  expect(call.split.ip.ip_cidr).toEqual(['10.0.0.0/8', '192.168.0.0/16']);
  expect(call.split.domain.domain).toEqual(['example.com']);
  expect(call.split.domain.domain_suffix).toEqual(['cdn.example.com']);
});

test('地区：搜索 → 选中即生效（并打开按地区分流）', async ({ page }) => {
  await openPage(page, '/region.html', { scenario: createScenario({ session: 'active' }) });
  await page.fill('#q', '日本');
  await expect(page.locator('#list .row')).toHaveCount(1);
  await page.click('#list [data-r="JP"]');
  await expect(page.locator('#list [data-r="JP"]')).toHaveAttribute('aria-checked', 'true');
  const call = await page.evaluate(() => window.__calls().filter((c) => c.method === 'setSplit').pop());
  expect(call.split.region).toEqual({ enable: true, code: 'JP' });
});

test('兑换：礼包领取 + 兑换码成功/失败都显示服务端整句', async ({ page }) => {
  await openPage(page, '/redeem.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#gifts')).toContainText('国庆福利');
  await page.click('#gifts [data-claim="0"]');
  await expect(page.locator('#result')).toContainText('已领取 7 天会员');

  await page.fill('#code', 'NOPE');
  await page.click('#btnRedeem');
  await expect(page.locator('#result')).toContainText('这个兑换码不存在，检查一下再试');

  await page.fill('#code', 'WELCOME7');
  await page.click('#btnRedeem');
  await expect(page.locator('#result')).toContainText('已兑换 国庆福利');
});

// ── 交互规格（产品级清单的机器可判项）────────────────────────

test('点按热区 ≥44×44', async ({ page }) => {
  const paths = ['/login.html', '/index.html', '/lines.html', '/plans.html', '/settings.html', '/split.html', '/region.html'];
  for (const path of paths) {
    const pg = await page.context().newPage();
    await pg.setViewportSize({ width: 393, height: 852 });
    await openPage(pg, path, { auth: path !== '/login.html', scenario: createScenario({}) });
    await pg.waitForTimeout(150);
    const small = await pg.evaluate(() => {
      const sel = '.btn, .row, .nav-btn, .tab, .link-btn, .opt, .pwr, .quick, .help';
      return [...document.querySelectorAll(sel)]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && (r.height < 43.5 || r.width < 43.5);
        })
        .map((el) => `${el.className || el.tagName}:${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`);
    });
    expect(small, `${path} 有小于 44×44 的热区`).toEqual([]);
    await pg.close();
  }
});

test('根页面没有返回，推入页有返回', async ({ page }) => {
  for (const path of ['/index.html', '/lines.html', '/plans.html', '/account.html']) {
    await openPage(page, path, { scenario: createScenario({}) });
    await expect(page.locator('.topbar a[aria-label="返回"]')).toBeHidden();
  }
  for (const path of ['/settings.html', '/split.html', '/region.html', '/redeem.html']) {
    await openPage(page, path, { scenario: createScenario({}) });
    await expect(page.locator('.topbar a[aria-label="返回"]')).toBeVisible();
  }
});

test('切换类控件有 role=radio + aria-checked', async ({ page }) => {
  for (const path of ['/lines.html', '/settings.html', '/region.html']) {
    await openPage(page, path, { scenario: createScenario({}) });
    const radios = page.locator('[role="radio"]');
    // 线路列表是异步拉的（refresh 有 300ms），先等第一条单选出现再数
    await expect(radios.first()).toBeVisible();
    const n = await radios.count();
    expect(n, `${path} 没有单选控件`).toBeGreaterThan(0);
    for (let i = 0; i < n; i += 1) {
      await expect(radios.nth(i)).toHaveAttribute('aria-checked', /true|false/);
    }
  }
});

// ── 品牌替换 ────────────────────────────────────────────────

test('品牌替换：换一套 app/settings.json 值，所有页面无旧串、颜色生效', async ({ page }) => {
  const old = [BRAND.name, BRAND.short_name, BRAND.tagline];
  const errors = await openPage(page, '/welcome.html', {
    auth: false,
    scenario: createScenario({ session: 'anon' }),
    brand: BRAND_ALT,
  });
  await expect(page.locator('[data-brand-name]')).toHaveText(BRAND_ALT.name);
  await expect(page.locator('[data-brand-tagline]')).toHaveText(BRAND_ALT.tagline);
  await expect(page.locator('[data-legal]')).toHaveCount(0); // terms/privacy 空 ⇒ 整块不出现
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim()))
    .toBe(BRAND_ALT.color);

  for (const p of PAGES) {
    const pg = await page.context().newPage();
    const pageErrors = await openPage(pg, p.path, {
      auth: p.auth !== false,
      scenario: createScenario(p.scenario || {}),
      brand: BRAND_ALT,
    });
    await expect(pg.locator(p.ready).first()).toBeVisible();
    const text = await pg.locator('body').innerText();
    for (const s of old) expect(text, `${p.id} 残留旧品牌「${s}」`).not.toContain(s);
    expect(pageErrors, `${p.id} console error`).toEqual([]);
    await pg.close();
  }
  expect(errors).toEqual([]);
});

test('settings.theme：preset 和颜色变量在页面加载前生效', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const errors = await openPage(page, '/index.html', {
    settings: {
      theme: {
        preset: 'dark',
        colors: { accent: '#00ff00', background: '#010203', surface: '#040506', text: '#070809' },
      },
    },
  });
  await expect(page.locator('#recent .row').first()).toBeVisible();
  expect(errors).toEqual([]);

  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  const vars = await html.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      accent: s.getPropertyValue('--accent').trim(),
      bg: s.getPropertyValue('--bg').trim(),
      surface: s.getPropertyValue('--surface').trim(),
      text: s.getPropertyValue('--text').trim(),
      settings: window.SETTINGS,
    };
  });
  expect(vars.accent).toBe('#00ff00');
  expect(vars.bg).toBe('#010203');
  expect(vars.surface).toBe('#040506');
  expect(vars.text).toBe('#070809');
  expect(vars.settings.theme.preset).toBe('dark');
});

// ── app 本地缓存 / 刷新 / 错误块 / 日志（2026-12-02）────────

test('慢 CRM：账户页先出骨架与同步条，再出数据', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const errors = await openPage(page, '/account.html', {
    delayMs: 1200,
    scenario: createScenario({ session: 'active' }),
  });
  await expect(page.locator('.topbar h1')).toHaveText('账户');
  await expect(page.locator('#sync')).toHaveAttribute('data-state', 'loading');
  await expect(page.locator('#sub .sk-card')).toBeVisible();
  await expect(page.locator('#orders .sk-row')).toBeVisible();
  await expect(page.locator('#email')).toHaveText('user@example.test', { timeout: 8000 });
  expect(errors).toEqual([]);
});

test('app 本地缓存：重载不联网，显示上次同步', async ({ page }) => {
  await openPage(page, '/account.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#orders')).toContainText('月付');
  await expect(page.locator('#giftDot .pill')).toHaveText('2');

  await page.reload();
  await expect(page.locator('#email')).toHaveText('user@example.test');
  await expect(page.locator('#orders')).toContainText('月付');
  await expect(page.locator('#giftDot .pill')).toHaveText('2');
  await expect(page.locator('#sync')).toHaveAttribute('data-state', 'fresh');
  await expect(page.locator('#sync')).toContainText('上次同步');
  expect(await page.evaluate(() => window.__callsByMethod())).not.toContain('crmRequest');
});

test('app 本地缓存：再旧也不自动清/联网，只提示可能不是最新', async ({ page }) => {
  await openPage(page, '/account.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#giftDot .pill')).toHaveText('2');

  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith('app.crm.v2.')) continue;
      const entry = JSON.parse(localStorage.getItem(k));
      entry.at = Date.now() - 30 * 24 * 60 * 60 * 1000;
      localStorage.setItem(k, JSON.stringify(entry));
    }
  });
  await page.reload();
  await expect(page.locator('#email')).toHaveText('user@example.test');
  await expect(page.locator('#sync')).toHaveAttribute('data-state', 'stale');
  await expect(page.locator('#sync')).toContainText('可能不是最新');
  expect(await page.evaluate(() => window.__callsByMethod())).not.toContain('crmRequest');

  await page.click('#refreshSub');
  await expect(page.locator('#sync')).toHaveAttribute('data-state', 'fresh');
  expect(await page.evaluate(() => window.__callsByMethod())).toContain('crmRequest');
});

test('业务失效：invalidate 后下次进入才同步', async ({ page }) => {
  await openPage(page, '/account.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#giftDot .pill')).toHaveText('2');

  await page.evaluate(() => window.Api.cached.invalidate('subscription'));
  await page.reload();
  await expect(page.locator('#email')).toHaveText('user@example.test');
  await expect.poll(() => page.evaluate(() => window.__callsByMethod().filter((m) => m === 'crmRequest').length))
    .toBeGreaterThan(0);
  await expect(page.locator('#sync')).toHaveAttribute('data-state', 'fresh');
});

test('真值请求：展示缓存命中时连接仍走原始 /subscription', async ({ page }) => {
  await openPage(page, '/account.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#giftDot .pill')).toHaveText('2');

  await page.goto('/index.html');
  await expect(page.locator('#recent .row').first()).toBeVisible();
  await page.click('#pwr');
  await expect(page.locator('#label')).toHaveText('已连接');

  const calls = await page.evaluate(() => window.__calls().filter((c) => c.method === 'crmRequest'));
  expect(calls.some((c) => c.req.path === '/subscription')).toBe(true);
  expect(calls.some((c) => c.req.path === '/quote' || c.req.path === '/orders')).toBe(false);
});

test('缓存隐私：不含激活码/token；登出清空', async ({ page }) => {
  await openPage(page, '/account.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#giftDot .pill')).toHaveText('2');

  const dump = await page.evaluate(() => {
    const out = [];
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('app.crm.v2.')) out.push([k, localStorage.getItem(k)]);
    }
    return JSON.stringify(out);
  });
  expect(dump).not.toContain('ACT-KEY-MUST-NOT-RENDER');
  expect(dump).not.toContain('sess_test');
  expect(dump).not.toMatch(/"code"\s*:/);
  expect(await page.content()).not.toContain('ACT-KEY-MUST-NOT-RENDER');

  await page.locator('#logout').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.click('#logout');
  await page.click('.sheet [data-act="ok"]');
  await expect(page).toHaveURL(/welcome\.html$/);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('app.crm.v2.')).length)).toBe(0);
});

test('错误块：详情跨状态/错误变化保持展开，可关闭且同一错误不重弹', async ({ page }) => {
  await openPage(page, '/index.html', { scenario: createScenario({ session: 'active' }) });

  await page.evaluate(() => window.__setShell({ status: 'error', error: { code: 'INTERNAL', message: 'boom-a' } }));
  await expect(page.locator('#notice')).toContainText('连接失败');
  await page.click('#notice details summary');
  expect(await page.locator('#notice details').evaluate((d) => d.open)).toBe(true);

  // 流量 tick 不应重绘详情
  await page.evaluate(() => window.__setShell({ bytesIn: 123 }));
  expect(await page.locator('#notice details').evaluate((d) => d.open)).toBe(true);

  // 换一条错误（sig 变化）重建块，但保留展开态
  await page.evaluate(() => window.__setShell({ status: 'error', error: { code: 'INTERNAL', message: 'boom-b' } }));
  expect(await page.locator('#notice details').evaluate((d) => d.open)).toBe(true);

  await page.click('#notice .alert-x');
  await expect(page.locator('#notice')).toBeEmpty();

  // 同一错误再推（先断一下制造状态变化）仍不重弹
  await page.evaluate(() => window.__setShell({ status: 'disconnected', error: null }));
  await page.evaluate(() => window.__setShell({ status: 'error', error: { code: 'INTERNAL', message: 'boom-b' } }));
  await expect(page.locator('#notice')).toBeEmpty();

  // 连接成功清除 dismissal；新错误重新出现
  await page.evaluate(() => window.__setShell({ status: 'connected', since: Date.now(), line: { id: 1, label: '香港 01' } }));
  await expect(page.locator('#label')).toHaveText('已连接');
  await page.evaluate(() => window.__setShell({ status: 'error', error: { code: 'INTERNAL', message: 'boom-c' } }));
  await expect(page.locator('#notice')).toContainText('连接失败');
});

test('日志订阅伪错误：不显示错误块，写入日志', async ({ page }) => {
  await openPage(page, '/index.html', { scenario: createScenario({ session: 'active' }) });
  await page.evaluate(() => window.__setShell({
    status: 'error',
    error: { code: 'INTERNAL', message: 'Log subscription disconnected: boom' },
    since: Date.now(),
    line: { id: 1, label: '香港 01' },
  }));
  await expect(page.locator('#label')).toHaveText('已连接');
  await expect(page.locator('#notice')).toBeEmpty();
  const diag = await page.evaluate(() => localStorage.getItem('app.diag.v1') || '');
  expect(diag).toContain('已忽略');

  await page.goto('/logs.html');
  await expect(page.locator('#logs')).toContainText('已忽略');
});

test('日志 UI：设置入口 + 独立页筛选/清空；账户不再展示', async ({ page }) => {
  await page.addInitScript(() => {
    try {
      const now = Date.now();
      localStorage.setItem('app.diag.v1', JSON.stringify([
        { t: now - 3000, l: 'info', m: '信息一' },
        { t: now - 2000, l: 'warn', m: '警告一' },
        { t: now - 1000, l: 'error', m: '错误一' },
        { t: now, l: 'error', m: '错误二' },
      ]));
    } catch (e) {}
  });

  await openPage(page, '/account.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#recentLogs')).toHaveCount(0);
  await expect(page.locator('#diag')).toHaveCount(0);

  await page.goto('/logs.html');
  await expect(page.locator('.topbar h1')).toHaveText('日志');
  await expect(page.locator('#back')).toHaveAttribute('href', 'settings.html');
  // 模拟壳会提供一条 kit 日志；先看 App 日志，避免把两类混在一起断言。
  await page.click('[data-source="app"]');
  await expect(page.locator('#logs .log-row')).toHaveCount(4);
  await page.click('[data-level="error"]');
  await expect(page.locator('#logs .log-row')).toHaveCount(2);
  await expect(page.locator('#logs')).toContainText('错误二');
  await expect(page.locator('#logs')).not.toContainText('信息一');

  await page.evaluate(() => window.__emitKitLog('info', 'mock kit event'));
  await page.click('[data-level="all"]');
  await page.click('[data-source="kit"]');
  await expect(page.locator('#logs')).toContainText('mock kit event');
  await page.click('[data-source="all"]');

  await page.click('#clear');
  await page.click('.sheet [data-act="ok"]');
  await expect(page.locator('#logs .log-row')).toHaveCount(0);
  await expect(page.locator('#empty')).toBeVisible();
});

test('线路：缓存先显示；手动刷新；刷新失败保留列表', async ({ page }) => {
  await openPage(page, '/lines.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#list .row')).toHaveCount(6);

  await page.click('#sync [data-sync-refresh]');
  await expect(page.locator('#sync')).toHaveAttribute('data-state', 'fresh');
  expect(await page.evaluate(() => window.__calls().filter((c) => c.method === 'lines' && c.refresh === true).length))
    .toBeGreaterThan(0);

  await page.evaluate(() => {
    window.bridge.lines = function (opts) {
      if (opts && opts.refresh) return Promise.reject({ code: 'NETWORK', message: '刷新失败' });
      return Promise.resolve({ lines: [] });
    };
  });
  await page.click('#sync [data-sync-refresh]');
  await expect(page.locator('#sync')).toHaveAttribute('data-state', 'offline');
  await expect(page.locator('#list .row')).toHaveCount(6);
});

test('套餐缓存：重载不联网', async ({ page }) => {
  await openPage(page, '/plans.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('[data-studio-id="plans.card.p_month"]')).toBeVisible();

  await page.reload();
  await expect(page.locator('[data-studio-id="plans.card.p_month"]')).toBeVisible();
  await expect(page.locator('#sync')).toHaveAttribute('data-state', 'fresh');
  expect(await page.evaluate(() => window.__callsByMethod())).not.toContain('crmRequest');
});

test('刷新入口：线路/套餐/账户/兑换都有同步条与刷新按钮', async ({ page }) => {
  for (const path of ['/lines.html', '/plans.html', '/account.html', '/redeem.html']) {
    await openPage(page, path, { scenario: createScenario({ session: 'active' }) });
    await expect(page.locator('#sync')).toBeVisible();
    await expect(page.locator('#sync [data-sync-refresh]')).toBeVisible();
  }
});

test('logs：空态、无横向溢出、有 studio 锚点', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const errors = await openPage(page, '/logs.html', { scenario: createScenario({ session: 'active' }) });
  await expect(page.locator('#empty')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  expect(await page.locator('[data-studio-id]').count()).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
