#!/usr/bin/env node
/**
 * 构建：校验 app/settings.json / 图标 / logo / app.lock.json
 *      → 注入 app/web/_brand.js → 拷 logo → 复制到 dist/ → 写 manifest
 *
 * 用法：
 *   node scripts/build.mjs           # 构建
 *   node scripts/build.mjs --check   # 只校验（CI 的 PR 门禁用）
 *
 * 输入分三层，别混（契约在 clever-vpn-docs 的 docs/contracts/）：
 *   app/settings.json 租户面：name / short_name / tagline / color / links / theme / window；icon / logo 是固定素材
 *   app.lock.json     机器面：template{version,sha} / studio / bundle_id / crm → app-studio-app.md §1.1
 *   app/assets/       租户面：1024×1024 PNG（无 alpha、≤1MB）、logo（PNG/SVG）     → app-json.md §3
 *
 * 桥的版本在 scripts/lib/web-check.mjs（BRIDGE_VERSION），不在这里读写。
 */
import { readFileSync, writeFileSync, appendFileSync, mkdirSync, cpSync, rmSync, existsSync, statSync, copyFileSync, readdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMITS, PLATFORM_SLOTS, WINDOW_DEFAULT, WINDOW_LIMITS, platformAssetProblem } from './lib/web-check.mjs';
import { appJs, brandPayload } from '../renderer/index.mjs';
import { writeCheckReport } from './lib/check-report.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'app');
const SDK_WEB = join(ROOT, 'sdk', 'web');
const SDK_WEB_FILES = ['api.js', 'data.js', 'shell-guard.js'];
const CHECK_ONLY = process.argv.includes('--check');
const RELEASE = Boolean(process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME?.startsWith('v'));
const REPORT_PATH = (() => {
  const i = process.argv.indexOf('--report');
  return i >= 0 ? process.argv[i + 1] : '';
})();
/** 报告里的路径：错误文案多半以 app/... 或 settings.json 开头。 */
function reportPathOf(message) {
  const hit = String(message).match(/(app\/[A-Za-z0-9._\/-]+)/);
  if (hit) return hit[1];
  if (/^settings\.json/.test(String(message))) return 'app/settings.json';
  if (/^app\.lock\.json/.test(String(message))) return 'app.lock.json';
  return undefined;
}
function writeValidationReport(okFlag, summary, messages) {
  if (!REPORT_PATH) return;
  try {
    writeCheckReport(REPORT_PATH, {
      check: 'validate',
      ok: okFlag,
      summary,
      items: messages.map((message) => ({ path: reportPathOf(message), message })),
    });
  } catch (e) {
    console.error(`  ⚠ 写检查报告失败：${e.message}`);
  }
}
const fail = (msg) => {
  writeValidationReport(false, msg, [msg]);
  console.error(`✗ ${msg}`);
  process.exit(1);
};
const ok = (msg) => console.log(`  ✓ ${msg}`);
const warn = (msg) => console.log(`  ⚠ ${msg}`);

function readJson(rel, base = ROOT) {
  const p = join(base, rel);
  if (!existsSync(p)) fail(`缺少 ${base === APP ? 'app/' : ''}${rel}`);
  try { return JSON.parse(readFileSync(p, 'utf8')); }
  catch (e) { fail(`${rel} 不是合法 JSON：${e.message}`); }
}

const app = readJson('settings.json', APP);
const lock = readJson('app.lock.json');

// ── 校验 ──
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reverseDns = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*){1,10}$/i;
const hexColor = /^#[0-9a-f]{6}$/i;
const httpsUrl = /^https:\/\/[^\s]+$/;
const errors = [];
const warnings = [];

