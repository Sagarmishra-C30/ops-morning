import assert from 'node:assert/strict';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import overview, { createOverview } from '../api/overview.ts';
import raw from '../data/service-usage.json' with { type: 'json' };

function requestOverview(context: TestContext, url: string, handler = overview) {
  const request = new IncomingMessage(new Socket());
  request.url = url;
  const response = new ServerResponse(request);
  const end = context.mock.method(response, 'end');
  handler(request, response);
  assert.equal(response.getHeader('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(end.mock.callCount(), 1);
  return { status: response.statusCode, body: JSON.parse(String(end.mock.calls[0].arguments[0])) };
}

test('the real handler includes all services, bounded rates, finite totals, and a clear unknown-service error', (context) => {
  const response = requestOverview(context, '/api/overview');
  assert.equal(response.status, 200);
  const { body } = response;
  assert.deepEqual(body.services.map((entry: { service: string }) => entry.service).sort(), [
    'auth-api', 'ledger', 'media-resize', 'notifications', 'payments-api', 'reports', 'search', 'web-gateway',
  ]);
  assert.equal(body.service, null);
  assert.equal('daily' in body, false);
  for (const { summary } of [body, ...body.services]) {
    for (const period of [summary.normal, summary.week]) {
      assert.ok(Number.isFinite(period.errorRate.value));
      assert.ok(period.errorRate.value >= 0 && period.errorRate.value <= 1);
      assert.ok(Number.isFinite(period.requestsPerDay.value));
      assert.ok(Number.isFinite(period.costPerDay.value));
    }
  }

  const unknown = requestOverview(context, '/api/overview?service=unknown');
  assert.equal(unknown.status, 404);
  assert.match(unknown.body.error, /unknown service/i);
});

test('the service filter selects the summary and daily data and preserves a missing day', (context) => {
  const all = requestOverview(context, '/api/overview');
  const selected = requestOverview(context, '/api/overview?note=day?&service=web-gateway');
  assert.equal(selected.status, 200);
  assert.equal(selected.body.service, 'web-gateway');
  assert.equal(selected.body.answer, 'web-gateway is steady.');
  assert.deepEqual(selected.body.summary, all.body.services.find((entry: { service: string }) => entry.service === 'web-gateway').summary);
  assert.ok(selected.body.daily.some((day: { date: string; row: unknown }) => day.date === '2026-10-19' && day.row === null));
  assert.ok(selected.body.daily.every((day: { row: { service: string; errorRate: number } | null }) => day.row === null
    || (day.row.service === 'web-gateway' && Number.isFinite(day.row.errorRate) && day.row.errorRate >= 0 && day.row.errorRate <= 1)));
  assert.ok(selected.body.summary.normal.requestsPerDay.reported < selected.body.summary.normal.requestsPerDay.expected);
});

test('the overview gives a plain steady message when all eight services are steady', (context) => {
  const { body } = requestOverview(context, '/api/overview', createOverview(raw, '2026-10-20'));
  assert.equal(body.answer, 'All 8 services are steady.');
});

test('a service that reported normally but has no rows this week shows no data', (context) => {
  const fields = { region: 'ap-southeast-1', requests: 1000, errors: 10, p95_ms: 100, cost_usd: 5 };
  const handler = createOverview([
    { ...fields, date: '2026-10-07', service: 'search' },
    { ...fields, date: '2026-10-14', service: 'ledger' },
  ]);
  const selected = requestOverview(context, '/api/overview?service=search', handler);
  assert.equal(selected.body.answer, 'No data this week for search.');
  assert.equal(selected.body.summary.normal.requestsPerDay.reported, 1);
  assert.equal(selected.body.summary.week.requestsPerDay.reported, 0);
  const all = requestOverview(context, '/api/overview', handler);
  assert.match(all.body.answer, /^No data this week for .*\bsearch\b/);
  assert.doesNotMatch(all.body.answer, /\bledger\b/);
});

test('the API gives relative per-day changes and error-rate change in percentage points', (context) => {
  const fieldValues = { service: 'search', region: 'ap-southeast-1', p95_ms: 100 };
  const handler = createOverview([
    { ...fieldValues, date: '2026-10-07', requests: 1000, errors: 10, cost_usd: 5 },
    { ...fieldValues, date: '2026-10-14', requests: 1500, errors: 30, cost_usd: 3 },
  ]);
  const expected = { errorRatePoints: 1, requestsPerDayRate: 0.5, costPerDayRate: -0.4 };
  assert.deepEqual(requestOverview(context, '/api/overview', handler).body.changes, expected);
  assert.deepEqual(requestOverview(context, '/api/overview?service=search', handler).body.changes, expected);
  assert.deepEqual(requestOverview(context, '/api/overview?service=ledger', handler).body.changes, {
    errorRatePoints: null, requestsPerDayRate: null, costPerDayRate: null,
  });
});

test('the handler exposes the alert reason and sources for the reported data problems', (context) => {
  const { body } = requestOverview(context, '/api/overview');
  assert.ok(body.services[0].flagged);
  assert.ok(body.answer.includes(body.services[0].service));
  assert.match(body.answer, /1,389\u00a0ms vs 264\u00a0ms/);
  assert.match(body.services[0].reasons[0], /(?:this week|today).*vs.*normally/);
  assert.ok(body.services[0].reasons.includes('error rate this week is 2.70% vs 0.84% normally'));
  const disputed = body.problems.find((problem: { kind: string }) => problem.kind === 'unknown-service');
  assert.match(disputed.message, /unknown service Payments-API/i);
  assert.equal(disputed.rows[0].rowNumber, 152);
  assert.equal(disputed.rows[0].raw.service, 'Payments-API');
  const missingLatency = body.problems.filter((problem: { kind: string }) => problem.kind === 'missing-latency');
  assert.deepEqual(missingLatency.map((problem: { rows: { rowNumber: number }[] }) => problem.rows[0].rowNumber), [38, 114]);
  assert.ok(body.problemCounts.duplicate > 0);
  assert.ok(body.problemCounts['negative-cost'] > 0);
  assert.ok(body.problemCounts['missing-latency'] > 0);
  assert.deepEqual(body.missingServiceDays, [{ date: '2026-10-19', service: 'web-gateway' }]);
});
