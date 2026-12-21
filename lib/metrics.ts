import type { Row } from './clean.ts';

const WEEK_DAYS = 7;
const NORMAL = { start: -13, end: -7 };
const THIS_WEEK = { start: -6, end: 0 };
const RELATIVE_INCREASE = 0.5;
const ERROR_RATE_INCREASE = 0.002;
const P95_INCREASE_MS = 50;

type Limits = { start: number; end: number };
type Measure = { value: number | null; reported: number; expected: number };
type Period = {
  errorRate: Measure;
  requestsPerDay: Measure;
  costPerDay: Measure;
};

type Comparison = 'week' | 'today';
type Metric = 'errorRate' | 'p95Ms';
export type Trigger = { period: Comparison; metric: Metric; value: number; normal: number };

function dateOffset(today: string, days: number): string {
  const date = new Date(today);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dates(today: string, { start, end }: Limits): string[] {
  return Array.from({ length: end - start + 1 }, (_, index) => dateOffset(today, start + index));
}

export function findMissingServiceDays(rows: Row[], today: string, services: readonly string[]) {
  const byDate = Map.groupBy(rows, (row) => row.date);
  const firstDate = [...byDate.keys()].sort()[0];
  const missing: { date: string; service: string }[] = [];
  if (firstDate === undefined) return missing;

  for (let date = firstDate; date <= today; date = dateOffset(date, 1)) {
    const reported = new Set(byDate.get(date)?.map((row) => row.service));
    for (const service of services) {
      if (!reported.has(service)) missing.push({ date, service });
    }
    if (date === today) break;
  }
  return missing;
}

function errorRate(errors: number, requests: number): number | null {
  return requests > 0 ? errors / requests : null;
}

function summarize(groups: Row[][]): Period {
  let requests = 0;
  let errors = 0;
  let requestsPerDay = 0;
  let costPerDay = 0;
  let reported = 0;
  let costReported = 0;
  for (const group of groups) {
    let serviceRequests = 0;
    let serviceCost = 0;
    let costDays = 0;
    for (const row of group) {
      serviceRequests += row.requests;
      errors += row.errors;
      if (row.cost_usd !== null) {
        serviceCost += row.cost_usd;
        costDays++;
      }
    }
    requests += serviceRequests;
    reported += group.length;
    costReported += costDays;
    // Keep an individual gap from lowering the average for the entire selection.
    if (group.length > 0) requestsPerDay += serviceRequests / group.length;
    if (costDays > 0) costPerDay += serviceCost / costDays;
  }

  const expected = groups.length * WEEK_DAYS;
  return {
    errorRate: { value: errorRate(errors, requests), reported, expected },
    requestsPerDay: { value: reported > 0 ? requestsPerDay : null, reported, expected },
    costPerDay: { value: costReported > 0 ? costPerDay : null, reported: costReported, expected },
  };
}

function p95(rows: Row[]): Measure {
  const values = rows.flatMap((row) => row.p95_ms === null ? [] : [row.p95_ms]).sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  const value = values.length === 0 ? null : (values[Math.floor((values.length - 1) / 2)] + values[middle]) / 2;
  return { value, reported: values.length, expected: WEEK_DAYS };
}

function findTrigger(period: Comparison, metric: Metric, value: number | null, normal: number | null): Trigger[] {
  if (value === null || normal === null) return [];
  const absolute = metric === 'errorRate' ? ERROR_RATE_INCREASE : P95_INCREASE_MS;
  const limit = normal + Math.max(absolute, normal * RELATIVE_INCREASE);
  // Decimal error rates can round to opposite sides of an inclusive threshold.
  if (value + Number.EPSILON * limit < limit) return [];
  return [{ period, metric, value, normal }];
}

function relativeIncrease(trigger: Trigger): number {
  return trigger.normal === 0 ? Infinity : (trigger.value - trigger.normal) / trigger.normal;
}

export function calculateMetrics(rows: Row[], today: string, services: readonly string[] = [...new Set(rows.map((row) => row.service))]) {
  const normalDates = dates(today, NORMAL);
  const weekDates = dates(today, THIS_WEEK);
  const byService = Map.groupBy(rows, (row) => row.service);
  const serviceMetrics = services.map((service) => {
    const byDate = new Map(byService.get(service)?.map((row) => [row.date, row]));
    const normalRows = normalDates.map((date) => byDate.get(date)).filter((row) => row !== undefined);
    const weekRows = weekDates.map((date) => byDate.get(date)).filter((row) => row !== undefined);
    const todayRow = byDate.get(today);
    const summary = { normal: summarize([normalRows]), week: summarize([weekRows]) };
    const normalP95 = p95(normalRows);
    const weekP95 = p95(weekRows);
    const triggers = [
      ...findTrigger('week', 'errorRate', summary.week.errorRate.value, summary.normal.errorRate.value),
      ...findTrigger('week', 'p95Ms', weekP95.value, normalP95.value),
      ...findTrigger('today', 'errorRate', todayRow ? errorRate(todayRow.errors, todayRow.requests) : null, summary.normal.errorRate.value),
      ...findTrigger('today', 'p95Ms', todayRow?.p95_ms ?? null, normalP95.value),
    ].sort((left, right) => relativeIncrease(right) - relativeIncrease(left));

    const daily = [...normalDates, ...weekDates].map((date) => {
      const row = byDate.get(date);
      return { date, row: row ? { ...row, errorRate: errorRate(row.errors, row.requests) } : null };
    });
    return { service, normalRows, weekRows, summary, latency: { normal: normalP95, week: weekP95 }, triggers, daily };
  });

  const summary = {
    normal: summarize(serviceMetrics.map((service) => service.normalRows)),
    week: summarize(serviceMetrics.map((service) => service.weekRows)),
  };
  const ranked = serviceMetrics.map(({ service, summary, latency, triggers, daily }) => ({ service, summary, latency, triggers, daily }));
  ranked.sort((left, right) => {
    const leftIncrease = left.triggers.length > 0 ? relativeIncrease(left.triggers[0]) : 0;
    const rightIncrease = right.triggers.length > 0 ? relativeIncrease(right.triggers[0]) : 0;
    return (rightIncrease - leftIncrease) || left.service.localeCompare(right.service);
  });

  return {
    today,
    periods: {
      normal: { start: normalDates[0], end: normalDates.at(-1) },
      week: { start: weekDates[0], end: today },
    },
    summary,
    services: ranked,
  };
}
