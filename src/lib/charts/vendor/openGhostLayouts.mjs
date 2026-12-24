/* Adapted from OpenGhost diagram.js, Copyright (c) 2026 Andrew, MIT.
 * See LICENSE.OpenGhost. Layout calculations only; no OpenGhost UI or animation runtime.
 */

const TEXT = { size: 12.5, line: 17, weight: 500 };

const PAD = 18;

const PIE = { radius: 56, width: 12, gap: 0.55, legend: 34, row: 26, swatch: 8, max: 7, table: 320, head: 32 };

const CHART = { plot: 208, bar: 22, labeled: 12, dots: 12, max: 1160, head: 30 };

const CANDLE = { maxWidth: 1000, price: 236, volume: 46, gap: 12, head: 46, body: 0.6, maxBody: 12 };

const GANTT = { row: 30, section: 28, bar: 8, axis: 28, maxWidth: 1000, label: 230 };

const LEDGER = { max: 720, head: 30, row: 28, noted: 40, bar: 6, pitch: 13 };

const SANKEY = { max: 760, node: 8, gap: 14, lane: 46 };

const SCATTER = { plot: 300, max: 720 };

const DAY = 86400000;

const WIDTH_CACHE = 4000;

const FONT = {
 title: [13.5, 650], eyebrow: [10.5, 650], tick: [11, 450], value: [11, 600], small: [11.5, 500], legend: [12, 500], amount: [12, 600],
 cardTitle: [12.5, 650], cardSub: [10.5, 500], cardText: [12, 500], cardMeta: [11, 450], cardBadge: [9.5, 650],
 message: [12, 500], note: [12, 450], period: [13, 650], event: [12.5, 450], task: [12.5, 500], point: [12, 500],
 figure: [24, 650], unit: [12.5, 450], center: [20, 650], row: [12.5, 500], strong: [12.5, 650], step: [13, 500], change: [11.5, 600], cell: [12, 400],
 detail: [11.5, 450],
};

const TRACK = 0.06;

const SERIES = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];

const ring = tones => tones;

let measurer = null;

const widths = new Map();

let layoutFont = 'system-ui, sans-serif';
export function setLayoutFont(font) { layoutFont = font || 'system-ui, sans-serif'; }
const fontFamily = () => layoutFont;
const monoFamily = () => 'ui-monospace, monospace';
const labels = { 'chart.other': 'Other', 'chart.open': 'Open', 'chart.high': 'High', 'chart.low': 'Low',
 'chart.close': 'Close', 'chart.change': 'Change', 'chart.volume': 'Volume', 'chart.today': 'Today',
 'edit.value': 'Value', 'files.share': 'Share', 'files.size': 'Size' };
const I18n = { t: key => labels[key] || key };

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const f = v => String(Math.round(v * 10) / 10);

function textWidth(text, size = TEXT.size, weight = TEXT.weight, mono = false) {
 const key = `${weight} ${size}px ${mono ? monoFamily() : fontFamily()}`;
 const cached = widths.get(key + text);
 if (cached !== undefined) return cached;
 if (!measurer && typeof document !== 'undefined') measurer = document.createElement('canvas').getContext('2d');
 if (measurer) measurer.font = key;
 const width = measurer ? measurer.measureText(String(text)).width : String(text).length * size * 0.58;
 if (widths.size > WIDTH_CACHE) widths.clear();
 widths.set(key + text, width);
 return width;
}

const widthOf = (text, font) => textWidth(text, font[0], font[1]);

const slot = (tones, i) => i < tones.length ? tones[i] : 'mute';

const capsWidth = text => widthOf(text, FONT.eyebrow) + text.length * FONT.eyebrow[0] * TRACK;

function caps(text, max = Infinity) {
 let s = String(text).toUpperCase();
 if (capsWidth(s) <= max) return s;
 while (s.length > 1 && capsWidth(`${s.trimEnd()}…`) > max) s = s.slice(0, -1);
 return `${s.trimEnd()}…`;
}

function wrap(text, max, size, weight) {
 const lines = [];
 for (const paragraph of text.split('\n')) {
  let line = '';
  for (const word of paragraph.split(/\s+/).filter(Boolean)) {
   const next = line ? `${line} ${word}` : word;
   if (line && textWidth(next, size, weight) > max) { lines.push(line); line = word; }
   else line = next;
  }
  lines.push(line);
 }
 return lines;
}

function number(text) {
 let s = String(text).trim().replace(/\s/g, '');
 s = s.includes('.') ? s.replace(/,/g, '') : s.replace(',', '.');
 return parseFloat(s);
}

const withUnit = (value, before, after) => `${value < 0 ? '−' : ''}${before}${format(Math.abs(value))}${after ? (/^[%°]/.test(after) ? after : ` ${after}`) : ''}`;

const NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

const FRACTION = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

const format = value => (value && Math.abs(value) < 1 ? FRACTION : NUMBER).format(value).replace(/^-/, '−');

function truncate(text, max, size, weight) {
 if (textWidth(text, size, weight) <= max) return text;
 let lo = 0, hi = text.length;
 while (lo < hi) {
  const mid = (lo + hi + 1) >> 1;
  if (textWidth(`${text.slice(0, mid).trimEnd()}…`, size, weight) <= max) lo = mid;
  else hi = mid - 1;
 }
 return `${text.slice(0, lo).trimEnd()}…`;
}

function spread(labels, min, lo, hi) {
 const sorted = [...labels].sort((a, b) => a.y - b.y);
 for (let i = 1; i < sorted.length; i++) sorted[i].y = Math.max(sorted[i].y, sorted[i - 1].y + min);
 const over = sorted.length ? sorted[sorted.length - 1].y - hi : 0;
 if (over > 0) for (const label of sorted) label.y -= over;
 for (let i = sorted.length - 2; i >= 0; i--) sorted[i].y = Math.min(sorted[i].y, sorted[i + 1].y - min);
 if (sorted.length && sorted[0].y < lo) {
  const shift = lo - sorted[0].y;
  for (const label of sorted) label.y += shift;
 }
 return labels;
}

function chips(entries, x, y, maxWidth) {
 const items = [];
 let cx = x, cy = y;
 entries.forEach((entry, i) => {
  const w = 18 + widthOf(entry.text, FONT.small) + 16;
  if (cx > x && cx + w - 16 > x + maxWidth) { cx = x; cy += 22; }
  items.push({ key: `chip:${i}`, type: 'chip', layer: 'labels', order: 0.2 + i * 0.1, props: { x: cx, y: cy }, fixed: { text: entry.text, tone: entry.tone, mark: entry.mark || 'dot' } });
  cx += w;
 });
 return { items, height: cy - y + 22, width: Math.max(0, ...items.map(item => item.props.x + 18 + widthOf(item.fixed.text, FONT.small))) - x };
}

function titleOf(text, max = Infinity) {
 const shown = truncate(text, max, ...FONT.title);
 return { item: { key: 'title', type: 'label', order: 0, props: { x: 0, y: 10 }, fixed: { lines: [shown], anchor: 'start', cls: 'dg-title-text' } }, width: widthOf(shown, FONT.title) };
}

function decimalsFor(step) {
 return clamp(Math.ceil(-Math.log10(step) + 0.001), 0, 8);
}

function pathOf(pts) {
 let d = `M${f(pts[0])},${f(pts[1])}`;
 for (let i = 2; i < pts.length; i += 6) d += ` C${f(pts[i])},${f(pts[i + 1])} ${f(pts[i + 2])},${f(pts[i + 3])} ${f(pts[i + 4])},${f(pts[i + 5])}`;
 return d;
}

const straight = (x1, y1, x2, y2) => [x1 + (x2 - x1) / 3, y1 + (y2 - y1) / 3, x1 + (x2 - x1) * 2 / 3, y1 + (y2 - y1) * 2 / 3, x2, y2];

function polyline(points) {
 const out = [points[0][0], points[0][1]];
 for (let i = 1; i < points.length; i++) out.push(...straight(...points[i - 1], ...points[i]));
 return out;
}

function parseDate(text, fmt = '') {
 const s = text.trim();
 let m;
 if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/))) return Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
 if ((m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/))) return /^MM/i.test(fmt) ? Date.UTC(+m[3], m[1] - 1, +m[2]) : Date.UTC(+m[3], m[2] - 1, +m[1]);
 if ((m = s.match(/^(\d{4})-(\d{1,2})$/))) return Date.UTC(+m[1], m[2] - 1, 1);
 if ((m = s.match(/^(\d{4})$/)) && /^Y+$/i.test(fmt)) return Date.UTC(+m[1], 0, 1);
 if ((m = s.match(/^(\d{1,2}):(\d{2})$/))) return Date.UTC(1970, 0, 1, +m[1], +m[2]);
 return null;
}

