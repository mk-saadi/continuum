import { flowScene } from './vendor/openGhostFlow.mjs';
import { chartScene, pieScene, candleScene, ganttScene, sankeyScene, scatterScene, smoothPts, pathOf } from './vendor/openGhostLayouts.mjs';
export { pathOf };
const tones = Array.from({ length: 8 }, (_, i) => `s${i + 1}`);
const format = value => Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 6 }) : '—';
const empty = (width, height = 180) => ({ width, height, items: [], empty: true });

// Radar intentionally uses a Continuum-specific layout: larger polygon, fixed zero
// origin, explicit outer scale, and room for wrapped labels. No comparison-bar card.
function radarScene(chart, visible, width) {
  const count = chart.rows.length, items = [], tips = new Map();
  const maxValue = Math.max(1, ...chart.rows.flatMap(row => chart.series.map(s => row[s.key])));
  const step = 10 ** Math.floor(Math.log10(maxValue));
  const hi = chart.max ?? Math.ceil(maxValue / step) * step;
  const labelSpace = Math.min(110, width * 0.2), radius = Math.max(44, Math.min(160, width / 2 - labelSpace));
  const cx = width / 2, cy = radius + 32;
  const point = (i, r) => [cx + Math.sin(i * Math.PI * 2 / count) * r, cy - Math.cos(i * Math.PI * 2 / count) * r];
  for (let level = 1; level <= 4; level++) {
    items.push({ key: `grid:${level}`, type: 'poly', layer: 'back', props: { vs: chart.rows.flatMap((_, i) => point(i, radius * level / 4)) }, fixed: { cls: 'dg-radar-grid' } });
    items.push({ key: `scale:${level}`, type: 'label', layer: 'front', props: { x: cx + 7, y: cy - radius * level / 4 - 4 }, fixed: { lines: [format(hi * level / 4)], anchor: 'start', cls: 'dg-radar-scale' } });
  }
  chart.rows.forEach((row, i) => {
    const [x, y] = point(i, radius), [lx, ly] = point(i, radius + 20), dx = lx - cx;
    items.push({ key: `spoke:${i}`, type: 'line', layer: 'back', props: { x1: cx, y1: cy, x2: x, y2: y }, fixed: { cls: 'dg-grid' } });
    const label = String(row[chart.xAxisKey]), limit = Math.max(8, Math.floor(labelSpace / 6.5));
    const lines = label.length <= limit ? [label] : [label.slice(0, limit), label.length > limit * 2 ? `${label.slice(limit, limit * 2 - 1)}…` : label.slice(limit)];
    items.push({ key: `axis:${i}`, type: 'label', layer: 'labels', props: { x: lx, y: ly }, fixed: { lines, lineHeight: 14, anchor: dx > 8 ? 'start' : dx < -8 ? 'end' : 'middle', cls: 'dg-radar-axis' } });
  });
  visible.forEach(({ series, index }) => {
    const pts = chart.rows.map((row, i) => point(i, radius * Math.min(1, row[series.key] / hi)));
    items.push({ key: `curve:${index}`, type: 'poly', layer: 'nodes', props: { vs: pts.flat() }, fixed: { cls: 'dg-radar-curve', tone: tones[index] } });
    pts.forEach(([x, y], i) => {
      const key = `radar:${index}:${i}`;
      items.push({ key, type: 'dot', layer: 'labels', props: { x, y, r: 4 }, fixed: { cls: 'dg-point', tone: tones[index] } });
      tips.set(key, { title: chart.rows[i][chart.xAxisKey], rows: visible.map(({series:s,index:j}) => ({ name: s.label, value: format(chart.rows[i][s.key]), tone: tones[j] })) });
    });
  });
  return { kind: 'radar', width, height: cy + radius + 48, items, tips, radar: {
    cx, cy, radius, count,
    tip: i => tips.get(`radar:${visible[0].index}:${i}`),
    keys: i => visible.map(({index}) => `radar:${index}:${i}`),
    point: i => point(i, radius * Math.min(1, Math.max(...visible.map(({series}) => chart.rows[i][series.key])) / hi)),
  } };
}

function compactScene(chart, width, height) {
  const samples = chart.rows.map((row, rowIndex) => ({ value: row[chart.series[0].key], rowIndex })).filter(p => Number.isFinite(p.value));
  if (!samples.length) return empty(width, height);
  const max = Math.max(1, ...samples.map(p => p.value));
  const xs = samples.map((_, i) => samples.length === 1 ? width / 2 : 5 + (width - 10) * i / (samples.length - 1));
  const ys = samples.map(p => 6 + (height - 12) * (1 - p.value / max));
  // Preserve min/max peaks within each pixel bucket; avoid thousands of invisible
  // SVG circles and rebuilding a full axis chart on every telemetry update.
  const indices = new Set([0, samples.length - 1]), bucket = Math.max(1, Math.ceil(samples.length / Math.max(1, width)));
  for (let start = 0; start < samples.length; start += bucket) {
    let lo = start, hi = start;
    for (let i = start + 1; i < Math.min(samples.length, start + bucket); i++) {
      if (samples[i].value < samples[lo].value) lo = i;
      if (samples[i].value > samples[hi].value) hi = i;
    }
    indices.add(lo); indices.add(hi);
  }
  const pts = smoothPts([...indices].sort((a,b) => a-b).map(i => [xs[i],ys[i]]));
  return { kind:'sparkline', width, height, items:[
    {key:'area',type:'area',layer:'back',props:{pts,base:height-5},fixed:{tone:'s1'}},
    {key:'line',type:'edge',props:{pts},fixed:{tone:'s1',cls:'dg-stroke'}},
    ...(samples.length===1?[{key:'single',type:'dot',props:{x:xs[0],y:ys[0],r:3},fixed:{tone:'s1',cls:'dg-point'}}]:[]),
  ], probe:{x0:0,x1:width,y0:0,y1:height,xs,ys,tip:i=>({title:'',rows:[],rowIndex:samples[i].rowIndex}),keys:()=>[]} };
}