// settings.json：白名单（防止构建参数、平台标识被加回来）
const APP_KEYS = new Set(['name', 'short_name', 'tagline', 'color', 'links', 'theme', 'window']);
const LINK_KEYS = new Set(['terms', 'privacy', 'support', 'website']);
/** 模板默认：平台公开页。发布构建仍等于这些值时提醒租户换成自己的。 */
const TEMPLATE_LINKS = {
  terms: 'https://www.clever-vpn.org/terms',
  privacy: 'https://www.clever-vpn.org/privacy',
  support: 'https://www.clever-vpn.org/contact',
  website: 'https://www.clever-vpn.org',
};
for (const k of Object.keys(app)) {
  if (!APP_KEYS.has(k)) {
    errors.push(`settings.json 不接受字段 "${k}"（包名放 app.lock.json；字段白名单见 docs/TENANT-GUIDE.md）`);
  }
}
if (app.links !== undefined) {
  if (typeof app.links !== 'object' || app.links === null || Array.isArray(app.links)) {
    errors.push('settings.json: links 必须是对象');
  } else {
    for (const k of Object.keys(app.links)) {
      if (!LINK_KEYS.has(k)) errors.push(`settings.json: links 不接受字段 "${k}"`);
    }
  }
}

for (const k of ['name', 'short_name']) {
  if (typeof app[k] !== 'string' || !app[k].trim()) errors.push(`settings.json: ${k} 必填且为非空字符串`);
}
if (typeof app.tagline === 'string' && /[\r\n]/.test(app.tagline)) errors.push('settings.json: tagline 不支持换行');
if (app.tagline !== undefined && typeof app.tagline !== 'string') errors.push('settings.json: tagline 必须是字符串（可留空）');
if (typeof app.color !== 'string' || !hexColor.test(app.color)) errors.push('settings.json: color 必须是 #rrggbb');

// settings.json 顶层 theme：preset + accent/background/surface/text。
// 未知字段拒绝；颜色空串 = 跟随主题。
if (app.theme !== undefined) {
  if (typeof app.theme !== 'object' || app.theme === null || Array.isArray(app.theme)) {
    errors.push('settings.json: theme 必须是对象');
  } else {
    for (const k of Object.keys(app.theme)) {
      if (k !== 'preset' && k !== 'colors') errors.push(`settings.json: theme 不接受字段 "${k}"`);
    }
    if (app.theme.preset !== undefined && app.theme.preset !== 'system' && app.theme.preset !== 'light' && app.theme.preset !== 'dark') {
      errors.push('settings.json: theme.preset 只能是 system / light / dark');
    }
    if (app.theme.colors !== undefined) {
      if (typeof app.theme.colors !== 'object' || app.theme.colors === null || Array.isArray(app.theme.colors)) {
        errors.push('settings.json: theme.colors 必须是对象');
      } else {
        for (const k of Object.keys(app.theme.colors)) {
          if (!['accent', 'background', 'surface', 'text'].includes(k)) {
            errors.push(`settings.json: theme.colors 不接受字段 "${k}"`);
          }
        }
        for (const k of ['accent', 'background', 'surface', 'text']) {
          const v = app.theme.colors[k];
          if (v === undefined || v === '') continue;
          if (typeof v !== 'string' || !hexColor.test(v)) {
            errors.push(`settings.json: theme.colors.${k} 必须是 #rrggbb 或空串`);
          }
        }
      }
    }
  }
}

if (typeof app.name === 'string' && app.name.length > 24) warnings.push(`settings.json: name 建议 ≤ 24 字符（当前 ${app.name.length}）`);
if (typeof app.short_name === 'string' && app.short_name.length > 12) warnings.push(`settings.json: short_name 建议 ≤ 12 字符（当前 ${app.short_name.length}）`);
if (typeof app.tagline === 'string' && app.tagline.length > 24) warnings.push(`settings.json: tagline 建议 ≤ 24 字符（当前 ${app.tagline.length}）`);

/** 只读 PNG 头（IHDR）：宽 / 高 / colorType */
function pngInfo(buf) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 26 || !buf.subarray(0, 8).equals(sig)) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