function pieScene(data, tones, { width, radius = PIE.radius }) {
 if (!data) return null;
 // Category grouping is opt-in; retain every supplied slice by default.
 let entries = data.items;
 if (data.groupSmall && entries.length > PIE.max) {
  const kept = new Set([...entries].sort((a, b) => b.value - a.value).slice(0, PIE.max - 1));
  const rest = entries.filter(item => !kept.has(item));
  entries = [...entries.filter(item => kept.has(item)), { label: I18n.t('chart.other'), value: rest.reduce((sum, item) => sum + item.value, 0), other: true }];
 }
 const total = entries.reduce((sum, item) => sum + item.value, 0);
 const percents = Math.abs(total - 100) < 0.5, valued = data.showData && !percents;
 const percent = value => `${new Intl.NumberFormat(undefined, { maximumFractionDigits: percents || value / total < 0.1 ? 1 : 0 }).format((total ? value / total * 100 : 0))}%`;
 const rows = entries.map(item => ({ label: item.label, value: valued ? format(item.value) : percent(item.value), share: valued ? percent(item.value) : '' }));
 // The ring stands on the left edge of the text, the legend is a small table beside it; in a narrow place it goes under.
 const room = Math.max(240, width), R = radius, size = (R + PIE.width / 2) * 2, c = size / 2;
 const valueW = Math.max(...rows.map(r => widthOf(r.value, FONT.amount))), shareW = valued ? Math.max(...rows.map(r => widthOf(r.share, FONT.tick))) + 16 : 0;
 const fixedW = PIE.swatch + 10 + 24 + valueW + shareW, natural = fixedW + Math.max(...rows.map(r => widthOf(r.label, FONT.legend)));
 const beside = size + PIE.legend + Math.min(natural, 220) <= room;
 const legendW = beside ? room - size - PIE.legend : room;
 const items = [], legendH = rows.length * PIE.row;
 let top = 0, corner = null;
 if (data.title) {
  const title = titleOf(data.title, room - 80);
  items.push(title.item);
  top = PIE.head;
  corner = { x: title.width + 16, h: 28 };
 }
 const W = beside ? size + PIE.legend + legendW : Math.max(size, legendW);
 const H = top + (beside ? Math.max(size, legendH) : size + 18 + legendH);
 const donutY = top + (beside ? (H - top - size) / 2 : 0);
 const legendX = beside ? size + PIE.legend : 0, legendY = beside ? top + (H - top - legendH) / 2 : top + size + 18;
 const lead = entries.reduce((best, item, i) => item.value > entries[best].value ? i : best, 0);
 let start = 0;
 entries.forEach((item, i) => {
  const share = total ? item.value / total * 100 : 0, tone = item.tone || (item.other ? 'mute' : slot(tones, i));
  items.push({
   key: `s:${i}`, type: 'arc', order: start / 100 * 4,
   props: { start, sweep: share },
   fixed: { tone, cx: c, cy: donutY + c, r: R, width: PIE.width, gap: entries.length > 1 ? PIE.gap : 0, index: i, active: i === lead },
  });
  items.push({
   key: `r:${i}`, type: 'legend', order: 0.6 + i * 0.25,
   props: { x: legendX, y: legendY + PIE.row * (i + 0.5) },
   fixed: { label: truncate(rows[i].label, legendW - fixedW, ...FONT.legend), value: rows[i].value, share: rows[i].share, tone, w: legendW, valueX: legendW - shareW, index: i, active: i === lead },
  });
  start += share;
 });
 const centerLabel = label => truncate(label, 2 * R - PIE.width - 22, ...FONT.tick);
 items.push({ key: 'c:v', type: 'label', order: 3, props: { x: c, y: donutY + c - 6 }, fixed: { lines: [percent(entries[lead].value)], cls: 'dg-center-value', pop: true } });
 items.push({ key: 'c:l', type: 'label', order: 3.2, props: { x: c, y: donutY + c + 13 }, fixed: { lines: [centerLabel(entries[lead].label)], cls: 'dg-center-label' } });
 return {
  kind: 'pie', width: W, height: H, items, corner, flush: true,
  pie: { top: lead, value: i => percent(entries[i].value), label: i => centerLabel(entries[i].label), count: entries.length },
 };
}

function niceStep(span) {
 const rough = span / 5, mag = 10 ** Math.floor(Math.log10(rough || 1)), norm = rough / mag;
 return (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
}

function smoothPts(points) {
 if (points.length < 3) return polyline(points);
 const pts = [points[0][0], points[0][1]];
 for (let i = 0; i < points.length - 1; i++) {
  const p0 = points[i - 1] || points[i], p1 = points[i], p2 = points[i + 1], p3 = points[i + 2] || p2;
  const lo = Math.min(p1[1], p2[1]), hi = Math.max(p1[1], p2[1]);
  pts.push(p1[0] + (p2[0] - p0[0]) / 6, clamp(p1[1] + (p2[1] - p0[1]) / 6, lo, hi), p2[0] - (p3[0] - p1[0]) / 6, clamp(p2[1] - (p3[1] - p1[1]) / 6, lo, hi), p2[0], p2[1]);
 }
 return pts;
}

function stampsOf(labels) {
 if (labels.length < 2) return null;
 const numbers = labels.map(text => /^[+\-−]?\d+(?:[.,]\d+)?$/.test(text.replace(/\s/g, '')) ? number(text.replace('−', '-')) : NaN);
 const stamps = numbers.every(Number.isFinite) ? numbers : labels.map(text => parseDate(text) ?? NaN);
 return stamps.every((v, i) => Number.isFinite(v) && (!i || v > stamps[i - 1])) ? stamps : null;
}

function datesOf(labels) {
 const kind = labels.every(text => /^(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})$/.test(text.trim())) ? 'day' : labels.every(text => /^\d{4}-\d{1,2}$/.test(text.trim())) ? 'month' : '';
 if (!kind || labels.length < 2) return null;
 const times = labels.map(text => parseDate(text));
 if (!times.every(Number.isFinite)) return null;
 const year = new Set(times.map(time => new Date(time).getUTCFullYear())).size === 1;
 const short = kind === 'day' ? (year ? { day: 'numeric', month: 'short' } : { day: '2-digit', month: '2-digit', year: '2-digit' }) : year ? { month: 'short' } : { month: '2-digit', year: 'numeric' };
 const axis = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...short });
 const full = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'long', year: 'numeric', ...(kind === 'day' ? { day: 'numeric' } : {}) });
 return { axis: times.map(time => axis.format(time)), full: times.map(time => full.format(time)) };
}

