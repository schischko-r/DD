import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ChevronDown, ChevronRight, ChevronsExpandUpRight, CircleDollar, CircleInfo, CircleTree, NodesRight, Persons} from '@gravity-ui/icons';
import {Button, Card, Dialog, Icon, Label, Progress, Select, Text, TextInput} from '@gravity-ui/uikit';
import {Legend, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip} from 'recharts';
import {MATURITY_LEVELS, antiTopBlockLabel, displayProductName, displayText, maturityLevelName, nextMaturityLevel} from '../domain/report.js';
import {getReportPeriods} from '../domain/reportPeriods.js';
import {buildSummaryRadarData, previousQuarterPeriod} from '../domain/summaryRadar.js';
import {buildSummaryAntiTop} from '../domain/summaryAntiTop.js';
import {buildSummaryGoalProgress} from '../domain/summaryGoalProgress.js';
import {DashboardMatrix} from './DashboardMatrix.jsx';
import {DashboardGoalDialog} from './DashboardGoalDialog.jsx';
import {filterTitleRowsByPeriod} from '../domain/teamProfileSelection.js';
import {DashboardBlockCard, DataMaturityCard} from '../features/data-maturity/DataMaturityCard.jsx';
import {findMaturityUnit} from '../features/data-maturity/dataMaturity.js';
import {ApplicableRadarDot, ApplicableRadarShape, CatalogDialogFiltered, TEAM_CONTACT_MAILTO, compareNames, isUnitFilterOption, maturityTheme, progressTheme, typeTone, useMediaQuery, wrapRadarLabel} from '../features/catalog/Catalog.jsx';

function DashboardRadarTick({x, y, cx, cy, radius, payload, active, compact = false}) {
  const lines = wrapRadarLabel(payload?.value, compact ? 9 : 13);
  const anchor = x < cx - 4 ? 'end' : x > cx + 4 ? 'start' : 'middle';
  const adjustedX = x + (anchor === 'start' ? 3 : anchor === 'end' ? -3 : 0);
  const lineHeight = 10;
  const dx = x - cx;
  const dy = y - cy;
  const distance = Math.hypot(dx, dy) || 1;
  const spokeRadius = Number(radius) || distance * 0.78;
  const endX = cx + dx * spokeRadius / distance;
  const endY = cy + dy * spokeRadius / distance;
  return (
    <g>
      {active && <line className="dashboard-radar-spoke-active" x1={cx} y1={cy} x2={endX} y2={endY} />}
      <text x={adjustedX} y={y} className={active ? 'dashboard-radar-axis-active' : 'dashboard-radar-axis'} textAnchor={anchor} dominantBaseline="central">
        {lines.map((line, index) => <tspan key={`${line}-${index}`} x={adjustedX} dy={index === 0 ? -((lines.length - 1) * lineHeight) / 2 : lineHeight}>{line}</tspan>)}
      </text>
    </g>
  );
}

const ANTITOP_PREVIEW_SIZE = 4;
const ANTITOP_FULL_SIZE = 10;

function AntiTopRow({item, position, onHover, showChange = false}) {
  const change = item.incompleteShareDelta;
  const direction = change < 0 ? 'decrease' : change > 0 ? 'increase' : 'flat';
  const number = value => value.toLocaleString('ru-RU', {maximumFractionDigits: 1});
  const delta = `${change > 0 ? '+' : change < 0 ? '−' : ''}${number(Math.abs(change))} п.п.`;
  return (
    <div
      className={`dashboard-antitop-row${showChange ? ' dashboard-antitop-row-comparison' : ''}`}
      onMouseEnter={() => onHover?.(item.block)}
      onMouseLeave={() => onHover?.('')}
    >
      <span>{position}</span>
      <div>
        <b>{displayText(item.name)}</b>
        <small className="dashboard-antitop-block" title={antiTopBlockLabel(item.block)}>{antiTopBlockLabel(item.block)}</small>
      </div>
      <div className="dashboard-antitop-result">
        {showChange ? <div className="dashboard-antitop-values"><strong>{item.incompleteShare}%</strong>{Number.isFinite(change) && <span className={`dashboard-antitop-delta dashboard-antitop-delta-${direction}`} aria-label={`${delta} ко ${item.previousPeriod}`}><span aria-hidden="true">{change < 0 ? '▼' : change > 0 ? '▲' : '→'}</span>{delta}</span>}</div> : <strong>{item.incompleteShare}%</strong>}
        <small>{item.incompleteTeams} из {item.teams} команд</small>
      </div>
    </div>
  );
}

