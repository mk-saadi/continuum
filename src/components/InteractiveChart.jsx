import React, { useMemo, useState } from 'react';
import NativeChart from './charts/NativeChart';
import ChartDataScroll from './charts/ChartDataScroll';
import { prepareChart } from '../lib/charts/chartModel.mjs';
import './interactiveChart.css';

function ChartFigure({ chart }) {
  const [hidden, setHidden] = useState(() => new Set());
  const toggle = key => setHidden(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const hasLegend = !['candlestick','sankey','gantt','pie'].includes(chart.type);
  return <figure data-chart-type={chart.type} className="interactive-chart my-3 min-w-0 ui-radius-control border border-[var(--code-border)] bg-[var(--surface)] p-3 text-[var(--text-primary)]">
    {chart.title && <figcaption className="chart-caption">{chart.title}</figcaption>}
    {hasLegend && <div className="chart-legend">{chart.series.map(item => <button key={item.key} type="button" aria-pressed={!hidden.has(item.key)} aria-label={`${hidden.has(item.key)?'Show':'Hide'} ${item.label}`} onClick={() => toggle(item.key)}><i style={{background:item.color}}/>{item.label}</button>)}</div>}
    <NativeChart chart={chart} hidden={hidden} toggleSlice={toggle}/>
    <details className="chart-data"><summary>Chart data</summary>
      <ChartDataScroll><table>
        <caption className="sr-only">{chart.title || `${chart.type} chart data`}</caption>
        <thead><tr>{(chart.type==='sankey'?['From','To','Value']:chart.type==='gantt'?['Task','Section','Start (UTC)','End (UTC)']:chart.type==='candlestick'?[chart.xAxisKey,'Open','High','Low','Close']: [chart.xAxisKey,...chart.series.map(s=>s.label)]).map((label,i)=><th key={i} scope="col">{label}</th>)}</tr></thead>
        <tbody>{(chart.type==='sankey'?chart.links:chart.rows).map((row,i)=><tr key={i}>{(chart.type==='sankey'?[row.from,row.to,row.value]:chart.type==='gantt'?[row.name,row.section,new Date(row.start).toISOString(),new Date(row.end).toISOString()]:chart.type==='candlestick'?[row[chart.xAxisKey],row.open,row.high,row.low,row.close]:[row[chart.xAxisKey],...chart.series.map(s=>row[s.key])]).map((value,j)=><td key={j}>{value ?? 'Not reported'}</td>)}</tr>)}</tbody>
      </table></ChartDataScroll>
    </details>
  </figure>;
}
export default function InteractiveChart({ data }) {
  const prepared = useMemo(() => {
    try { return { chart:prepareChart(data) }; } catch(error) { return { error:error.message }; }
  },[data]);
  if (prepared.error) return <div role="alert" className="chart-error">Unable to render chart: {prepared.error}</div>;
  return <ChartFigure key={JSON.stringify(data)} chart={prepared.chart}/>;
}
export { prepareChart };
