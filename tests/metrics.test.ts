import assert from 'node:assert/strict';
import { test } from 'node:test';
import raw from '../data/service-usage.json' with { type: 'json' };
import { clean } from '../lib/clean.ts';
import type { Row } from '../lib/clean.ts';
import { calculateMetrics } from '../lib/metrics.ts';

const today = '2026-10-14';

function row(day: number, overrides: Partial<Row> = {}): Row {
  return {
    date: `2026-10-${String(day).padStart(2, '0')}`, service: 'search', region: 'ap-southeast-1',
    requests: 1000, errors: 4, p95_ms: 100, cost_usd: 10, ...overrides,
  };
}

test('normal and this week occupy separate seven-day windows ending on today', () => {
  const result = calculateMetrics([row(1, { requests: 200 }), row(7, { requests: 400 }),
    row(8, { requests: 600 }), row(14, { requests: 800 }), row(15, { requests: 10000 })], today);
  assert.deepEqual(result.periods, {
    normal: { start: '2026-10-01', end: '2026-10-07' },
    week: { start: '2026-10-08', end: '2026-10-14' },
  });
  assert.deepEqual(result.summary.normal.requestsPerDay, { value: 300, reported: 2, expected: 7 });
  assert.deepEqual(result.summary.week.requestsPerDay, { value: 700, reported: 2, expected: 7 });
});

test('each service averages its own reported days before its requests and cost are added', () => {
  const result = calculateMetrics([
    row(8, { requests: 100, errors: 2, cost_usd: 8 }),
    row(9, { requests: 300, errors: 6, cost_usd: null }),
    row(9, { service: 'ledger', requests: 600, errors: 2, cost_usd: 12 }),
  ], today);
  assert.deepEqual(result.summary.week, {
    errorRate: { value: 0.01, reported: 3, expected: 14 },
    requestsPerDay: { value: 800, reported: 3, expected: 14 },
    costPerDay: { value: 20, reported: 2, expected: 14 },
  });
  const search = result.services.find((entry) => entry.service === 'search');
  assert.deepEqual(search?.summary.week, {
    errorRate: { value: 0.02, reported: 2, expected: 7 },
    requestsPerDay: { value: 200, reported: 2, expected: 7 },
    costPerDay: { value: 8, reported: 1, expected: 7 },
  });
  assert.deepEqual(search?.daily.find((day) => day.date === '2026-10-10'), { date: '2026-10-10', row: null });
});

test('a reported zero contributes to an average while missing values stay missing', () => {
  const result = calculateMetrics([row(8, { requests: 0, errors: 0, p95_ms: null, cost_usd: 0 }),
    row(9, { requests: 100, errors: 2, p95_ms: null, cost_usd: 4 })], today);
  assert.deepEqual(result.summary.week.requestsPerDay, { value: 50, reported: 2, expected: 7 });
  assert.deepEqual(result.summary.week.costPerDay, { value: 2, reported: 2, expected: 7 });
  assert.deepEqual(result.summary.normal.requestsPerDay, { value: null, reported: 0, expected: 7 });
  assert.deepEqual(result.services[0].latency.week, { value: null, reported: 0, expected: 7 });
  assert.equal(result.services[0].daily.find((day) => day.date === '2026-10-08')?.row?.errorRate, null);
  assert.deepEqual(result.services[0].triggers, []);
});

test('an entire week without requests or valid costs has no rate or cost average', () => {
  const result = calculateMetrics([row(8, { requests: 0, errors: 0, cost_usd: null })], today);
  assert.deepEqual(result.summary.week.errorRate, { value: null, reported: 1, expected: 7 });
  assert.deepEqual(result.summary.week.costPerDay, { value: null, reported: 0, expected: 7 });
});