function chartScene(data, tones, { width, room = width, plotHeight = CHART.plot }) {
 if (!data) return null;
 if (data.horizontal && data.series.every(s => s.type === 'bar')) return ledgerScene(ledgerOf(data), tones, { width });
 const items = [];
 const bars = data.series.filter(s => s.type === 'bar'), lines = data.series.filter(s => s.type !== 'bar');
 const toneOf = new Map(data.series.map((s, i) => [s, slot(ring(tones, data.series.length), i)]));
 const count = data.labels.length, stacked = data.stacked && bars.length > 1;
 const sums = stacked ? data.labels.map((_, i) => bars.reduce((sum, s) => sum + Math.max(0, s.values[i] || 0), 0)) : [];
 const negativeSums = stacked ? data.labels.map((_, i) => bars.reduce((sum, s) => sum + Math.min(0, s.values[i] || 0), 0)) : [];
 const values = [...data.series.flatMap(s => s.values), ...sums, ...negativeSums].filter(Number.isFinite);
 if (!values.length) return null;
 const least = Math.min(...values), most = Math.max(...values);
 const stamps = bars.length || data.categorical ? null : stampsOf(data.labels), dated = data.categorical ? null : datesOf(data.labels), shown = dated ? dated.axis : data.labels;
 // Where a band or a mark lies. Written with numbers, a band is a stretch of the scale of values, unless it only
 // makes sense along the axis below: its ends are places there, and as values it would miss the lines or hold
 // them all. Written with dates or with labels of the axis, it lies along the axis.
 const numeric = text => /^[-+−]?[\d.,\s]+(?:e[-+]?\d+)?$/i.test(text) ? number(text.replace('−', '-')) : NaN;
 const timed = text => stamps && dated ? parseDate(text) : null;
 const zones = [], marks = [];
 for (const zone of data.zones) {
  const na = numeric(zone.a), nb = numeric(zone.b), ia = data.labels.indexOf(zone.a), ib = data.labels.indexOf(zone.b), ta = timed(zone.a), tb = timed(zone.b);
  if (ta !== null && tb !== null) zones.push({ label: zone.label, x: [Math.min(ta, tb), Math.max(ta, tb)] });
  else if (Number.isFinite(na) && Number.isFinite(nb)) {
   const from = Math.min(na, nb), to = Math.max(na, nb), numbered = stamps && !dated;
   const onAxis = numbered ? from >= stamps[0] - 1e-9 && to <= stamps[count - 1] + 1e-9 : ia >= 0 && ib >= 0;
   const asValues = to > least && from < most && !(from <= least && to >= most);
   if (zone.along ? !numbered && (ia < 0 || ib < 0) : !onAxis || asValues) zones.push({ label: zone.label, from, to });
   else zones.push(numbered ? { label: zone.label, x: [from, to] } : { label: zone.label, i: [Math.min(ia, ib), Math.max(ia, ib)] });
  } else if (ia >= 0 && ib >= 0) zones.push({ label: zone.label, i: [Math.min(ia, ib), Math.max(ia, ib)] });
 }
 for (const mark of data.marks) {
  const n = numeric(mark.at), i = data.labels.indexOf(mark.at), t = timed(mark.at);
  if (t !== null) marks.push({ label: mark.label, x: t });
  else if (stamps && !dated && Number.isFinite(n)) marks.push({ label: mark.label, x: n });
  else if (i >= 0) marks.push({ label: mark.label, i });
 }
 // What the scale has to hold: every value, the tops of the stacks, the goals and the bands of values. Bars stand
 // on zero; lines alone take the range of their values, so a change shows instead of lying flat far above the floor.
 const all = [...values, ...data.goals.map(g => g.value), ...zones.filter(z => !z.x && !z.i).flatMap(z => [z.from, z.to])];
 const lowest = Math.min(...all), highest = Math.max(...all);
 // Logarithmic scaling is explicit; the engine never changes scale silently.
 const log = !bars.length && lowest > 0 && data.log;
 const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
 const brief = data.valueFormat || (v => Math.abs(v) >= 1e6 ? compact.format(v).replace(/^-/, '−') : format(v));
 let lo, hi, tickText = brief;
 const ticks = [];
 if (log) {
  lo = Math.floor(Math.log10(data.min > 0 ? data.min : lowest) + 1e-9);
  hi = Math.ceil(Math.log10(data.max > 0 ? data.max : highest) - 1e-9);
  if (hi <= lo) hi = lo + Math.max(1, Math.abs(lo) * 0.1);
  for (let d = lo, each = Math.ceil((hi - lo) / 6); d <= hi; d += each) ticks.push(10 ** d);
  tickText = v => Math.abs(v) >= 1e4 ? compact.format(v) : format(v);
 } else {
  lo = data.min ?? (bars.length || lowest < 0 || lowest < highest * 0.5 ? Math.min(0, lowest) : lowest);
  hi = data.max ?? highest;
  if (hi <= lo) hi = lo + Math.max(1, Math.abs(lo) * 0.1);
  const step = niceStep(hi - lo);
  if (data.min === null) lo = Math.floor(lo / step + 1e-9) * step;
  if (data.max === null) hi = Math.ceil(hi / step - 1e-9) * step;
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) ticks.push(+v.toFixed(10));
  if (Math.max(Math.abs(lo), Math.abs(hi)) >= 1e4) tickText = v => compact.format(v).replace(/^-/, '−');
 }
 // What stands to the right of the plot: the number each line ends on, and the names of the levels to reach. A long
 // name of a level would take the plot's room, so it goes inside, over its line.
 if (data.valueFormat) tickText = data.valueFormat;
 const ends = lines.map(series => Number.isFinite(series.values.at(-1)) ? brief(series.values.at(-1)) : '');
 const goals = data.goals.map(goal => [goal.label, brief(goal.value)].filter(Boolean).join(' ')), aside = text => widthOf(text, FONT.value) <= 96;
 // Bands and marks are tinted with the one colour of the drawing; among several series they stay neutral.
 const zoneCls = data.series.length > 1 ? 'dg-zone is-plain' : 'dg-zone';
 // A scale of powers of ten is said to be one, beside the name of what it measures.
 const yName = [data.yTitle, log ? 'log' : ''].filter(Boolean).join(' · ');
 const left = Math.ceil(Math.max(...ticks.map(t => widthOf(tickText(t), FONT.tick)))) + 10;
 const besides = [...ends, ...goals.filter(aside)];
 const right = besides.length ? Math.ceil(Math.max(...besides.map(text => widthOf(text, FONT.value)))) + 14 : 4;
 // The column of text is room enough for most charts. Bars ask for more when they would grow thin or lose the
 // names under them, and a long run of points when they would crowd; a chart may then take the whole width.
 const labelW = Math.max(...shown.map(l => widthOf(l, FONT.tick)));
 const group = stacked ? 1 : Math.max(1, bars.length), each = bars.length ? Math.max(group * 15 + (group - 1) * 2 + 16, count <= 16 ? labelW + 12 : 0) : count > 48 ? 9 : 0;
 const want = left + right + count * each;
 const W = clamp(want > width * 1.08 ? Math.min(want, room) : width, 300, CHART.max);

 let head = 0, corner = null;
 if (data.title) {
  const title = titleOf(data.title, W - 80);
  items.push(title.item);
  head = CHART.head;
  corner = { x: title.width + 16, h: 28 };
 }
 if (data.series.length > 1 && data.series.some(s => s.name)) {
  const row = chips(data.series.map((s, i) => ({ text: s.name || `${i + 1}`, tone: s.tone || toneOf.get(s), mark: s.type === 'bar' ? 'bar' : 'line' })), 0, head + 9, W);
  items.push(...row.items);
  if (!corner) corner = { x: row.width + 16, h: 20 };
  head += row.height + 2;
 }
 // The unit stands once, over the scale, instead of a title turned on its side.
 if (yName) items.push({ key: 'yt', type: 'label', layer: 'back', order: 0, props: { x: 0, y: head + 8 }, fixed: { lines: [truncate(yName, W * 0.6, ...FONT.tick)], anchor: 'start', cls: 'dg-unit' } });
 // Names of bands and marks stand over the plot and need a line of room there.
 const named = zones.some(z => (z.x || z.i) && z.label) || marks.some(mark => mark.label);
 const top = head + (yName ? 18 : 0) + (named ? 26 : 16), plotH = plotHeight;
 const plotW = W - left - right, band = plotW / count;
 const share = log ? v => (clamp(Math.log10(Math.max(v, 10 ** lo)), lo, hi) - lo) / (hi - lo) : v => (clamp(v, lo, hi) - lo) / (hi - lo);
 const y = v => top + plotH - share(v) * plotH;
 const zero = log ? top + plotH : y(clamp(0, lo, hi)), floor = log ? 10 ** lo : lo <= 0 && hi >= 0 ? 0 : lo;
 for (const t of ticks) {
  items.push({ key: `g:${t}`, type: 'line', layer: 'back', order: 0, props: { x1: left, y1: y(t), x2: left + plotW, y2: y(t) }, fixed: { cls: t === floor ? 'dg-grid is-zero' : 'dg-grid' } });
  items.push({ key: `t:${t}`, type: 'label', layer: 'back', order: 0, props: { x: left - 8, y: y(t) }, fixed: { lines: [tickText(t)], anchor: 'end', cls: 'dg-tick' } });
 }
 const inset = stamps ? Math.min(16, plotW * 0.04) : 0;
 const along = v => left + inset + clamp((v - stamps[0]) / (stamps[count - 1] - stamps[0]), 0, 1) * (plotW - inset * 2);
 const xAt = stamps ? i => along(stamps[i]) : i => left + band * (i + 0.5);
 // Labels at even steps thin out evenly. Those at their own values are kept wherever they clear the one before and
 // the last one, which always stands: it is where the line has come to.
 const every = Math.max(1, Math.ceil((labelW + 10) / band));
 const end = stamps ? xAt(count - 1) - widthOf(shown[count - 1], FONT.tick) / 2 : Infinity;
 let edge = -Infinity;
 shown.forEach((text, i) => {
  const x = xAt(i), half = widthOf(text, FONT.tick) / 2;
  if (stamps ? i < count - 1 && (x - half < edge + 10 || x + half > end - 10) : i % every) return;
  edge = x + half;
  items.push({ key: `x:${i}`, type: 'label', layer: 'back', order: 0, props: { x, y: top + plotH + 9 }, fixed: { lines: [text], baseline: 'below', cls: 'dg-tick' } });
 });
 if (data.xTitle) items.push({ key: 'xt', type: 'label', layer: 'back', order: 0, props: { x: left + plotW, y: top + plotH + 34 }, fixed: { lines: [truncate(data.xTitle, plotW, ...FONT.tick)], anchor: 'end', cls: 'dg-unit' } });
 const H = top + plotH + 26 + (data.xTitle ? 18 : 0);

 // Bands: across the plot for a stretch of values, down it for a stretch of the axis. A band of values is named
 // inside, at its top; a band of the axis is named over the plot, where no line can run into the name.
 const span = zone => zone.x ? [along(zone.x[0]), along(zone.x[1])] : [xAt(zone.i[0]) - (stamps ? 0 : band / 2), xAt(zone.i[1]) + (stamps ? 0 : band / 2)];
 const over = [];
 zones.forEach((zone, k) => {
  if (zone.x || zone.i) {
   const [x0, x1] = span(zone), text = truncate(zone.label, Math.max(40, left + plotW - x0 - 4), ...FONT.tick);
   items.push({ key: `zone:${k}`, type: 'rect', layer: 'back', order: 0.1, props: { x: x0, y: top, w: Math.max(1, x1 - x0), h: plotH }, fixed: { cls: zoneCls, tone: tones[0], rx: 0 } });
   if (zone.label) {
    items.push({ key: `zonel:${k}`, type: 'label', layer: 'labels', order: 4.4, props: { x: x0 + 2, y: top - 9 }, fixed: { lines: [text], anchor: 'start', cls: 'dg-zone-label' } });
    over.push([x0, x0 + 2 + widthOf(text, FONT.tick)]);
   }
   return;
  }
  const y0 = y(zone.to), y1 = y(zone.from);
  items.push({ key: `zone:${k}`, type: 'rect', layer: 'back', order: 0.1, props: { x: left, y: y0, w: plotW, h: Math.max(1, y1 - y0) }, fixed: { cls: zoneCls, tone: tones[0], rx: 0 } });
  if (zone.label) items.push({ key: `zonel:${k}`, type: 'label', layer: 'labels', order: 4.4, props: { x: left + 6, y: y0 + 10 }, fixed: { lines: [zone.label], anchor: 'start', cls: 'dg-zone-label' } });
 });
 // A mark is a hairline down the plot with its name over it, on the side where there is room; where the name of
 // a band already stands there, the mark's name goes inside the plot.
 marks.forEach((mark, k) => {
  const x = 'i' in mark ? xAt(mark.i) : along(mark.x), side = x > left + plotW * 0.7;
  const text = truncate(mark.label, (side ? x - left : left + plotW + right - x) - 6, ...FONT.value), tw = widthOf(text, FONT.value);
  const from = side ? x - 4 - tw : x + 4, inside = over.some(([a, b]) => from < b + 8 && a < from + tw + 8);
  items.push({ key: `mark:${k}`, type: 'line', layer: 'labels', order: 4.5, props: { x1: x, y1: top, x2: x, y2: top + plotH }, fixed: { cls: 'dg-goal', draw: true } });
  if (mark.label) items.push({ key: `markl:${k}`, type: 'label', layer: 'labels', order: 4.7, props: { x: x + (side ? -4 : 4), y: inside ? top + 10 : top - 9 }, fixed: { lines: [text], anchor: side ? 'end' : 'start', cls: 'dg-goal-label' } });
  if (!inside) over.push([from, from + tw]);
 });

 const gap = group > 1 ? Math.min(2, band * 0.15 / group) : 0;
 const barW = Math.max(0.01, Math.min(CHART.bar, (band * 0.62 - gap * (group - 1)) / group));
 const single = bars.length === 1 && !lines.length, fits = text => widthOf(text, FONT.value) <= band - 2;
 const labeled = count <= CHART.labeled && (single ? bars[0].values.every(v => fits(brief(v))) : stacked && !lines.length && sums.every(v => fits(brief(v))));
 bars.forEach((series, s) => {
  const tone = series.tone || toneOf.get(series);
  series.values.forEach((value, i) => {
   if (!Number.isFinite(value)) return;
   let x = xAt(i) - barW / 2, at = y(value), base = zero;
   if (stacked) {
    // Diverging stacks accumulate positive and negative values independently.
    const below = bars.slice(0, s).reduce((sum, other) => {
     const v = other.values[i] || 0;
     return sum + (value >= 0 ? Math.max(0, v) : Math.min(0, v));
    }, 0);
    base = y(below);
    at = y(below + value);
   } else x += (s - (group - 1) / 2) * (barW + gap);
   items.push({ key: `b:${s}:${i}`, type: 'bar', order: i * 0.25 + s * 0.12, props: { x, top: at, w: barW, base }, fixed: { tone, r: !stacked || s === bars.length - 1 ? 3 : 0 } });
   if (labeled && single) items.push({ key: `v:${s}:${i}`, type: 'label', layer: 'labels', order: i * 0.25 + 1.6, props: { x: x + barW / 2, y: value >= 0 ? at - 6 : at + 6 }, fixed: { lines: [brief(value)], baseline: value >= 0 ? 'above' : 'below', cls: 'dg-value' } });
  });
 });
 if (labeled && stacked) sums.forEach((sum, i) => items.push({ key: `v:sum:${i}`, type: 'label', layer: 'labels', order: i * 0.25 + 1.8, props: { x: xAt(i), y: y(sum) - 6 }, fixed: { lines: [brief(sum)], baseline: 'above', cls: 'dg-value' } }));

 // Where a name or a number already stands inside the plot: the numbers of points keep clear of these.
 const notes = [], taken = [];
 lines.forEach((series, s) => {
  const tone = series.tone || toneOf.get(series), n = series.values.length, begin = bars.length ? 1 : 0.2;
  const points = series.values.map((value, i) => Number.isFinite(value) ? [xAt(i), y(value)] : null);
  const runs = []; let run = [];
  for (const point of points) {
   if (point) run.push(point);
   else if (run.length) { runs.push(run); run = []; }
  }
  if (run.length) runs.push(run);
  runs.forEach((segment, part) => {
   const pts = smoothPts(segment);
   if (series.type === 'area') items.push({ key: `ar:${s}:${part}`, type: 'area', layer: 'back', order: 2, props: { pts, base: zero }, fixed: { tone } });
   items.push({ key: `ln:${s}:${part}`, type: 'edge', order: begin, props: { pts }, fixed: { style: 'solid', head: 'none', tone, cls: 'dg-stroke' } });
  });
  points.forEach((point, i) => {
   if (!point) return;
   const [px, py] = point, r = i === n - 1 ? 3.5 : n <= CHART.dots ? 2.5 : 0;
   items.push({ key: `p:${s}:${i}`, type: 'dot', order: begin + (n > 1 ? i / (n - 1) : 0) * 4, props: { x: px, y: py, r }, fixed: { cls: 'dg-point', tone } });
  });
  if (points[n - 1]) notes.push({ key: `end:${s}`, text: ends[s], x: points[n - 1][0] + 9, y: points[n - 1][1], cls: 'dg-end' });
 });
 data.goals.forEach((goal, k) => {
  const gy = y(goal.value);
  items.push({ key: `goal:${k}`, type: 'line', layer: 'labels', order: 4.6, props: { x1: left, y1: gy, x2: left + plotW, y2: gy }, fixed: { cls: 'dg-goal', draw: true } });
  if (aside(goals[k])) { notes.push({ key: `goall:${k}`, text: goals[k], x: left + plotW + 8, y: gy, cls: 'dg-goal-label' }); return; }
  const text = truncate([goal.label, brief(goal.value)].filter(Boolean).join(' · '), plotW - 12, ...FONT.value), below = gy < top + 22;
  items.push({ key: `goall:${k}`, type: 'label', layer: 'labels', order: 5.2, props: { x: left + plotW - 4, y: below ? gy + 8 : gy - 7 }, fixed: { lines: [text], anchor: 'end', baseline: below ? 'below' : 'above', cls: 'dg-goal-label' } });
  taken.push({ x0: left + plotW - 4 - widthOf(text, FONT.value), y0: below ? gy + 7 : gy - 21, w: widthOf(text, FONT.value) });
 });
 spread(notes, 14, top, top + plotH);
 for (const note of notes) items.push({ key: note.key, type: 'label', order: 5.2, props: { x: note.x, y: note.y }, fixed: { lines: [note.text], anchor: 'start', cls: note.cls } });
 if (lines.length === 1 && !bars.length) {
  const vs = lines[0].values, n = vs.length, peak = vs.indexOf(Math.max(...vs.filter(Number.isFinite))), trough = vs.indexOf(Math.min(...vs.filter(Number.isFinite)));
  // A lone line of a few points carries the number of each: it stands on the side the line leaves free, and gives
  // way where two would meet. A longer line names only its highest and its lowest.
  const put = (i, key) => {
   if (i < 0 || i === n - 1 || !Number.isFinite(vs[i])) return;
   const px = xAt(i), py = y(vs[i]), text = brief(vs[i]), tw = widthOf(text, FONT.value);
   // A point lying on the floor of the plot needs no number: the scale says what the floor is.
   if (key !== 'ext:hi' && py > top + plotH - 3) return;
   const before = i ? y(vs[i - 1]) : py, after = y(vs[i + 1]);
   // Seen from a point: the line comes down to it, goes up from it, or both, and the number keeps out of its way.
   const down = before < py - 2, up = after < py - 2, under = up && (down || !i);
   if (under && py > top + plotH - 20) return;
   const anchor = under ? 'middle' : down ? 'start' : up ? 'end' : 'middle';
   const x = anchor === 'start' ? px + 5 : anchor === 'end' ? px - 5 : clamp(px, left + tw / 2, left + plotW - tw / 2);
   const box = { x0: anchor === 'start' ? x : anchor === 'end' ? x - tw : x - tw / 2, y0: under ? py + 8 : py - 22, w: tw };
   if (box.x0 < left - 2 || box.x0 + tw > left + plotW + 2 || taken.some(b => box.x0 < b.x0 + b.w + 6 && b.x0 < box.x0 + tw + 6 && Math.abs(b.y0 - box.y0) < 14)) return;
   taken.push(box);
   items.push({ key, type: 'label', order: 5, props: { x, y: py + (under ? 9 : -9) }, fixed: { lines: [text], anchor, baseline: under ? 'below' : 'above', cls: 'dg-value' } });
  };
  if (peak !== trough) { put(peak, 'ext:hi'); put(trough, 'ext:lo'); }
  if (n <= 8 && !log) vs.forEach((_, i) => { if (i !== peak && i !== trough) put(i, `ext:${i}`); });
 }
 const probe = {
  x0: left, x1: left + plotW, y0: top, y1: top + plotH,
  xs: data.labels.map((_, i) => xAt(i)),
  tip: i => ({
   title: dated ? dated.full[i] : data.xTitle && /^[-\d.,\s]+$/.test(data.labels[i]) ? `${data.xTitle} ${data.labels[i]}` : data.labels[i],
   rows: data.series.map(s => ({ tone: s.tone || toneOf.get(s), mark: s.type === 'bar' ? 'bar' : 'line', name: s.name || data.yTitle, value: Number.isFinite(s.values[i]) ? format(s.values[i]) : '–' })),
  }),
  keys: i => [...bars.map((_, s) => `b:${s}:${i}`), ...lines.map((_, s) => `p:${s}:${i}`)],
 };
 return { kind: 'chart', width: W, height: H, items, probe, corner, flush: true };
}

