/**
 * 用设计态 mock runtime 生成 design-kit/fixtures.json。
 *
 * 每个样例都走真实的 AppData / bridge mock；按数据内容去重成共享 catalog，profile 只保存
 * 引用、缓存来源和错误。设计 AI 直接读取 JSON 就能理解样例，不需要执行 JS。
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { runtimeProfiles } from './lib/design-kit-states.mjs';
import {
  CATALOG,
  EXAMPLES,
  FIXTURE_SCHEMA,
  HOW_TO_READ,
  LEGEND,
  PROFILE_SOURCES,
  STORE_CATALOG,
  STORE_ENVIRONMENTS,
  STORE_PROBE_PROFILES,
} from './lib/design-kit-fixtures.mjs';

const root = resolve(import.meta.dirname, '..');
const kitRoot = resolve(root, 'design-kit');
const states = JSON.parse(readFileSync(resolve(kitRoot, 'states.json'), 'utf8'));
const profiles = runtimeProfiles(states);
const waits = { connecting: 450, connected: 1300, 'connect-error': 300, 'network-down': 350, 'network-down-unknown': 350, 'connect-error-expired': 300, 'connect-error-frozen': 300 };
const RESOURCE_NAMES = ['meta', 'me', 'subscription', 'plans', 'orders', 'gifts'];
const BRIDGE_NAMES = ['state', 'lines', 'settings', 'appInfo', 'capabilities'];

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

function normalizeBridge(name, value) {
  if (name === 'state') {
    // 这些是运行时计时/累计字段；设计样例不使用，归零保证构建可复现。
    return { ...value, since: null, bytesIn: 0, bytesOut: 0 };
  }
  return value;
}

function stableKey(value) {
  if (Array.isArray(value)) return '[' + value.map(stableKey).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + stableKey(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function errorCodeOf(error) {
  if (!error || typeof error !== 'object') return 'INTERNAL';
  return String(error.code || 'INTERNAL');
}

const browser = await chromium.launch({ headless: true });
const raw = {};
const storeRaw = {};
try {
  for (const [name, config] of Object.entries(profiles)) {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/fixture-probe.html?mock=${encodeURIComponent(name)}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForTimeout(waits[name] ?? 350);
    const values = await page.evaluate(() => window.__FIXTURE_RESULT || null);
    await page.close();
    if (!values) throw new Error(`状态 ${name} 没有生成 fixture`);
    raw[name] = { config, values };
  }
  for (const probe of STORE_PROBE_PROFILES) {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/fixture-probe.html?mock=${encodeURIComponent(probe.mock)}&store=${encodeURIComponent(probe.store)}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForTimeout(waits[probe.mock] ?? 350);
    const values = await page.evaluate(() => window.__FIXTURE_RESULT || null);
    await page.close();
    if (!values) throw new Error(`商店环境 ${probe.environment} 没有生成 fixture`);
    storeRaw[probe.environment] = { values };
  }
} finally {
  await browser.close();
  server.close();
}

const catalog = {};
const dataKeys = new Map();
for (const [id, def] of Object.entries(CATALOG)) {
  const source = raw[def.from.profile];
  if (!source) throw new Error(`catalog ${id}: 缺少 profile ${def.from.profile}`);
  let data;
  if (def.from.resource) {
    const value = source.values.resources?.[def.from.resource];
    if (!value || value.data == null) throw new Error(`catalog ${id}: ${def.from.resource} 没有 data`);
    data = value.data;
  } else if (def.from.bridge) {
    const value = source.values.bridge?.[def.from.bridge];
    if (value == null) throw new Error(`catalog ${id}: bridge.${def.from.bridge} 为空`);
    data = normalizeBridge(def.from.bridge, value);
  } else {
    throw new Error(`catalog ${id}: from 必须指定 resource 或 bridge`);
  }
  const key = stableKey(data);
  if (dataKeys.has(key)) {
    throw new Error(`catalog ${id} 与 ${dataKeys.get(key)} 数据重复；共享变体应只保留一份`);
  }
  dataKeys.set(key, id);
  catalog[id] = {
    label: def.label,
    description: def.description,
    when: def.when,
    data,
  };
}

for (const [id, def] of Object.entries(STORE_CATALOG)) {
  const source = storeRaw[def.from.environment];
  if (!source) throw new Error(`catalog ${id}: 缺少商店环境 ${def.from.environment}`);
  const value = source.values.bridge?.[def.from.bridge];
  if (value == null) throw new Error(`catalog ${id}: bridge.${def.from.bridge} 为空`);
  if (value.error) throw new Error(`catalog ${id}: bridge.${def.from.bridge} 返回错误 ${value.error.code}`);
  const data = value;
  const key = stableKey(data);
  if (dataKeys.has(key)) throw new Error(`catalog ${id} 与 ${dataKeys.get(key)} 数据重复；共享变体应只保留一份`);
  dataKeys.set(key, id);
  catalog[id] = { label: def.label, description: def.description, when: def.when, data };
}

function refOf(id, error, source) {
  const entry = { ref: id };
  if (source) entry.source = source;
  if (error) entry.error = errorCodeOf(error);
  return entry;
}

const fixtureProfiles = {};
for (const [name, source] of Object.entries(raw)) {
  const { config, values } = source;
  const resources = {};
  for (const resource of RESOURCE_NAMES) {
    const value = values.resources?.[resource];
    if (!value) throw new Error(`profile ${name}: 缺少资源 ${resource}`);
    if (value.data != null) {
      const id = dataKeys.get(stableKey(value.data));
      if (!id) throw new Error(`profile ${name}: resources.${resource} 没有 catalog 变体`);
      const override = PROFILE_SOURCES[name]?.[resource];
      const sourceName = override || (value.error ? 'cache' : 'fresh');
      resources[resource] = refOf(id, value.error, sourceName);
    } else if (value.error) {
      resources[resource] = { error: errorCodeOf(value.error), source: 'unavailable' };
    } else {
      throw new Error(`profile ${name}: resources.${resource} 既没有 data 也没有 error`);
    }
  }

  const bridge = {};
  for (const name2 of BRIDGE_NAMES) {
    const value = values.bridge?.[name2];
    if (value == null) throw new Error(`profile ${name}: 缺少 bridge.${name2}`);
    const data = normalizeBridge(name2, value);
    const id = dataKeys.get(stableKey(data));
    if (!id) throw new Error(`profile ${name}: bridge.${name2} 没有 catalog 变体`);
    bridge[name2] = { ref: id };
  }

  fixtureProfiles[name] = {
    state: name,
    note: config.description,
    entitlement: config.entitlement,
    overlays: config.overlays,
    resources,
    bridge,
  };
}

const examples = {};
for (const [id, def] of Object.entries(EXAMPLES)) {
  let data;
  if (def.from) {
    if (!catalog[def.from]) throw new Error(`example ${id}: 缺少 catalog ${def.from}`);
    data = def.mutate ? def.mutate(structuredClone(catalog[def.from].data)) : catalog[def.from].data;
  } else {
    data = def.data;
  }
  examples[id] = { label: def.label, description: def.description, data };
}

const output = {
  schema: FIXTURE_SCHEMA,
  bridge: 6,
  howToRead: HOW_TO_READ,
  legend: LEGEND,
  environments: STORE_ENVIRONMENTS,
  catalog,
  profiles: fixtureProfiles,
  examples,
};
writeFileSync(resolve(kitRoot, 'fixtures.json'), JSON.stringify(output, null, 2) + '\n');
console.log(`built design-kit/fixtures.json (${Object.keys(catalog).length} variants, ${Object.keys(fixtureProfiles).length} profiles, ${Object.keys(STORE_ENVIRONMENTS).length} environments)`);
