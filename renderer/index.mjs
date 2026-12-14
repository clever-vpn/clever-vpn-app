/**
 * clever-vpn-app 的共享 settings 渲染器（真源）。
 *
 * 为什么放在 app 仓根目录：
 *   · 最终产物由 app 仓 workflow 的 scripts/build.mjs 生成；
 *   · studio 预览必须用同一套口径，但它不能改这个文件；
 *   · 设计分支只允许 app/**，studio/build 是 main tree + app/** overlay，
 *     所以根目录 renderer 永远来自 main，不会被租户设计覆盖。
 *
 * P0 只收口品牌 payload；P1 再把 theme/copy 的 settings 扩展进来。
 * 纯 ESM、零依赖、无 Node API，Worker 预览与 Node 构建都能直接 import。
 */

export const RENDERER_VERSION = '2';

const str = (v) => (typeof v === 'string' ? v : '');

/** 把一个可能是 JSON 文本、也可能是对象的 app/settings.json 统一成对象。 */
function appObject(input) {
  if (typeof input === 'string') {
    const parsed = JSON.parse(input);
    return parsed && typeof parsed === 'object' ? parsed : {};
  }
  return input && typeof input === 'object' ? input : {};
}

/**
 * `assets/logo.svg` 等 logo 是 app/ 内的固定素材，不在 settings.json 里。
 * 产物内的相对 URL：assets/ 下的构建时拷成 `_brand-logo.<ext>`；web/ 下的原样。
 * 其它路径（含绝对路径/`..`/不支持的扩展名）返回空串，由构建侧报错。
 */
export function logoUrlOf(value) {
  const p = str(value);
  if (!p || p.startsWith('/') || p.includes('\\') || p.split('/').some((s) => s === '..')) return '';
  if (p.startsWith('assets/')) {
    const ext = p.slice(p.lastIndexOf('.') + 1).toLowerCase();
    return ext === 'png' || ext === 'svg' ? `_brand-logo.${ext}` : '';
  }
  if (p.startsWith('web/')) return p.slice('web/'.length);
  return '';
}

/**
 * settings.json → window.BRAND 的载荷。只取白名单字段；
 * crm 来自 app.lock.json（机器面），不来自租户 settings。
 * 平台/构建参数（bundle_id/kit_version/...）永远不会泄漏。
 *
 * @param {Record<string, unknown>|string} input
 * @param {{logoUrl?: string, crmBase?: string, crm?: {base?: string, id?: string}}} [options]
 */
export function brandPayload(input, options = {}) {
  const app = appObject(input);
  const lockCrm = options.crm && typeof options.crm === 'object' ? options.crm : {};
  const links = {};
  if (app.links && typeof app.links === 'object') {
    for (const key of ['terms', 'privacy', 'support', 'website']) {
      if (typeof app.links[key] === 'string') links[key] = app.links[key];
    }
  }
  return {
    name: str(app.name),
    short_name: str(app.short_name) || str(app.name),
    tagline: str(app.tagline),
    color: str(app.color),
    logo: options.logoUrl !== undefined ? str(options.logoUrl) : logoUrlOf(app.logo),
    crm: {
      base: options.crmBase !== undefined ? str(options.crmBase) : str(lockCrm.base),
      id: str(lockCrm.id),
    },
    links,
  };
}

/**
 * settings.json → window.SETTINGS 的主题部分（P1）。
 * 只读取受控字段；未知字段/非法值由构建与闸门拒绝，这里负责投影。
 *
 * @param {Record<string, unknown>|string} input
 */
export function settingsPayload(input) {
  const app = appObject(input);
  // 干净模型：theme 在 settings.json 顶层；不再有 settings.theme 嵌套。
  const rawTheme = app.theme && typeof app.theme === 'object' ? app.theme : {};
  const preset = ['system', 'light', 'dark'].includes(rawTheme.preset) ? rawTheme.preset : 'system';
  const rawColors = rawTheme.colors && typeof rawTheme.colors === 'object' ? rawTheme.colors : {};
  const colors = {};
  for (const key of ['accent', 'background', 'surface', 'text']) {
    colors[key] = str(rawColors[key]);
  }
  return { theme: { preset, colors } };
}

/**
 * 生成最终/预览共用的 `_brand.js`。
 * header 默认用同一句，保证 preview 与 build 的字节一致；调用方不应再各写一份注释。
 *
 * @param {Record<string, unknown>|string} input
 * @param {{logoUrl?: string, crmBase?: string, crm?: {base?: string, id?: string}, header?: string}} [options]
 */
export function brandJs(input, options = {}) {
  const brand = brandPayload(input, options);
  const header = options.header || '/* 由 clever-vpn-app renderer 从 settings.json 生成，请勿手改 */';
  return `${header}\nwindow.BRAND = ${JSON.stringify(brand, null, 2)};\n`;
}

/**
 * `_brand.js` 的 P1 形态：同一份文件同时注入 BRAND 与 SETTINGS。
 * 页面仍只加载 `_brand.js`，preview/build 不再各生成一份 settings。
 *
 * @param {Record<string, unknown>|string} input
 * @param {{logoUrl?: string, crmBase?: string, crm?: {base?: string, id?: string}, header?: string}} [options]
 */
export function appJs(input, options = {}) {
  const brand = brandPayload(input, options);
  const settings = settingsPayload(input);
  const header = options.header || '/* 由 clever-vpn-app renderer 从 settings.json 生成，请勿手改 */';
  return `${header}\nwindow.BRAND = ${JSON.stringify(brand, null, 2)};\nwindow.SETTINGS = ${JSON.stringify(settings, null, 2)};\n`;
}
