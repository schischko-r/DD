export function scoreFor(product, rows) {
  return rows.find((row) => row.name === product.name && row.unit === product.unit)?.score ?? 0;
}

export function groupFor(product, rows) {
  return rows.find((row) => row.name === product.name && row.unit === product.unit)?.group || '\u041d\u0435\u0442 \u0434\u0430\u043d\u043d\u044b\u0445';
}

export function excludeRemovedTeams(data) {
  // Legacy removal used only when seeding Q3; Q2 is shown from the original report.
  const included = (team) => String(team.name || '').trim().toLocaleLowerCase('ru-RU') !== 'ду';
  const rows = (data.title?.rows || []).filter(included);
  return {
    ...data,
    products: (data.products || []).filter(included),
    ...(data.title ? {title: {
      ...data.title,
      rows,
      avgScore: rows.length ? Math.round(rows.reduce((sum, row) => sum + Number(row.score || 0), 0) / rows.length) : 0,
    }} : {}),
  };
}

export const MATURITY_LEVELS = ['Требуют внимания', 'Развивающиеся', 'Зрелые', 'Лидеры Data Driven'];

export function maturityLevelName(value) {
  if (value === null || value === undefined || value === '') return '';
  const score = Number(value);
  if (!Number.isFinite(score)) return '';
  if (score < 40) return MATURITY_LEVELS[0];
  if (score <= 60) return MATURITY_LEVELS[1];
  if (score <= 80) return MATURITY_LEVELS[2];
  return MATURITY_LEVELS[3];
}

export function nextMaturityLevel(value) {
  const score = Number(value);
  if (!Number.isFinite(score)) return null;
  if (score < 40) return {name: 'Развивающиеся', threshold: 40};
  if (score <= 60) return {name: 'Зрелые', threshold: 61};
  if (score <= 80) return {name: 'Лидеры Data Driven', threshold: 81};
  return null;
}

export function percent(value, max) {
  if (!max) return 0;
  return Math.max(0, Math.min(100, Math.round((Number(value) / Number(max)) * 100)));
}

export function displayText(value) {
  return String(value || '')
    .replace(/^\s*использование\.\s*(регулярность\s*\(авто\))\s*$/iu, '$1')
    .replace(/\bupsell\b/gi, 'up-sell');
}

const PRODUCT_DISPLAY_NAMES = {
  'кредитные карты': 'Кредитная карта',
  'дебетовые карты': 'Дебетовая карта',
  'детские карты': 'Детская карта',
  'sberpay вжух': 'Вжух',
  'взр': 'Страхование путешественников',
  'сберчаевые': 'СберЧаевые #B2C',
  'сберчаевые #b2c': 'СберЧаевые #B2C',
  'персональная рекомендация': 'Персональная рекомендация (кампейнинг)',
};

export function displayProductName(value) {
  const name = String(value || '').trim();
  return PRODUCT_DISPLAY_NAMES[name.toLocaleLowerCase('ru-RU')] || name;
}

export function formatRoadmapUplift(value) {
  if (value == null || String(value).trim() === '') return '';
  const uplift = Number(value);
  if (!Number.isFinite(uplift)) return '';
  const rounded = Math.round(uplift * 10) / 10;
  return rounded.toFixed(Number.isInteger(rounded) ? 0 : 1).replace('.', ',');
}

function normalizeMaturityLevel(value) {
  const level = String(value || '').trim().toLocaleLowerCase('ru-RU');
  if (level.startsWith('лидер')) return 'лидеры';
  if (level.startsWith('зрел')) return 'зрелые';
  if (level.startsWith('развива')) return 'развивающиеся';
  if (level.startsWith('требу')) return 'требуют внимания';
  return level;
}

export function roadmapLevelChanged(currentLevel, expectedLevel) {
  const expected = normalizeMaturityLevel(expectedLevel);
  return Boolean(expected) && normalizeMaturityLevel(currentLevel) !== expected;
}