test('today can cross both inclusive error limits before this week crosses them', () => {
  const [search] = calculateMetrics([row(1), row(8), row(14, { errors: 6 })], today).services;
  assert.deepEqual(search.triggers, [{ period: 'today', metric: 'errorRate', value: 0.006, normal: 0.004 }]);
  assert.equal(search.summary.week.errorRate.value, 0.005);
});

test('this week can flag the service when today has returned to normal', () => {
  const [search] = calculateMetrics([row(1), row(8, { errors: 12 }), row(14)], today).services;
  assert.deepEqual(search.triggers, [{ period: 'week', metric: 'errorRate', value: 0.008, normal: 0.004 }]);
});

test('the error threshold needs both the relative and the percentage-point increase', () => {
  const [smallAbsolute] = calculateMetrics([row(1, { errors: 1 }), row(14, { errors: 2 })], today).services;
  const [smallRelative] = calculateMetrics([row(1, { errors: 10 }), row(14, { errors: 13 })], today).services;
  assert.deepEqual(smallAbsolute.triggers, []);
  assert.deepEqual(smallRelative.triggers, []);
});

test('weekly p95 is the median of reported daily values and uses both inclusive latency limits', () => {
  const [search] = calculateMetrics([
    row(1, { p95_ms: 80 }), row(2, { p95_ms: 120 }), row(3, { p95_ms: null }),
    row(8, { p95_ms: 140 }), row(9, { p95_ms: 150 }), row(14, { p95_ms: 400 }),
  ], today).services;
  assert.deepEqual(search.latency, {
    normal: { value: 100, reported: 2, expected: 7 }, week: { value: 150, reported: 3, expected: 7 },
  });
  assert.deepEqual(search.triggers, [
    { period: 'today', metric: 'p95Ms', value: 400, normal: 100 },
    { period: 'week', metric: 'p95Ms', value: 150, normal: 100 },
  ]);
});

test('the latency threshold needs both the relative and millisecond increase', () => {
  const [smallAbsolute] = calculateMetrics([row(1, { p95_ms: 25 }), row(14, { p95_ms: 50 })], today).services;
  const [smallRelative] = calculateMetrics([row(1, { p95_ms: 200 }), row(14, { p95_ms: 250 })], today).services;
  assert.deepEqual(smallAbsolute.triggers, []);
  assert.deepEqual(smallRelative.triggers, []);
});

test('flags rank by their largest qualifying relative increase before the alphabetical steady list', () => {
  const [reports, search, auth, ledger] = calculateMetrics([
    row(1, { service: 'ledger' }), row(14, { service: 'ledger' }),
    row(1), row(14, { errors: 8, p95_ms: 150 }),
    row(1, { service: 'auth-api' }), row(14, { service: 'auth-api' }),
    row(1, { service: 'reports' }), row(14, { service: 'reports', p95_ms: 250 }),
  ], today).services;
  assert.deepEqual([reports.service, search.service, auth.service, ledger.service], ['reports', 'search', 'auth-api', 'ledger']);
});

test('a qualifying rise from zero ranks first and equal rises are alphabetical', () => {
  const result = calculateMetrics([
    row(1), row(14, { errors: 8 }),
    row(1, { service: 'reports', errors: 0 }), row(14, { service: 'reports', errors: 2 }),
    row(1, { service: 'ledger', errors: 0 }), row(14, { service: 'ledger', errors: 2 }),
  ], today);
  assert.deepEqual(result.services.map(({ service }) => service), ['ledger', 'reports', 'search']);
  assert.deepEqual(result.services[0].triggers[0], { period: 'week', metric: 'errorRate', value: 0.002, normal: 0 });
});

test('the real file has no flags on October 20 and flags search on October 21', () => {
  const { rows } = clean(raw);
  const flagged = (date: string) => calculateMetrics(rows, date).services
    .filter(({ triggers }) => triggers.length > 0).map(({ service }) => service);
  assert.deepEqual(flagged('2026-10-20'), []);
  assert.deepEqual(flagged('2026-10-21'), ['search']);
});