function CategorySummaryRow({category, onOpenLevel, onOpenAll}) {
  const total = category.items.length;
  return (
    <div className="dashboard-category-row">
      <div className="dashboard-category-row-head">
        <span className="dashboard-category-icon"><Icon data={category.icon} size={16} /></span>
        <button type="button" className="dashboard-category-row-title" onClick={onOpenAll}>
          <b>{category.label}</b>
          <small>{total} команд</small>
        </button>
      </div>
      <div className="dashboard-split-bar" role="group" aria-label={`${category.label}: распределение по уровню зрелости`}>
        {[...category.maturityCounts].reverse().filter((level) => level.count).map((level) => (
          <button
            type="button"
            key={level.theme}
            className={`dashboard-split-segment tone-${level.theme}`}
            style={{flexGrow: level.count}}
            title={`${level.label}: ${level.count} из ${total}`}
            aria-label={`${level.label}: ${level.count} из ${total}`}
            onClick={() => onOpenLevel(level)}
          >
            <span>{level.count}</span>
          </button>
        ))}
      </div>
      <div className="dashboard-category-row-score" title={`Средний Data-Driven Index: ${category.label.toLowerCase()} юнита`}>
        {category.average === null ? <span>—</span> : <><strong>{category.average}%</strong><small>средний DD</small></>}
      </div>
    </div>
  );
}

function CategoryStripLegend({categories}) {
  const present = new Set(categories.flatMap((category) => category.maturityCounts.filter((level) => level.count).map((level) => level.theme)));
  const levels = [...(categories[0]?.maturityCounts || [])].reverse().filter((level) => present.has(level.theme));
  if (!levels.length) return null;
  return (
    <div className="dashboard-split-legend">
      {levels.map((level) => (
        <span key={level.theme} className={`dashboard-split-legend-item tone-${level.theme}`}>{level.label}</span>
      ))}
    </div>
  );
}

function DashboardActionCard({icon, title, description, action, onClick, secondaryAction}) {
  return <Card className="dashboard-about-card" view="outlined" type="container">
    <button className="dashboard-about-main" type="button" aria-label={`${title}: ${action.toLocaleLowerCase('ru-RU')}`} onClick={onClick}>
      <span className="dashboard-about-icon"><Icon data={icon} size={24} /></span>
      <span className="dashboard-about-copy"><Text variant="subheader-2">{title}</Text><Text variant="body-1" color="secondary">{description}</Text></span>
    </button>
    <div className="dashboard-about-actions">
      <Button view="outlined-info" size="m" onClick={onClick}>{action}</Button>
      {secondaryAction && <Button view="outlined-info" size="m" onClick={secondaryAction.onClick}>{secondaryAction.label}</Button>}
    </div>
  </Card>;
}

function MatrixButton({category, onOpen}) {
  const label = category ? `Открыть матрицу DDI — ${category.label}` : 'Открыть матрицу DDI';
  return (
    <Button className="dashboard-radar-expand" view="flat-secondary" size="m"
      title={label} aria-label={label} aria-haspopup="dialog" onClick={() => onOpen(category?.key ?? 'all')}>
      <Icon data={ChevronsExpandUpRight} size={18} />
    </Button>
  );
}