// ── 图标（固定 app/assets/icon.png，Contract 3 起不再由 settings 配置）──
const iconPath = 'assets/icon.png';
const iconExists = existsSync(join(APP, iconPath));
if (iconExists) {
  const buf = readFileSync(join(APP, iconPath));
  const info = pngInfo(buf);
  if (!info) errors.push(`app/${iconPath} 不是 PNG 文件`);
  else {
    if (info.width !== 1024 || info.height !== 1024) errors.push(`app/${iconPath} 必须是 1024×1024（当前 ${info.width}×${info.height}）`);
    if (info.colorType === 4 || info.colorType === 6) errors.push(`app/${iconPath} 必须无透明通道（App Store 会拒绝带 alpha 的图标）`);
    if (buf.length > LIMITS.fileBytes) errors.push(`app/${iconPath} 不能超过 1MB（当前 ${(buf.length / 1024 / 1024).toFixed(2)}MB）`);
  }
} else if (RELEASE) {
  errors.push('缺少 app/assets/icon.png（应用图标是固定素材）');
} else {
  warnings.push('缺少 app/assets/icon.png：开发构建可以继续，正式出包会失败');
}

// ── logo（固定 app/assets/logo.svg 或 logo.png，二选一；缺省回落 icon）──
const logoPresent = ['assets/logo.svg', 'assets/logo.png'].filter((p) => existsSync(join(APP, p)));
if (logoPresent.length > 1) errors.push('app/assets/logo.svg 与 app/assets/logo.png 只能留一个（换格式时删掉旧的）');
const logoPath = logoPresent[0] || (iconExists ? iconPath : '');
let logoUrl = '';
if (logoPath) {
  const ext = extname(logoPath).toLowerCase();
  const size = statSync(join(APP, logoPath)).size;
  if (size > 256 * 1024) errors.push(`app/${logoPath}: logo 不能超过 256KB（当前 ${(size / 1024).toFixed(0)}KB）`);
  if (ext === '.png') {
    const info = pngInfo(readFileSync(join(APP, logoPath)));
    if (!info) errors.push(`app/${logoPath}: 不是合法的 PNG 文件`);
    else if (info.width !== info.height) errors.push(`app/${logoPath}: PNG logo 必须是正方形（当前 ${info.width}×${info.height}）`);
  }
  logoUrl = `_brand-logo${ext}`;
}

// ── 桌面窗口（app-json §1.4；缺省 420×800，只对 macOS/Windows 生效）──
let windowSize = { ...WINDOW_DEFAULT };
if (app.window !== undefined) {
  const win = app.window && typeof app.window === 'object' && !Array.isArray(app.window) ? app.window : null;
  if (!win) {
    errors.push('settings.json: window 必须是对象：{ width, height }');
  } else {
    for (const k of Object.keys(win)) {
      if (k !== 'width' && k !== 'height') errors.push(`settings.json: window 不接受字段 "${k}"`);
    }
    for (const k of ['width', 'height']) {
      const [min, max] = WINDOW_LIMITS[k];
      const v = win[k];
      if (!Number.isInteger(v)) errors.push(`settings.json: window.${k} 必须是整数（当前 ${JSON.stringify(v)}）`);
      else if (v < min || v > max) errors.push(`settings.json: window.${k} 必须在 ${min}–${max} 之间（当前 ${v}）`);
      else windowSize[k] = v;
    }
  }
}

// ── 平台源图覆盖（app/assets/platform/**；有就用，没有就派生）──
const platformAssets = Object.keys(PLATFORM_SLOTS).filter((p) => existsSync(join(APP, p)));
for (const p of platformAssets) {
  const problem = platformAssetProblem(p, readFileSync(join(APP, p)));
  if (problem) errors.push(`app/${p}：${problem}`);
}

const crm = lock.crm ?? {};
if (crm.base) {
  if (crm.base && (!httpsUrl.test(crm.base) || crm.base.endsWith('/'))) errors.push('app.lock.json: crm.base 必须是 https:// 开头且无尾斜杠（或留空）');
}
if (crm.id && !uuid.test(crm.id)) errors.push('app.lock.json: crm.id 必须是 UUID（或留空）');
if (crm.base && !crm.id) warnings.push('crm.base 已填但 crm.id 为空：无法比对实例标识（见 clients.md §7.1）');
if (crm.id && !crm.base) warnings.push('crm.id 已填但 crm.base 为空：该值不会生效');