export function createChartScene(chart, { width = 640, height, hidden = new Set(), compact = false, hints = null, sideways = false } = {}) {
  width = Math.max(compact ? 40 : 240, compact ? width : Math.min(1160, width));
  if (chart.type === 'flow') {
    const graph = { ...chart.graph, nodes:chart.graph.nodes.map(n=>({...n})), edges:chart.graph.edges.map(e=>({...e})), groups:chart.graph.groups.map(g=>({...g})) };
    const scene = flowScene(graph, tones, {width,hints,sideways}, 'flow');
    for (const item of scene.items) {
      if (item.type === 'cluster') item.layer='back';
      if (item.type === 'edge') item.layer='edges';
      if (item.type === 'label') item.layer='labels';
    }
    return scene;
  }
  if (compact && chart.type === 'area') return compactScene(chart, width, height || 84);
  const visible = chart.series.map((series, index) => ({ series, index })).filter(({ series }) => !hidden.has(series.key));
  let scene;
  if (chart.type === 'sankey') scene = sankeyScene({ title: '', links: chart.links }, tones, { width });
  else if (chart.type === 'gantt') scene = ganttScene({ title: '', tasks: chart.rows, noToday: chart.noToday }, tones, { width: width + 36 });
  else if (chart.type === 'candlestick') scene = candleScene({ title: '', ma: [], rows: chart.rows.map(row => ({ label: String(row[chart.xAxisKey]), o: row.open, h: row.high, l: row.low, c: row.close, v: row.volume || 0 })) }, tones, { width });
  else if (chart.type === 'pie') {
    const key = chart.series[0].key;
    scene = pieScene({ title: '', showData: true, items: chart.rows.map((row, i) => ({ label: String(row[chart.xAxisKey]), value: hidden.has(String(i)) ? 0 : row[key] || 0, tone: tones[i % tones.length] })) }, tones, { width, radius: Math.max(56, Math.min(88, width * 0.1)) });
    scene.items.forEach(item => {
      const i = item.fixed.index;
      if (i !== undefined) {
        item.fixed.color = chart.pointColors?.[i]?.[key];
        item.fixed.hidden = hidden.has(String(i));
        if (item.type === 'legend' && item.fixed.hidden) { item.fixed.value = format(chart.rows[i][key]); item.fixed.share = ''; }
      }
    });
    if (chart.rows.every((row, i) => hidden.has(String(i)) || !row[key])) scene.items.find(i => i.key === 'c:v').fixed.lines = ['—'];
  } else if (!visible.length) return empty(width, height);
  else if (chart.type === 'radar') scene = radarScene(chart, visible, width);
  else if (chart.type === 'scatter') {
    const points = visible.flatMap(({ series, index }) => chart.rows.flatMap((row, rowIndex) => row[series.key] === null ? [] : [{ label: '', x: row[chart.xAxisKey], y: row[series.key], group: series.key, size: null, tone: tones[index], rowIndex, seriesIndex: index }]));
    if (!points.length) return empty(width, height);
    scene = scatterScene({ title: '', x: chart.xTitle, y: chart.yTitle, trend: false, points }, tones, { width });
    points.forEach((p, i) => {
      scene.items.find(item => item.key === `sp:${i}`).fixed.color = chart.pointColors?.[p.rowIndex]?.[chart.series[p.seriesIndex].key];
      scene.tips.set(`sp:${i}`, { title: chart.series[p.seriesIndex].label, rows: [{ name: chart.xTitle || chart.xAxisKey, value: format(p.x) }, { name: chart.yTitle || chart.series[p.seriesIndex].label, value: format(p.y), tone: p.tone }], rowIndex: p.rowIndex });
    });
  } else {
    const data = { title: '', labels: chart.rows.map(row => chart.labelFormat ? chart.labelFormat(row[chart.xAxisKey]) : String(row[chart.xAxisKey])), xTitle: chart.xTitle || '', yTitle: chart.yTitle || '',
      valueFormat: chart.valueFormat, min: chart.min ?? null, max: chart.max ?? null, log: !!chart.log, categorical: true, stacked: !!chart.stacked, horizontal: !!chart.horizontal,
      series: visible.map(({ series, index }) => ({ name: '', type: chart.type, tone: tones[index], values: chart.rows.map(row => row[series.key]) })), goals: [], zones: [], marks: [] };
    scene = chartScene(data, tones, { width, plotHeight: height ? Math.max(30, height - 34) : 208 });
    if (!scene) return empty(width, height);
    if (scene.kind === 'ledger') {
      for (const item of scene.items) {
        const match = /^(?:lr|ln|lo|lb|lv|ls):(\d+)/.exec(item.key);
        if (!match) continue;
        const rowIndex = Number(match[1]);
        scene.tips.set(item.key, { title: chart.rows[rowIndex][chart.xAxisKey], rowIndex,
          rows: visible.map(({series,index}) => ({name:series.label,value:format(chart.rows[rowIndex][series.key]),tone:tones[index]})) });
        if (item.key.startsWith('lb:')) item.fixed.tone = tones[visible[Number(item.key.split(':')[2])].index];
      }
    }
    if (scene.probe) {
      const tip = scene.probe.tip;
      scene.probe.tip = i => ({ ...tip(i), title: chart.rows[i][chart.xAxisKey], rows: visible.map(({ series, index }) => ({ name: series.label, value: format(chart.rows[i][series.key]), tone: tones[index] })), rowIndex: i });
    }
  }
  if (!scene) return empty(width, height);

  return scene;
}
