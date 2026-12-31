/**
 * 用设计态 mock runtime 生成完整状态数据：
 * design-kit/mock-data.json。
 *
 * 每个状态都走真实的 AppData / bridge mock；不是手抄字段。这样设计 AI 不需要执行 JS，
 * 直接读取 JSON 就能知道登录、订阅、连接、线路、套餐、订单和礼包的值与错误。
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const kitRoot = resolve(root, 'design-kit');
const states = JSON.parse(readFileSync(resolve(kitRoot, 'states.json'), 'utf8'));
const waits = { connecting: 450, connected: 1300, 'connect-error': 300 };

const server = createServer((req, res) => {
  const path = (new URL(req.url, 'http://localhost').pathname || '/').replace(/^\/+/, '');
  const file = join(kitRoot, path || 'fixture-probe.html');
  if (!existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
  const type = extname(file) === '.html' ? 'text/html; charset=utf-8'
    : extname(file) === '.json' ? 'application/json; charset=utf-8'
    : 'text/javascript; charset=utf-8';
  res.writeHead(200, { 'content-type': type });
  res.end(readFileSync(file));
});
await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const port = server.address().port;

const browser = await chromium.launch({ headless: true });
const output = {
  schema: 'clever-vpn-app/design-mock-data@1',
  source: 'design-kit/mock-runtime.js',
  states: {},
};
try {
  for (const [name, config] of Object.entries(states.states)) {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/fixture-probe.html?mock=${encodeURIComponent(name)}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForTimeout(waits[name] ?? 350);
    const values = await page.evaluate(() => window.__FIXTURE_RESULT || null);
    await page.close();
    if (!values) throw new Error(`状态 ${name} 没有生成 fixture`);
    output.states[name] = {
      description: config.description,
      auth: config.auth,
      crm: config.crm,
      shell: config.shell,
      ...(config.shellConfig ? { shellConfig: config.shellConfig } : {}),
      ...(config.autoConnect ? { autoConnect: true } : {}),
      values,
    };
  }
} finally {
  await browser.close();
  server.close();
}
const out = resolve(kitRoot, 'mock-data.json');
await import('node:fs').then((fs) => fs.writeFileSync(out, JSON.stringify(output, null, 2) + '\n'));
console.log(`built design-kit/mock-data.json (${Object.keys(output.states).length} states)`);
