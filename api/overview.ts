import type { IncomingMessage, ServerResponse } from 'node:http';
import raw from '../data/service-usage.json' with { type: 'json' };
import { clean, serviceNames } from '../lib/clean.ts';
import { calculateMetrics } from '../lib/metrics.ts';
import type { Trigger } from '../lib/metrics.ts';

const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 2 });
const milliseconds = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

function reason({ period, metric, value, normal }: Trigger): string {
  const when = period === 'today' ? 'today' : 'this week';
  if (metric === 'errorRate') {
    return `error rate ${when} is ${percent.format(value)} vs ${percent.format(normal)} normally`;
  }
  return `p95 latency ${when} is ${milliseconds.format(value)} ms vs ${milliseconds.format(normal)} ms normally`;
}

const { rows, problems, latestDate } = clean(raw);
const problemCounts = Object.fromEntries([...Map.groupBy(problems, (problem) => problem.kind)]
  .map(([kind, entries]) => [kind, entries.length]));
const reports = new Map<string, string>();

if (latestDate !== null) {
  const { today, periods, summary, services } = calculateMetrics(rows, latestDate, serviceNames);
  const serviceList = services.map(({ service, summary, latency, triggers }) => ({
    service, summary, latency, flagged: triggers.length > 0, reasons: triggers.map(reason),
  }));
  const shared = { today, periods, services: serviceList, problemCounts, problems };
  const top = serviceList[0];

  reports.set('', JSON.stringify({
    ...shared, service: null, summary,
    answer: top?.flagged ? `Look at ${top.service}: ${top.reasons[0]}.` : 'No service crossed a worsening threshold.',
  }));

  for (const [index, selected] of services.entries()) {
    const item = serviceList[index];
    reports.set(selected.service, JSON.stringify({
      ...shared, service: selected.service, summary: selected.summary, daily: selected.daily,
      answer: item.flagged ? `Look at ${item.service}: ${item.reasons[0]}.` : `${item.service} did not cross a worsening threshold.`,
    }));
  }
}

export default function overview(request: IncomingMessage, response: ServerResponse): void {
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (reports.size === 0) {
    response.statusCode = 500;
    response.end(JSON.stringify({ error: 'Service usage data has no valid dates.' }));
    return;
  }

  const service = new URLSearchParams(request.url?.split('?', 2)[1]).get('service');
  const report = service === '' ? undefined : reports.get(service ?? '');
  if (report === undefined) {
    response.statusCode = 404;
    response.end(JSON.stringify({ error: `Unknown service: ${service || '(empty)'}` }));
    return;
  }
  response.end(report);
}
