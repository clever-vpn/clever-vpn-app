/**
 * 检查报告（CI → app-studio）。
 *
 * 契约：clever-vpn-docs `docs/contracts/shared/app-check-report.md`。
 * 只写 JSON，不读环境；报告由 workflow 作为小 artifact 上传，studio 拉取。
 */
import { writeFileSync } from 'node:fs';

export const CHECK_REPORT_VERSION = 1;

const CHECKS = new Set(['web-contract', 'web-smoke', 'validate', 'path-whitelist']);

/** 统一成 `{v, check, ok, summary, items, meta}`；file 为空只返回对象（测试用）。 */
export function makeCheckReport(report) {
  const check = String(report?.check || '');
  if (!CHECKS.has(check)) throw new Error(`未知的检查名：${check}`);
  return {
    v: CHECK_REPORT_VERSION,
    check,
    ok: Boolean(report.ok),
    summary: String(report.summary ?? ''),
    items: (Array.isArray(report.items) ? report.items : [])
      .slice(0, 100)
      .map(normalizeItem)
      .filter((item) => item && item.message),
    meta: report.meta && typeof report.meta === 'object' ? report.meta : {},
  };
}

export function writeCheckReport(file, report) {
  if (!file) return null;
  const out = makeCheckReport(report);
  writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
  return out;
}

function normalizeItem(item) {
  const out = { message: String(item?.message ?? '').slice(0, 4000) };
  if (item.title) out.title = String(item.title).slice(0, 200);
  if (item.path) out.path = String(item.path).slice(0, 300);
  if (Number.isFinite(item.line) && item.line > 0) out.line = Math.floor(item.line);
  if (item.rule) out.rule = String(item.rule).slice(0, 80);
  if (item.hint) out.hint = String(item.hint).slice(0, 1000);
  return out;
}