export function allocateIndexUplifts(recommendations, currentScore) {
  const score = Math.max(0, Math.min(100, Number(currentScore) || 0));
  const targetTenths = Math.round((100 - score) * 10);
  const gaps = recommendations.map((item) => Math.max(0, Number(item.gap) || 0));
  const totalGap = gaps.reduce((sum, gap) => sum + gap, 0);
  if (!recommendations.length || totalGap <= 0 || targetTenths <= 0) {
    return recommendations.map((item) => ({...item, indexUplift: 0}));
  }

  const allocations = gaps.map((gap, index) => {
    const exactTenths = gap / totalGap * targetTenths;
    const tenths = Math.floor(exactTenths);
    return {index, tenths, remainder: exactTenths - tenths};
  });
  let remainingTenths = targetTenths - allocations.reduce((sum, item) => sum + item.tenths, 0);
  [...allocations]
    .sort((left, right) => right.remainder - left.remainder || left.index - right.index)
    .forEach((item) => {
      if (remainingTenths <= 0) return;
      allocations[item.index].tenths += 1;
      remainingTenths -= 1;
    });

  return recommendations.map((item, index) => ({
    ...item,
    indexUplift: allocations[index].tenths / 10,
  }));
}

export function summarizeRecommendationUplifts(recommendations, visibleLimit = 4) {
  const limit = Math.max(0, Math.floor(Number(visibleLimit) || 0));
  const visible = recommendations.slice(0, limit);
  const hidden = recommendations.slice(limit);
  return {
    visible,
    hiddenCount: hidden.length,
    hiddenUplift: Math.round(hidden.reduce((sum, item) => sum + Number(item.indexUplift || 0), 0) * 10) / 10,
  };
}

export function blockCalculationMetrics(block, period) {
  const metrics = block?.metrics || [];
  if (!['II кв. 2026', 'III кв. 2026'].includes(period)
    || !['attract', 'churn'].includes(block?.code)) return metrics;
  return metrics.filter((metric) => metric.code !== `${block.code}.regulyarnostь`);
}

export function blockPercent(block, period) {
  const metrics = blockCalculationMetrics(block, period);
  const value = metrics.reduce((sum, metric) => sum + Number(metric.value || 0), 0);
  const max = metrics.reduce((sum, metric) => sum + Number(metric.max_value || 0), 0);
  return percent(value, max);
}

export function completeBlockPercent(block, period) {
  const metrics = (block?.metrics || []).filter((metric) => isDdIndexMetricForPeriod(metric, period));
  if (!metrics.length || metrics.some((metric) => !Number.isFinite(metric.value)
    || metric.value < 0 || metric.value > Number(metric.max_value) || isTbdMetric(metric))) return null;
  return blockPercent({metrics});
}

export function completeProductPercent(product) {
  return completeBlockPercent({metrics: (product?.metrics || []).flatMap((block) => block.metrics || [])}, product?.period);
}

export function previousQuarterIndexDelta(product, score, baselineProducts = [], baselineRows = []) {
  if (product?.period !== 'III кв. 2026' || !Number.isFinite(score) || score < 0 || score > 100) return null;
  const originalId = String(product.id || '').replace(/::empty::.*/, '');
  const previous = baselineProducts.filter((item) => item.period === 'II кв. 2026' && item.id === originalId
    && ['name', 'unit', 'type'].every((key) => item[key] === product[key]));
  if (previous.length !== 1) return null;
  const rows = baselineRows.filter((row) => row.name === product.name && row.unit === product.unit
    && (!row.type || String(row.type).toLocaleLowerCase('ru-RU') === String(product.type).toLocaleLowerCase('ru-RU')));
  if (rows.length !== 1 || !Number.isFinite(rows[0].score) || rows[0].score < 0 || rows[0].score > 100) return null;
  return {value: score - rows[0].score, previousScore: rows[0].score, previousPeriod: previous[0].period};
}

