// Structured chart input is shared by saved chat messages and local dashboards.
// This module is never included in model prompts.
export const CHART_COLORS = Array.from({ length: 8 }, (_, i) => `var(--chart-series-${i + 1})`);
export const CHART_TYPES = new Set(['bar', 'line', 'area', 'pie', 'scatter', 'radar', 'candlestick', 'sankey', 'gantt']);
export const chartColor = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(value) ? value : fallback;
const text = (value, max = 160) => String(value ?? '').slice(0, max);
const numeric = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e100;
const unsafeKey = value => ['__proto__', 'prototype', 'constructor'].includes(value);
function date(value) {
  // Require unambiguous UTC dates or timestamps with an explicit zone.
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8.64e15) return value;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return NaN;
  const calendar = Date.parse(`${value.slice(0,10)}T00:00:00Z`);
  if (!Number.isFinite(calendar) || new Date(calendar).toISOString().slice(0,10) !== value.slice(0,10)) return NaN;
  return Date.parse(value.length === 10 ? `${value}T00:00:00Z` : value);
}

export function prepareChart(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !CHART_TYPES.has(input.type)) {
    throw new Error('Chart type must be bar, line, area, pie, scatter, radar, candlestick, sankey, or gantt.');
  }
  const base = { type: input.type, title: text(input.title), xTitle: text(input.xTitle, 100), yTitle: text(input.yTitle, 100) };
  if (input.type === 'sankey') {
    if (!Array.isArray(input.links) || !input.links.length || input.links.length > 200) throw new Error('Sankey charts need 1–200 links.');
    const links = input.links.map(link => {
      if (!link || typeof link.from !== 'string' || typeof link.to !== 'string' || !link.from.trim() || !link.to.trim() || link.from.length > 100 || link.to.length > 100 || link.from === link.to || !numeric(link.value) || link.value <= 0) throw new Error('Sankey links need distinct from/to names and a positive numeric value.');
      return { from: link.from, to: link.to, value: link.value };
    });
    const nodes = new Map();
    for (const { from, to } of links) {
      if (!nodes.has(from)) nodes.set(from, []);
      if (!nodes.has(to)) nodes.set(to, []);
      nodes.get(from).push(to);
    }
    if (nodes.size > 80) throw new Error('Sankey charts support up to 80 nodes.');
    const visiting = new Set(), visited = new Set();
    const visit = name => {
      if (visiting.has(name)) throw new Error('Sankey links must not contain cycles.');
      if (visited.has(name)) return;
      visiting.add(name);
      nodes.get(name).forEach(visit);
      visiting.delete(name); visited.add(name);
    };
    nodes.forEach((_, name) => visit(name));
    return { ...base, links, series: [], rows: [] };
  }
  if (input.type === 'gantt') {
    if (!Array.isArray(input.data) || !input.data.length || input.data.length > 200) throw new Error('Gantt charts need 1–200 tasks.');
    const rows = input.data.map((task, i) => {
      if (!task || typeof task.name !== 'string' || !task.name.trim()) throw new Error('Gantt tasks need a name.');
      const start = date(task.start), end = date(task.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw new Error('Gantt tasks need valid start/end dates in order.');
      return { id: text(task.id || `task-${i}`, 100), name: text(task.name), section: text(task.section, 100), start, end,
        tags: Array.isArray(task.tags) ? task.tags.filter(t => ['done', 'active', 'crit', 'milestone'].includes(t)) : [] };
    });
    return { ...base, rows, series: [], noToday: input.showToday !== true };
  }
  const isCandle = input.type === 'candlestick';
  if (!Array.isArray(input.data) || !input.data.length || input.data.length > 500 ||
      (!isCandle && (!Array.isArray(input.series) || !input.series.length || input.series.length > 8))) {
    throw new Error(isCandle ? 'Candlestick charts need 2–500 data rows.' : 'Charts need 1–500 data rows and 1–8 series.');
  }
  if (isCandle && input.data.length < 2) throw new Error('Candlestick charts need at least 2 data rows.');
  if (input.type === 'radar' && input.data.length < 3) throw new Error('Radar charts need at least 3 data rows.');
  if (input.type === 'radar' && input.data.length > 24) throw new Error('Radar charts support up to 24 axes.');
  const xAxisKey = input.xAxisKey;
  if (typeof xAxisKey !== 'string' || !xAxisKey || xAxisKey.length > 100 || unsafeKey(xAxisKey)) throw new Error('Charts need a valid xAxisKey.');
  const keys = new Set([xAxisKey]);
  const series = isCandle ? [] : input.series.map((item, index) => {
    if (!item || typeof item.key !== 'string' || !item.key || item.key.length > 100) throw new Error('Each chart series needs a valid key.');
    if (keys.has(item.key) || unsafeKey(item.key)) throw new Error('Chart series keys must be unique and distinct from xAxisKey.');
    keys.add(item.key);
    return { key: item.key, label: text(item.label || item.key, 100), color: chartColor(item.color, CHART_COLORS[index]) };
  });
  const rows = input.data.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid chart data row.');
    if (isCandle) {
      const result = { [xAxisKey]: text(row[xAxisKey] ?? `Row ${index + 1}`, 100) };
      for (const field of ['open', 'high', 'low', 'close']) {
        if (!numeric(row[field])) throw new Error(`Candlestick chart requires numeric ${field} values.`);
        result[field] = row[field];
      }
      if (result.low > Math.min(result.open, result.close) || result.high < Math.max(result.open, result.close)) throw new Error('Candlestick values must satisfy low ≤ open/close ≤ high.');
      if (numeric(row.volume) && row.volume >= 0) result.volume = row.volume;
      return result;
    }
    if (input.type === 'scatter' && !numeric(row[xAxisKey])) throw new Error('Scatter chart xAxisKey values must be numeric.');
    const result = { [xAxisKey]: input.type === 'scatter' ? row[xAxisKey] : text(row[xAxisKey], 100) };
    for (const item of series) {
      if (input.type === 'radar' && !numeric(row[item.key])) throw new Error('Radar chart values must be numeric.');
      if (input.type === 'radar' && row[item.key] < 0) throw new Error('Radar chart values must be non-negative.');
      if (input.type === 'pie' && numeric(row[item.key]) && row[item.key] < 0) throw new Error('Pie chart values must be non-negative.');
      result[item.key] = numeric(row[item.key]) ? row[item.key] : null;
    }
    return result;
  });
  const min = numeric(input.min) ? input.min : null, max = numeric(input.max) ? input.max : null;
  if (min !== null && max !== null && max <= min) throw new Error('Chart maximum must exceed its minimum.');
  if (input.scale === 'log' && (input.type === 'bar' || rows.some(row => series.some(s => row[s.key] !== null && row[s.key] <= 0)) || (min !== null && min <= 0))) throw new Error('Logarithmic charts need positive line/area values.');
  if (input.type === 'bar' && input.horizontal === true && input.stacked === true) throw new Error('Horizontal stacked bars are not supported yet.');
  if (input.type === 'radar' && max !== null && max <= 0) throw new Error('Radar maximum must be positive.');
  if (input.type === 'radar' && min !== null && min !== 0) throw new Error('Radar charts start at zero.');
  const pointColors = input.type === 'scatter' || input.type === 'pie' ? input.data.map(row => Object.fromEntries(series.map(s => [s.key, chartColor(row.colors?.[s.key], chartColor(row.color, undefined))]))) : [];
  return { ...base, xAxisKey, series, rows, pointColors, min, max, log: input.scale === 'log', stacked: input.stacked === true, horizontal: input.horizontal === true };
}
