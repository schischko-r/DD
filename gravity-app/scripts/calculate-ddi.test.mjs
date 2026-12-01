import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {calculateDdi, loadProfiles, summarizeMetrics} from './calculate-ddi.mjs';
import {completeProductPercent, isDdIndexMetricForPeriod} from '../src/domain/report.js';

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('actual Q3 calculation reproduces every effective App card, including merged salary cohorts', () => {
  const {products} = loadProfiles('III кв. 2026');
  const result = calculateDdi();
  assert.equal(result.rows.length, 76);
  for (const product of products) {
    const row = result.rows.find(row => row.name === product.name && row.unit === product.unit && row.type === product.type);
    assert.equal(row.baseline.roundedPercent, completeProductPercent(product), product.name);
    assert.deepEqual(row.scenario, row.baseline);
  }
});

test('credit card and Prime exclusions reproduce the independent point calculations without changing actuals', () => {
  const options = {teams: ['Кредитная карта', 'СберПрайм'], exclude: ['attract.chernoviki_v_sbol_70', 'cx.score']};
  const result = calculateDdi(options);
  const card = result.rows.find(row => row.name === 'Кредитные карты');
  assert.equal(card.baseline.earned, 14.55);
  assert.equal(card.baseline.maximum, 26.25);
  close(card.scenario.earned, 14.05);
  assert.equal(card.scenario.maximum, 24.25);
  close(card.scenario.percent, 5620 / 97);
  assert.equal(card.scenario.roundedPercent, 58);
  const prime = result.rows.find(row => row.name === 'СберПрайм');
  close(prime.scenario.earned, 16.3);
  close(prime.scenario.percent, 6520 / 97);
  assert.equal(prime.scenario.roundedPercent, 67);
  assert.equal(calculateDdi({teams: ['Кредитные карты']}).rows[0].baseline.earned, 14.55);
});

test('product funnel ranking preserves the shared cutoff and excludes teams missing an applicable block', () => {
  const result = calculateDdi({blocks: ['attract', 'churn'], top: 20});
  assert.equal(result.rows.length, 20);
  close(result.rows[0].scenario.percent, 575 / 6);
  assert.deepEqual(result.rows.filter(row => row.rank === 19).map(row => row.name).sort(),
    ['Личная защита Плюс', 'Переводы по РФ'].sort());
  assert.deepEqual(calculateDdi({blocks: ['attract', 'churn'], top: 19}).rows, result.rows);
  for (const name of ['Выписки, справки', 'СберСова', 'СберСпасибо', 'SberID']) {
    assert.ok(result.unranked.some(row => row.name === name));
  }
});

test('unknown values and an empty denominator do not become a zero or a perfect score', () => {
  for (const value of [null, undefined, NaN, -1, 2]) {
    assert.equal(summarizeMetrics([{code: 'test', value, max_value: 1}]).percent, null);
  }
  assert.equal(summarizeMetrics([]).percent, null);
  assert.equal(summarizeMetrics([{code: 'test', value: 0, max_value: 1}]).percent, 0);
  assert.equal(summarizeMetrics([{code: 'test', value: 1, max_value: 1, tbd: true}]).percent, null);
});

test('excluding an entire requested block prevents a partial funnel from entering the ranking', () => {
  const {products} = loadProfiles('III кв. 2026');
  const card = products.find(product => product.name === 'Кредитные карты');
  const exclude = card.metrics.find(block => block.code === 'attract').metrics
    .filter(metric => isDdIndexMetricForPeriod(metric, 'III кв. 2026')).map(metric => metric.code);
  const options = {teams: ['Кредитные карты'], blocks: ['attract', 'churn'], exclude};
  const row = calculateDdi(options).rows[0];
  assert.equal(row.scenario.percent, null);
  assert.deepEqual(row.missingBlocks, ['attract']);
  assert.ok(row.baseline.percent > 0);
  const ranking = calculateDdi({...options, top: 20});
  assert.deepEqual(ranking.rows, []);
  assert.deepEqual(ranking.unranked[0].missingBlocks, ['attract']);
});

test('invalid selectors fail instead of silently calculating another team or ignoring a typo', () => {
  assert.throws(() => calculateDdi({teams: ['missing-team']}), /Unknown team/);
  assert.throws(() => calculateDdi({exclude: ['cx.typo']}), /Unknown metric/);
  assert.throws(() => calculateDdi({blocks: ['missing-block']}), /Unknown block/);
  assert.throws(() => calculateDdi({period: 'q4'}), /Supported periods/);
  assert.throws(() => calculateDdi({top: 0}), /positive integer/);
});

test('CLI works outside the checkout working directory and emits machine-readable JSON', () => {
  const script = fileURLToPath(new URL('./calculate-ddi.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script, '--team', 'СберПрайм'], {cwd: tmpdir(), encoding: 'utf8'});
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).rows[0].baseline.roundedPercent, 68);
});
