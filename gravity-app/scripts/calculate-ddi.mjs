import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {buildDdiPeriodProducts} from '../src/domain/quarterProfiles.js';
import {displayProductName, isDdIndexMetricForPeriod} from '../src/domain/report.js';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PERIODS = {'q2': 'II кв. 2026', 'q3': 'III кв. 2026'};
const normalize = value => String(value).trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru-RU').replaceAll('ё', 'е');

// App.jsx owns the effective assessment order. Resolve it rather than keeping a second list.
export function loadProfiles(period, root = APP_ROOT) {
  const read = relative => JSON.parse(readFileSync(path.join(root, relative), 'utf8'));
  const app = readFileSync(path.join(root, 'src/app/App.jsx'), 'utf8');
  const imports = new Map([...app.matchAll(/import (\w+) from '\.\.\/data\/([^']+\.json)'/g)]
    .map(match => [match[1], match[2]]));
  const list = app.match(/const Q3_OVERLAYS = \[([^\]]+)\]/);
  if (!list) throw new Error('Cannot resolve Q3_OVERLAYS from App.jsx');
  const overlayFiles = list[1].split(',').map(key => {
    const file = imports.get(key.trim());
    if (!file) throw new Error(`Cannot resolve assessment ${key.trim()}`);
    return file;
  });
  const products = buildDdiPeriodProducts(read('public/report-data.json').products, period,
    overlayFiles.map(file => read(`src/data/${file}`)), read('src/data/salary-products-q3-2026.json'),
    read('src/data/reporting-regularity-missing-q3-2026.json'),
    read('src/data/funnel-action-missing-q3-2026.json'), read('public/backlog-data.json'));
  return {products, overlayFiles};
}

export function summarizeMetrics(metrics) {
  const unknown = metrics.filter(metric => !Number.isFinite(metric.value) || metric.value < 0
    || metric.value > Number(metric.max_value) || metric.tbd === true).map(metric => metric.code);
  const maximum = metrics.reduce((sum, metric) => sum + Number(metric.max_value), 0);
  const earned = unknown.length ? null : metrics.reduce((sum, metric) => sum + metric.value, 0);
  const percent = maximum > 0 && earned !== null ? earned / maximum * 100 : null;
  return {earned, maximum, percent, roundedPercent: percent === null ? null : Math.round(percent), unknown};
}

export function calculateDdi({period = PERIODS.q3, teams = [], exclude = [], blocks = [], top = null} = {}) {
  period = PERIODS[period] || period;
  if (!Object.values(PERIODS).includes(period)) throw new Error('Supported periods: q2, q3');
  if (top !== null && (!Number.isSafeInteger(top) || top < 1)) throw new Error('--top must be a positive integer');
  const {products, overlayFiles} = loadProfiles(period);
  const selected = products.filter(product => !teams.length || teams.some(team =>
    normalize(team) === normalize(product.name) || normalize(team) === normalize(displayProductName(product.name))));
  for (const team of teams) {
    if (!selected.some(product => normalize(team) === normalize(product.name)
      || normalize(team) === normalize(displayProductName(product.name)))) throw new Error(`Unknown team: ${team}`);
  }
  const availableBlocks = new Set(selected.flatMap(product => product.metrics.map(block => block.code)));
  const availableCodes = new Set(selected.flatMap(product => product.metrics.flatMap(block => block.metrics.map(metric => metric.code))));
  for (const code of blocks) if (!availableBlocks.has(code)) throw new Error(`Unknown block: ${code}`);
  for (const code of exclude) if (!availableCodes.has(code)) throw new Error(`Unknown metric: ${code}`);
  const excludedCodes = new Set(exclude);
  const results = selected.map(product => {
    const selectedBlocks = product.metrics.filter(block => !blocks.length || blocks.includes(block.code));
    const included = selectedBlocks.flatMap(block => block.metrics)
      .filter(metric => isDdIndexMetricForPeriod(metric, period));
    const baseline = summarizeMetrics(included);
    const scenario = summarizeMetrics(included.filter(metric => !excludedCodes.has(metric.code)));
    const missingBlocks = blocks.filter(code => !selectedBlocks.some(block => block.code === code
      && block.metrics.some(metric => isDdIndexMetricForPeriod(metric, period)
        && !excludedCodes.has(metric.code) && Number(metric.max_value) > 0)));
    if (missingBlocks.length) Object.assign(scenario, {percent: null, roundedPercent: null});
    return {name: product.name, displayName: displayProductName(product.name), unit: product.unit,
      type: product.type, period, baseline, scenario, missingBlocks,
      excluded: included.filter(metric => excludedCodes.has(metric.code)).map(metric => ({
        code: metric.code, name: metric.name, value: metric.value, maximum: metric.max_value,
      })),
      blocks: selectedBlocks.map(block => {
        const scored = block.metrics.filter(metric => isDdIndexMetricForPeriod(metric, period));
        return {code: block.code, name: block.name, baseline: summarizeMetrics(scored),
          scenario: summarizeMetrics(scored.filter(metric => !excludedCodes.has(metric.code)))};
      })};
  });
  let rows = results;
  let unranked = [];
  if (top !== null) {
    // A ranking of product funnels compares products with all requested blocks applicable.
    rows = results.filter(row => row.type === 'Продукт' && row.scenario.percent !== null)
      .sort((a, b) => b.scenario.percent - a.scenario.percent || a.name.localeCompare(b.name, 'ru'));
    unranked = results.filter(row => row.type !== 'Продукт' || row.scenario.percent === null)
      .map(row => ({name: row.name, type: row.type, missingBlocks: row.missingBlocks, unknown: row.scenario.unknown}));
    const cutoff = rows[Math.min(top, rows.length) - 1]?.scenario.percent;
    rows = rows.filter(row => row.scenario.percent >= cutoff - 1e-9);
    let rank = 0;
    let previous = null;
    rows = rows.map((row, index) => {
      if (previous === null || Math.abs(row.scenario.percent - previous) > 1e-9) rank = index + 1;
      previous = row.scenario.percent;
      return {...row, rank};
    });
  }
  return {period, scope: blocks.length ? blocks : 'all DDI index metrics',
    requestedExclusions: [...excludedCodes], requestedTop: top, selectedTeams: selected.length,
    source: {report: 'gravity-app/public/report-data.json', backlog: 'gravity-app/public/backlog-data.json',
      assessmentOrder: 'gravity-app/src/app/App.jsx#Q3_OVERLAYS', overlayFiles}, rows, unranked};
}

export function main(args = process.argv.slice(2)) {
  const {values} = parseArgs({args, options: {
    help: {type: 'boolean', short: 'h'}, period: {type: 'string', default: 'q3'},
    team: {type: 'string', multiple: true}, exclude: {type: 'string', multiple: true},
    block: {type: 'string', multiple: true}, top: {type: 'string'},
  }});
  if (values.help) {
    console.log(`DDI calculation from tracked inputs. No network, credentials, Python or data writes.
Usage: node gravity-app/scripts/calculate-ddi.mjs [options]
  --period q2|q3       Default: q3 (2026)
  --team NAME          Exact team/display name; repeat to select several teams
  --exclude CODE       Remove an index metric from earned points AND maximum; repeat
  --block CODE         Limit calculation to blocks; repeat (e.g. attract and churn)
  --top N              Rank products; include all teams tied at the cutoff
Output: JSON on stdout. No --exclude means the actual DDI; scenarios never change input files.`);
    return;
  }
  const result = calculateDdi({period: values.period, teams: values.team, exclude: values.exclude,
    blocks: values.block, top: values.top === undefined ? null : Number(values.top)});
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
