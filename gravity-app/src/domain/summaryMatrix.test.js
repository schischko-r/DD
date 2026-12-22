import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadProfiles} from '../../scripts/calculate-ddi.mjs';
import {buildSummaryRadarData} from './summaryRadar.js';
import {buildSummaryPeriodData} from './summaryPeriod.js';
import {buildSummaryMatrix, sortMatrix} from './summaryMatrix.js';

const period = 'III кв. 2026';
const block = (code, value, max_value, extra = {}) => ({
  code, name: code, metrics: [{code: code + '.test', value, max_value, ...extra}],
});
const product = (name, metrics) => ({id: name, name, isPlaceholder: true, type: 'Продукт', unit: 'УБ', period, metrics});

test('funnels pool applicable points, including usage and onboarding, without changing DDI', () => {
  const a = product('A', [block('attract', 1, 1), block('churn', 0, 3),
    block('voronka_onbordinga', 0.5, 1), block('voronka_ispolьzovaniya', 1, 1), block('goals', 1, 1)]);
  a.metrics[0].metrics.push({code: 'attract.regulyarnostь', value: 1, max_value: 1, dd_calculation_flg: 0});
  const b = product('B', [block('attract', 0, 4), block('churn', 1, 1, {is_applicabble_flg: false})]);
  const c = product('C', [block('churn', 0, 1, {dd_calculation_flg: 0}), block('attract', 1, 1, {excluded_from_index: true})]);
  const rows = [{...a, score: 80}, {...b, score: 40}];
  const {items, columns} = buildSummaryMatrix([a, b, c], rows);
  assert.deepEqual(columns.filter(col => col.detail).map(col => col.name), ['Привлечение', 'Отток', 'Использование', 'Онбординг']);
  assert.deepEqual(items[0].funnel, {earned: 2.5, maximum: 6, score: 42});
  assert.equal(items[0].scores.ddi, 80);
  assert.equal(items[1].scores.funnel, 0);
  assert.equal(items[2].scores.funnel, null);
  const [unit] = buildSummaryMatrix([a, b, c], rows, true).items;
  assert.equal(unit.scores.ddi, 60);
  assert.equal(unit.scores.attract, 50);
  assert.deepEqual(unit.funnel, {earned: 2.5, maximum: 10, score: 25});
  assert.equal(unit.count, 3);
});

test('sorting keeps unavailable results last in both directions and preserves input', () => {
  const items = [null, 45, 0, 100].map((ddi, i) => ({name: String(i), scores: {ddi}}));
  for (const ascending of [true, false]) {
    const result = sortMatrix(items, 'ddi', ascending);
    assert.deepEqual(result.map(row => row.scores.ddi), ascending ? [0, 45, 100, null] : [100, 45, 0, null]);
  }
  assert.equal(sortMatrix(items, 'name', false)[0].name, '3');
  assert.equal(items[0].scores.ddi, null);
});

test('matrix follows the actual quarter roster and summary scores across units', () => {
  const data = JSON.parse(readFileSync(new URL('../../public/report-data.json', import.meta.url)));
  for (const [quarter, count] of [['II кв. 2026', 83], [period, 76]]) {
    const {products} = loadProfiles(quarter);
    const {rows} = buildSummaryPeriodData(data.products, data.title.rows, products, quarter);
    const {items} = buildSummaryMatrix(products, rows);
    assert.equal(items.length, count);
    assert.deepEqual(items.map(item => item.scores.ddi), rows.map(row => row.score));
    const units = buildSummaryMatrix(products, rows, true);
    const blocks = units.columns.filter(col => !['ddi', 'funnel'].includes(col.code));
    for (const unit of units.items) {
      const radar = buildSummaryRadarData(products, quarter, unit.name, blocks);
      for (const point of radar.points) assert.equal(unit.scores[point.code], point.unit, unit.name + ' ' + point.code);
    }
    if (quarter === period) {
      assert.equal(units.items.length, 8);
      assert.equal(items.find(item => item.name === 'СБОЛ').scores.funnel, 60);
      assert.equal(items.find(item => item.name === 'SberID').scores.funnel, 95);
      assert.equal(items.find(item => item.name === 'СберИнвестор').scores.funnel, 58);
    }
  }
});