for (const [k, v] of Object.entries(app.links ?? {})) {
  if (v && !httpsUrl.test(v)) warnings.push(`links.${k} 建议用 https:// 链接`);
}
if (RELEASE) {
  for (const k of ['privacy', 'terms']) {
    if (!app.links?.[k]) warnings.push(`发布构建：links.${k} 为空。上架应用商店前必须补齐（见 docs/TENANT-GUIDE.md 的发布清单）`);
  }
  for (const [k, templateValue] of Object.entries(TEMPLATE_LINKS)) {
    if (app.links?.[k] && app.links[k] === templateValue) {
      warnings.push(`发布构建：links.${k} 还是模板默认平台页，发布前必须改成你自己的`);
    }
  }
}

// app.lock.json：机器面（模板版本 + Studio 版本 + 绑定）。
// 兼容性由 Studio 线上版本 + 发布前同步保证；这里不判断 Studio 版本。
const LOCK_KEYS = new Set(['template', 'studio', 'bundle_id', 'crm']);
for (const k of Object.keys(lock)) {
  if (!LOCK_KEYS.has(k)) errors.push(`app.lock.json 不接受字段 "${k}"`);
}
const template = lock.template;
if (!template || typeof template !== 'object' || Array.isArray(template)) {
  errors.push('app.lock.json: template 必须是对象');
} else {
  for (const k of Object.keys(template)) {
    if (k !== 'version' && k !== 'sha') errors.push(`app.lock.json: template 不接受字段 "${k}"`);
  }
  if (typeof template.version !== 'string' || !template.version.trim()) {
    errors.push('app.lock.json: template.version 必填');
  }
  if (typeof template.sha !== 'string') {
    errors.push('app.lock.json: template.sha 必须是字符串');
  } else if (template.sha && !/^[0-9a-f]{40}$/i.test(template.sha)) {
    errors.push('app.lock.json: template.sha 必须是 40 位 commit sha（或空串，模板 seed）');
  } else if (!template.sha) {
    warnings.push('app.lock.json: template.sha 为空（仅模板 seed 允许；租户构建必须写实际 main sha）');
  }
}
if (typeof lock.studio !== 'string' || !lock.studio.trim()) {
  warnings.push('app.lock.json: studio 为空（仅模板 seed 允许；Studio 产物必须写版本）');
}
// bundle_id：四端必填；macos_ex（macOS 直发）可选，缺省 = macos + ".ex"。
// 直发与商店必须不同 id，否则同机不能并存（原 Apple app 也是分开的）。
const bundleId = { ...(lock.bundle_id ?? {}) };
if (!bundleId.macos_ex && typeof bundleId.macos === 'string' && bundleId.macos) {
  bundleId.macos_ex = `${bundleId.macos}.ex`;
}
for (const p of ['android', 'ios', 'macos', 'windows']) {
  const v = bundleId[p];
  if (!v) errors.push(`app.lock.json: bundle_id.${p} 必填`);
  else if (!reverseDns.test(v)) errors.push(`app.lock.json: bundle_id.${p} 必须是反向域名格式（如 com.acme.vpn）`);
  else if (v.startsWith('com.example.')) warnings.push(`bundle_id.${p} 还是示例值（上架前必须改，且上架后不可再改）`);
}
if ('macos_ex' in (lock.bundle_id ?? {})) {
  const v = bundleId.macos_ex;
  if (!v) errors.push('app.lock.json: bundle_id.macos_ex 不能为空（不填就删掉这个键，默认 = macos + ".ex"）');
  else if (!reverseDns.test(v)) errors.push('app.lock.json: bundle_id.macos_ex 必须是反向域名格式（如 com.acme.vpn.ex）');
  else if (v === bundleId.macos) {
    errors.push('app.lock.json: bundle_id.macos_ex 不能等于 macos（直发版与商店版同 id 就无法并存）');
  } else if (['android', 'ios', 'windows'].some((k) => bundleId[k] === v)) {
    errors.push('app.lock.json: bundle_id.macos_ex 不能与其它平台的 bundle_id 重复');
  } else if (v.startsWith('com.example.')) {
    warnings.push('bundle_id.macos_ex 还是示例值（上架前必须改）');
  }
}
const webEntry = join(APP, 'web', 'index.html');
if (!existsSync(webEntry)) errors.push('缺少 app/web/index.html');