function candleScene(data, tones, { width }) {
 if (!data) return null;
 const rows = data.rows, n = rows.length, first = rows[0], last = rows[n - 1];
 const W = Math.max(340, Math.min(CANDLE.maxWidth, width - PAD * 2));
 const dir = r => r.c >= r.o ? 'is-up' : 'is-down';
 let lo = Math.min(...rows.map(r => r.l)), hi = Math.max(...rows.map(r => r.h));
 const room = (hi - lo) * 0.08 || Math.abs(hi) * 0.02 || 1;
 lo -= room;
 hi += room;
 const step = niceStep(hi - lo), digits = decimalsFor(step);
 const tickFmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
 const priceFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: Math.abs(last.c) >= 1 ? 2 : 6 });
 const pctFmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
 const volFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 });
 const signed = (v, fmt) => `${v >= 0 ? '+' : '−'}${fmt.format(Math.abs(v))}`;
 const times = rows.map(r => parseDate(r.label));
 if (times.every(Number.isFinite)) {
  const intraday = times[n - 1] - times[0] < 3 * DAY, timed = times.some(t => t % DAY);
  const axis = new Intl.DateTimeFormat(undefined, intraday ? { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' } : { timeZone: 'UTC', day: 'numeric', month: 'short' });
  const full = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', ...(timed ? { hour: '2-digit', minute: '2-digit' } : {}) });
  rows.forEach((r, i) => { r.axis = axis.format(times[i]); r.full = full.format(times[i]); });
 }
 const items = [];
 let y0 = 0, titleW = 0;
 if (data.title) {
  const title = titleOf(data.title, W - 80);
  items.push(title.item);
  titleW = title.width;
  y0 = 26;
 }
 const change = last.c - first.o, pct = first.o ? change / first.o * 100 : 0;
 const priceText = priceFmt.format(last.c), priceW = widthOf(priceText, FONT.figure);
 const changeText = `${signed(change, priceFmt)} · ${signed(pct, pctFmt)}%`;
 items.push({ key: 'price', type: 'label', order: 0.1, props: { x: 0, y: y0 + 16 }, fixed: { lines: [priceText], anchor: 'start', cls: 'dg-price' } });
 items.push({ key: 'change', type: 'label', order: 0.2, props: { x: priceW + 10, y: y0 + 19 }, fixed: { lines: [changeText], anchor: 'start', cls: `dg-change ${change >= 0 ? 'is-up' : 'is-down'}` } });
 let headW = priceW + 10 + widthOf(changeText, FONT.amount);
 if (data.ma.length) {
  const row = chips(data.ma.map((p, i) => ({ text: `MA ${p}`, tone: slot(tones, i), mark: 'line' })), headW + 22, y0 + 19, Infinity);
  items.push(...row.items);
  headW += 22 + row.width;
 }
 const corner = { x: Math.max(titleW, headW) + 16, h: y0 + 32 };
 const top = y0 + CANDLE.head;
 const ticks = [];
 for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(+v.toFixed(10));
 const tagText = priceFmt.format(last.c), tagW = widthOf(tagText, FONT.value) + 12;
 const axisW = Math.ceil(Math.max(tagW, ...ticks.map(t => widthOf(tickFmt.format(t), FONT.tick)))) + 12;
 const plotW = W - axisW, hasVol = rows.some(r => r.v > 0), maxV = Math.max(1e-9, ...rows.map(r => r.v));
 const volTop = top + CANDLE.price + CANDLE.gap, bottom = hasVol ? volTop + CANDLE.volume : top + CANDLE.price;
 const y = v => top + (hi - v) / (hi - lo) * CANDLE.price;
 const band = plotW / n, bodyW = clamp(band * CANDLE.body, 1.5, CANDLE.maxBody), ly = y(last.c);
 for (const t of ticks) {
  items.push({ key: `g:${t}`, type: 'line', layer: 'back', order: 0, props: { x1: 0, y1: y(t), x2: plotW, y2: y(t) }, fixed: { cls: 'dg-grid' } });
  if (Math.abs(y(t) - ly) > 13) items.push({ key: `t:${t}`, type: 'label', layer: 'back', order: 0, props: { x: plotW + 10, y: y(t) }, fixed: { lines: [tickFmt.format(t)], anchor: 'start', cls: 'dg-tick' } });
 }
 if (hasVol) items.push({ key: 'vsep', type: 'line', layer: 'back', order: 0, props: { x1: 0, y1: volTop - CANDLE.gap / 2, x2: plotW, y2: volTop - CANDLE.gap / 2 }, fixed: { cls: 'dg-grid is-zero' } });
 const labelW = Math.max(...rows.map(r => widthOf(r.axis || r.label, FONT.tick)));
 const every = Math.max(1, Math.ceil((labelW + 16) / band));
 rows.forEach((r, i) => {
  if (i % every || band * (i + 0.5) + labelW / 2 > W) return;
  items.push({ key: `x:${i}`, type: 'label', layer: 'back', order: 0, props: { x: band * (i + 0.5), y: bottom + 9 }, fixed: { lines: [r.axis || r.label], baseline: 'below', cls: 'dg-tick' } });
 });
 rows.forEach((r, i) => {
  const x = band * (i + 0.5), order = 0.5 + i * (4 / n);
  items.push({ key: `k:${i}`, type: 'candle', order, props: { x, o: y(r.o), h: y(r.h), l: y(r.l), c: y(r.c), w: bodyW }, fixed: { cls: dir(r) } });
  if (hasVol) items.push({ key: `vol:${i}`, type: 'column', layer: 'back', order: order + 0.15, props: { x: x - bodyW / 2, top: bottom - CANDLE.volume * r.v / maxV, w: bodyW, base: bottom }, fixed: { cls: `dg-vol ${dir(r)}`, r: 1 } });
 });
 data.ma.forEach((p, k) => {
  const points = [];
  for (let i = p - 1; i < n; i++) {
   let sum = 0;
   for (let j = i - p + 1; j <= i; j++) sum += rows[j].c;
   points.push([band * (i + 0.5), y(sum / p)]);
  }
  if (points.length > 1) items.push({ key: `ma:${p}`, type: 'edge', order: 4.6 + k * 0.2, props: { pts: smoothPts(points) }, fixed: { style: 'solid', head: 'none', tone: slot(tones, k), cls: 'dg-stroke is-ma', draw: 800 } });
 });
 items.push({ key: 'last', type: 'line', layer: 'back', order: 4.8, props: { x1: 0, y1: ly, x2: plotW, y2: ly }, fixed: { cls: `dg-last ${dir(last)}`, draw: true } });
 items.push({ key: 'tag', type: 'label', order: 5.2, props: { x: plotW + 4 + tagW / 2, y: ly }, fixed: { lines: [tagText], pill: true, rx: 4, w: tagW, h: 18, cls: `dg-last-tag ${dir(last)}`, pop: true } });
 const probe = {
  x0: 0, x1: plotW, y0: top, y1: bottom,
  xs: rows.map((_, i) => band * (i + 0.5)),
  tip: i => {
   const r = rows[i], cls = dir(r);
   return {
    title: r.full || r.label,
    rows: [
     { name: I18n.t('chart.open'), value: priceFmt.format(r.o) },
     { name: I18n.t('chart.high'), value: priceFmt.format(r.h) },
     { name: I18n.t('chart.low'), value: priceFmt.format(r.l) },
     { name: I18n.t('chart.close'), value: priceFmt.format(r.c), cls },
     { name: I18n.t('chart.change'), value: `${signed(r.o ? (r.c - r.o) / r.o * 100 : 0, pctFmt)}%`, cls },
     ...(r.v ? [{ name: I18n.t('chart.volume'), value: volFmt.format(r.v) }] : []),
    ],
   };
  },
  keys: i => [`k:${i}`, `vol:${i}`],
 };
 return { kind: 'candles', width: W, height: bottom + 28, items, probe, corner };
}

function timeTicks(lo, hi, plotW) {
 const span = hi - lo, max = Math.max(2, Math.floor(plotW / 78)), out = [];
 const fmt = opts => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...opts });
 if (span <= 2 * DAY) {
  const hours = [1, 2, 3, 6, 12, 24].find(h => span / (h * 36e5) <= max) || 24, step = hours * 36e5, time = fmt({ hour: '2-digit', minute: '2-digit' });
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push({ t, label: time.format(t) });
 } else if (span <= max * DAY * 1.5) {
  const days = Math.max(1, Math.ceil(span / DAY / max)), day = fmt({ day: 'numeric', month: 'short' });
  for (let t = Math.ceil(lo / DAY) * DAY; t <= hi; t += days * DAY) out.push({ t, label: day.format(t) });
 } else if (span <= max * 7 * DAY) {
  const weeks = Math.max(1, Math.ceil(span / (7 * DAY) / max)), day = fmt({ day: 'numeric', month: 'short' });
  let t = Math.ceil(lo / DAY) * DAY;
  while (new Date(t).getUTCDay() !== 1) t += DAY;
  for (; t <= hi; t += weeks * 7 * DAY) out.push({ t, label: day.format(t) });
 } else if (span <= max * 186 * DAY) {
  const months = [1, 2, 3, 6].find(k => span / (k * 30.44 * DAY) <= max) || 12;
  const month = fmt({ month: 'short' }), year = fmt({ month: 'short', year: 'numeric' }), d = new Date(lo);
  for (let k = 1; ; k++) {
   const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1);
   if (t > hi) break;
   const m = new Date(t).getUTCMonth();
   if (m % months) continue;
   out.push({ t, label: (m === 0 || !out.length ? year : month).format(t) });
  }
 } else {
  const years = Math.max(1, Math.ceil(span / (365.25 * DAY) / max)), year = fmt({ year: 'numeric' });
  for (let y = new Date(lo).getUTCFullYear() + 1; Date.UTC(y, 0, 1) <= hi; y += years) out.push({ t: Date.UTC(y, 0, 1), label: year.format(Date.UTC(y, 0, 1)) });
 }
 return out;
}

