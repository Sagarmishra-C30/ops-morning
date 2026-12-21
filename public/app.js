const select = document.getElementById('service');
const status = document.getElementById('status');
const overview = document.getElementById('overview');
const asOf = document.getElementById('as-of');
const answer = document.getElementById('answer');
const detail = document.getElementById('detail');
const dataProblems = document.getElementById('data-problems');

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const signedPoints = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const signedPercent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' });
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });

const metrics = [
  { key: 'errorRate', label: 'Error rate', format: percent, change: 'errorRatePoints', formatChange: signedPoints, unit: '\u00a0points' },
  { key: 'requestsPerDay', label: 'Requests per day', format: whole, change: 'requestsPerDayRate', formatChange: signedPercent, unit: '' },
  { key: 'costPerDay', label: 'Cost per day', format: dollars, change: 'costPerDayRate', formatChange: signedPercent, unit: '' },
];

const problemLabels = {
  'invalid-file': ['invalid file', 'invalid files'],
  'invalid-row': ['invalid row', 'invalid rows'],
  'unknown-service': ['excluded unknown service row', 'excluded unknown service rows'],
  'out-of-order': ['date ordering issue', 'date ordering issues'],
  'missing-latency': ['missing p95 reading', 'missing p95 readings'],
  'negative-cost': ['excluded negative cost', 'excluded negative costs'],
  duplicate: ['excluded duplicate', 'excluded duplicates'],
  'conflicting-rows': ['conflicting set of rows', 'conflicting sets of rows'],
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function value(value, format, unit = '') {
  return value == null ? 'Missing' : `${format.format(value)}${unit}`;
}

function coverage(measure, period, unit) {
  return measure.reported < measure.expected ? `${period}: ${measure.reported} of ${measure.expected} ${unit} reported.` : '';
}

function range(period) {
  return `${shortDate.format(new Date(period.start))}–${shortDate.format(new Date(period.end))}`;
}

function renderSummary(report) {
  document.getElementById('periods').textContent = `This week ${range(report.periods.week)} · Normal ${range(report.periods.normal)}`;

  document.getElementById('summary').replaceChildren(...metrics.map((metric) => {
    const week = report.summary.week[metric.key];
    const normal = report.summary.normal[metric.key];
    const change = report.changes[metric.change];
    const tile = element('div', undefined, 'metric');
    const readings = element('div', undefined, 'metric-values');
    readings.append(
      element('span', value(week.value, metric.format), 'metric-value'),
      element('span', change == null ? 'Change unavailable' : `${value(change, metric.formatChange, metric.unit).replace(/^-/, '−')} vs normal`, 'metric-change'),
    );
    tile.append(element('h3', metric.label), readings, element('p', `Normal ${value(normal.value, metric.format)}`, 'metric-note'));
    return tile;
  }));

  const unit = report.service ? 'days' : 'service-days';
  const notes = [];
  for (const [period, label] of [['week', 'This week'], ['normal', 'Normal week']]) {
    const { requestsPerDay, costPerDay } = report.summary[period];
    notes.push(coverage(requestsPerDay, label, unit));
    if (costPerDay.reported !== requestsPerDay.reported) {
      notes.push(coverage(costPerDay, `${label} cost`, unit));
    }
  }
  const summaryCoverage = document.getElementById('summary-coverage');
  summaryCoverage.textContent = notes.filter(Boolean).join(' ');
  summaryCoverage.hidden = !summaryCoverage.textContent;
}

function renderServices(services) {
  document.getElementById('services').replaceChildren(...services.map((service) => {
    const item = element('li', undefined, service.flagged ? 'flagged' : '');
    const info = element('div', undefined, 'service-info');
    const state = service.flagged ? 'Worsening'
      : service.summary.week.requestsPerDay.reported === 0 ? 'No data' : 'Steady';
    info.append(element('span', state, 'service-state'));
    if (service.flagged) {
      const reasons = element('ul', undefined, 'reasons');
      reasons.append(...service.reasons.map((reason) => element('li', reason)));
      info.append(reasons);
    }
    item.append(element('h3', service.service), info);
    return item;
  }));
}

function detailRow(label, readings, className) {
  const row = element('tr', undefined, className);
  const heading = element('th', label);
  heading.scope = 'row';
  row.append(heading, ...readings.map((reading) => element('td', reading)));
  return row;
}

function renderDetail(report) {
  detail.hidden = !report.daily;
  if (!report.daily) return;

  document.getElementById('detail-heading').textContent = `${report.service} daily detail`;
  const { latency } = report.services.find(({ service }) => service === report.service);
  const notes = [coverage(latency.week, 'This week', 'days'), coverage(latency.normal, 'Normal week', 'days')].filter(Boolean);
  const latencyCoverage = document.getElementById('latency-coverage');
  latencyCoverage.textContent = notes.length ? `p95 coverage · ${notes.join(' · ')}` : '';
  latencyCoverage.hidden = notes.length === 0;
  const normal = report.summary.normal;
  const baseline = detailRow('Normal', [
    value(normal.errorRate.value, percent), value(normal.requestsPerDay.value, whole),
    value(normal.costPerDay.value, dollars), value(latency.normal.value, decimal, '\u00a0ms'),
  ], 'normal-row');

  document.getElementById('daily').replaceChildren(baseline, ...report.daily.toReversed().map(({ date, row }) =>
    detailRow(shortDate.format(new Date(date)), [
      value(row?.errorRate, percent), value(row?.requests, whole),
      value(row?.cost_usd, dollars), value(row?.p95_ms, decimal, '\u00a0ms'),
    ]),
  ));
}

function renderProblems(report) {
  const missing = report.missingServiceDays;
  dataProblems.hidden = report.problems.length === 0 && missing.length === 0;
  if (dataProblems.hidden) return;

  const counts = Object.entries(report.problemCounts).map(([kind, count]) => {
    const [singular, plural] = problemLabels[kind] ?? ['data problem', 'data problems'];
    return element('li', `${count} ${count === 1 ? singular : plural}`);
  });
  if (missing.length > 0) {
    const label = missing.length === 1 ? 'missing service-day' : 'missing service-days';
    const gaps = missing.map(({ service, date }) => `${service}, ${shortDate.format(new Date(date))}`).join('; ');
    counts.push(element('li', `${missing.length} ${label} (${gaps})`));
  }
  document.getElementById('problem-counts').replaceChildren(...counts);

  const disclosure = document.getElementById('source-disclosure');
  disclosure.hidden = report.problems.length === 0;
  disclosure.open = false;
  document.getElementById('problem-rows').replaceChildren(...report.problems.map(({ message, rows }) => {
    const item = element('li');
    item.append(element('p', message), ...rows.map(({ rowNumber, raw }) =>
      element('pre', `Row ${rowNumber}\n${JSON.stringify(raw)}`),
    ));
    return item;
  }));
}

let request;

async function loadOverview() {
  request?.abort();
  request = new AbortController();
  const { signal } = request;
  const service = new URLSearchParams(location.search).get('service');
  select.value = service ?? '';
  overview.hidden = true;
  asOf.hidden = true;
  status.className = 'status';
  status.hidden = false;
  status.textContent = 'Loading overview…';

  try {
    const endpoint = new URL('/api/overview', location.origin);
    if (service !== null) endpoint.searchParams.set('service', service);
    const response = await fetch(endpoint, { signal });
    if (response.status === 404 && service !== null) {
      const { error } = await response.json();
      throw new Error(error || 'Could not load the selected service.');
    }
    if (!response.ok) throw new Error('Could not load the overview. Try again in a moment.');
    const report = await response.json();
    if (signal.aborted) return;

    answer.textContent = report.answer;
    const subject = report.services.find((item) => item.service === report.service) ?? report.services[0];
    answer.classList.toggle('alert', Boolean(subject?.flagged));
    renderSummary(report);
    renderServices(report.services);
    renderDetail(report);
    renderProblems(report);
    asOf.textContent = fullDate.format(new Date(report.today));
    asOf.hidden = false;
    overview.hidden = false;
    status.textContent = '';
    status.hidden = true;
  } catch (error) {
    if (signal.aborted) return;
    status.className = 'status error';
    status.textContent = error.message.startsWith('Unknown service:')
      ? `${error.message}. Choose a service from the list.`
      : 'Could not load the overview. Try again in a moment.';
  }
}

select.addEventListener('change', () => {
  const url = new URL(location.href);
  if (select.value) url.searchParams.set('service', select.value);
  else url.searchParams.delete('service');
  if (url.href !== location.href) history.pushState(null, '', url);
  void loadOverview();
});

window.addEventListener('popstate', loadOverview);
void loadOverview();