export function radarBlockPercent(block, period) {
  const metrics = blockCalculationMetrics(block, period);
  if (!metrics.some((metric) => metric.is_applicabble_flg !== false)) return null;
  return blockPercent({metrics});
}

export function antiTopBlockLabel(blockName) {
  return String(blockName || '').trim() === 'Цели'
    ? 'Мониторинг: Цели/Факторный анализ/Прогнозы'
    : blockName;
}

export function isTbdMetric(metric) {
  return metric?.tbd === true;
}

export function isInformationalMetric(metric) {
  return Number(metric?.dd_calculation_flg) === 0;
}

export function isDdIndexMetric(metric) {
  return metric?.is_applicabble_flg !== false
    && !metric?.excluded_from_index
    && !isInformationalMetric(metric)
    && Number(metric?.max_value || 0) > 0;
}

export function isDdIndexMetricForPeriod(metric, period) {
  const unscoredAb = period === 'III кв. 2026' && metric?.code === 'hyp.ab_tests'
    && (metric.value == null || metric.value === '');
  return isDdIndexMetric(metric) && !unscoredAb;
}

export function hasMetricDeviations(metrics) {
  return (metrics || []).some((metric) =>
    isDdIndexMetric(metric) && Number(metric?.value || 0) < Number(metric?.max_value || 0),
  );
}

export function inapplicableMetricLabel(metric) {
  const code = String(metric?.code || '').trim();
  const name = String(metric?.name || '').trim();
  const isAbTests = /^hyp\.ab_tests$/i.test(code)
    || /^(?:A\/B|А\/В)[-\s]?тесты$/i.test(name);
  return isAbTests ? 'Нет плана по A/B' : 'Не применимо';
}

function crossSellRecommendation(product) {
  return (product?.metric_recommendations || []).find((item) =>
    String(item?.skill_key || '').trim().toLowerCase() === 'cross_sell',
  );
}

function isCrossSellMetric(product, block, metric) {
  const isProduct = /^продукт$/i.test(String(product?.type || '').trim());
  const isMechanics = /^mehaniki$/i.test(String(block?.code || '').trim())
    || /^механики$/i.test(String(block?.name || '').trim());
  const isCrossSell = /^mehaniki\.cross_sell$/i.test(String(metric?.code || '').trim())
    || /^cross-sell$/i.test(String(metric?.name || '').trim());
  return isProduct && isMechanics && isCrossSell;
}

export function isCrossSellDigitallyConfirmed(product, block, metric) {
  const recommendation = crossSellRecommendation(product);
  return isCrossSellMetric(product, block, metric)
    && recommendation?.crosssell_marker === true
    && recommendation.api_seen_around_n != null
    && Number(recommendation.api_seen_around_n) > 0;
}

export function isCrossSellDigitallyUnconfirmed(product, block, metric) {
  const recommendation = crossSellRecommendation(product);
  return isCrossSellMetric(product, block, metric)
    && recommendation?.crosssell_marker === true
    && Number(recommendation.dd_crosssell_value) > 0
    && recommendation.api_seen_around_n != null
    && recommendation.api_seen_out_n != null
    && recommendation.api_seen_in_n != null
    && Number(recommendation.api_seen_around_n) === 0
    && Number(recommendation.api_seen_out_n) === 0
    && Number(recommendation.api_seen_in_n) === 0;
}

const AGE_SEGMENT_NAMES = new Set(['Молодежь', 'Дети', 'Рабочий возраст', 'Зрелость']);
const INCOME_SEGMENT_NAMES = new Set(['Top Affluent', 'PB', 'МВС']);
const DIGITAL_CHANNEL_NAMES = new Set(['СБОЛ', 'СберKids', 'СберИнвестор', 'Уведомления']);
const SERVICE_CHANNEL_NAMES = new Set(['Чат', 'Колл-центр', 'Коллцентр', 'Колл центр']);

