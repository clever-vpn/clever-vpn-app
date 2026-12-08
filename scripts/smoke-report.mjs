#!/usr/bin/env node
/**
 * 把 Playwright 的 JSON 结果转成统一检查报告（web-smoke）。
 *
 * 契约：clever-vpn-docs `docs/contracts/shared/app-check-report.md`。
 * 只给「哪个页面/用例 + 错误」，不给测试文件路径（那是平台代码，租户/AI 不该改）。
 *
 * 用法：node scripts/smoke-report.mjs <playwright-report.json> <check-report.json>
 * 即使 Playwright 失败也要能跑（workflow 用 if: always()）。
 */
import { readFileSync } from 'node:fs';
import { writeCheckReport } from './lib/check-report.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('用法：node scripts/smoke-report.mjs <playwright-report.json> <check-report.json>');
  process.exit(2);
}

let data = null;
try {
  data = JSON.parse(readFileSync(input, 'utf8'));
} catch (e) {
  // Playwright 都没跑起来：仍然写一份失败报告，让 studio 能看到原因
  writeCheckReport(output, {
    check: 'web-smoke',
    ok: false,
    summary: '页面测试没有跑起来',
    items: [{ title: '测试运行', message: `读不到 Playwright 结果：${e.message}` }],
  });
  console.log(`  报告：${output}（读不到输入）`);
  process.exit(0);
}

const items = [];
const walk = (suite, trail) => {
  const titles = suite.title ? [...trail, suite.title] : trail;
  for (const spec of suite.specs || []) {
    const specTrail = spec.title ? [...titles, spec.title] : titles;
    for (const test of spec.tests || []) {
      const results = test.results || [];
      const last = results[results.length - 1];
      const failed = test.status === 'unexpected' || (last && last.status !== 'passed' && last.status !== 'skipped');
      if (!failed) continue;
      const message =
        last?.error?.message ||
        (Array.isArray(last?.errors) && last.errors[0]?.message) ||
        (Array.isArray(test.errors) && test.errors[0]?.message) ||
        '这个页面测试没通过';
      items.push({ title: specTrail.filter(Boolean).join(' › '), message: String(message) });
    }
  }
  for (const child of suite.suites || []) walk(child, titles);
};
for (const suite of data.suites || []) walk(suite, []);
for (const error of data.errors || []) {
  const message = String(error?.message || error || '');
  if (message) items.push({ title: '测试运行', message });
}

writeCheckReport(output, {
  check: 'web-smoke',
  ok: items.length === 0,
  summary: items.length ? `${items.length} 个页面测试没通过` : '页面行为冒烟通过',
  items,
});
console.log(`  报告：${output}`);
