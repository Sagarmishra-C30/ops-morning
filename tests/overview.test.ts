import assert from 'node:assert/strict';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import overview from '../api/overview.ts';

function requestOverview(context: TestContext, url: string) {
  const request = new IncomingMessage(new Socket());
  request.url = url;
  const response = new ServerResponse(request);
  const end = context.mock.method(response, 'end');
  overview(request, response);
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
  const selected = requestOverview(context, '/api/overview?service=web-gateway');
  assert.equal(selected.status, 200);
  assert.equal(selected.body.service, 'web-gateway');
  assert.deepEqual(selected.body.summary, all.body.services.find((entry: { service: string }) => entry.service === 'web-gateway').summary);
  assert.ok(selected.body.daily.some((day: { date: string; row: unknown }) => day.date === '2026-10-19' && day.row === null));
  assert.ok(selected.body.daily.every((day: { row: { service: string; errorRate: number } | null }) => day.row === null
    || (day.row.service === 'web-gateway' && Number.isFinite(day.row.errorRate) && day.row.errorRate >= 0 && day.row.errorRate <= 1)));
  assert.ok(selected.body.summary.normal.requestsPerDay.reported < selected.body.summary.normal.requestsPerDay.expected);
});

test('the handler exposes the alert reason and sources for the reported data problems', (context) => {
  const { body } = requestOverview(context, '/api/overview');
  assert.ok(body.services[0].flagged);
  assert.ok(body.answer.includes(body.services[0].service));
  assert.match(body.services[0].reasons[0], /(?:this week|today).*vs.*normally/);
  const disputed = body.problems.find((problem: { kind: string }) => problem.kind === 'unknown-service');
  assert.match(disputed.message, /unknown service Payments-API/i);
  assert.equal(disputed.rows[0].rowNumber, 152);
  assert.equal(disputed.rows[0].raw.service, 'Payments-API');
  const missingLatency = body.problems.filter((problem: { kind: string }) => problem.kind === 'missing-latency');
  assert.deepEqual(missingLatency.map((problem: { rows: { rowNumber: number }[] }) => problem.rows[0].rowNumber), [38, 114]);
  assert.ok(body.problemCounts.duplicate > 0);
  assert.ok(body.problemCounts['negative-cost'] > 0);
  assert.ok(body.problemCounts['missing-latency'] > 0);
});
