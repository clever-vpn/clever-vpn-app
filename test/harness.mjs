import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createScenario, respond } from '../sdk/mock/crm.mjs';

export { createScenario };

/**
 * Playwright 的角色：
 *   · 模拟壳（shells/mock/bridge.js，与 app-studio 预览同一份）→ 断言 UI 与壳的交互
 *   · 假 CRM（同一套 /api/app/v1 端点与信封）→ 断言 UI 只渲染服务端字段
 *   · 品牌注入（拦截 _brand.js）→ 断言"只改 app/settings.json 就能换品牌"
 */

/** 模拟壳的源码：CI 从仓库读，不经过网络 */
const MOCK_SHELL = readFileSync(fileURLToPath(new URL('../shells/mock/bridge.js', import.meta.url)), 'utf8');

/** 冒烟用的壳配置：默认未激活（页面自己调 activate），连接正常 */
export const MOCK_SHELL_CONFIG = {
  shell: true,
  platform: 'windows',
  store: null,
  connect: 'ok',
  activated: false,
  lines: 'normal',
  traffic: true,
  protocol: 'auto',
};

/** 必须中性的错误文案（BRIDGE.md §3：FROZEN 不得对用户定性） */
export const FROZEN_BANNED = /违规|封禁|作弊|滥用|违反/;

const PORT = Number(process.env.PORT || 8123);
export const ORIGIN = `http://127.0.0.1:${PORT}`;

/** 一套"一般租户"的品牌值（与仓库里 app/settings.json 的 Next VPN 完全不同，便于断言无残留） */
export const BRAND = {
  name: 'Acme VPN',
  short_name: 'Acme',
  tagline: '一键连接全球',
  color: '#1e88e5',
  logo: '_brand-logo.svg',
  crm: { base: ORIGIN, id: '8f3a1c2e-1b2c-4d5e-8f90-123456789abc' },
  links: {
    terms: 'https://acme.example/terms',
    privacy: 'https://acme.example/privacy',
    support: 'https://acme.example/support',
    website: 'https://acme.example',
  },
};

/** 第二套品牌值（品牌替换用） */
export const BRAND_ALT = {
  name: 'Nordlys',
  short_name: 'Nord',
  tagline: '安静地穿过边界',
  color: '#0f9d58',
  logo: '_brand-logo.svg',
  crm: { base: ORIGIN, id: '8f3a1c2e-1b2c-4d5e-8f90-123456789abc' },
  links: {
    terms: '',
    privacy: '',
    support: '',
    website: 'https://nordlys.example',
  },
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

/**
 * 给页面挂上 CRM 路由；scenario 是可变对象，测试中途可改（如 pay 前 paid=false）。
 * 数据/错误逻辑全部在 `sdk/mock/crm.mjs`（与 Studio 预览共用），这里只做 CORS + HTTP 包装。
 */
export async function mockCrm(page, scenario) {
  const sc = scenario || createScenario();
  await page.route('**/api/app/v1/**', async (route) => {
    const req = route.request();
    const method = req.method();
    if (method === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: CORS, body: '' });
    }
    const path = new URL(req.url()).pathname.replace(/^\/api\/app\/v1/, '');
    const body = (() => { try { return JSON.parse(req.postData() || '{}'); } catch { return {}; } })();
    const result = respond({ method, path, body, scenario: sc, loginCode: '123456', sessionToken: 'sess_test' });
    return route.fulfill({
      status: result.status,
      headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: JSON.stringify(result.body),
    });
  });
}

/** 拦截 _brand.js，等价于"租户只改了 app/settings.json" */
export async function useBrand(page, brand = BRAND, settings = null) {
  await page.route('**/_brand.js', (route) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' },
      body: `window.BRAND = ${JSON.stringify(brand)};\n` + (settings ? `window.SETTINGS = ${JSON.stringify(settings)};\n` : ''),
    }),
  );
}

/**
 * 打开一页并把测试环境铺好。
 * 返回 console error / pageerror / 本地 4xx 的收集数组（空 = 干净）。
 */
export async function openPage(page, path, opts = {}) {
  const errors = [];

  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('response', (r) => {
    const u = r.url();
    if (r.status() >= 400 && u.startsWith(ORIGIN)) errors.push(`http ${r.status()} ${u}`);
  });

  await page.addInitScript((cfg) => { window.__MOCK_SHELL_CONFIG = cfg; }, opts.shell || MOCK_SHELL_CONFIG);
  await page.addInitScript(MOCK_SHELL);
  if (opts.auth !== false) {
    // 只种一次：登出后应用会清 token，后续导航不能再被测试塞回去
    await page.addInitScript(() => {
      try {
        if (!localStorage.getItem('app.session.seeded')) {
          localStorage.setItem('app.session', 'sess_test');
          localStorage.setItem('app.session.seeded', '1');
        }
      } catch (e) {}
    });
  }
  if (opts.theme) {
    await page.addInitScript((t) => { try { localStorage.setItem('app.theme', t); } catch (e) {} }, opts.theme);
  }

  if (opts.offline) {
    await page.route('**/api/app/v1/**', (route) => route.abort());
  } else {
    await mockCrm(page, opts.scenario || createScenario());
    if (opts.delayMs) {
      // 后注册的路由先匹配：先等 delayMs，再 fallback 给假 CRM。
      await page.route('**/api/app/v1/**', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, opts.delayMs));
        await route.fallback();
      });
    }
  }
  await useBrand(page, opts.brand || BRAND, opts.settings || null);

  await page.goto(path, { waitUntil: 'load' });
  return errors;
}
