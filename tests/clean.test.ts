import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clean } from '../lib/clean.ts';

const row = {
  date: '2026-10-01', service: 'auth-api', region: 'ap-south-1',
  requests: 100, errors: 3, p95_ms: 42, cost_usd: 5,
};

test('the source is an array of row objects', () => {
  assert.equal(clean(row).problems[0].kind, 'invalid-file');
  const result = clean([null, row]);
  assert.deepEqual(result.rows, [row]);
  assert.deepEqual(result.problems[0].rows, [{ rowNumber: 1, raw: null }]);
});

const invalidValues = [
  ['date', '2026-02-29', 'an impossible calendar date'],
  ['date', '2026-10-1', 'a date without the required date format'],
  ['service', '', 'an empty service'],
  ['region', 7, 'a non-text region'],
  ['region', '  ', 'a blank region'],
  ['requests', '100', 'requests given as text'],
  ['requests', 100.5, 'fractional requests'],
  ['requests', -1, 'negative requests'],
  ['requests', Number.MAX_SAFE_INTEGER + 1, 'an unsafe request count'],
  ['errors', 2.5, 'fractional errors'],
  ['errors', -1, 'negative errors'],
  ['errors', 101, 'more errors than requests'],
  ['p95_ms', -1, 'negative latency'],
  ['p95_ms', undefined, 'an absent latency field'],
  ['cost_usd', NaN, 'a non-finite cost'],
  ['cost_usd', null, 'a non-numeric cost'],
] as const;

for (const [field, value, description] of invalidValues) {
  test(`${description} excludes the row and reports the source`, () => {
    const raw = { ...row, [field]: value };
    const result = clean([raw]);
    assert.deepEqual(result.rows, []);
    assert.equal(result.problems[0].kind, 'invalid-row');
    assert.ok(result.problems[0].message.includes(field));
    assert.deepEqual(result.problems[0].rows, [{ rowNumber: 1, raw }]);
  });
}

test('a non-empty region needs no naming pattern', () => {
  const raw = { ...row, region: 'north' };
  assert.deepEqual(clean([raw]), { rows: [raw], problems: [], latestDate: '2026-10-01' });
});

test('extra fields are ignored and do not make otherwise identical rows distinct', () => {
  const extra = { ...row, note: { imported: true } };
  const result = clean([extra]);
  assert.deepEqual(result.rows, [row]);
  assert.deepEqual(result.problems, []);
  const repeated = clean([row, extra]);
  assert.deepEqual(repeated.rows, [row]);
  assert.equal(repeated.problems[0].kind, 'duplicate');
});

test('null latency preserves the row and reports the missing reading', () => {
  const raw = { ...row, p95_ms: null };
  const result = clean([raw]);
  assert.deepEqual(result.rows, [raw]);
  assert.equal(result.problems[0].kind, 'missing-latency');
  assert.deepEqual(result.problems[0].rows, [{ rowNumber: 1, raw }]);
});

test('negative cost is excluded while the row and the original amount are preserved', () => {
  const raw = { ...row, cost_usd: -5 };
  const result = clean([raw]);
  assert.deepEqual(result.rows, [{ ...row, cost_usd: null }]);
  assert.equal(result.problems[0].kind, 'negative-cost');
  assert.deepEqual(result.problems[0].rows, [{ rowNumber: 1, raw }]);
  assert.equal(raw.cost_usd, -5);
});

test('an identical duplicate contributes one row and both originals are visible', () => {
  const second = { ...row };
  const result = clean([row, second]);
  assert.deepEqual(result.rows, [row]);
  assert.equal(result.problems[0].kind, 'duplicate');
  assert.deepEqual(result.problems[0].rows, [{ rowNumber: 1, raw: row }, { rowNumber: 2, raw: second }]);
});

test('conflicting same-day rows are reported instead of choosing a winner', () => {
  const second = { ...row, requests: 200 };
  const result = clean([row, second]);
  assert.deepEqual(result.rows, []);
  assert.equal(result.problems[0].kind, 'conflicting-rows');
  assert.deepEqual(result.problems[0].rows, [{ rowNumber: 1, raw: row }, { rowNumber: 2, raw: second }]);
});

test('an unknown service stays excluded and is reported with its original name', () => {
  const raw = { ...row, date: '2026-10-19', service: 'Payments-API' };
  const regular = { ...raw, service: 'payments-api' };
  const result = clean([regular, raw]);
  assert.deepEqual(result.rows, [regular]);
  assert.equal(result.problems[0].kind, 'unknown-service');
  assert.equal(result.problems[0].message, 'Unknown service Payments-API. Row excluded.');
  assert.deepEqual(result.problems[0].rows, [{ rowNumber: 2, raw }]);
});

test('out-of-order source rows are reported and keep their calendar dates', () => {
  const later = { ...row, date: '2026-10-02' };
  const result = clean([later, row]);
  assert.equal(result.latestDate, '2026-10-02');
  assert.deepEqual(result.rows, [row, later]);
  assert.equal(result.problems[0].kind, 'out-of-order');
  assert.deepEqual(result.problems[0].rows, [{ rowNumber: 1, raw: later }, { rowNumber: 2, raw: row }]);
});
