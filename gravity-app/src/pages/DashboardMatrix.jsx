import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ArrowDown, ArrowUp, ArrowUpArrowDown, ChevronLeft, ChevronRight, CircleTree, Magnifier, Minus, Persons, Plus, Xmark} from '@gravity-ui/icons';
import {Button, Icon, Modal, SegmentedRadioGroup, TextInput} from '@gravity-ui/uikit';
import {maturityLevelName} from '../domain/report.js';
import {buildSummaryMatrix, sortMatrix} from '../domain/summaryMatrix.js';
import {maturityTheme, typeTone} from '../features/catalog/Catalog.jsx';
import './DashboardMatrix.css';

const defaultSort = {code: 'ddi', ascending: false};
const secondaryBlocks = new Set(['dannye', 'rezulьtativnostь', 'analiz_effektivnostь', 'modeli_i_ai_proniknovenie']);
const legend = [['danger', '< 40%'], ['warning', '40–60%'], ['info', '61–80%'], ['success', '81–100%']];
const format = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 3});

export function DashboardMatrix({products, rows, period, categories, onClose, onOpen}) {
  const [category, setCategory] = useState('all');
  const [group, setGroup] = useState('team');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [showSecondary, setShowSecondary] = useState(false);
  const [sort, setSort] = useState(defaultSort);
  const scroll = useRef(null);
  const previousLeft = useRef(0);
  const byUnit = group === 'unit';
  const filters = [{key: 'all', label: 'Все'}, ...categories].map(({key, label}) => {
    const teams = key === 'all' ? products : products.filter(p => typeTone(p.type) === key);
    return {key, label, count: byUnit ? new Set(teams.map(team => team.unit)).size : teams.length};
  });
  const {columns, items} = useMemo(() => buildSummaryMatrix(
    products.filter(p => category === 'all' || typeTone(p.type) === category), rows, byUnit,
  ), [products, rows, category, byUnit]);
  const secondary = columns.filter(column => secondaryBlocks.has(column.code));
  const visibleColumns = columns.filter(column => (expanded || !column.detail)
    && (showSecondary || !secondaryBlocks.has(column.code)));
  const secondaryLabel = `${showSecondary ? 'Скрыть' : 'Показать'} — ${secondary.map(column => column.name).join(' · ')}`;
  useLayoutEffect(() => {
    const panel = scroll.current;
    if (panel) panel.scrollLeft = showSecondary ? panel.scrollWidth : previousLeft.current;
  }, [showSecondary]);
  const toggleSecondary = () => {
    if (!showSecondary) previousLeft.current = scroll.current.scrollLeft;
    if (showSecondary && secondaryBlocks.has(sort.code)) setSort(defaultSort);
    setShowSecondary(!showSecondary);
  };
  const activeSort = visibleColumns.some(col => col.code === sort.code) || sort.code === 'name' ? sort : defaultSort;
  const term = query.trim().toLowerCase();
  const results = sortMatrix(items.filter(item => [item.name, item.product?.name, item.unit]
    .some(name => name?.toLowerCase().includes(term))), activeSort.code, activeSort.ascending);
  const heading = byUnit ? 'Юнит' : 'Команда';
  const toggleFunnels = () => {
    if (expanded && columns.some(column => column.detail && column.code === sort.code)) setSort({...sort, code: 'funnel'});
    setExpanded(!expanded);
  };

  return (
    <Modal className="ddi-matrix-modal" open onClose={onClose} returnFocus disableHeightTransition aria-label="Матрица DDI">
      <section className="ddi-matrix">
        <header className="ddi-matrix-controls">
          <div className="ddi-matrix-title"><h2>Матрица DDI</h2><span>{period}</span></div>
          <div className="ddi-matrix-types" role="radiogroup" aria-label="Тип команды">
            {filters.map(({key, label, count}) => (
              <label key={key}>
                <input className="visually-hidden" type="radio" name="matrix-category" value={key}
                  checked={category === key} onChange={() => setCategory(key)} />
                {label}<span>{count}</span>
              </label>
            ))}
          </div>
          <SegmentedRadioGroup className="ddi-matrix-group" size="l" aria-label="Группировка" value={group}
            onUpdate={value => {setGroup(value); setQuery('');}}>
            <SegmentedRadioGroup.Option value="team"><Icon data={Persons} size={16} />Команды</SegmentedRadioGroup.Option>
            <SegmentedRadioGroup.Option value="unit"><Icon data={CircleTree} size={16} />Юниты</SegmentedRadioGroup.Option>
          </SegmentedRadioGroup>
          <TextInput className="ddi-matrix-search" size="l" hasClear value={query} onUpdate={setQuery}
            startContent={<Icon data={Magnifier} size={16} />} placeholder={byUnit ? 'Найти юнит' : 'Найти команду или юнит'}
            controlProps={{'aria-label': 'Поиск по таблице'}} />
          <Button className="ddi-matrix-close" view="flat-secondary" size="l" aria-label="Закрыть матрицу" title="Закрыть (Esc)" onClick={onClose}>
            <Icon data={Xmark} size={20} />
          </Button>
        </header>
        <div className="ddi-matrix-scroll" ref={scroll} key={category + group} tabIndex={0}>
          <table aria-label={`Оценки по блокам за ${period}`}
            style={{'--block-count': visibleColumns.length - 1, '--toggle-width': secondary.length ? '36px' : '0px'}}>
            <thead><tr>
              {[{code: 'name', name: heading}, ...visibleColumns].map(({code, name}) => {
                const active = activeSort.code === code;
                return (
                  <th key={code} scope="col" data-column={code} aria-sort={active ? (activeSort.ascending ? 'ascending' : 'descending') : 'none'}>
                    <div className="ddi-matrix-heading">
                      {code === 'funnel' && <Button size="xs" view="outlined" aria-expanded={expanded}
                        title={expanded ? 'Свернуть воронки' : 'Раскрыть воронки'}
                        aria-label={expanded ? 'Свернуть воронки' : 'Раскрыть воронки'} onClick={toggleFunnels}>
                        <Icon data={expanded ? Minus : Plus} size={12} />
                      </Button>}
                      <button type="button" className="ddi-matrix-sort" title={`Сортировать по столбцу «${name}»`}
                        onClick={() => {
                          scroll.current.scrollTop = 0;
                          setSort({code, ascending: active ? !activeSort.ascending : code === 'name'});
                        }}>
                        {name}{code === 'name' && <small>{results.length}</small>}
                        <Icon data={active ? (activeSort.ascending ? ArrowUp : ArrowDown) : ArrowUpArrowDown} size={13} />
                      </button>
                    </div>
                  </th>
                );
              })}
              {secondary.length > 0 && <th className="ddi-matrix-toggle">
                <Button view="flat-secondary" size="m" title={secondaryLabel} aria-label={secondaryLabel}
                  aria-expanded={showSecondary} onClick={toggleSecondary}>
                  <Icon data={showSecondary ? ChevronLeft : ChevronRight} size={16} />
                </Button>
              </th>}
            </tr></thead>
            <tbody>{results.map(item => (
              <tr key={item.id}>
                <th scope="row" data-column="name">
                  <div className="ddi-matrix-name">
                    {byUnit ? <strong>{item.name}</strong> : <button type="button" title={item.name} onClick={() => onOpen(item.product)}>{item.name}</button>}
                    <small title={byUnit ? 'Количество команд' : 'Юнит'}>{byUnit ? item.count : item.unit}</small>
                  </div>
                </th>
                {visibleColumns.map(({code, name}) => {
                  const score = item.scores[code];
                  const detail = code === 'funnel' && score != null
                    ? ` · ${format.format(item.funnel.earned)} из ${format.format(item.funnel.maximum)} баллов` : '';
                  return <td key={code} data-column={code}>
                    <span data-tone={maturityTheme(maturityLevelName(score))}
                      title={`${item.name} · ${name} · ${score == null ? 'Нет оценки' : score + '%'}${detail}`}>
                      {score == null ? '—' : `${score}%`}
                    </span>
                  </td>;
                })}
              </tr>
            ))}</tbody>
          </table>
          {!results.length && <p>По запросу ничего не найдено</p>}
        </div>
        <footer>
          {legend.map(([tone, label]) => <span key={tone}><i data-tone={tone} />{label}</span>)}
          <span>— Нет оценки</span>
          <span className="ddi-matrix-note">{byUnit && 'DDI и блоки — среднее по командам. '}Воронки — сумма баллов по применимым воронкам / сумма их максимумов.</span>
        </footer>
      </section>
    </Modal>
  );
}