function ganttScene(data, tones, { width }) {
 if (!data) return null;
 const tasks = data.tasks, accent = tones[0];
 let lo = Math.min(...tasks.map(t => t.start)), hi = Math.max(...tasks.map(t => t.end));
 if (hi - lo < 36e5) hi = lo + DAY;
 const pad = (hi - lo) * 0.02;
 lo -= pad;
 hi += pad;
 const W = Math.max(440, Math.min(GANTT.maxWidth, width - PAD * 2));
 const labelW = Math.min(GANTT.label, Math.max(96, ...tasks.map(t => widthOf(t.name, FONT.task))) + 26);
 const plotW = W - labelW, x = t => labelW + (t - lo) / (hi - lo) * plotW;
 const hourly = hi - lo <= 2 * DAY;
 const when = new Intl.DateTimeFormat(undefined, hourly ? { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' } : { timeZone: 'UTC', day: 'numeric', month: 'short' });
 const unit = (value, name) => new Intl.NumberFormat(undefined, { style: 'unit', unit: name, unitDisplay: 'short', maximumFractionDigits: 1 }).format(value);
 const dur = ms => ms >= DAY ? unit(ms / DAY, 'day') : unit(ms / 36e5, 'hour');
 const items = [], tips = new Map();
 let head = 0, corner = null;
 if (data.title) {
  const title = titleOf(data.title, W - 80);
  items.push(title.item);
  head = CHART.head;
  corner = { x: title.width + 16, h: 28 };
 }
 const rowsTop = head + GANTT.axis;
 let y = rowsTop, section = null, si = 0;
 tasks.forEach((t, i) => {
  if (t.section !== section) {
   section = t.section;
   if (section) {
    if (y > rowsTop) items.push({ key: `gr:${si}`, type: 'line', layer: 'back', order: i * 0.3, props: { x1: 0, y1: y + 4, x2: W, y2: y + 4 }, fixed: { cls: 'dg-sep' } });
    // The name of a section has its line to itself and may run over the plot, past the column of names.
    items.push({ key: `gs:${si}`, type: 'label', order: i * 0.3, props: { x: 0, y: y + GANTT.section / 2 + 6 }, fixed: { lines: [caps(section, Math.max(labelW - 16, W * 0.6))], anchor: 'start', cls: 'dg-eyebrow is-over' } });
    si++;
    y += GANTT.section;
   }
  }
  const cy = y + GANTT.row / 2, order = 0.4 + i * 0.3, tag = name => t.tags.includes(name);
  const cls = `dg-task${tag('done') ? ' is-done' : ''}${tag('crit') ? ' is-crit' : ''}${tag('active') ? ' is-active' : ''}`;
  items.push({ key: `gn:${i}`, type: 'label', order, props: { x: 0, y: cy }, fixed: { lines: [truncate(t.name, labelW - 20, ...FONT.task)], anchor: 'start', cls: `dg-task-name${tag('done') ? ' is-done' : ''}` } });
  const x0 = x(t.start), x1 = Math.max(x0 + 6, x(t.end)), key = `gb:${i}`, milestone = tag('milestone');
  items.push({ key, type: 'span', order: order + 0.1, props: { x: x0, y: cy, w: milestone ? 0 : x1 - x0, h: milestone ? 11 : GANTT.bar }, fixed: { cls, tone: accent, milestone } });
  const last = t.end - t.start >= DAY && !hourly ? t.end - 1 : t.end;
  const text = milestone ? when.format(t.start) : dur(t.end - t.start), tw = widthOf(text, FONT.tick);
  const after = milestone ? x0 + 11 : x1 + 8;
  if (after + tw <= W) items.push({ key: `gd:${i}`, type: 'label', order: order + 0.6, props: { x: after, y: cy }, fixed: { lines: [text], anchor: 'start', cls: 'dg-task-meta' } });
  else if (x0 - 8 - tw >= labelW) items.push({ key: `gd:${i}`, type: 'label', order: order + 0.6, props: { x: x0 - 8, y: cy }, fixed: { lines: [text], anchor: 'end', cls: 'dg-task-meta' } });
  const tip = { title: t.name, rows: [{ name: milestone ? '' : `${when.format(t.start)} – ${when.format(last)}`, value: milestone ? when.format(t.start) : dur(t.end - t.start) }], hot: [key, `gn:${i}`] };
  tips.set(key, tip);
  tips.set(`gn:${i}`, tip);
  y += GANTT.row;
 });
 for (const tick of timeTicks(lo, hi, plotW)) {
  const tx = x(tick.t);
  if (tx < labelW || tx + 6 + widthOf(tick.label, FONT.tick) > W) continue;
  items.push({ key: `gt:${tick.t}`, type: 'line', layer: 'back', order: 0, props: { x1: tx, y1: rowsTop - 8, x2: tx, y2: y }, fixed: { cls: 'dg-grid' } });
  items.push({ key: `gl:${tick.t}`, type: 'label', layer: 'back', order: 0, props: { x: tx + 6, y: head + 11 }, fixed: { lines: [tick.label], anchor: 'start', cls: 'dg-tick' } });
 }
 const now = Date.now();
 if (!data.noToday && !hourly && now > lo && now < hi) {
  const tx = x(now), text = caps(I18n.t('chart.today')), tw = capsWidth(text);
  items.push({ key: 'today', type: 'line', layer: 'nodes', order: 3, props: { x1: tx, y1: rowsTop - 8, x2: tx, y2: y + 2 }, fixed: { cls: 'dg-today', draw: true } });
  items.push({ key: 'today-tag', type: 'label', layer: 'labels', order: 3.4, props: { x: clamp(tx, labelW + tw / 2, W - tw / 2), y: y + 13 }, fixed: { lines: [text], cls: 'dg-today-tag' } });
  y += 22;
 }
 return { kind: 'gantt', width: W, height: y + 4, items, tips, corner };
}

function ledgerOf(data) {
 const bars = data.series.filter(s => s.type === 'bar'), text = value => withUnit(value, '', data.yTitle);
 return {
  title: data.title, total: null, names: bars.map(s => s.name), amount: text,
  rows: data.labels.map((label, i) => ({ label, note: '', values: bars.map(s => ({ value: s.values[i], text: Number.isFinite(s.values[i]) ? text(s.values[i]) : '' })) })),
 };
}

function ledgerScene(data, tones, { width }) {
 if (!data) return null;
 const W = clamp(width, 280, LEDGER.max), items = [], tips = new Map();
 const series = Math.max(1, ...data.rows.map(row => row.values.length)), many = series > 1;
 let top = 0, corner = null;
 if (data.title) {
  const title = titleOf(data.title, W - 80);
  items.push(title.item);
  top = LEDGER.head;
  corner = { x: title.width + 16, h: 28 };
 }
 if (many && data.names.some(Boolean)) {
  const row = chips(Array.from({ length: series }, (_, k) => ({ text: data.names[k] || `${k + 1}`, tone: slot(SERIES, k), mark: 'bar' })), 0, top + 9, W);
  items.push(...row.items);
  if (!corner) corner = { x: row.width + 16, h: 20 };
  top += row.height + 4;
 }
 const all = data.rows.flatMap(row => row.values.map(v => v.value)).filter(Number.isFinite);
 const lo = Math.min(0, ...all), hi = Math.max(0, ...all), span = hi - lo || 1;
 const sum = data.total !== null && !many ? data.rows.reduce((s, row) => s + (row.values[0]?.value || 0), 0) : null;
 const share = sum ? row => `${format(Math.round(row.values[0].value / sum * 1000) / 10)}%` : null;
 // A unit of several words is said once, over the column of numbers, rather than after every one of them.
 const once = !many && data.unit && !data.unit.before && widthOf(data.unit.after, FONT.amount) > 40 ? data.unit.after : '';
 const said = once ? value => withUnit(value, '', '') : data.amount;
 const texts = data.rows.flatMap(row => row.values.map(v => once ? said(v.value) : v.text));
 const valueW = Math.max(...texts.map(text => widthOf(text, many ? FONT.value : FONT.amount)), sum !== null ? widthOf(said(sum), FONT.strong) : 0);
 const shareW = share ? Math.max(...data.rows.map(row => widthOf(share(row), FONT.tick))) + 14 : 0;
 const labelW = Math.min(W * 0.44, 260, Math.max(...data.rows.map(row => Math.max(widthOf(row.label, FONT.row), row.note ? widthOf(row.note, FONT.tick) : 0))));
 if (once) {
  items.push({ key: 'lu', type: 'label', layer: 'back', order: 0.25, props: { x: W - shareW, y: top + 7 }, fixed: { lines: [truncate(once, W * 0.5, ...FONT.tick)], anchor: 'end', cls: 'dg-row-note' } });
  top += 18;
 }
 // The numbers of a lone series stand in a column; those of several ride at the end of their bars.
 const barX = labelW + 16, barW = Math.max(40, W - shareW - valueW - (many ? 8 : 14) - barX);
 const x = v => barX + (v - lo) / span * barW, zero = x(0);
 let y = top + 2;
 const first = y;
 data.rows.forEach((row, i) => {
  // A note too long for its column takes a second line under the first; past that it is cut.
  const notes = !row.note ? [] : many ? [truncate(row.note, labelW, ...FONT.tick)] : wrap(row.note, labelW, ...FONT.tick), more = notes.length > 1 ? 14 : 0;
  if (notes.length > 2) notes.splice(1, notes.length, truncate(notes.slice(1).join(' '), labelW, ...FONT.tick));
  const h = many ? Math.max(LEDGER.row, series * LEDGER.pitch + 10) : row.note ? LEDGER.noted + more : LEDGER.row, cy = y + h / 2, order = 0.3 + i * 0.12;
  items.push({ key: `lr:${i}`, type: 'hit', layer: 'back', order, props: { x: -8, y, w: W + 16, h }, fixed: {} });
  tips.set(`lr:${i}`, { silent: true });
  items.push({ key: `ln:${i}`, type: 'label', order, props: { x: 0, y: row.note ? cy - 8 - more / 2 : cy }, fixed: { lines: [truncate(row.label, labelW, ...FONT.row)], anchor: 'start', cls: 'dg-row-name' } });
  if (row.note) items.push({ key: `lo:${i}`, type: 'label', order: order + 0.05, props: { x: 0, y: cy + 9 }, fixed: { lines: notes, anchor: 'start', lineHeight: 14, cls: 'dg-row-note' } });
  row.values.forEach((v, k) => {
   if (!Number.isFinite(v.value)) return;
   const by = many ? cy + (k - (series - 1) / 2) * LEDGER.pitch : cy, back = v.value < 0, w = Math.max(2, Math.abs(x(v.value) - zero)), x0 = back ? zero - w : zero;
   items.push({ key: `lb:${i}:${k}`, type: 'span', order: order + 0.1 + k * 0.03, props: { x: x0, y: by, w, h: many ? 5 : LEDGER.bar }, fixed: { cls: 'dg-ledger-bar', tone: slot(ring(tones, series), k), rx: 3, back } });
   if (many) items.push({ key: `lv:${i}:${k}`, type: 'label', order: order + 0.3, props: { x: Math.max(zero, x0 + w) + 6, y: by }, fixed: { lines: [v.text], anchor: 'start', cls: 'dg-value' } });
   else items.push({ key: `lv:${i}`, type: 'label', order: order + 0.3, props: { x: W - shareW, y: cy }, fixed: { lines: [once ? said(v.value) : v.text], anchor: 'end', cls: 'dg-row-value' } });
  });
  if (share) items.push({ key: `ls:${i}`, type: 'label', order: order + 0.35, props: { x: W, y: cy }, fixed: { lines: [share(row)], anchor: 'end', cls: 'dg-row-share' } });
  y += h;
 });
 if (lo < 0) items.push({ key: 'lz', type: 'line', layer: 'back', order: 0.2, props: { x1: zero, y1: first + 4, x2: zero, y2: y - 4 }, fixed: { cls: 'dg-line', draw: true } });
 if (sum !== null) {
  const order = 0.4 + data.rows.length * 0.12;
  items.push({ key: 'lt:rule', type: 'line', layer: 'back', order, props: { x1: 0, y1: y + 6, x2: W, y2: y + 6 }, fixed: { cls: 'dg-line', draw: true } });
  items.push({ key: 'lt:name', type: 'label', order: order + 0.1, props: { x: 0, y: y + 23 }, fixed: { lines: [truncate(data.total, W * 0.6, ...FONT.strong)], anchor: 'start', cls: 'dg-row-total' } });
  items.push({ key: 'lt:value', type: 'label', order: order + 0.2, props: { x: W - shareW, y: y + 23 }, fixed: { lines: [said(sum)], anchor: 'end', cls: 'dg-row-total' } });
  y += 36;
 }
 return { kind: 'ledger', width: W, height: y + 2, items, tips, corner, flush: true };
}

function sankeyScene(data, tones, { width }) {
 if (!data) return null;
 const W = clamp(width, 320, SANKEY.max), items = [], tips = new Map(), nodes = new Map();
 const node = name => nodes.get(name) || nodes.set(name, { name, ins: [], outs: [], layer: 0 }).get(name);
 const links = data.links.map((link, i) => ({ ...link, i, a: node(link.from), b: node(link.to) })).filter(link => link.a !== link.b);
 if (!links.length) return null;
 for (const link of links) { link.a.outs.push(link); link.b.ins.push(link); }
 // A node stands one step right of the farthest thing that flows into it; a loop stops pushing after a full round.
 for (let round = 0; round < nodes.size; round++) {
  let moved = false;
  for (const link of links) if (link.b.layer <= link.a.layer && link.a.layer + 1 < nodes.size) { link.b.layer = link.a.layer + 1; moved = true; }
  if (!moved) break;
 }
 const all = [...nodes.values()], depth = Math.max(...all.map(n => n.layer)) + 1;
 const layers = Array.from({ length: depth }, () => []);
 const total = list => list.reduce((sum, link) => sum + link.value, 0);
 for (const n of all) { n.value = Math.max(total(n.ins), total(n.outs)); layers[n.layer].push(n); }
 const H = clamp(Math.max(...layers.map(layer => layer.length)) * SANKEY.lane, 190, Math.max(420, Math.max(...layers.map(layer => layer.length)) * 24));
 const scale = Math.min(...layers.map(layer => (H - SANKEY.gap * (layer.length - 1)) / layer.reduce((sum, n) => sum + n.value, 0)));
 const stack = layer => {
  let y = (H - layer.reduce((sum, n) => sum + Math.max(2, n.value * scale), 0) - SANKEY.gap * (layer.length - 1)) / 2;
  for (const n of layer) { n.y = y; n.h = Math.max(2, n.value * scale); y += n.h + SANKEY.gap; }
 };
 layers.forEach(stack);
 // Each node moves toward the middle of what it is tied to, a few passes each way, so bands cross as little as they can.
 for (let sweep = 0; sweep < 6; sweep++) {
  const forward = sweep % 2 === 0;
  for (const layer of forward ? layers.slice(1) : layers.slice(0, -1).reverse()) {
   for (const n of layer) {
    const near = forward ? n.ins.map(link => [link.a, link.value]) : n.outs.map(link => [link.b, link.value]);
    const weight = near.reduce((sum, [, v]) => sum + v, 0);
    n.pull = weight ? near.reduce((sum, [other, v]) => sum + (other.y + other.h / 2) * v, 0) / weight : n.y + n.h / 2;
   }
   layer.sort((p, q) => p.pull - q.pull);
   stack(layer);
  }
 }
 let top = 0, corner = null;
 if (data.title) {
  const title = titleOf(data.title, W - 80);
  items.push(title.item);
  top = CHART.head + 4;
  corner = { x: title.width + 16, h: 28 };
 }
 const x = layer => depth > 1 ? layer * (W - SANKEY.node) / (depth - 1) : 0;
 for (const n of all) {
  n.outs.sort((p, q) => p.b.y - q.b.y);
  n.ins.sort((p, q) => p.a.y - q.a.y);
  let out = n.y, into = n.y;
  for (const link of n.outs) { link.y0 = out; out += link.value * scale; }
  for (const link of n.ins) { link.y1 = into; into += link.value * scale; }
 }
 for (const link of links) {
  const key = `sk:${link.i}`, h = link.value * scale, x0 = x(link.a.layer) + SANKEY.node, x1 = x(link.b.layer);
  items.push({ key, type: 'ribbon', layer: 'edges', order: 0.4 + link.a.layer * 0.8 + link.y0 / H * 0.5, props: { band: [x0, top + link.y0, top + link.y0 + h, x1, top + link.y1, top + link.y1 + h] }, fixed: { tone: tones[0] } });
  tips.set(key, { title: `${link.from} → ${link.to}`, rows: [{ name: I18n.t('edit.value'), value: format(link.value) }, { name: I18n.t('files.share'), value: `${format(Math.round(link.value / link.a.value * 1000) / 10)}%` }] });
 }
 // Names stand beside their nodes, inside the drawing: to the right of all but the last column.
 const room = depth > 1 ? (W - SANKEY.node) / (depth - 1) - SANKEY.node - 16 : W - 20;
 const shown = n => truncate(n.name, Math.max(40, room - widthOf(format(n.value), FONT.tick) - 8), ...FONT.legend);
 // The names of the last column stand in the same gap as those of the column before it. Where two would meet,
 // the one before gives way: it is cut short, then loses its number, then is left to the pointer.
 const facing = depth > 2 ? layers[depth - 1].map(n => ({ y: top + n.y + n.h / 2, left: x(depth - 1) - 8 - widthOf(format(n.value), FONT.tick) - 6 - widthOf(shown(n), FONT.legend) })) : [];
 for (const n of all) {
  const key = `sn:${n.name}`, nx = x(n.layer), last = n.layer === depth - 1 && depth > 1, cy = top + n.y + n.h / 2, order = 0.2 + n.layer * 0.8;
  items.push({ key, type: 'rect', layer: 'nodes', order, props: { x: nx, y: top + n.y, w: SANKEY.node, h: n.h }, fixed: { cls: 'dg-sankey-node', tone: tones[0], rx: 2 } });
  const text = format(n.value), from = nx + SANKEY.node + 8;
  const span = n.layer === depth - 2 ? Math.min(Infinity, ...facing.filter(box => Math.abs(box.y - cy) < 16).map(box => box.left - 10)) - from : Infinity;
  if (span < 30) continue;
  const valued = span >= widthOf(text, FONT.tick) + 6 + 30;
  const name = Number.isFinite(span) ? truncate(n.name, Math.min(Math.max(40, room - widthOf(text, FONT.tick) - 8), valued ? span - widthOf(text, FONT.tick) - 6 : span), ...FONT.legend) : shown(n), nameW = widthOf(name, FONT.legend);
  items.push({ key: `${key}:name`, type: 'label', order: order + 0.3, props: { x: last ? nx - 8 - widthOf(text, FONT.tick) - 6 : from, y: cy }, fixed: { lines: [name], anchor: last ? 'end' : 'start', cls: 'dg-sankey-name' } });
  if (valued) items.push({ key: `${key}:value`, type: 'label', order: order + 0.35, props: { x: last ? nx - 8 : from + nameW + 6, y: cy }, fixed: { lines: [text], anchor: last ? 'end' : 'start', cls: 'dg-sankey-value' } });
 }
 return { kind: 'sankey', width: W, height: top + H, items, tips, corner, flush: true };
}

function scatterScene(data, tones, { width }) {
 if (!data) return null;
 const W = clamp(width, 300, SCATTER.max), items = [], tips = new Map(), points = data.points;
 // Point and group colours come from validated Continuum data.
 const groups = [...new Set(points.map(p => p.group).filter(Boolean))], hues = tones, toneOf = p => p.tone || hues[Math.max(0, groups.indexOf(p.group)) % hues.length];
 const axis = values => {
  let lo = Math.min(...values), hi = Math.max(...values);
  if (lo >= 0 && lo < hi * 0.5) lo = 0;
  if (hi === lo) { hi += 1; lo -= lo > 0 ? Math.min(1, lo) : 0; }
  const step = niceStep(hi - lo), ticks = [];
  lo = Math.floor(lo / step + 1e-9) * step;
  hi = Math.ceil(hi / step - 1e-9) * step;
  for (let v = lo; v <= hi + step * 1e-6; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks };
 };
 const ax = axis(points.map(p => p.x)), ay = axis(points.map(p => p.y));
 let head = 0, corner = null;
 if (data.title) {
  const title = titleOf(data.title, W - 80);
  items.push(title.item);
  head = CHART.head;
  corner = { x: title.width + 16, h: 28 };
 }
 if (data.showLegend && groups.length > 1) {
  // The grey points are named too: by their group when it is the only one left, as the rest when there are more.
  const named = groups.map((name, k) => ({ text: name, tone: hues[k] }));

  const row = chips(named, 0, head + 9, W);
  items.push(...row.items);
  if (!corner) corner = { x: row.width + 16, h: 20 };
  head += row.height + 2;
 }
 if (data.y) items.push({ key: 'yt', type: 'label', layer: 'back', order: 0, props: { x: 0, y: head + 8 }, fixed: { lines: [truncate(data.y, W * 0.6, ...FONT.tick)], anchor: 'start', cls: 'dg-unit' } });
 const top = head + (data.y ? 18 : 0) + 12, plotH = Math.min(SCATTER.plot, W * 0.5);
 const left = Math.ceil(Math.max(...ay.ticks.map(t => widthOf(format(t), FONT.tick)))) + 10, plotW = W - left - 12;
 const px = v => left + (v - ax.lo) / (ax.hi - ax.lo) * plotW, py = v => top + plotH - (v - ay.lo) / (ay.hi - ay.lo) * plotH;
 for (const t of ay.ticks) {
  items.push({ key: `gy:${t}`, type: 'line', layer: 'back', order: 0, props: { x1: left, y1: py(t), x2: left + plotW, y2: py(t) }, fixed: { cls: t === ay.lo ? 'dg-grid is-zero' : 'dg-grid' } });
  items.push({ key: `ty:${t}`, type: 'label', layer: 'back', order: 0, props: { x: left - 8, y: py(t) }, fixed: { lines: [format(t)], anchor: 'end', cls: 'dg-tick' } });
 }
 const tickW = Math.max(...ax.ticks.map(t => widthOf(format(t), FONT.tick))), every = Math.max(1, Math.ceil((tickW + 14) / (plotW / Math.max(1, ax.ticks.length - 1))));
 ax.ticks.forEach((t, i) => {
  items.push({ key: `gx:${t}`, type: 'line', layer: 'back', order: 0, props: { x1: px(t), y1: top, x2: px(t), y2: top + plotH }, fixed: { cls: 'dg-grid is-faint' } });
  if (i % every === 0) items.push({ key: `tx:${t}`, type: 'label', layer: 'back', order: 0, props: { x: px(t), y: top + plotH + 9 }, fixed: { lines: [format(t)], baseline: 'below', cls: 'dg-tick' } });
 });
 if (data.x) items.push({ key: 'xt', type: 'label', layer: 'back', order: 0, props: { x: left + plotW, y: top + plotH + 34 }, fixed: { lines: [truncate(data.x, plotW, ...FONT.tick)], anchor: 'end', cls: 'dg-unit' } });
 if (data.trend && points.length > 2) {
  // The straight line the points lie closest to.
  const n = points.length, mx = points.reduce((s, p) => s + p.x, 0) / n, my = points.reduce((s, p) => s + p.y, 0) / n;
  const sxx = points.reduce((s, p) => s + (p.x - mx) ** 2, 0), slope = sxx ? points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx : 0;
  const yAt = v => clamp(my + slope * (v - mx), ay.lo, ay.hi);
  items.push({ key: 'trend', type: 'line', layer: 'edges', order: 0.6, props: { x1: px(ax.lo), y1: py(yAt(ax.lo)), x2: px(ax.hi), y2: py(yAt(ax.hi)) }, fixed: { cls: 'dg-goal', draw: true } });
 }
 const most = Math.max(...points.map(p => p.size || 0)), radius = p => most && p.size !== null ? 4 + 11 * Math.sqrt(p.size / most) : 4.5;
 // A name keeps clear of every point, by enough that it can't be taken for a neighbour's.
 const boxes = points.map(p => { const r = radius(p) + 5; return { x: px(p.x) - r, y: py(p.y) - r, w: r * 2, h: r * 2 }; });
 const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, near = [];
 points.forEach((p, i) => {
  const x = px(p.x), y = py(p.y), r = radius(p), tw = widthOf(p.label, FONT.point), key = `sp:${i}`, order = 1 + i * 0.12;
  items.push({ key, type: 'dot', layer: 'nodes', order, props: { x, y, r }, fixed: { cls: p.size !== null ? 'dg-q-point is-bubble' : 'dg-q-point', tone: toneOf(p) } });
  // A name goes where it covers nothing: beside its point, over it or under it, moved in from the edge of the plot
  // when it would stick out. With no free place around its point it stays in the tip.
  const mid = clamp(x, left + tw / 2 + 2, left + plotW - tw / 2);
  const options = [[x + r + 6, y, 'start', x + r + 6], [mid, y - r - 9, 'middle', mid - tw / 2], [mid, y + r + 10, 'middle', mid - tw / 2], [x - r - 6, y, 'end', x - r - 6 - tw]];
  const pick = options.find(option => {
   const box = { x: option[3], y: option[1] - 8, w: tw, h: 16 };
   return box.x >= left && box.x + box.w <= left + plotW + 10 && box.y >= top - 6 && box.y + box.h <= top + plotH + 4 && !boxes.some((other, k) => k !== i && hit(box, other));
  });
  if (pick) {
   boxes.push({ x: pick[3], y: pick[1] - 8, w: tw, h: 16 });
   items.push({ key: `${key}:name`, type: 'label', order: order + 0.1, props: { x: pick[0], y: pick[1] }, fixed: { lines: [p.label], anchor: pick[2], cls: 'dg-q-name' } });
  }
  tips.set(key, { title: p.label, rows: [{ name: data.x || 'x', value: format(p.x) }, { name: data.y || 'y', value: format(p.y) }, ...(p.size !== null ? [{ name: I18n.t('files.size'), value: format(p.size) }] : [])], hot: pick ? [key, `${key}:name`] : [key] });
  near.push({ x, y, key });
 });
 return { kind: 'scatter', width: W, height: top + plotH + 26 + (data.x ? 18 : 0), items, tips, near, corner, flush: true };
}

function barPath(x, top, w, base, radius = 6) {
 const h = Math.abs(base - top);
 if (h < 0.3) return `M${f(x)},${f(base)} h${f(w)}`;
 const r = Math.min(radius, w / 2, h), s = top < base ? 1 : -1;
 return `M${f(x)},${f(base)} V${f(top + s * r)} Q${f(x)},${f(top)} ${f(x + r)},${f(top)} H${f(x + w - r)} Q${f(x + w)},${f(top)} ${f(x + w)},${f(top + s * r)} V${f(base)} Z`;
}

export { chartScene, pieScene, candleScene, ganttScene, sankeyScene, scatterScene, smoothPts, pathOf, barPath, FONT, SERIES };

// Shared geometry and font measurement for the imported graph layout.
export { textWidth, widthOf, wrap, truncate, caps, capsWidth, slot, ring, titleOf, clamp, polyline };
