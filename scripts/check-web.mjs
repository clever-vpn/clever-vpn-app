#!/usr/bin/env node
/**
 * web/ 契约校验 CLI —— runWebCheck() 的读盘包装（判决逻辑全在 scripts/lib/web-check.mjs）
 *
 * 用法：
 *   node scripts/check-web.mjs                       # 只看结果
 *   node scripts/check-web.mjs --report r.json       # 同时写出报告（CI artifact）
 *   node scripts/check-web.mjs --template            # 模板复用契约（品牌/运行行为/可访问性等；默认模板验证用）
 *   node scripts/check-web.mjs --root test/fixtures  # 换仓库根（只给测试用）
 *
 * 退出码：0 = 通过（允许 warn），1 = 有违规，2 = 用法/环境错误。
 *
 * 定位：发布硬门禁（app-validate.yml / template-validate.yml 的 web-contract job）。只做平台/运行/安全/打包的静态判定；
 * 品牌/设计系统/视觉/导航/功能完整性不属于发布门禁，租户自行测试。模板复用前另跑 runTemplateCheck()。
 *
 * 租户面在 app/ 下，但闸门的逻辑根仍是 `web/…`：这里收集时剥掉 `app/` 前缀，
 * 判决与报告都不认识 `app/`，所以 WEB_CHECK_ID 与 Studio 副本保持一致。
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runWebCheck, runTemplateCheck, TEXT_EXT, BRIDGE_VERSION } from './lib/web-check.mjs';
import { writeCheckReport } from './lib/check-report.mjs';

const SELF = fileURLToPath(import.meta.url);
const LIB = new URL('./lib/web-check.mjs', import.meta.url);
const REPO = join(dirname(SELF), '..');

const args = process.argv.slice(2);
function argValue(name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
}
const reportPath = argValue('--report');
const ROOT = argValue('--root') ? resolve(process.cwd(), argValue('--root')) : REPO;
const APP = join(ROOT, 'app');

if (!existsSync(join(APP, 'web'))) {
  console.error(`✗ 找不到 ${join(APP, 'web')}`);
  process.exit(2);
}

/** @type {{path:string,content?:string,bytes?:Uint8Array}[]} */
const files = [];
function collect(absDir, prefix) {
  for (const name of readdirSync(absDir).sort()) {
    const abs = join(absDir, name);
    const rel = `${prefix}/${name}`;
    if (statSync(abs).isDirectory()) {
      collect(abs, rel);
      continue;
    }
    const bytes = readFileSync(abs);
    const isText = TEXT_EXT.has(extname(name).toLowerCase());
    files.push({ path: rel, bytes, ...(isText ? { content: bytes.toString('utf8') } : {}) });
  }
}

collect(join(APP, 'web'), 'web');
if (existsSync(join(APP, 'assets'))) collect(join(APP, 'assets'), 'assets');

let appJson = null;
const appJsonPath = join(APP, 'settings.json');
if (existsSync(appJsonPath)) appJson = readFileSync(appJsonPath, 'utf8');

// WEB_CHECK_ID：与 studio 副本对同一份文件算 sha256，前 16 字节；报告里带，便于对屏
const webCheckId = `sha256:${createHash('sha256').update(readFileSync(LIB)).digest('hex').slice(0, 16)}`;

const template = args.includes('--template');
const result = (template ? runTemplateCheck : runWebCheck)({ files, appJson, bridge: BRIDGE_VERSION });

console.log(`\nweb/ ${template ? '模板复用契约' : '发布硬门禁'}校验（bridge@${BRIDGE_VERSION}）`);
console.log(`  ${webCheckId}\n`);
for (const c of result.checks) {
  const mark = c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✗';
  console.log(`  ${mark} ${c.id.padEnd(26)} ${c.detail ?? ''}`);
}
if (result.violations.length) {
  console.log('\n违规：');
  for (const v of result.violations) {
    console.log(`  ${v.path}${v.line ? `:${v.line}` : ''}  [${v.id}] ${v.message}`);
  }
}
console.log(template
  ? '\n  · 模板复用契约只用于默认模板/可分享模板；私有设计发布不跑这一组'
  : '\n  · 这里只判平台/安全/打包；设计、导航、功能完整性与体验请租户自行测试（默认模板由 template-validate 验证）');
console.log(result.ok ? '\n✓ 通过\n' : `\n✗ 未通过（${result.violations.length} 处）\n`);

if (reportPath) {
  const out = reportPath.startsWith('/') ? reportPath : join(ROOT, reportPath);
  writeCheckReport(out, {
    check: 'web-contract',
    ok: result.ok,
    summary: result.ok ? `全部通过（${result.checks.length} 项）` : `${result.violations.length} 处不符合要求`,
    items: result.violations.map((v) => ({
      path: v.path.startsWith('app/') ? v.path : 'app/' + v.path,
      line: v.line,
      rule: v.id,
      message: v.message,
    })),
    meta: {
      bridge: BRIDGE_VERSION,
      web_check_id: webCheckId,
      checks: result.checks,
      toolchain: { runtime: `node ${process.version}`, generator: 'scripts/check-web.mjs@3', engines: [] },
    },
  });
  console.log(`  报告：${reportPath}\n`);
}

process.exit(result.ok ? 0 : 1);
