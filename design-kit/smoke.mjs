import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname);
const server = createServer((req, res) => {
  const path = (new URL(req.url, 'http://localhost').pathname || '/').replace(/^\/+/, '');
  const file = join(root, path || 'demo-screen.html');
  if (!existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
  const type = extname(file) === '.html' ? 'text/html; charset=utf-8' : extname(file) === '.json' ? 'application/json' : 'text/javascript; charset=utf-8';
  res.writeHead(200, { 'content-type': type }); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const states = ['anonymous','active','no-subscription','provisioning','expired','exhausted','frozen','session-invalid','network-down','lines-empty','connecting','connected','connect-error'];
for (const state of states) {
  await page.goto(`http://127.0.0.1:${port}/demo-screen.html?mock=${state}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(state === 'connecting' ? 600 : state === 'connected' ? 1800 : 250);
  const snapshot = await page.evaluate(async () => ({ ...window.__DESIGN_KIT_RESULT, connectionNow: await window.bridge.state() }));
  const result = snapshot;
  const lines = Array.isArray(result.lines?.lines) ? result.lines.lines.length : null;
  const conn = result.connectionNow?.status || result.connectionNow?.error?.code || null;
  console.log(state, JSON.stringify({ state: result.state?.name, token: result.hasToken, me: result.me?.error?.code || result.me?.data?.user?.email || null, sub: result.subscription?.data?.status || result.subscription?.error?.code || null, plans: result.plans?.data?.length || result.plans?.error?.code || null, lines, conn }));
  if (state === 'connected' && conn !== 'connected') { console.error('connected state did not connect'); process.exitCode = 1; }
}
await browser.close(); server.close();