export function DashboardPage({products, rows, baselineProducts, baselineRows, maturity, summaryFilters, onSummaryFiltersChange, onOpen, onAbout, onInitiatives}) {
  const compactRadar = useMediaQuery('(max-width: 560px)');
  const [matrixCategory, setMatrixCategory] = useState(null);
  const [catalogType, setCatalogType] = useState('');
  const [catalogMaturity, setCatalogMaturity] = useState(null);
  const [teamContactOpen, setTeamContactOpen] = useState(false);
  const [teamQuery, setTeamQuery] = useState('');
  const [teamSearchOpen, setTeamSearchOpen] = useState(false);
  const teamSearchRef = useRef(null);
  const periods = useMemo(() => getReportPeriods(products), [products]);
  const period = summaryFilters?.period || periods[0] || '';
  const unit = summaryFilters?.unit || '';
  const [hoveredBlock, setHoveredBlock] = useState('');
  const [maturityOpen, setMaturityOpen] = useState(false);
  const [antiTopOpen, setAntiTopOpen] = useState(false);
  const [goalDialogOpen, setGoalDialogOpen] = useState(false);
  const units = useMemo(() => [...new Set(products.filter((item) => !period || item.period === period).map((item) => item.unit).filter((item) => item && isUnitFilterOption(item)))].sort(compareNames), [products, period]);
  const periodProducts = useMemo(() => products.filter((item) => !period || item.period === period), [products, period]);
  const scopedProducts = useMemo(() => periodProducts.filter((item) => !unit || item.unit === unit), [periodProducts, unit]);
  const maturityUnit = useMemo(() => findMaturityUnit(maturity, unit), [maturity, unit]);
  const goalProgress = useMemo(() => buildSummaryGoalProgress(periodProducts, baselineProducts, baselineRows, period, unit),
    [periodProducts, baselineProducts, baselineRows, period, unit]);
  useEffect(() => {
    if (unit && !units.includes(unit)) onSummaryFiltersChange({unit: ''});
  }, [onSummaryFiltersChange, unit, units]);
  useEffect(() => {
    const closeTeamSearch = (event) => {
      if (!teamSearchRef.current?.contains(event.target)) setTeamSearchOpen(false);
    };
    document.addEventListener('pointerdown', closeTeamSearch);
    return () => document.removeEventListener('pointerdown', closeTeamSearch);
  }, []);
  const teamMatches = useMemo(() => {
    const normalizedQuery = teamQuery.trim().toLowerCase();
    return scopedProducts.filter((item) => [displayProductName(item.name), item.name, item.type, item.unit]
      .filter(Boolean)
      .some((value) => !normalizedQuery || value.toLowerCase().includes(normalizedQuery)))
      .sort((a, b) => compareNames(a.name, b.name));
  }, [scopedProducts, teamQuery]);
  const rowForProduct = (product) => rows.find((row) => row.name === product.name && row.unit === product.unit);
  const previousPeriod = previousQuarterPeriod(period);
  const previousPeriodProducts = baselineProducts.filter((product) => product.period === previousPeriod && (!unit || product.unit === unit));
  const previousPeriodRows = filterTitleRowsByPeriod(baselineRows, baselineProducts, previousPeriod);
  const previousScoreForProduct = (product) => previousPeriodRows.find((row) => row.name === product.name && row.unit === product.unit)?.score;
  const categoryMeta = [
    {key: 'product', label: 'Продукты', typeLabel: 'Продукт', icon: CircleDollar, tone: 'product'},
    {key: 'segment', label: 'Сегменты', typeLabel: 'Сегмент', icon: Persons, tone: 'segment'},
    {key: 'channel', label: 'Каналы и поверхности', typeLabel: 'Канал', icon: NodesRight, tone: 'channel'},
  ];
  const maturityLevels = [
    {theme: 'success', label: 'Лидеры'},
    {theme: 'info', label: 'Зрелые'},
    {theme: 'warning', label: 'Развивающиеся'},
    {theme: 'danger', label: 'Требуют внимания'},
  ];
  const categoryCards = categoryMeta.map((category) => {
    const items = scopedProducts
      .filter((item) => typeTone(item.type) === category.key)
      .map((item) => {
        const row = rowForProduct(item);
        return {...item, score: Number.isFinite(row?.score) ? row.score : null, maturity: maturityTheme(row?.group)};
      })
      .sort((a, b) => (b.score - a.score) || compareNames(a.name, b.name));
    const scoredItems = items.filter((item) => Number.isFinite(item.score));
    const average = scoredItems.length ? Math.round(scoredItems.reduce((sum, item) => sum + item.score, 0) / scoredItems.length) : null;
    const previousScores = previousPeriodProducts.filter((product) => typeTone(product.type) === category.key)
      .map(previousScoreForProduct).filter(Number.isFinite).map(Number);
    const previousAverage = previousScores.length
      ? Math.round(previousScores.reduce((sum, score) => sum + score, 0) / previousScores.length)
      : null;
    const delta = average !== null && previousAverage !== null ? average - previousAverage : null;
    const maturityCounts = maturityLevels.map((level) => ({...level, count: items.filter((item) => item.maturity === level.theme).length}));
    return {...category, items, average, delta, previousPeriod, maturityCounts};
  });
  const filledCategoryCards = categoryCards.filter((category) => category.items.length);
  const blockNames = scopedProducts[0]?.metrics?.map((block) => ({code: block.code, name: block.name})) || [];
  const radarComparison = buildSummaryRadarData(products, period, unit, blockNames);
  const radarData = radarComparison.points;
  const radarPoints = useMemo(() => (maturityUnit
    ? [...radarData, {
      code: 'data-maturity',
      name: maturity?.meta?.label || 'Данные',
      b2c: maturity?.meta?.averageScore ?? null,
      unit: maturityUnit.score,
      previous: null,
    }]
    : radarData), [maturity, maturityUnit, radarData]);
  const radarScoreValues = periodProducts
    .map((product) => rowForProduct(product)?.score)
    .filter((score) => Number.isFinite(score))
    .map(Number);
  const radarAverage = radarScoreValues.length
    ? Math.floor(radarScoreValues.reduce((sum, score) => sum + score, 0) / radarScoreValues.length)
    : null;
  const scopedScoreValues = scopedProducts
    .map((product) => rowForProduct(product)?.score)
    .filter((score) => Number.isFinite(score))
    .map(Number);
  const scopedAverage = scopedScoreValues.length
    ? Math.round(scopedScoreValues.reduce((sum, score) => sum + score, 0) / scopedScoreValues.length)
    : null;
  const profileScore = unit ? scopedAverage : radarAverage;
  const profileCaption = unit ? 'Среднее по командам юнита' : 'Среднее по B2C';
  const previousPeriodScores = previousPeriodProducts
    .map(previousScoreForProduct)
    .filter(Number.isFinite)
    .map(Number);
  const previousProfileScore = previousPeriodScores.length
    ? (unit ? Math.round : Math.floor)(previousPeriodScores.reduce((sum, score) => sum + score, 0) / previousPeriodScores.length)
    : null;
  const profileDelta = profileScore !== null && previousProfileScore !== null
    ? profileScore - previousProfileScore
    : null;
  const profileLevel = maturityLevelName(profileScore);
  const profileTone = maturityTheme(profileLevel);
  const profileNextLevel = profileScore === null ? null : nextMaturityLevel(profileScore);
  const antiTop = useMemo(() => buildSummaryAntiTop(scopedProducts, baselineProducts, period, unit, ANTITOP_FULL_SIZE),
    [scopedProducts, baselineProducts, period, unit]);

  const teamContactDialog = (
      <Dialog open={teamContactOpen} onClose={() => setTeamContactOpen(false)} hasCloseButton maxWidth="s">
        <Dialog.Header caption="Не нашли свою команду?" />
        <Dialog.Body className="team-contact-dialog-body">
          <Text variant="body-2">Для добавления команды или уточнения статуса напишите</Text>
          <Button view="action" size="m" href={TEAM_CONTACT_MAILTO}>Напишите нам</Button>
        </Dialog.Body>
      </Dialog>
  );
  const dashboardHeader = (
      <header className="dashboard-header">
        <div><h1>Summary</h1><Text variant="body-1" color="secondary">Сводный профиль Data-Driven Index по B2C</Text></div>
        <div className="dashboard-header-actions">
          <label className="dashboard-unit-filter"><span>Юнит</span><Select value={unit ? [unit] : []} onUpdate={(value) => onSummaryFiltersChange({unit: value[0] || ''})} placeholder="Все юниты" width={190}><Select.Option value="">Все юниты</Select.Option>{units.map((item) => <Select.Option key={item} value={item}>{item}</Select.Option>)}</Select></label>
          <div ref={teamSearchRef} className="dashboard-team-search" onFocusCapture={() => setTeamSearchOpen(true)} onKeyDown={(event) => { if (event.key === 'Escape') setTeamSearchOpen(false); }}>
            <div className="dashboard-team-search-head">
              <Text variant="subheader-1">Найти свою команду</Text>
              <Button view="flat-danger" size="s" onClick={() => { setTeamSearchOpen(false); setTeamContactOpen(true); }}>Не нашли свою команду?</Button>
            </div>
            <TextInput value={teamQuery} onUpdate={setTeamQuery} placeholder={unit ? `Команды юнита ${unit}` : 'Все команды'} size="m" hasClear />
            {teamSearchOpen && <div className="dashboard-team-search-menu" role="listbox" aria-label={unit ? `Команды юнита ${unit}` : 'Все команды'}>
              <div className="dashboard-team-search-menu-meta">{unit ? `Юнит ${unit}` : 'Все юниты'} · {teamMatches.length} команд</div>
              {teamMatches.length ? teamMatches.map((item) => <Button key={item.id} view="flat" width="max" role="option" onClick={() => { setTeamSearchOpen(false); setTeamQuery(''); onOpen(item); }}><span className="dashboard-team-search-result"><b>{displayProductName(item.name)}</b><small>{item.type} · {item.unit}</small></span></Button>) : <Text color="secondary">Команда не найдена</Text>}
            </div>}
          </div>
          <label className="dashboard-period"><span>Период</span><Select value={period ? [period] : []} onUpdate={(value) => onSummaryFiltersChange({period: value[0] || ''})} width={190}>{periods.map((item) => <Select.Option key={item} value={item}>{item}</Select.Option>)}</Select></label>
        </div>
      </header>
  );

  if (!periodProducts.length) {
    return <main className="content dashboard-page">
      {dashboardHeader}
      {teamContactDialog}
      <Card view="outlined" style={{padding: 24}}><Text variant="subheader-2">Данные ещё не добавлены</Text><p><Text color="secondary">За выбранный период пока нет данных команд.</Text></p></Card>
    </main>;
  }

  return (
    <main className="content dashboard-page">
      {dashboardHeader}

      {teamContactDialog}

      {unit ? <Card className="dashboard-category-strip" view="outlined" aria-label="Сводка по типам команд">
        {filledCategoryCards.map((category) => <CategorySummaryRow
          key={category.key}
          category={category}
          onOpenAll={() => { setCatalogMaturity(null); setCatalogType(category.typeLabel); }}
          onOpenLevel={(level) => { setCatalogMaturity(level); setCatalogType(category.typeLabel); }}
        />)}
        <CategoryStripLegend categories={filledCategoryCards} />
      </Card> : <section className="dashboard-category-grid" aria-label="Сводка по типам команд">
        {categoryCards.map((category) => <Card key={category.key} className={`dashboard-category-card dashboard-category-${category.tone}${category.items.length ? '' : ' is-empty'}`} view="outlined">
          <MatrixButton category={category} onOpen={setMatrixCategory} />
          <div className="dashboard-category-head"><div className="dashboard-category-icon"><Icon data={category.icon} size={20} /></div><h2>{category.label}</h2></div>
          <div className="dashboard-category-score"><div>{category.average === null ? <Text variant="subheader-2" color="secondary">Нет данных</Text> : <><strong>{category.average}%</strong><span>/100</span></>}</div>{category.delta !== null && <div className={`index-quarter-delta index-quarter-delta-${category.delta > 0 ? 'positive' : category.delta < 0 ? 'negative' : 'neutral'} dashboard-card-quarter-delta`} title="Изменение к предыдущему кварталу" aria-label={`${category.delta > 0 ? 'рост' : category.delta < 0 ? 'снижение' : 'без изменения'} на ${Math.abs(category.delta)} процентных пунктов к ${category.previousPeriod}`}><span className="index-quarter-delta-badge"><span className="index-quarter-delta-direction" aria-hidden="true" /><strong className="index-quarter-delta-value">{category.delta > 0 ? '+' : category.delta < 0 ? '−' : ''}{Math.abs(category.delta)} п.п.</strong></span></div>}<span className="dashboard-category-caption">Средний Data-Driven Index B2C</span><small>Оценено команд: <b>{category.items.filter((item) => Number.isFinite(item.score)).length}</b></small></div>
          <div className="dashboard-maturity"><span>По уровню зрелости</span><div className="dashboard-maturity-grid">{category.maturityCounts.map((level) => <button type="button" className="dashboard-maturity-counter" key={level.theme} disabled={!level.count} onClick={() => { setCatalogMaturity(level); setCatalogType(category.typeLabel); }}><span>{level.label}</span><strong>{level.count}</strong><Icon data={ChevronRight} size={13} /></button>)}</div></div>
          <Button className="dashboard-category-footer" view="flat-info" disabled={!category.items.length} onClick={() => { setCatalogMaturity(null); setCatalogType(category.typeLabel); }}>Динамика между кварталами</Button>
        </Card>)}
      </section>}

      <Dialog open={antiTopOpen} onClose={() => setAntiTopOpen(false)} hasCloseButton maxWidth="m" fullWidth>
        <Dialog.Header caption="Ключевые западающие зоны" />
        <Dialog.Body>
          <div className="dashboard-antitop-list dashboard-antitop-list-full">{antiTop.map((item, index) => <AntiTopRow key={`${item.block}-${item.name}`} item={item} position={index + 1} showChange />)}</div>
        </Dialog.Body>
      </Dialog>

      <CatalogDialogFiltered openType={catalogType} openMaturity={catalogMaturity} products={scopedProducts} rows={rows} period={period} baselineProducts={baselineProducts} baselineRows={baselineRows} onOpen={onOpen} onClose={() => { setCatalogType(''); setCatalogMaturity(null); }} />

      {goalDialogOpen && goalProgress.supported && <DashboardGoalDialog products={periodProducts} baselineProducts={baselineProducts} baselineRows={baselineRows} period={period} initialUnit={unit} onClose={() => setGoalDialogOpen(false)} />}

      <section className="dashboard-analysis-grid">
        <Card className="dashboard-radar-card" view="outlined"><div className="dashboard-radar-side"><div className="dashboard-card-title"><div><h2>{unit ? `Профиль юнита ${unit}` : 'Профиль B2C'}</h2>{unit && <span>Среднее по B2C — {radarAverage === null ? 'нет данных' : `${radarAverage}%`}</span>}</div></div><div className={`dashboard-index-summary index-card tone-${profileTone}`} aria-label={`${profileCaption}: ${profileScore === null ? 'нет данных' : `${profileScore}%`}`}><div className="index-card-title"><span>{profileCaption}</span></div><div className="index-score"><strong>{profileScore === null ? '—' : `${profileScore}%`}</strong><b>/ 100</b><em>{profileLevel || 'Нет данных'}</em></div>{profileDelta !== null && <div className={`index-quarter-delta index-quarter-delta-${profileDelta > 0 ? 'positive' : profileDelta < 0 ? 'negative' : 'neutral'}`}><span className="index-quarter-delta-badge"><span className="index-quarter-delta-direction" aria-hidden="true" /><strong className="index-quarter-delta-value">{profileDelta > 0 ? '+' : profileDelta < 0 ? '−' : ''}{Math.abs(profileDelta).toLocaleString('ru-RU', {maximumFractionDigits: 1})} <span>п.п.</span></strong></span><span className="index-quarter-delta-caption">ко {previousPeriod}</span></div>}<Progress value={profileScore || 0} theme={profileTone === 'default' ? 'default' : profileTone} size="s" /><div className="scale">{MATURITY_LEVELS.map((level) => <span key={level}>{level}</span>)}</div><div className="index-next-level"><Text variant="body-1" color={profileNextLevel ? 'primary' : 'positive'}>{profileScore === null ? 'Нет данных для расчёта' : profileNextLevel ? `До уровня «${profileNextLevel.name}» — ${Math.max(0, profileNextLevel.threshold - profileScore)}%` : 'Достигнут уровень Лидеры Data Driven'}</Text></div>{goalProgress.supported && <div className="dashboard-goal-summary"><span><i className={`metric-light ${goalProgress.total > 0 && goalProgress.met === goalProgress.total ? 'metric-light-success' : 'metric-light-warning'}`} aria-hidden="true" />Цель выполнена: <b>{goalProgress.met}/{goalProgress.comparable}</b> · {goalProgress.share === null ? '—' : `${Math.round(goalProgress.share * 100)}%`}</span><Button view="flat-info" size="s" className="dashboard-goal-details" onClick={() => setGoalDialogOpen(true)}>Подробнее →</Button></div>}</div></div><div className="dashboard-radar"><ResponsiveContainer width="100%" height="100%"><RadarChart data={radarPoints} outerRadius={compactRadar ? '38%' : '72%'}><PolarGrid stroke="var(--g-color-line-generic)" /><PolarAngleAxis dataKey="name" tick={(props) => <DashboardRadarTick {...props} compact={compactRadar} active={props.payload.value === hoveredBlock} />} /><PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} /><Tooltip formatter={(value, name) => [value == null ? 'Не применимо' : `${value}%`, name]} /><Legend /><Radar name={`B2C · ${period}`} dataKey="b2c" stroke={unit ? 'var(--g-color-text-hint)' : 'var(--g-color-text-info-heavy)'} fill="var(--g-color-base-info-heavy)" fillOpacity={unit ? 0 : 0.12} strokeWidth={2} strokeDasharray={unit ? '1 4' : undefined} shape={<ApplicableRadarShape />} dot={<ApplicableRadarDot dotFill={unit ? 'var(--g-color-text-hint)' : 'var(--g-color-text-info-heavy)'} dotRadius={2} />} />{unit && <Radar name={`${unit} · ${period}`} dataKey="unit" stroke="var(--g-color-text-info-heavy)" fill="var(--g-color-base-info-heavy)" fillOpacity={0.18} strokeWidth={2} shape={<ApplicableRadarShape />} dot={<ApplicableRadarDot dotFill="var(--g-color-base-info-heavy)" dotRadius={3} />} />}{radarComparison.hasPrevious && <Radar name={`${unit || 'B2C'} · ${radarComparison.previousPeriod}`} dataKey="previous" stroke="var(--g-color-text-secondary)" fill="var(--g-color-base-generic-medium)" fillOpacity={0.04} strokeWidth={2} strokeDasharray="5 4" shape={<ApplicableRadarShape />} dot={<ApplicableRadarDot dotFill="var(--g-color-text-secondary)" dotRadius={2} />} />}</RadarChart></ResponsiveContainer></div>
          <MatrixButton onOpen={setMatrixCategory} />
        </Card>
        {matrixCategory && (
          <DashboardMatrix products={periodProducts} rows={rows} period={period} categories={categoryMeta}
            initialCategory={matrixCategory} onClose={() => setMatrixCategory(null)} onOpen={onOpen} />
        )}
        <Card className="dashboard-antitop-card" view="outlined"><div className="dashboard-card-title"><div><h2>Ключевые западающие зоны</h2><span>Отклонения по метрикам всех команд</span></div><Label theme="danger">Антитоп</Label></div><div className="dashboard-antitop-list">{antiTop.slice(0, ANTITOP_PREVIEW_SIZE).map((item, index) => <AntiTopRow key={`${item.block}-${item.name}`} item={item} position={index + 1} onHover={setHoveredBlock} />)}</div>{antiTop.length > ANTITOP_PREVIEW_SIZE && <div className="dashboard-antitop-more"><Button view="flat" size="s" width="max" onClick={() => setAntiTopOpen(true)}>Показать ещё <Icon data={ChevronDown} size={13} /></Button></div>}</Card>
      </section>

      {maturityUnit && <section className="metrics-section" aria-label="Блоки юнита и данные">
        <div className="metrics-title"><h2>Ключевые блоки DD-рейтинга</h2></div>
        <div className="dashboard-data-maturity">
        {radarData.map((block) => <DashboardBlockCard key={block.code} name={block.name} score={block.unit} previous={block.previous} previousPeriod={radarComparison.previousPeriod} tone={block.unit === null ? 'default' : progressTheme(block.unit)} />)}
        <DataMaturityCard unit={maturityUnit} meta={maturity?.meta} isOpen={maturityOpen} onToggle={() => setMaturityOpen((value) => !value)} />
        </div>
      </section>}

      <section className="dashboard-navigation-cards" aria-label="Дополнительные разделы">
        <DashboardActionCard icon={CircleTree} title="Развитие инструмента" description="Централизованные мероприятия по развитию практик и повышению Data-Driven Index." action="Перейти" onClick={onInitiatives} />
        <DashboardActionCard icon={CircleInfo} title="О Data Driven" description="Формула индекса, критерии и баллы, правила применимости и шкала зрелости команд." action="Методология" onClick={() => onAbout()} secondaryAction={{label: 'FAQ', onClick: () => onAbout('faq')}} />
      </section>
    </main>
  );
}
