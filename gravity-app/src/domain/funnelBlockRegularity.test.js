import test from 'node:test';
import assert from 'node:assert/strict';
import {blockCalculationMetrics, blockPercent, completeProductPercent, radarBlockPercent} from './report.js';
import {buildTeamProfileRadarData} from './teamProfileSelection.js';
import {buildSummaryRadarData} from './summaryRadar.js';
import {loadProfiles} from '../../scripts/calculate-ddi.mjs';

const q2 = 'II кв. 2026';
const q3 = 'III кв. 2026';
const funnel = (code, regularity = 1) => ({code, metrics: [
  {code: `${code}.nastroena_otchetnostь`, value: 0.5, max_value: 1, dd_calculation_flg: 1},
  {code: `${code}.regulyarnostь`, value: regularity, max_value: 1, dd_calculation_flg: 0},
]});

test('both Q2 and Q3 funnels exclude regularity points and maximum while preserving the visible metric', () => {
  for (const period of [q2, q3]) for (const code of ['attract', 'churn']) {
    const block = funnel(code);
    const original = JSON.stringify(block);
    assert.equal(blockPercent(block), 75);
    assert.equal(blockPercent(block, period), 50);
    assert.equal(radarBlockPercent(block, period), 50);
    assert.deepEqual(blockCalculationMetrics(block, period).map(m => m.code), [`${code}.nastroena_otchetnostь`]);
    assert.equal(block.metrics.length, 2);
    assert.equal(JSON.stringify(block), original);
  }
});

test('regularity changes and missing regularity cannot change a funnel aggregate', () => {
  for (const period of [q2, q3]) for (const code of ['attract', 'churn']) {
    for (const value of [0, 0.5, 1, null]) assert.equal(blockPercent(funnel(code, value), period), 50);
    const onlyRegularity = {code, metrics: [funnel(code).metrics[1]]};
    assert.equal(radarBlockPercent(onlyRegularity, period), null);
  }
});

test('other blocks and quarters keep their existing aggregation', () => {
  for (const period of ['I кв. 2026', 'IV кв. 2026', undefined]) {
    for (const code of ['attract', 'churn']) assert.equal(blockPercent(funnel(code), period), 75);
  }
  for (const period of [q2, q3]) assert.equal(blockPercent(funnel('usage'), period), 75);
});

test('actual ZPIF Q2 churn is 86 rather than 89 and both radars agree with the block', () => {
  const product = loadProfiles(q2).products.find(p => p.name === 'ЗПИФ');
  const original = JSON.stringify(product);
  const blocks = product.metrics.filter(b => ['attract', 'churn'].includes(b.code));
  const churn = blocks.find(b => b.code === 'churn');
  assert.equal(blockPercent(churn), 89);
  assert.equal(blockPercent(churn, q2), 86);
  assert.equal(blockPercent(blocks.find(b => b.code === 'attract'), q2), 67);
  assert.deepEqual(buildTeamProfileRadarData(product, [product], blocks), [
    {code: 'attract', product: 67, benchmark: 67}, {code: 'churn', product: 86, benchmark: 86},
  ]);
  const summary = buildSummaryRadarData([product], q2, product.unit, blocks);
  assert.deepEqual(summary.points.map(p => [p.code, p.b2c, p.unit]), [['attract', 67, 67], ['churn', 86, 86]]);
  const next = buildSummaryRadarData([product], q3, product.unit, blocks);
  assert.deepEqual(next.points.map(p => [p.code, p.previous]), [['attract', 67], ['churn', 86]]);
  assert.equal(completeProductPercent(product), 65);
  assert.equal(JSON.stringify(product), original);
});

test('all shipped Q2/Q3 block calculations preserve source data and overall DDI', () => {
  for (const period of [q2, q3]) {
    const products = loadProfiles(period).products;
    const original = JSON.stringify(products);
    const ddi = products.map(completeProductPercent);
    for (const product of products) for (const block of product.metrics) {
      if (!['attract', 'churn'].includes(block.code)) {
        assert.equal(blockPercent(block, period), blockPercent(block));
        continue;
      }
      const included = block.metrics.filter(m => m.code !== `${block.code}.regulyarnostь`);
      const numerator = included.reduce((sum, m) => sum + Number(m.value || 0), 0);
      const denominator = included.reduce((sum, m) => sum + Number(m.max_value || 0), 0);
      const expected = denominator ? Math.max(0, Math.min(100, Math.round(numerator / denominator * 100))) : 0;
      assert.equal(blockPercent(block, period), expected, `${period}: ${product.name}: ${block.code}`);
    }
    assert.deepEqual(products.map(completeProductPercent), ddi);
    assert.equal(JSON.stringify(products), original);
  }
});
