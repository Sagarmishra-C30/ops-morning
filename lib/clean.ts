export const serviceNames = [
  'auth-api', 'ledger', 'media-resize', 'notifications',
  'payments-api', 'reports', 'search', 'web-gateway',
] as const;

export type Row = {
  date: string;
  service: string;
  region: string;
  requests: number;
  errors: number;
  p95_ms: number | null;
  cost_usd: number | null;
};

type SourceRow = { rowNumber: number; raw: unknown };
type ProblemKind = 'invalid-file' | 'invalid-row' | 'unknown-service' | 'out-of-order'
  | 'missing-latency' | 'negative-cost' | 'duplicate' | 'conflicting-rows';
type Problem = { kind: ProblemKind; message: string; rows: SourceRow[] };
type Candidate = { row: Row; source: SourceRow; originalCost: number };

const knownServices = new Set<string>(serviceNames);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function clean(raw: unknown): { rows: Row[]; problems: Problem[]; latestDate: string | null } {
  const problems: Problem[] = [];
  const rows: Row[] = [];
  let latestDate: string | null = null;
  if (!Array.isArray(raw)) {
    problems.push({ kind: 'invalid-file', message: 'Expected an array of service rows.', rows: [] });
    return { rows, problems, latestDate };
  }

  const candidates: Candidate[] = [];
  let previous: { date: string; source: SourceRow } | undefined;
  for (const [index, value] of (raw as unknown[]).entries()) {
    const source = { rowNumber: index + 1, raw: value };
    if (!isObject(value)) {
      problems.push({ kind: 'invalid-row', message: 'Expected a row object. Row excluded.', rows: [source] });
      continue;
    }

    const { date, service, region, requests, errors, p95_ms, cost_usd } = value;
    const validDate = isDate(date);
    if (validDate) {
      if (latestDate === null || date > latestDate) latestDate = date;
      if (previous && date < previous.date) {
        problems.push({ kind: 'out-of-order', message: 'Rows are out of date order.', rows: [previous.source, source] });
      }
      previous = { date, source };
    }

    const validService = typeof service === 'string' && service.trim() !== '';
    const validRegion = typeof region === 'string' && region.trim() !== '';
    const validRequests = isCount(requests);
    const validErrors = isCount(errors) && (!validRequests || errors <= requests);
    const validLatency = p95_ms === null || (isFiniteNumber(p95_ms) && p95_ms >= 0);
    const validCost = isFiniteNumber(cost_usd);
    const invalidFields = [
      validDate ? null : 'date', validService ? null : 'service', validRegion ? null : 'region',
      validRequests ? null : 'requests', validErrors ? null : 'errors',
      validLatency ? null : 'p95_ms', validCost ? null : 'cost_usd',
    ].filter((field) => field !== null);
    if (!validDate || !validService || !validRegion || !validRequests || !validErrors || !validLatency
      || !validCost) {
      problems.push({ kind: 'invalid-row', message: `Invalid fields: ${invalidFields.join(', ')}. Row excluded.`, rows: [source] });
      continue;
    }

    if (!knownServices.has(service)) {
      problems.push({ kind: 'unknown-service', message: `Unknown service ${service}. Row excluded.`, rows: [source] });
      continue;
    }

    candidates.push({
      source, originalCost: cost_usd,
      row: { date, service, region, requests, errors, p95_ms, cost_usd: cost_usd < 0 ? null : cost_usd },
    });
  }

  for (const group of Map.groupBy(candidates, ({ row }) => `${row.date}/${row.service}`).values()) {
    const [first, ...copies] = group;
    const { row, source, originalCost } = first;
    if (copies.some((copy) => copy.row.region !== row.region || copy.row.requests !== row.requests
      || copy.row.errors !== row.errors || copy.row.p95_ms !== row.p95_ms || copy.originalCost !== originalCost)) {
      problems.push({ kind: 'conflicting-rows', message: 'Conflicting rows for the same service and date. Rows excluded.', rows: group.map((copy) => copy.source) });
      continue;
    }

    for (const copy of copies) {
      problems.push({ kind: 'duplicate', message: 'Identical row counted once.', rows: [source, copy.source] });
    }
    if (row.p95_ms === null) {
      problems.push({ kind: 'missing-latency', message: 'No p95 latency was reported.', rows: [source] });
    }
    if (row.cost_usd === null) {
      problems.push({ kind: 'negative-cost', message: 'Negative cost excluded from cost averages.', rows: [source] });
    }
    rows.push(row);
  }

  rows.sort((left, right) => left.date.localeCompare(right.date) || left.service.localeCompare(right.service));
  return { rows, problems, latestDate };
}