// 系统层 CSS：平台契约（目前只有顶部安全区），构建时追加到 app.css 末尾。
// 它不进租户草稿，租户改不坏；文件本身缺失就是模板坏了。
const SYSTEM_CSS_PATH = join(ROOT, 'sdk', 'design', 'system.css');
if (!existsSync(SYSTEM_CSS_PATH)) errors.push('缺少 sdk/design/system.css（系统层 CSS：顶部安全区契约）');

// SDK 是平台实现，只在 sdk/web；构建时注入 dist/web。app/web 里出现同名文件会盖住注入，
// 也会把平台代码带回租户设计面，直接判错。
for (const file of SDK_WEB_FILES) {
  if (!existsSync(join(SDK_WEB, file))) errors.push(`缺少 sdk/web/${file}`);
  if (existsSync(join(APP, 'web', file))) {
    errors.push(`app/web/${file} 不应存在：SDK 只在 sdk/web，构建时注入 dist/web`);
  }
  if (file === 'shell-guard.js' && existsSync(join(APP, 'web', 'bridge.js'))) {
    errors.push('app/web/bridge.js 已废弃：无壳时只保留 fail-closed 的 shell-guard.js');
  }
}

// UI 必须自包含：不允许外链脚本/样式（离线也要能用）
const html = existsSync(webEntry) ? readFileSync(webEntry, 'utf8') : '';
const external = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]);
if (external.length) errors.push(`app/web/index.html 引用了外部资源（离线不可用）：${external.join(', ')}`);

// ── crm.base / crm.id 构建期门禁（clients.md §7.1）──
// 可达 + 已初始化 + 标识一致。不可达在 RELEASE 时阻塞（网络抖动不该红掉每个 PR）；
// 标识不一致是确定的配置错误，任何时候都阻塞。
async function crmGate() {
  if (!crm.base) return;
  const url = `${crm.base}/api/app/v1/meta`;
  let meta;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    meta = await res.json();
  } catch (e) {
    const msg = `CRM 不可达（${url}）：${e.message}${crm.base ? '；检查 crm.base 是否拼错 / 实例是否在线' : ''}`;
    if (RELEASE) errors.push(msg);
    else warnings.push(`${msg}（发布构建会失败）`);
    return;
  }
  if (!meta || !meta.crm_id) {
    const msg = `CRM 尚未初始化（${url} 没有 crm_id）：先在 CRM 完成首次设置`;
    if (RELEASE) errors.push(msg);
    else warnings.push(`${msg}（发布构建会失败）`);
    return;
  }
  if (crm.id && meta.crm_id !== crm.id) {
    errors.push(
      `crm.id 与 CRM 实例不一致：app.lock.json=${crm.id}，${url} 返回 ${meta.crm_id}。` +
      '配错会让用户在别人的 CRM 上注册和付款（clients.md §7.1）',
    );
    return;
  }
  ok(`CRM 实例比对通过（crm_id=${meta.crm_id}）`);
}

if (errors.length) {
  warnings.forEach((w) => warn(w));
  writeValidationReport(false, `${errors.length} 项配置不符合要求`, errors);
  console.error('✗ 配置校验失败：');
  errors.forEach((e) => console.error('   - ' + e));
  process.exit(1);
}

await crmGate();

warnings.forEach((w) => warn(w));
if (errors.length) {
  writeValidationReport(false, `${errors.length} 项配置不符合要求`, errors);
  console.error('✗ 配置校验失败：');
  errors.forEach((e) => console.error('   - ' + e));
  process.exit(1);
}
ok('app/settings.json / app.lock.json / 图标 / logo 校验通过');

if (CHECK_ONLY) {
  writeValidationReport(true, '配置校验通过', []);
  console.log('  ✓ check 模式：未生成产物');
  process.exit(0);
}

// ── 注入 ──
// 品牌载荷/`_brand.js` 统一由 clever-vpn-app/renderer 生成；
// studio 预览用同一份实现（同步副本），不再手写第二份。
const brand = brandPayload(app, { logoUrl, crm });
const brandJsText = appJs(app, { logoUrl, crm });

