/**
 * 把当前 SDK/mock 源打成一个设计工具可直接加载的单文件：
 * `design-kit/mock-runtime.js`。
 *
 * 输出与生产 runtime 使用同一份 api.js/data.js；mock bridge/CRM 只用于设计预览。
 * 这样设计页调用的是真实接口契约，App Studio 只需在生成时换掉 mock 层。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeProfiles } from './lib/design-kit-states.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const states = JSON.parse(read('design-kit/states.json'));
const profiles = runtimeProfiles(states);
const crm = read('sdk/mock/crm.mjs').replace(/^export\s+/gm, '');
const bridge = read('shells/mock/bridge.js');
const api = read('sdk/web/api.js');
const data = read('sdk/web/data.js');

const preamble = `
(function () {
  'use strict';
  var query = {};
  try { new URLSearchParams(location.search).forEach(function (v, k) { query[k] = v; }); } catch (e) {}
  var PROFILES = ${JSON.stringify(profiles)};
  var requested = query.mock || (window.__DESIGN_MOCK_STATE || 'active');
  var state = PROFILES[requested] ? requested : 'active';
  var cfg = PROFILES[state];
  var storeOverride = query.store === 'apple' || query.store === 'google' ? query.store : null;
  if (storeOverride) {
    cfg = Object.assign({}, cfg, {
      shellConfig: Object.assign({}, cfg.shellConfig || {}, { store: storeOverride }),
    });
  }
  try {
    // 每次按 URL 状态刷新时，清掉上一状态留下的 CRM/壳缓存，避免设计预览串状态。
    for (var i = localStorage.length - 1; i >= 0; i--) {
      var k = localStorage.key(i) || '';
      if (k.indexOf('app.crm.') === 0 || k === 'app.activated' || k === 'app.activationKey' || k === 'app.line' || k === 'app.lines.at') {
        localStorage.removeItem(k);
      }
    }
    if (cfg.auth) localStorage.setItem('app.session', 'sess_test');
    else localStorage.removeItem('app.session');
  } catch (e) {}
  window.__DESIGN_MOCK_STATE = state;
  window.__DESIGN_KIT_PROFILES = PROFILES;
  window.__DESIGN_KIT_STATE = { name: state, auth: !!cfg.auth, description: cfg.description || '', entitlement: cfg.entitlement || null };
  window.__MOCK_SCENARIO = 'real';
  window.__MOCK_SHELL_CONFIG = cfg.shellConfig || undefined;
  window.__DESIGN_KIT_CRM_STATE = cfg.crm || (cfg.auth ? 'active' : 'anon');
  window.__DESIGN_KIT_CRM_NETWORK_DOWN = !!cfg.crmNetworkDown;
  window.BRAND = window.BRAND || {};
  window.BRAND.name = window.BRAND.name || 'Design Mock VPN';
  window.BRAND.short_name = window.BRAND.short_name || 'DesignMock';
  window.BRAND.tagline = window.BRAND.tagline || 'Design mock runtime';
  window.BRAND.color = window.BRAND.color || '#3b82f6';
  window.BRAND.crm = { base: window.BRAND.crm && window.BRAND.crm.base ? window.BRAND.crm.base : 'https://mock-crm.local' };
  window.SETTINGS = window.SETTINGS || { theme: { preset: 'system', colors: {} } };
})();
`;

const crmMock = `
(function () {
  'use strict';
${crm}
  window.__DESIGN_KIT_CRM = { createScenario: createScenario, respond: respond };
})();
`;

const fetchMock = `
(function () {
  'use strict';
  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('https://mock-crm.local/api/app/v1') === 0) {
      var u;
      try { u = new URL(url); } catch (e) { return Promise.reject(e); }
      var method = String((init && init.method) || 'GET').toUpperCase();
      var body;
      if (init && typeof init.body === 'string') {
        try { body = JSON.parse(init.body); } catch (e) { body = init.body; }
      }
      var scenario = window.__DESIGN_KIT_CRM_SCENARIO_OBJ;
      if (!scenario) {
        scenario = window.__DESIGN_KIT_CRM.createScenario({ session: window.__DESIGN_KIT_CRM_STATE, networkDown: !!window.__DESIGN_KIT_CRM_NETWORK_DOWN });
        window.__DESIGN_KIT_CRM_SCENARIO_OBJ = scenario;
      }
      var result = window.__DESIGN_KIT_CRM.respond({ method: method, path: u.pathname.replace(/^\\/api\\/app\\/v1/, '') + u.search, body: body, scenario: scenario });
      return Promise.resolve(new Response(JSON.stringify(result.body), { status: result.status, headers: { 'content-type': 'application/json' } }));
    }
    return realFetch ? realFetch(input, init) : Promise.reject(new Error('fetch unavailable'));
  };
})();
`;

const cacheSeed = `
(function () {
  'use strict';
  var name = window.__DESIGN_MOCK_STATE;
  var cfg = window.__DESIGN_KIT_PROFILES && window.__DESIGN_KIT_PROFILES[name];
  if (!cfg || !cfg.cache || !window.__DESIGN_KIT_CRM || !window.AppData) return;
  try {
    // 只写入订阅展示缓存（save 会去掉 code），并标记 dirty 让 fixture 真正尝试刷新，
    // 这样 network-down 档能看到“缓存数据 + 刷新 error”的真实组合。
    var scenario = window.__DESIGN_KIT_CRM.createScenario({ session: 'active', networkDown: false });
    var res = window.__DESIGN_KIT_CRM.respond({ method: 'GET', path: '/subscription', scenario: scenario });
    if (res.status >= 200 && res.status < 300) {
      window.AppData.subscription.save(res.body);
      window.AppData.subscription.invalidate('subscription');
    }
  } catch (e) { /* 预览缓存写入失败不影响页面 */ }
})();
`;

const autoConnect = `
(function () {
  'use strict';
  var cfg = window.__DESIGN_KIT_PROFILES && window.__DESIGN_KIT_PROFILES[window.__DESIGN_MOCK_STATE];
  if (!cfg || !cfg.autoConnect) return;
  setTimeout(function () {
    if (window.bridge && typeof window.bridge.connect === 'function') {
      Promise.resolve(window.bridge.connect()).catch(function () {});
    }
  }, 80);
})();
`;

const bundle = `/* Generated by scripts/build-design-kit.mjs. Do not edit. */
${preamble}
${crmMock}
${fetchMock}
${bridge}
${api}
${data}
${cacheSeed}
${autoConnect}
`;
writeFileSync(resolve(root, 'design-kit/mock-runtime.js'), bundle);
console.log(`built design-kit/mock-runtime.js (${Buffer.byteLength(bundle)} bytes, ${Object.keys(profiles).length} profiles)`);
