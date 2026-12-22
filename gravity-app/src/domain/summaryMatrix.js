import {blockCalculationMetrics, displayProductName, isDdIndexMetricForPeriod} from './report.js';
import {summaryBlockPercent} from './summaryRadar.js';

const funnelLabels = {
  attract: 'Привлечение',
  churn: 'Отток',
  voronka_ispolьzovaniya: 'Использование',
  voronka_onbordinga: 'Онбординг',
  voronka_vhoda_v_kanal: 'Вход в канал',
  voronka_prodazh: 'Продажи',
};
const funnelBlocks = Object.keys(funnelLabels);
const mainOrder = ['general', 'goals', 'funnel', ...funnelBlocks, 'alerts', 'mehaniki', 'hyp', 'cx', 'dannye'];

function average(values) {
  const scores = values.filter(Number.isFinite);
  return scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null;
}

// Keep the original points until all funnels and all teams in the row have been combined.
function pooledFunnel(parts) {
  if (!parts.length) return {score: null};
  const earned = parts.reduce((sum, part) => sum + part.earned, 0);
  const maximum = parts.reduce((sum, part) => sum + part.maximum, 0);
  return {earned, maximum, score: maximum ? Math.round(earned * 100 / maximum) : null};
}

export function buildSummaryMatrix(products, rows, byUnit = false) {
  const names = new Map();
  const teams = products.map(product => {
    const row = rows.find(item => item.name === product.name && item.unit === product.unit
      && (!item.period || item.period === product.period) && (!item.type || item.type.toLowerCase() === product.type?.toLowerCase()));
    const scores = {ddi: row?.score ?? null};
    const parts = [];
    for (const block of product.metrics) {
      names.set(block.code, block.name);
      const score = summaryBlockPercent(product, block);
      scores[block.code] = score;
      if (funnelBlocks.includes(block.code) && score !== null) {
        const scored = product.isPlaceholder
          ? block.metrics.filter(metric => isDdIndexMetricForPeriod(metric, product.period))
          : blockCalculationMetrics(block, product.period);
        parts.push({
          earned: scored.reduce((sum, metric) => sum + Number(metric.value || 0), 0),
          maximum: scored.reduce((sum, metric) => sum + Number(metric.max_value || 0), 0),
        });
      }
    }
    const funnel = pooledFunnel(parts);
    scores.funnel = funnel.score;
    return {id: product.id, name: displayProductName(product.name), unit: product.unit, product, scores, funnel};
  });
  if (funnelBlocks.some(code => names.has(code))) names.set('funnel', 'Воронки');
  const codes = [...new Set([...mainOrder.filter(code => names.has(code)), ...names.keys()])];
  const columns = [{code: 'ddi', name: 'DDI'}, ...codes.map(code => ({
    code, name: funnelLabels[code] || names.get(code), detail: funnelBlocks.includes(code),
  }))];
  if (!byUnit) return {columns, items: teams};

  const groups = new Map();
  for (const team of teams) {
    if (!groups.has(team.unit)) groups.set(team.unit, []);
    groups.get(team.unit).push(team);
  }
  const items = Array.from(groups, ([name, members]) => {
    const funnel = pooledFunnel(members.map(team => team.funnel).filter(part => part.maximum > 0));
    const scores = Object.fromEntries(columns.map(({code}) => [code, code === 'funnel' ? funnel.score
      : average(members.map(team => team.scores[code]))]));
    return {id: name, name, count: members.length, scores, funnel};
  });
  return {columns, items};
}

export function sortMatrix(items, code, ascending) {
  const direction = ascending ? 1 : -1;
  return [...items].sort((a, b) => {
    const byName = a.name.localeCompare(b.name, 'ru', {numeric: true});
    if (code === 'name') return direction * byName;
    const left = a.scores[code];
    const right = b.scores[code];
    if (left == null || right == null) return Number(left == null) - Number(right == null) || byName;
    return direction * (left - right) || byName;
  });
}
