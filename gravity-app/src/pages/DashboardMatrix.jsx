import React, {useMemo, useRef, useState} from 'react';
import {ArrowDown, ArrowUp, ArrowUpArrowDown, Magnifier, Minus, Plus, Xmark} from '@gravity-ui/icons';
import {Button, Icon, Modal, SegmentedRadioGroup, TextInput} from '@gravity-ui/uikit';
import {maturityLevelName} from '../domain/report.js';
import {buildSummaryMatrix, sortMatrix} from '../domain/summaryMatrix.js';
import {maturityTheme, typeTone} from '../features/catalog/Catalog.jsx';
import './DashboardMatrix.css';

const defaultSort = {code: 'ddi', ascending: false};
const legend = [['danger', '< 40%'], ['warning', '40–60%'], ['info', '61–80%'], ['success', '81–100%']];
const format = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 3});

export function DashboardMatrix({products, rows, period, categories, onClose, onOpen}) {
  const [category, setCategory] = useState('all');
  const [group, setGroup] = useState('team');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [sort, setSort] = useState(defaultSort);
  const scroll = useRef(null);
  const byUnit = group === 'unit';
  const {columns, items} = useMemo(() => buildSummaryMatrix(
    products.filter(p => category === 'all' || typeTone(p.type) === category), rows, byUnit,
  ), [products, rows, category, byUnit]);
  const visibleColumns = columns.filter(column => expanded || !column.detail);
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
    <Modal className="ddi-matrix-modal" open onClose={onClose} returnFocus aria-label="Матрица DDI">
      <section className="ddi-matrix">
        <header>
          <h2>Матрица DDI</h2><span>{period}</span>
          <Button view="flat-secondary" size="l" aria-label="Закрыть матрицу" title="Закрыть (Esc)" onClick={onClose}>
            <Icon data={Xmark} size={20} />
          </Button>
        </header>
        <div className="ddi-matrix-controls">
          <SegmentedRadioGroup aria-label="Тип команды" value={category} onUpdate={setCategory}>
            <SegmentedRadioGroup.Option value="all">Все</SegmentedRadioGroup.Option>
            {categories.map(({key, label}) => <SegmentedRadioGroup.Option value={key} key={key}>{label}</SegmentedRadioGroup.Option>)}
          </SegmentedRadioGroup>
          <SegmentedRadioGroup aria-label="Группировка" value={group} onUpdate={value => {setGroup(value); setQuery('');}}>
            <SegmentedRadioGroup.Option value="team">Команды</SegmentedRadioGroup.Option>
            <SegmentedRadioGroup.Option value="unit">Юниты</SegmentedRadioGroup.Option>
          </SegmentedRadioGroup>
          <TextInput className="ddi-matrix-search" hasClear value={query} onUpdate={setQuery}
            startContent={<Icon data={Magnifier} size={15} />} placeholder={byUnit ? 'Найти юнит' : 'Найти команду или юнит'}
            controlProps={{'aria-label': 'Поиск по таблице'}} />
        </div>
        <div className="ddi-matrix-scroll" ref={scroll} key={category + group} tabIndex={0}>
          <table aria-label={`Оценки по блокам за ${period}`} style={{'--block-count': visibleColumns.length - 1}}>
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
