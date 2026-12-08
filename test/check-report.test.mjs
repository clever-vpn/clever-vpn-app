import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCheckReport, writeCheckReport } from '../scripts/lib/check-report.mjs';

/**
 * 检查报告格式：CI 产出、studio 消费。
 * 契约在 clever-vpn-docs `docs/contracts/shared/app-check-report.md`；
 * 这里只锁三件事：合法检查名、统一外壳、字段长度上限。
 */
test('统一外壳 + 未知检查名直接报错', () => {
  const report = makeCheckReport({
    check: 'web-contract',
    ok: false,
    summary: '1 处不符合要求',
    items: [{ path: 'app/web/index.html', line: 42, rule: 'copy', message: '文案不符合规范' }],
  });
  assert.equal(report.v, 1);
  assert.equal(report.check, 'web-contract');
  assert.equal(report.items[0].line, 42);
  assert.throws(() => makeCheckReport({ check: 'nope', ok: true }), /未知的检查名/);
});

test('没有 message 的条目被丢掉，超长字段截断', () => {
  const report = makeCheckReport({
    check: 'web-smoke',
    ok: false,
    items: [{ title: '首页' }, { message: 'x'.repeat(5000), path: 'p'.repeat(400) }],
  });
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].message.length, 4000);
  assert.equal(report.items[0].path.length, 300);
});

test('写文件是 JSON 且能被读回', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-report-'));
  const file = join(dir, 'check-report.json');
  writeCheckReport(file, { check: 'validate', ok: true, summary: '配置校验通过' });
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(parsed.check, 'validate');
  assert.equal(parsed.ok, true);
});
