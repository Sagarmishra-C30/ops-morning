import type { IncomingMessage, ServerResponse } from 'node:http';
import raw from '../data/service-usage.json' with { type: 'json' };
import { clean, serviceNames } from '../lib/clean.ts';
import { calculateMetrics, findMissingServiceDays } from '../lib/metrics.ts';
import type { Trigger } from '../lib/metrics.ts';

const percent = new Intl.NumberFormat('en', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const milliseconds = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

function reason({ period, metric, value, normal }: Trigger): string {
  const when = period === 'today' ? 'today' : 'this week';
  if (metric === 'errorRate') {
    return `error rate ${when} is ${percent.format(value)} vs ${percent.format(normal)} normally`;
  }
  return `p95 latency ${when} is ${milliseconds.format(value)}\u00a0ms vs ${milliseconds.format(normal)}\u00a0ms normally`;
}

type Summary = ReturnType<typeof calculateMetrics>['summary'];

function relativeChange(week: number | null, normal: number | null): number | null {
  return week === null || normal === null || normal === 0 ? null : (week - normal) / normal;
}

function changes({ week, normal }: Summary) {
  const weekRate = week.errorRate.value;
  const normalRate = normal.errorRate.value;
  return {
    errorRatePoints: weekRate === null || normalRate === null ? null : (weekRate - normalRate) * 100,
    requestsPerDayRate: relativeChange(week.requestsPerDay.value, normal.requestsPerDay.value),
    costPerDayRate: relativeChange(week.costPerDay.value, normal.costPerDay.value),
  };
}

function buildReports(source: unknown, date?: string): Map<string, string> {
  const { rows, problems, latestDate } = clean(source);
  const reports = new Map<string, string>();
  if (latestDate === null) return reports;

  const problemCounts = Object.fromEntries([...Map.groupBy(problems, (problem) => problem.kind)]
    .map(([kind, entries]) => [kind, entries.length]));
  const { today, periods, summary, services } = calculateMetrics(rows, date ?? latestDate, serviceNames);
  const serviceList = services.map(({ service, summary, latency, triggers }) => ({
    service, summary, latency, flagged: triggers.length > 0, reasons: triggers.map(reason),
  }));
  const missingServiceDays = findMissingServiceDays(rows, today, serviceNames);
  const shared = { today, periods, services: serviceList, problemCounts, problems, missingServiceDays };
  const top = serviceList[0];
  const unreported = serviceList.filter(({ summary }) => summary.week.requestsPerDay.reported === 0)
    .map(({ service }) => service);
  const allAnswer = top?.flagged ? `Look at ${top.service}: ${top.reasons[0]}.`
    : unreported.length > 0 ? `No data this week for ${unreported.join(', ')}.`
      : `All ${serviceList.length} services are steady.`;

  reports.set('', JSON.stringify({
    ...shared, service: null, summary, changes: changes(summary),
    answer: allAnswer,
  }));

  for (const [index, selected] of services.entries()) {
    const item = serviceList[index];
    reports.set(selected.service, JSON.stringify({
      ...shared, service: selected.service, summary: selected.summary, changes: changes(selected.summary), daily: selected.daily,
      answer: item.flagged ? `Look at ${item.service}: ${item.reasons[0]}.`
        : unreported.includes(item.service) ? `No data this week for ${item.service}.`
          : `${item.service} is steady.`,
    }));
  }
  return reports;
}

export function createOverview(source: unknown, date?: string) {
  const reports = buildReports(source, date);

  return function overview(request: IncomingMessage, response: ServerResponse): void {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (reports.size === 0) {
      response.statusCode = 500;
      response.end(JSON.stringify({ error: 'Service usage data has no valid dates.' }));
      return;
    }

    const service = new URL(request.url ?? '', 'http://localhost').searchParams.get('service');
    const report = service === '' ? undefined : reports.get(service ?? '');
    if (report === undefined) {
      response.statusCode = 404;
      response.end(JSON.stringify({ error: `Unknown service: ${service || '(empty)'}` }));
      return;
    }
    response.end(report);
  };
}

export default createOverview(raw);