// 品牌标记：固定素材拷到 web/_brand-logo.<ext>；先清掉上次构建的，避免换格式残留
if (logoPath) {
  for (const f of readdirSync(join(APP, 'web'))) {
    if (f.startsWith('_brand-logo.')) rmSync(join(APP, 'web', f));
  }
  copyFileSync(join(APP, logoPath), join(APP, 'web', logoUrl));
  ok(`拷贝 app/${logoPath} → app/web/${logoUrl}`);
}
writeFileSync(join(APP, 'web', '_brand.js'), brandJsText);
ok('生成 app/web/_brand.js');

// ── 产物 ──
const dist = join(ROOT, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(APP, 'web'), join(dist, 'web'), { recursive: true });
// 平台 SDK：只在 sdk/web 维护；注入到产物，租户设计面/孤儿分支不携带。
for (const file of SDK_WEB_FILES) {
  copyFileSync(join(SDK_WEB, file), join(dist, 'web', file));
}
ok(`注入 sdk/web：${SDK_WEB_FILES.join('、')}`);
// 系统层：追加到 app.css 末尾（页面里的 <link href="app.css"> 不变）。
// 租户的 app.css 原样保留；系统层选择器优先级更高，覆盖不了这一条契约。
appendFileSync(join(dist, 'web', 'app.css'), '\n' + readFileSync(SYSTEM_CSS_PATH, 'utf8'));
ok('追加系统层 CSS → dist/web/app.css（顶部安全区）');
writeFileSync(join(dist, 'web', '_brand.js'), brandJsText);
// 图标唯一输入：各壳的 ci 脚本从 dist/icon.png 生成平台图标，不读 settings.json
if (iconPath) {
  copyFileSync(join(APP, iconPath), join(dist, 'icon.png'));
  ok('拷贝图标 → dist/icon.png');
}

// 平台源图：拷进 dist/icons/ 并写 index.json；壳优先用它，没有就自己从 dist/icon.png 派生
const PLATFORM_INDEX = {
  'android/foreground.png': ['android', 'foreground'],
  'android/background.png': ['android', 'background'],
  'android/monochrome.png': ['android', 'monochrome'],
  'ios/icon.png': ['ios', 'icon'],
  'ios/icon-dark.png': ['ios', 'dark'],
  'ios/icon-tinted.png': ['ios', 'tinted'],
  'macos/icon.png': ['macos', 'icon'],
  'windows/icon.png': ['windows', 'icon'],
};
const iconsIndex = {
  base: 'icon.png',
  color: app.color,
  android: { foreground: null, background: null, monochrome: null },
  ios: { icon: null, dark: null, tinted: null },
  macos: { icon: null },
  windows: { icon: null },
};
for (const p of platformAssets) {
  const rel = p.slice('assets/platform/'.length);
  const [platform, name] = PLATFORM_INDEX[rel];
  const to = join(dist, 'icons', rel);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(APP, p), to);
  iconsIndex[platform][name] = `icons/${rel}`;
}
mkdirSync(join(dist, 'icons'), { recursive: true });
writeFileSync(join(dist, 'icons/index.json'), JSON.stringify(iconsIndex, null, 2) + '\n');
ok(
  platformAssets.length
    ? `平台源图：${platformAssets.length} 个覆盖（${platformAssets.join('、')}）`
    : '平台源图：未提供，全部由 icon 派生',
);

const version = process.env.RELEASE_TAG || process.env.GITHUB_REF_NAME || 'dev';
writeFileSync(join(dist, 'manifest.json'), JSON.stringify({
  name: brand.name,
  version,
  crm: brand.crm,
  bundle_id: bundleId,
  window: windowSize,
  template: lock.template ?? null,
  studio: lock.studio ?? null,
  built_at: new Date().toISOString(),
}, null, 2) + '\n');

ok(`产物输出到 dist/（版本 ${version}）`);
console.log('\n下一步：在 shells/windows / shells/apple / shells/android 中把 dist/web 打进安装包。');