export function teamHelpAudience(product) {
  const type = String(product?.type || '').trim().toLowerCase();
  const name = String(product?.name || '').trim();
  if (type === 'продукт' || type === 'product') return 'product';
  if (AGE_SEGMENT_NAMES.has(name)) return 'age';
  if (INCOME_SEGMENT_NAMES.has(name)) return 'income';
  if (type.includes('сегмент')) return 'segment';
  if (type.includes('канал')) {
    if (DIGITAL_CHANNEL_NAMES.has(name)) return 'digital-channel';
    if (SERVICE_CHANNEL_NAMES.has(name)) return 'service-channel';
    if (name === 'Телемаркетинг') return 'telemarketing';
    return 'channel';
  }
  return '';
}

export function filterInapplicableMetricSubgroups(metrics, groupForMetric = (metric) => metric?.metric_subgroup) {
  const groupApplicability = new Map();
  metrics.forEach((metric) => {
    const group = String(groupForMetric(metric) || '').trim();
    if (!group) return;
    groupApplicability.set(
      group,
      Boolean(groupApplicability.get(group)) || metric.is_applicabble_flg !== false,
    );
  });
  return metrics.filter((metric) => {
    const group = String(groupForMetric(metric) || '').trim();
    return !group || groupApplicability.get(group);
  });
}

export function filterInapplicableMetricGroups(blocks, aiRecommendationBlockCodes = [], isMetricVisible = () => true) {
  const preservedCodes = new Set(aiRecommendationBlockCodes);
  return blocks.filter((block) => {
    const metrics = (block.metrics || []).filter(isMetricVisible);
    return metrics.some((metric) => metric.is_applicabble_flg !== false)
      || preservedCodes.has(block.code);
  });
}

function nestedTools(block) {
  const tools = [];
  const collect = (tool) => {
    tools.push(tool);
    (tool?.buttons || []).forEach(collect);
    (tool?.tools || []).forEach(collect);
  };
  (block?.tools || []).forEach(collect);
  return tools;
}

export function crossSellAnalyticsLink(block) {
  const tool = nestedTools(block).find((item) =>
    String(item?.ai_tool_key || '').trim().toLowerCase() === 'cross_sell'
    && item?.button?.link,
  );
  return String(tool?.button?.link || '').trim();
}

export function normalizeCrossSellAnalyticsLink(link) {
  return String(link || '').trim();
}

export function crossSellPreview(product, block) {
  const recommendation = (product?.metric_recommendations || []).find((item) =>
    String(item?.skill_key || '').trim().toLowerCase() === 'cross_sell',
  );
  const href = normalizeCrossSellAnalyticsLink(crossSellAnalyticsLink(block));
  if (!recommendation || !href) return null;
  try {
    const url = new URL(href);
    const productUid = new URLSearchParams(url.hash.slice(1)).get('product');
    const isProductDeeplink = url.hostname === 'losshunter.ru'
      && url.pathname === '/showcase/crosssell/'
      && Boolean(String(productUid || '').trim());
    return isProductDeeplink ? {recommendation, href} : null;
  } catch {
    return null;
  }
}

export function metricSkillLinks(block, metric) {
  const metricCode = String(metric?.code || '').trim();
  const metricName = String(metric?.name || '').trim();
  const skillPattern = /^attract\.campaign_launches$/i.test(metricCode) || /^запуски кампаний за квартал$/i.test(metricName)
    ? /^поиск по пилотам$/i
    : /^attract\.chernoviki_v_sbol_70$/i.test(metricCode) || /^черновики в сбол/i.test(metricName)
      ? /^черновики$/i
      : null;
  if (!skillPattern) return [];
  const links = nestedTools(block)
    .filter((tool) => skillPattern.test(String(tool?.name || '').trim()) && tool.button?.link)
    .map((tool) => ({label: tool.name, href: tool.button.link}));
  return links.filter((item, index) => links.findIndex((candidate) => candidate.label === item.label && candidate.href === item.href) === index);
}

export function isDepositOutflowAnalysis(product, metric) {
  return /^вклады\s*\+\s*нс$/i.test(String(product?.name || '').trim())
    && /^churn\.funnel_analysis$/i.test(String(metric?.code || '').trim());
}

export function hasPilotCampaignSkill(block) {
  return nestedTools(block).some((tool) => /^пилотные кампании$/i.test(String(tool?.name || '').trim()));
}

export function filterMetricsForBlock(block, metrics) {
  const blockCode = String(block?.code || '').trim().toLowerCase();
  const blockName = String(block?.name || '').trim().toLowerCase();
  const hidesInapplicable = blockCode === 'general'
    || blockCode === 'mehaniki'
    || blockName === 'знание ключевых метрик'
    || blockName === 'механики';
  return hidesInapplicable
    ? metrics.filter((metric) => metric.is_applicabble_flg !== false)
    : metrics;
}

const Q3_CAMPAIGN_METRICS = new Set(['attract.campaign_launches', 'attract.chernoviki_v_sbol_70',
  'attract.nalichie_self_service', 'attract.nalichie_uspeshnyh_biznes_zapuskov']);

export function isQ3CampaignMetricHidden(product, metric) {
  return product?.period === 'III кв. 2026' && Q3_CAMPAIGN_METRICS.has(metric?.code)
    && (metric.is_applicabble_flg === false || Number(metric.max_value) <= 0);
}

export function isCampaigningRelevant(block) {
  const campaignMetric = (block?.metrics || []).find((metric) =>
    /^attract\.campaign_launches$/i.test(String(metric?.code || ''))
    || /^запуски кампаний за квартал$/i.test(String(metric?.name || '').trim()),
  );
  return Boolean(campaignMetric && campaignMetric.is_applicabble_flg !== false);
}

export function filterCampaigningLinks(block, links) {
  if (block?.code !== 'attract' || isCampaigningRelevant(block)) return links;
  return links.filter((item) => !/пилот|воронк.*(?:камп|коммуникац)/i.test(String(item?.label || '')));
}

export function isDraftsRelevant(block) {
  const draftsMetric = (block?.metrics || []).find((metric) =>
    /^attract\.chernoviki_v_sbol_70$/i.test(String(metric?.code || ''))
    || /^черновики в сбол/i.test(String(metric?.name || '').trim()),
  );
  return Boolean(draftsMetric && draftsMetric.is_applicabble_flg !== false);
}

export function filterDraftLinks(block, links) {
  if (block?.code !== 'attract' || isDraftsRelevant(block)) return links;
  return links.filter((item) => !/черновик/i.test(String(item?.label || '')));
}

export function isReportMetricRelevant(block, report) {
  const metricCodes = new Set((report?.metricCodes || []).map((code) => String(code).trim().toLowerCase()));
  const metricNames = new Set((report?.metricNames || []).map((name) => String(name).trim().toLowerCase()));
  const requiresAnyMetric = report?.requiresAnyMetric === true;
  if (!requiresAnyMetric && !metricCodes.size && !metricNames.size) return true;

  return (block?.metrics || []).some((metric) => {
    if (metric?.is_applicabble_flg === false) return false;
    if (requiresAnyMetric) return true;
    const code = String(metric?.code || '').trim().toLowerCase();
    const name = String(metric?.name || '').trim().toLowerCase();
    return metricCodes.has(code) || metricNames.has(name);
  });
}

export function filterMetricRelevantLinks(block, links) {
  return (links || []).filter((report) => isReportMetricRelevant(block, report));
}

export function metricDomId(code) {
  return `dd-metric-${encodeURIComponent(String(code || ''))}`;
}

export function difficultyMeta(value) {
  if (value <= 3) return {label: '\u041b\u0435\u0433\u043a\u043e', theme: 'success'};
  if (value <= 6) return {label: '\u0421\u0440\u0435\u0434\u043d\u0435', theme: 'warning'};
  return {label: '\u0421\u043b\u043e\u0436\u043d\u043e', theme: 'danger'};
}
