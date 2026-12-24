/* Adapted from OpenGhost diagram.js, Copyright (c) 2026 Andrew, MIT.
 * See LICENSE.OpenGhost. Graph layout and curved routing only; no OpenGhost application UI.
 */

import { textWidth, wrap, FONT, widthOf, capsWidth, caps, titleOf } from './openGhostLayouts.mjs';

const TEXT = { size: 12.5, line: 17, weight: 500 };

const NODE = { padX: 14, padY: 9, maxWidth: 180, minWidth: 52, radius: 8, detail: 15, part: 3 };

const FLOW_GAP = { rank: 48, rankSide: 58, node: 24, label: 12 };

const ARROW = { length: 6.5, half: 3.4 };

const BULGE = 34;

const TALL = 90;

const SWEEPS = { order: 12, place: 24 };

const PAD = 18;

const SIDE_FIT = 0.8;

const TURN = { fit: 0.8, gain: 0.1 };

const BESIDE = { tall: 460, ratio: 1.5, gain: 0.72 };

const CLUSTER = { padX: 14, head: 34, padBottom: 14, empty: 22, min: 130, radius: 12 };

const CHART = { plot: 208, bar: 22, labeled: 12, dots: 12, max: 1160, head: 30 };

const f = v => String(Math.round(v * 10) / 10);

const straight = (x1, y1, x2, y2) => [x1 + (x2 - x1) / 3, y1 + (y2 - y1) / 3, x1 + (x2 - x1) * 2 / 3, y1 + (y2 - y1) * 2 / 3, x2, y2];

function headPath(kind, pts, atStart) {
 const n = pts.length;
 let px, py, qx, qy;
 if (atStart) { px = pts[0]; py = pts[1]; qx = pts[2]; qy = pts[3]; if (Math.hypot(px - qx, py - qy) < 0.01) { qx = pts[6]; qy = pts[7]; } }
 else { px = pts[n - 2]; py = pts[n - 1]; qx = pts[n - 4]; qy = pts[n - 3]; if (Math.hypot(px - qx, py - qy) < 0.01) { qx = pts[n - 8]; qy = pts[n - 7]; } }
 let dx = px - qx, dy = py - qy;
 const length = Math.hypot(dx, dy) || 1;
 dx /= length;
 dy /= length;
 const nx = -dy, ny = dx, L = ARROW.length, H = ARROW.half;
 const at = (back, side = 0) => `${f(px - dx * back + nx * side)},${f(py - dy * back + ny * side)}`;
 const ring = back => { const cx = px - dx * back, cy = py - dy * back; return `M${f(cx - 4)},${f(cy)} a4,4 0 1,0 8,0 a4,4 0 1,0 -8,0`; };
 const bar = back => `M${at(back, 6)} L${at(back, -6)}`;
 const crow = `M${at(0, 7)} L${at(12)} M${at(0)} L${at(12)} M${at(0, -7)} L${at(12)}`;
 switch (kind) {
  case 'arrow': return `M${f(px + dx * L)},${f(py + dy * L)} L${f(px + nx * H)},${f(py + ny * H)} L${f(px - nx * H)},${f(py - ny * H)} Z`;
  case 'open': return `M${f(px + nx * 5)},${f(py + ny * 5)} L${f(px + dx * L)},${f(py + dy * L)} L${f(px - nx * 5)},${f(py - ny * 5)}`;
  case 'circle': { const cx = px + dx * 4, cy = py + dy * 4; return `M${f(cx - 4)},${f(cy)} a4,4 0 1,0 8,0 a4,4 0 1,0 -8,0`; }
  case 'triangle': return `M${at(0)} L${at(12, 7)} L${at(12, -7)} Z`;
  case 'diamond':
  case 'odiamond': return `M${at(0)} L${at(8, 5.5)} L${at(16)} L${at(8, -5.5)} Z`;
  case 'vee': return `M${at(9, 5)} L${at(0)} L${at(9, -5)}`;
  case 'one': return `${bar(7)} ${bar(12)}`;
  case 'zero-one': return `${bar(7)} ${ring(16)}`;
  case 'one-many': return `${crow} ${bar(16)}`;
  case 'zero-many': return `${crow} ${ring(18)}`;
 }
 const cx = px + dx * 4, cy = py + dy * 4;
 return `M${f(cx - 4)},${f(cy - 4)} l8,8 m0,-8 l-8,8`;
}

function endsOf(fx) {
 if (fx.ends) return fx.ends;
 const head = fx.head && fx.head !== 'none' ? fx.head : null;
 return { start: fx.both ? head : null, end: head };
}

function sizeNode(node) {
 if (node.card) return;
 if (node.shape === 'start' || node.shape === 'end') { node.lines = []; node.w = node.h = 16; return; }
 node.head = 0;
 const parts = node.parts && (!node.parts.soft || textWidth(node.label) > NODE.maxWidth) ? node.parts : null;
 if (parts) {
  // The name of the block, strong, and under it what it does, set smaller and quiet.
  const head = wrap(parts.head, NODE.maxWidth, ...FONT.strong), detail = wrap(parts.detail, NODE.maxWidth, ...FONT.detail);
  node.lines = [...head, ...detail];
  node.head = head.length;
  const tw = Math.max(...head.map(line => widthOf(line, FONT.strong)), ...detail.map(line => widthOf(line, FONT.detail)));
  node.w = Math.ceil(Math.max(NODE.minWidth, tw + NODE.padX * 2) + (node.shape === 'subroutine' ? 12 : 0));
  node.h = Math.ceil(head.length * TEXT.line + NODE.part + detail.length * NODE.detail + NODE.padY * 2 + (node.shape === 'cylinder' ? 12 : 0));
  return;
 }
 node.lines = wrap(node.label, NODE.maxWidth);
 const tw = Math.max(...node.lines.map(line => textWidth(line))), th = node.lines.length * TEXT.line;
 let w = Math.max(NODE.minWidth, tw + NODE.padX * 2), h = th + NODE.padY * 2;
 if (node.shape === 'diamond') { const a = tw / 2 + th / 1.2 + 10; w = a * 2; h = a * 1.2; }
 else if (node.shape === 'circle') w = h = Math.max(tw, th) + 30;
 else if (node.shape === 'hexagon') w += h * 0.5;
 else if (node.shape === 'cylinder') h += 12;
 else if (node.shape === 'lean' || node.shape === 'flag') w += 16;
 else if (node.shape === 'subroutine') w += 12;
 node.w = Math.ceil(w);
 node.h = Math.ceil(h);
}

function isotonic(layer, want, weight, gap) {
 const n = layer.length, offset = [0];
 for (let i = 1; i < n; i++) offset[i] = offset[i - 1] + (layer[i - 1].cross + layer[i].cross) / 2 + gap;
 const blocks = [];
 for (let i = 0; i < n; i++) {
  let block = { sum: (want[i] - offset[i]) * weight[i], weight: weight[i], from: i, to: i };
  while (blocks.length && blocks[blocks.length - 1].sum / blocks[blocks.length - 1].weight > block.sum / block.weight) {
   const prev = blocks.pop();
   block = { sum: prev.sum + block.sum, weight: prev.weight + block.weight, from: prev.from, to: block.to };
  }
  blocks.push(block);
 }
 for (const block of blocks) for (let i = block.from; i <= block.to; i++) layer[i].x = block.sum / block.weight + offset[i];
}

function crossings(layers) {
 let count = 0;
 for (let r = 1; r < layers.length; r++) {
  const links = [];
  for (const v of layers[r]) for (const u of v.up) links.push([u.order, v.order]);
  for (let i = 0; i < links.length; i++) for (let j = i + 1; j < links.length; j++) {
   if ((links[i][0] - links[j][0]) * (links[i][1] - links[j][1]) < 0) count++;
  }
 }
 return count;
}

function layoutFlow(graph, dir, hints) {
 const { nodes, edges } = graph, side = dir === 'LR' || dir === 'RL';
 const index = new Map(nodes.map((node, i) => [node.id, i]));
 const n = nodes.length;
 const links = edges.filter(e => e.from !== e.to).map(e => ({ ...e, u: index.get(e.from), v: index.get(e.to) }));
 const out = nodes.map(() => []);
 for (const link of links) out[link.u].push(link);
 const state = new Uint8Array(n);
 const visit = u => {
  state[u] = 1;
  for (const link of out[u]) {
   if (state[link.v] === 1) link.back = true;
   else if (!state[link.v]) visit(link.v);
  }
  state[u] = 2;
 };
 for (let u = 0; u < n; u++) if (!state[u]) visit(u);

 const succ = nodes.map(() => []), pred = nodes.map(() => []);
 for (const link of links) {
  link.a = link.back ? link.v : link.u;
  link.b = link.back ? link.u : link.v;
  succ[link.a].push(link);
  pred[link.b].push(link);
 }
 const rank = new Array(n).fill(0), indegree = pred.map(list => list.length), queue = [];
 for (let u = 0; u < n; u++) if (!indegree[u]) queue.push(u);
 for (let q = 0; q < queue.length; q++) {
  const u = queue[q];
  for (const link of succ[u]) {
   rank[link.b] = Math.max(rank[link.b], rank[u] + 1);
   if (!--indegree[link.b]) queue.push(link.b);
  }
 }
 for (let u = 0; u < n; u++) if (!pred[u].length && succ[u].length) rank[u] = Math.min(...succ[u].map(link => rank[link.b])) - 1;

 const verts = nodes.map((node, i) => ({ node, rank: rank[i], cross: side ? node.h : node.w, main: side ? node.w : node.h, up: [], down: [] }));
 for (const link of links) {
  const chain = [verts[link.a]];
  for (let r = rank[link.a] + 1; r < rank[link.b]; r++) {
   const dummy = { dummy: true, link, rank: r, cross: 12, main: 0, up: [], down: [] };
   verts.push(dummy);
   chain.push(dummy);
  }
  chain.push(verts[link.b]);
  for (let k = 1; k < chain.length; k++) { chain[k - 1].down.push(chain[k]); chain[k].up.push(chain[k - 1]); }
  link.chain = chain;
 }
 // What an arrow says is measured before the blocks are placed. An arrow back over several ranks carries it on
 // its lane, in the rank at the middle of its way, and the lane keeps room for it there.
 for (const link of links) {
  if (!link.label) continue;
  const lines = wrap(link.label, 140, ...FONT.small);
  link.labelLines = lines;
  link.labelW = Math.max(...lines.map(line => widthOf(line, FONT.small))) + 14;
  link.labelH = lines.length * 15 + 6;
  if (!link.back || link.chain.length < 3) continue;
  link.seat = link.chain[Math.floor(link.chain.length / 2)];
  link.seat.cross = Math.max(link.seat.cross, (side ? link.labelH : link.labelW) + 4);
 }

 const depth = Math.max(...verts.map(v => v.rank)) + 1;
 const layers = Array.from({ length: depth }, () => []);
 const placed = new Set();
 const place = v => {
  if (placed.has(v)) return;
  placed.add(v);
  layers[v.rank].push(v);
  for (const w of v.down) place(w);
 };
 for (const v of verts) if (!v.dummy && !v.up.length) place(v);
 for (const v of verts) place(v);
 if (hints) {
  const hintOf = v => v.dummy ? (hints.get(nodes[v.link.a].id) + hints.get(nodes[v.link.b].id)) / 2 : hints.get(v.node.id);
  for (const layer of layers) {
   layer.forEach((v, i) => { v.seq = i; v.hint = hintOf(v); });
   layer.sort((a, b) => (Number.isFinite(a.hint) && Number.isFinite(b.hint) ? a.hint - b.hint : 0) || a.seq - b.seq);
  }
 }
 const number = () => layers.forEach(layer => layer.forEach((v, i) => { v.order = i; }));
 number();
 let best = layers.map(layer => [...layer]), bestCount = crossings(layers);
 for (let sweep = 0; sweep < SWEEPS.order && bestCount; sweep++) {
  const down = sweep % 2 === 0;
  for (let k = 1; k < depth; k++) {
   const layer = layers[down ? k : depth - 1 - k];
   for (const v of layer) {
    const near = down ? v.up : v.down;
    v.bary = near.length ? near.reduce((sum, w) => sum + w.order, 0) / near.length : v.order;
   }
   layer.sort((a, b) => a.bary - b.bary || a.order - b.order);
   layer.forEach((v, i) => { v.order = i; });
  }
  const count = crossings(layers);
  if (count < bestCount) { bestCount = count; best = layers.map(layer => [...layer]); }
 }
 best.forEach((layer, r) => { layers[r] = layer; });
 number();

 for (const layer of layers) {
  let x = 0;
  for (const v of layer) { v.x = x + v.cross / 2; x += v.cross + FLOW_GAP.node; }
  const shift = (x - FLOW_GAP.node) / 2;
  for (const v of layer) v.x -= shift;
 }
 // A block lines up with the blocks it is joined to, not with the bends of an arrow that runs back past it, and
 // where the two want one place the block has it. So a chain keeps a straight spine, and an arrow back to its
 // start runs down its side.
 const solid = (v, near) => { const kept = v.dummy ? near : near.filter(w => !w.dummy || !w.link.back); return kept.length ? kept : near; };
 for (let sweep = 0; sweep < SWEEPS.place; sweep++) {
  const down = sweep % 2 === 0, last = sweep === SWEEPS.place - 1;
  for (let k = 0; k < depth; k++) {
   const layer = layers[down ? k : depth - 1 - k];
   const want = layer.map(v => {
    const near = solid(v, last ? [...v.up, ...v.down] : down ? (v.up.length ? v.up : v.down) : (v.down.length ? v.down : v.up));
    return near.length ? near.reduce((sum, w) => sum + w.x, 0) / near.length : v.x;
   });
   isotonic(layer, want, layer.map(v => v.dummy ? (v.link.back ? 0.001 : 3) : 1), FLOW_GAP.node);
  }
 }

 const labelRoom = new Array(depth).fill(0);
 for (const link of links) {
  if (!link.label || link.seat) continue;
  const chain = link.back ? [...link.chain].reverse() : link.chain, segment = Math.floor((chain.length - 2) / 2);
  const r = Math.min(chain[segment].rank, chain[segment + 1].rank);
  labelRoom[r] = Math.max(labelRoom[r], (side ? link.labelW : link.labelH) + FLOW_GAP.label);
 }
 const size = layers.map(layer => Math.max(0, ...layer.map(v => v.main)));
 const drawn = new Array(depth).fill(false);
 for (const link of links) if (link.style !== 'hidden') for (let r = rank[link.a]; r < rank[link.b]; r++) drawn[r] = true;
 const gapAfter = r => drawn[r] ? Math.max(side ? FLOW_GAP.rankSide : FLOW_GAP.rank, labelRoom[r] + 24) : FLOW_GAP.node;
 const mainAt = [];
 let cursor = 0;
 for (let r = 0; r < depth; r++) {
  mainAt[r] = cursor + size[r] / 2;
  cursor += size[r] + gapAfter(r);
 }
 for (const v of verts) v.y = mainAt[v.rank];

 const minX = Math.min(...verts.map(v => v.x - v.cross / 2));
 let maxX = Math.max(...verts.map(v => v.x + v.cross / 2));
 const mainEnd = cursor - gapAfter(depth - 1);
 const flipMain = dir === 'BT' || dir === 'RL';
 const map = (x, y) => {
  const cx = x - minX, cy = flipMain ? mainEnd - y : y;
  return side ? [cy, cx] : [cx, cy];
 };

 const ports = new Map();
 const portFor = (v, sign, other) => {
  const key = `${verts.indexOf(v)}:${sign}`;
  if (!ports.has(key)) ports.set(key, []);
  const port = { v, other, x: v.x, y: v.y + sign * v.main / 2 };
  ports.get(key).push(port);
  return port;
 };
 const routes = links.map(link => {
  const chain = link.back ? [...link.chain].reverse() : link.chain;
  const first = chain[0], last = chain[chain.length - 1];
  const sign = chain[1].y > first.y ? 1 : -1;
  // An arrow back over several ranks runs in a lane beside the blocks. Where the lane lies clear of a block, the
  // arrow leaves it, or comes into it, by the side that faces the lane, away from the arrows that go forward.
  const lane = link.back && chain.length > 2, facing = (v, w) => lane && Math.abs(w.x - v.x) >= v.cross / 2 + 12 ? Math.sign(w.x - v.x) : 0;
  const out = facing(first, chain[1]), into = facing(last, chain[chain.length - 2]);
  return {
   link, chain, out, into,
   start: out ? { x: first.x + out * first.cross / 2, y: first.y } : portFor(first, sign, chain[1]),
   end: into ? { x: last.x + into * last.cross / 2, y: last.y } : portFor(last, -sign, chain[chain.length - 2]),
  };
 });
 for (const list of ports.values()) {
  const v = list[0].v;
  if (list.length < 2 || v.dummy || ['diamond', 'circle', 'start', 'end'].includes(v.node.shape)) continue;
  list.sort((a, b) => a.other.x - b.other.x);
  const span = Math.min(v.cross * 0.56, (list.length - 1) * 16);
  list.forEach((port, i) => { port.x = v.x - span / 2 + span * i / (list.length - 1); });
 }

 const twins = new Set(links.filter(link => !link.back).map(link => `${link.u}:${link.v}`));
 const result = [];
 for (const { link, chain, start, end, out, into } of routes) {
  // Past a tall rank an arrow runs straight for the whole height of it, so its bends fall between the ranks and
  // never across what stands in them. `spans` tells which points belong to each stop of the way.
  const way = Math.sign(chain[chain.length - 1].y - chain[0].y) || 1, spans = [[0, 0]], points = [[start.x, start.y]];
  for (const v of chain.slice(1, -1)) {
   const half = size[v.rank] > TALL ? size[v.rank] / 2 : 0;
   spans.push([points.length, points.length + (half ? 1 : 0)]);
   if (half) points.push([v.x, v.y - way * half], [v.x, v.y + way * half]);
   else points.push([v.x, v.y]);
  }
  spans.push([points.length, points.length]);
  points.push([end.x, end.y]);
  let bulge = null, corner = false;
  if (link.back && chain.length === 2 && twins.has(`${link.v}:${link.u}`)) {
   const edgeX = v => ['diamond', 'circle', 'start', 'end'].includes(v.node.shape) ? v.x : v.x + v.cross / 2 - 12;
   points[0][0] = edgeX(chain[0]);
   points[1][0] = edgeX(chain[1]);
   // A question sends its way back from its own corner, not from the point the way to it comes in at.
   corner = chain[0].node.shape === 'diamond';
   if (corner) points[0] = [chain[0].x + chain[0].cross / 2, chain[0].y];
   bulge = [Math.max(points[0][0], points[1][0]) + BULGE, (points[0][1] + points[1][1]) / 2];
   if (corner) bulge[1] = (chain[0].y + points[1][1]) / 2;
   points.splice(1, 0, bulge);
   maxX = Math.max(maxX, bulge[0] + (side ? link.labelH || 0 : link.labelW || 0) - 4);
  }
  const tail = points[points.length - 1], before = points[points.length - 2];
  const sign = Math.sign(tail[1] - before[1]) || 1;
  if (link.head !== 'none') { if (into) tail[0] += into * ARROW.length; else tail[1] -= sign * ARROW.length; }
  const head0 = points[0], startSign = Math.sign(points[1][1] - head0[1]) || 1;
  if (link.both && link.head !== 'none' && !corner) { if (out) head0[0] += out * ARROW.length; else head0[1] += startSign * ARROW.length; }
  const pts = [];
  for (let i = 0; i < points.length; i++) {
   const [x, y] = map(...points[i]);
   if (!i) { pts.push(x, y); continue; }
   const [px, py] = points[i - 1], [qx, qy] = points[i], mid = (qy - py) / 2;
   // Out of the corner of a question, or out of the side of a block, the way leaves sideways and turns to run
   // beside the blocks; into the side of a block it turns the other way round.
   if ((corner || out) && i === 1) { pts.push(...map(qx, py), ...map(qx, py), x, y); continue; }
   if (into && i === points.length - 1) { pts.push(...map(px, qy), ...map(px, qy), x, y); continue; }
   pts.push(...map(px, py + mid), ...map(qx, qy - mid), x, y);
  }
  const segment = Math.floor((chain.length - 2) / 2), a = points[spans[segment][1]], b = points[spans[segment + 1][0]];
  result.push({
   ...link,
   from: nodes[link.u],
   to: nodes[link.v],
   pts,
   labelAt: bulge ? map(bulge[0] + (side ? link.labelH || 0 : link.labelW || 0) / 2 - 8, bulge[1]) : link.seat ? map(link.seat.x, link.seat.y) : map((a[0] + b[0]) / 2, (a[1] + b[1]) / 2),
   bulged: !!bulge,
  });
 }
 const places = verts.filter(v => !v.dummy).map(v => {
  const [cx, cy] = map(v.x, v.y);
  return { node: v.node, cx, cy, rank: v.rank, order: v.order };
 });
 return {
  places,
  edges: result,
  width: side ? mainEnd : maxX - minX,
  height: side ? maxX - minX : mainEnd,
  hints: new Map(verts.filter(v => !v.dummy).map(v => [v.node.id, v.x])),
 };
}

const EMPTY_LAYOUT = { places: [], edges: [], width: 0, height: 0, hints: new Map() };

const shiftPts = (pts, dx, dy) => pts.map((v, i) => v + (i % 2 ? dy : dx));

function layoutRing(nodes, edges, rows, first) {
 const n = nodes.length;
 if (n < 3 || n > 10 || edges.length !== n || nodes.some(node => node.cluster || node.card || node.shape === 'start' || node.shape === 'end')) return null;
 const next = new Map(), byId = new Map(nodes.map(node => [node.id, node]));
 for (const e of edges) {
  if (e.lift || e.style === 'hidden' || e.from === e.to || next.has(e.from) || !byId.has(e.from) || !byId.has(e.to)) return null;
  next.set(e.from, e);
 }
 const loop = [];
 for (let at = byId.has(first) ? first : nodes[0].id, k = 0; k < n; k++) {
  const e = next.get(at);
  if (!e || loop.some(step => step.node.id === at)) return null;
  loop.push({ node: byId.get(at), edge: e });
  at = e.to;
 }
 if (loop[n - 1].edge.to !== loop[0].node.id) return null;
 // Along the row a block takes its width, across it its height; turned to columns, the other way round.
 const a = node => rows ? node.w : node.h, c = node => rows ? node.h : node.w, k = Math.ceil(n / 2);
 const slotOf = i => i < k ? i : 2 * k - 1 - i, rowOf = i => i < k ? 0 : 1;
 for (const step of loop) {
  const lines = step.edge.label ? wrap(step.edge.label, 140, ...FONT.small) : null;
  step.lines = lines;
  step.lw = lines ? Math.max(...lines.map(line => widthOf(line, FONT.small))) + 14 : 0;
  step.lh = lines ? lines.length * 15 + 6 : 0;
 }
 // An arrow runs along a row between neighbours, and across between the two rows at their ends.
 const runs = i => rowOf(i) === rowOf((i + 1) % n) && (i + 1) % n !== 0;
 const need = (along, base) => Math.max(base, ...loop.map((step, i) => step.lines && runs(i) === along ? (along === rows ? step.lw : step.lh) + 24 : 0));
 const gapA = need(true, rows ? FLOW_GAP.rankSide : FLOW_GAP.rank), gapC = need(false, rows ? FLOW_GAP.rank : FLOW_GAP.rankSide);
 const size = Array.from({ length: k }, (_, s) => Math.max(...loop.filter((_, i) => slotOf(i) === s).map(step => a(step.node))));
 const at = [];
 size.reduce((sum, w, s) => { at[s] = sum + w / 2; return sum + w + gapA; }, 0);
 const c0 = Math.max(...loop.slice(0, k).map(step => c(step.node))), c1 = Math.max(...loop.slice(k).map(step => c(step.node)));
 const cross = [c0 / 2, c0 + gapC + c1 / 2];
 loop.forEach((step, i) => { step.a = at[slotOf(i)]; step.c = cross[rowOf(i)]; });
 const xy = (pa, pc) => rows ? [pa, pc] : [pc, pa];
 const result = loop.map((step, i) => {
  const to = loop[(i + 1) % n], e = step.edge, cut = e.head !== 'none' ? ARROW.length : 0, lead = e.both && cut ? cut : 0;
  let pts, mid;
  if (runs(i)) {
   const s = Math.sign(to.a - step.a), p = [step.a + s * a(step.node) / 2 + s * lead, step.c], q = [to.a - s * a(to.node) / 2 - s * cut, to.c];
   pts = [...xy(...p), ...straight(...xy(...p), ...xy(...q))];
   mid = xy((p[0] + q[0]) / 2, p[1]);
  } else if (slotOf(i) === slotOf((i + 1) % n)) {
   const s = Math.sign(to.c - step.c), p = [step.a, step.c + s * c(step.node) / 2 + s * lead], q = [to.a, to.c - s * c(to.node) / 2 - s * cut];
   pts = [...xy(...p), ...straight(...xy(...p), ...xy(...q))];
   mid = xy(p[0], (p[1] + q[1]) / 2);
  } else {
   // An odd cycle closes round a corner: out of the side of the last block, and up into the first.
   const p = [step.a - a(step.node) / 2 - lead, step.c], q = [to.a, to.c + c(to.node) / 2 + cut], r = Math.min(14, (p[0] - q[0]) / 2, (p[1] - q[1]) / 2);
   const corner = xy(q[0], p[1]), before = xy(q[0] + r, p[1]), after = xy(q[0], p[1] - r);
   pts = [...xy(...p), ...straight(...xy(...p), ...before), ...corner, ...corner, ...after, ...straight(...after, ...xy(...q))];
   mid = xy(q[0], (p[1] - r + q[1]) / 2);
  }
  return { ...e, from: step.node, to: to.node, pts, labelAt: mid, labelLines: step.lines, labelW: step.lw, labelH: step.lh, bulged: false };
 });
 const along = at[k - 1] + size[k - 1] / 2, across = c0 + gapC + c1;
 // A caption on an arrow at the edge of the cycle may reach past the blocks: the drawing makes room for it.
 let x0 = 0, y0 = 0, x1 = rows ? along : across, y1 = rows ? across : along;
 for (const e of result) {
  if (!e.labelLines) continue;
  x0 = Math.min(x0, e.labelAt[0] - e.labelW / 2);
  x1 = Math.max(x1, e.labelAt[0] + e.labelW / 2);
  y0 = Math.min(y0, e.labelAt[1] - e.labelH / 2);
  y1 = Math.max(y1, e.labelAt[1] + e.labelH / 2);
 }
 return {
  places: loop.map((step, i) => { const [cx, cy] = xy(step.a, step.c); return { node: step.node, cx: cx - x0, cy: cy - y0, rank: i, order: 0 }; }),
  edges: result.map(e => ({ ...e, pts: shiftPts(e.pts, -x0, -y0), labelAt: [e.labelAt[0] - x0, e.labelAt[1] - y0] })),
  width: x1 - x0,
  height: y1 - y0,
  hints: new Map(loop.map(step => [step.node.id, step.c])),
 };
}

function packLevel(nodes, edges, dir, hints, room, full) {
 const linked = new Set();
 for (const e of edges) if (e.from !== e.to && (e.style !== 'hidden' || e.lift)) { linked.add(e.from); linked.add(e.to); }
 const loose = nodes.filter(n => !linked.has(n.id));
 if (loose.length < 2) return full;
 const core = nodes.filter(n => linked.has(n.id));
 const main = core.length ? layoutFlow({ nodes: core, edges: edges.filter(e => linked.has(e.from) && linked.has(e.to)) }, dir, hints) : EMPTY_LAYOUT;
 const greedy = [];
 for (const n of loose) {
  const row = greedy[greedy.length - 1];
  if (row && row.w + FLOW_GAP.node + n.w <= room) { row.w += FLOW_GAP.node + n.w; row.n++; }
  else greedy.push({ w: n.w, n: 1 });
 }
 const per = Math.ceil(loose.length / greedy.length), rows = [];
 for (const n of loose) {
  const row = rows[rows.length - 1];
  if (row && row.nodes.length < per && row.w + FLOW_GAP.node + n.w <= room) { row.nodes.push(n); row.w += FLOW_GAP.node + n.w; row.h = Math.max(row.h, n.h); }
  else rows.push({ nodes: [n], w: n.w, h: n.h });
 }
 const width = Math.max(main.width, ...rows.map(row => row.w));
 const dx = (width - main.width) / 2, depth = Math.max(-1, ...main.places.map(p => p.rank)) + 1;
 const places = main.places.map(p => ({ ...p, cx: p.cx + dx }));
 let y = main.height ? main.height + FLOW_GAP.rank : 0;
 rows.forEach((row, r) => {
  let x = (width - row.w) / 2;
  row.nodes.forEach((node, i) => {
   places.push({ node, cx: x + node.w / 2, cy: y + row.h / 2, rank: depth + r, order: i });
   x += node.w + FLOW_GAP.node;
  });
  y += row.h + (r < rows.length - 1 ? FLOW_GAP.node : 0);
 });
 return {
  places,
  edges: main.edges.map(e => ({ ...e, pts: shiftPts(e.pts, dx, 0), labelAt: [e.labelAt[0] + dx, e.labelAt[1]] })),
  width,
  height: y,
  hints: new Map([...main.hints, ...places.map(p => [p.node.id, p.cx])]),
 };
}

function sCurve(a, b, side) {
 if (side) { const m = (a[0] + b[0]) / 2; return [m, a[1], m, b[1], b[0], b[1]]; }
 const m = (a[1] + b[1]) / 2;
 return [a[0], m, b[0], m, b[0], b[1]];
}

function layoutGraph(graph, dir, hints, room, pack = false, inner = '') {
 const lying = way => way === 'LR' || way === 'RL';
 // A scheme that is one cycle reads round in the direction it was written; rows too wide for the room give way to
 // columns.
 const wheel = (nodes, edges, way) => {
  const rows = layoutRing(nodes, edges, lying(way));
  return rows && lying(way) && rows.width > room ? layoutRing(nodes, edges, false) : rows;
 };
 if (!graph.groups?.length) {
  const round = wheel(graph.nodes, graph.edges, dir);
  if (round) return round;
  const layout = graph.nodes.length ? layoutFlow(graph, dir, hints) : EMPTY_LAYOUT;
  return pack && layout.width > room ? packLevel(graph.nodes, graph.edges, dir, hints, room, layout) : layout;
 }
 const groups = new Map(graph.groups.map(g => [g.id, { ...g, nodes: [], kids: [], edges: [] }]));
 const root = { id: '', nodes: [], kids: [], edges: [] };
 const levelOf = id => groups.get(id) || root;
 for (const g of groups.values()) levelOf(g.parent).kids.push(g);
 const byId = new Map(graph.nodes.map(n => [n.id, n]));
 for (const n of graph.nodes) levelOf(n.group).nodes.push(n);
 const up = id => (groups.has(id) ? groups.get(id).parent : byId.get(id)?.group) || '';
 const path = id => { const out = [id]; for (let c = up(id), k = 0; k < 64; c = up(c), k++) { out.push(c); if (!c) break; } return out; };
 const lifted = [];
 graph.edges.forEach(e => {
  if (e.from === e.to) return;
  const pu = path(e.from), pv = path(e.to), lca = pu.slice(1).find(c => pv.slice(1).includes(c)) ?? '';
  const ru = pu[pu.indexOf(lca, 1) - 1], rv = pv[pv.indexOf(lca, 1) - 1];
  if (!ru || !rv || ru === rv) return;
  const level = levelOf(lca);
  if (ru === e.from && rv === e.to) { level.edges.push(e); return; }
  lifted.push({ edge: e, level, ru, rv });
  if (!level.edges.some(x => x.lift && x.from === ru && x.to === rv)) level.edges.push({ from: ru, to: rv, label: e.label, style: 'hidden', head: 'none', lift: true });
 });
 for (const level of [root, ...groups.values()]) {
  level.edges = level.edges.filter(x => !x.lift || !level.edges.some(y => !y.lift && y.from === x.from && y.to === x.to));
 }
 // The blocks an arrow comes into from another group, in the order written.
 const entered = lifted.map(({ edge }) => edge.to);

 const lay = (level, levelDir, budget) => {
  for (const kid of level.kids) {
   // `inner` is the way the groups of the scheme run inside when the scheme itself is laid another way.
   kid.layout = lay(kid, kid.dir || (level === root && inner) || levelDir, Math.max(CLUSTER.min, budget - CLUSTER.padX * 2));
   const titleW = kid.title ? capsWidth(kid.title.toUpperCase()) + CLUSTER.padX * 2 : 0;
   kid.w = Math.ceil(Math.max(CLUSTER.min, kid.layout.width + CLUSTER.padX * 2, Math.min(titleW, budget)));
   kid.h = Math.ceil(CLUSTER.head + (kid.layout.height ? kid.layout.height + CLUSTER.padBottom : CLUSTER.empty));
   kid.node = { id: kid.id, label: kid.title, shape: 'cluster', lines: [], w: kid.w, h: kid.h, cluster: kid, seq: kid.seq };
  }
  const members = [...level.nodes, ...level.kids.map(k => k.node)].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  level.used = levelDir;
  if (!members.length) return EMPTY_LAYOUT;
  // A group that is one cycle stands across the way the scheme runs, so the arrow that comes into it meets its
  // first block and the arrow out of it leaves from the far side.
  const round = level === root ? wheel(members, level.edges, levelDir) : layoutRing(members, level.edges, !lying(levelDir), entered.find(id => members.some(node => node.id === id)));
  if (round) return round;
  const sub = { nodes: members, edges: level.edges };
  let layout = layoutFlow(sub, levelDir, hints);
  if ((level === root && !pack) || layout.width <= budget) return layout;
  layout = packLevel(members, level.edges, levelDir, hints, budget, layout);
  if (level !== root && layout.width > budget && (levelDir === 'LR' || levelDir === 'RL')) {
   const down = packLevel(members, level.edges, 'TD', hints, budget, layoutFlow(sub, 'TD', hints));
   if (down.width < layout.width) { layout = down; level.used = 'TD'; }
  }
  return layout;
 };
 const top = lay(root, dir, room);
 // Groups set side by side stand on one line at the top, like the columns of a table, unless an arrow drawn to a
 // group as a whole would be left behind by the move.
 if (inner && lying(dir)) {
  const held = id => top.edges.some(e => !e.lift && e.style !== 'hidden' && (e.from.id === id || e.to.id === id));
  const kids = top.places.filter(p => p.node.cluster);
  if (kids.length > 1 && !kids.some(p => held(p.node.id))) {
   const head = Math.min(...kids.map(p => p.cy - p.node.h / 2));
   for (const p of kids) p.cy = head + p.node.h / 2;
  }
 }

 const places = [], edges = [], clusters = [], boxes = new Map(), routes = new Map(), merged = new Map(), across = dir === 'LR' || dir === 'RL';
 const put = (level, ox, oy, depth) => {
  for (const [k, v] of level.layout.hints) merged.set(k, v);
  for (const p of level.layout.places) {
   const cx = ox + p.cx, cy = oy + p.cy, n = p.node;
   boxes.set(n.id, { x: cx - n.w / 2, y: cy - n.h / 2, w: n.w, h: n.h });
   if (!n.cluster) { places.push({ node: n, cx, cy, rank: (across ? cx : cy) / 110, order: (across ? cy : cx) / 400 }); continue; }
   const k = n.cluster, x = cx - k.w / 2, y = cy - k.h / 2;
   clusters.push({ id: k.id, title: caps(k.title, k.w - CLUSTER.padX * 2), x, y, w: k.w, h: k.h, depth, rank: (across ? x : y) / 110 });
   put(k, x + (k.w - k.layout.width) / 2, y + CLUSTER.head, depth + 1);
  }
  for (const e of level.layout.edges) {
   const moved = { ...e, pts: shiftPts(e.pts, ox, oy), labelAt: [e.labelAt[0] + ox, e.labelAt[1] + oy] }, key = `${e.from.id}>${e.to.id}`;
   if (!routes.has(key) || e.lift) routes.set(key, moved);
   if (!e.lift) edges.push(moved);
  }
 };
 root.layout = top;
 put(root, 0, 0, 0);

 for (const { edge, level, ru, rv } of lifted) {
  const a = boxes.get(edge.from), b = boxes.get(edge.to), A = boxes.get(ru), B = boxes.get(rv);
  if (!a || !b || !A || !B) continue;
  const side = level.used === 'LR' || level.used === 'RL', M = side ? 0 : 1;
  const lo = box => side ? [box.x, box.x + box.w] : [box.y, box.y + box.h];
  const mid = box => side ? box.y + box.h / 2 : box.x + box.w / 2;
  const s = (lo(B)[0] + lo(B)[1]) >= (lo(A)[0] + lo(A)[1]) ? 1 : -1;
  const at = (box, sign) => lo(box)[sign > 0 ? 1 : 0];
  const point = (cross, main) => side ? [main, cross] : [cross, main];
  const route = routes.get(`${ru}>${rv}`);
  const inner = [];
  // The bends of the way between the two groups are kept, but not the bow a pair of opposite arrows is given:
  // these arrows start from their own blocks and seldom share a path.
  if (route && !route.bulged) for (let i = 6; i < route.pts.length - 2; i += 6) inner.push([route.pts[i], route.pts[i + 1]]);
  // Between a block and the edge of its group an arrow runs straight, unless other blocks stand in the way: then it
  // swings into the nearest free lane, or along the edge of the group, so it is never read as coming from them.
  const across = box => side ? [box.y, box.y + box.h] : [box.x, box.x + box.w];
  const within = (box, outer) => box !== outer && box.x >= outer.x && box.y >= outer.y && box.x + box.w <= outer.x + outer.w && box.y + box.h <= outer.y + outer.h;
  const lane = (own, group, dir) => {
   const from = at(own, dir), to = at(group, dir), want = mid(own);
   const ahead = [...boxes.values()].filter(box => box !== own && within(box, group) && !within(own, box) && (dir > 0 ? lo(box)[0] >= from - 1 && lo(box)[0] < to : lo(box)[1] <= from + 1 && lo(box)[1] > to));
   const free = cross => !ahead.some(box => cross > across(box)[0] - 6 && cross < across(box)[1] + 6);
   if (free(want)) return null;
   const [g0, g1] = across(group);
   // A lane across the band where the group's name stands is taken only when there is no other.
   const head = side ? group.y + CLUSTER.head + 10 : -Infinity;
   const lanes = [...ahead.flatMap(box => [across(box)[0] - 10, across(box)[1] + 10]), g0 + 7, g1 - 7].filter(cross => cross >= g0 + 6 && cross <= g1 - 6 && free(cross));
   const options = lanes.some(cross => cross > head) ? lanes.filter(cross => cross > head) : lanes;
   if (!options.length) return null;
   const near = dir > 0 ? Math.min(...ahead.map(box => lo(box)[0])) : Math.max(...ahead.map(box => lo(box)[1]));
   return { cross: options.reduce((best, cross) => Math.abs(cross - want) < Math.abs(best - want) ? cross : best), turn: near - dir * 8 };
  };
  const out = a !== A ? lane(a, A, s) : null, into = b !== B ? lane(b, B, -s) : null;
  // An arrow that comes down into a group through the line of its name would cross the name: it stops at the
  // edge of the group instead, and reads as coming into the group, whose first block stands right under it.
  const name = !side && s > 0 && b !== B && !into ? groups.get(rv)?.title : '';
  const stop = !!name && Math.abs(mid(b) - (B.x + CLUSTER.padX + capsWidth(caps(name, B.w - CLUSTER.padX * 2)) / 2)) < capsWidth(caps(name, B.w - CLUSTER.padX * 2)) / 2 + 6;
  // The way as points; `flat` marks one that is reached in a straight line rather than a bend.
  const way = [{ p: point(mid(a), at(a, s)) }];
  if (out) way.push({ p: point(out.cross, out.turn) }, { p: point(out.cross, at(A, s)), flat: true });
  else if (a !== A) way.push({ p: point(mid(a), at(A, s)), flat: true });
  for (const p of inner) way.push({ p });
  if (into) way.push({ p: point(into.cross, at(B, -s)) }, { p: point(into.cross, into.turn), flat: true });
  else if (b !== B && !stop) way.push({ p: point(mid(b), at(B, -s)) });
  const end = stop ? point(mid(b), at(B, -s)) : point(mid(b), at(b, -s));
  if (edge.head !== 'none') end[M] -= s * ARROW.length;
  if (edge.both && edge.head !== 'none') way[0].p[M] += s * ARROW.length;
  way.push({ p: end, flat: b !== B && !into && !stop });
  const pts = [...way[0].p];
  let label = null, longest = -1;
  for (let i = 1; i < way.length; i++) {
   const p = way[i - 1].p, q = way[i].p, flat = !!way[i].flat;
   pts.push(...(flat ? straight(p[0], p[1], q[0], q[1]) : sCurve(p, q, side)));
   const span = Math.hypot(q[0] - p[0], q[1] - p[1]) - (flat ? 1e4 : 0);
   if (span > longest) { longest = span; label = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; }
  }
  const lines = edge.label ? wrap(edge.label, 140, ...FONT.small) : null;
  edges.push({
   ...edge, from: { id: edge.from }, to: { id: edge.to }, pts, labelAt: label,
   labelLines: lines, labelW: lines ? Math.max(...lines.map(line => widthOf(line, FONT.small))) + 14 : 0, labelH: lines ? lines.length * 15 + 6 : 0,
  });
 }
 return { places, edges, clusters, width: top.width, height: top.height, hints: merged };
}

function flowScene(graph, tones, { width, hints, sideways }, dialect) {
 if (!graph) return null;
 for (const node of graph.nodes) sizeNode(node);
 const side = graph.dir === 'LR' || graph.dir === 'RL', alt = side ? 'TD' : 'LR';
 let turned = !!sideways && sideways === graph.dir;
 const room = width - PAD * 2;
 let layout = layoutGraph(graph, turned ? alt : graph.dir, hints, room);
 // A scheme stood on end lies down again the way it was written once the room takes it whole, at full size: a
 // window made wider, or a saved chat that was first measured narrow. Between that and the width that stood it up
 // it stays as it is, so it does not flip at every small change.
 if (turned) {
  const lying = layoutGraph(graph, graph.dir, hints, room);
  if (lying.width <= room) { layout = lying; turned = false; }
 }
 if (turned && layout.width > room) {
  const packed = layoutGraph(graph, alt, hints, room, true), back = layoutGraph(graph, graph.dir, hints, room, true);
  if (packed.width < layout.width) layout = packed;
  if (Math.min(1, room / back.width) > Math.min(1, room / layout.width) + TURN.gain) { layout = back; turned = false; }
 }
 if (side && !turned && layout.width * SIDE_FIT > room) {
  const down = layoutGraph(graph, 'TD', hints, room);
  if (Math.min(1, room / down.width) > room / layout.width + 0.05) { layout = down; turned = true; }
 }
 // Groups that stand in one tall narrow tower are set side by side, each still running down inside: the drawing
 // takes the width it has instead of a long scroll, and the arrows between the groups keep clear of their names.
 let beside = false;
 if (!side && !turned && (graph.groups || []).filter(group => !group.parent).length > 1 && (sideways === 'beside' || (layout.height > BESIDE.tall && layout.height > layout.width * BESIDE.ratio))) {
  const columns = layoutGraph(graph, 'LR', hints, room, false, 'TD');
  if (columns.width * SIDE_FIT <= room && (sideways === 'beside' || columns.height < layout.height * BESIDE.gain)) { layout = columns; beside = true; }
 }
 if (!beside && layout.width > room) {
  const packed = layoutGraph(graph, turned ? alt : graph.dir, hints, room, true);
  if (packed.width < layout.width) layout = packed;
 }
 if (!side && !turned && !beside && layout.width * TURN.fit > room) {
  const across = layoutGraph(graph, alt, hints, room, true);
  if (Math.min(1, room / across.width) > room / layout.width + TURN.gain) { layout = across; turned = true; }
 }
 const accent = tones[0], items = [], rank = new Map(), labels = new Map();
 // A scheme may carry a title, given in the block Mermaid opens a diagram with: it stands over the drawing.
 let dy = 0, corner = null, titleW = 0;
 if (graph.title) {
  const title = titleOf(graph.title, Math.max(240, room - 80));
  items.push(title.item);
  titleW = title.width;
  dy = CHART.head + 6;
  corner = { x: title.width + 16, h: 28 };
 }
 for (const c of layout.clusters || []) {
  rank.set(c.id, c.rank);
  items.push({
   key: `g:${c.id}`, type: 'cluster', order: c.rank - 0.3 + c.depth * 0.1,
   props: { x: c.x, y: c.y + dy, w: c.w, h: c.h },
   fixed: { title: c.title, depth: c.depth },
  });
 }
 const into = new Set(), out = new Set();
 for (const e of graph.edges) {
  if (e.from === e.to) continue;
  out.add(e.from);
  into.add(e.to);
 }
 const real = layout.places.filter(p => p.node.shape !== 'start' && p.node.shape !== 'end');
 const keys = new Set();
 if (dialect === 'flow' && real.length > 3) {
  const sources = real.filter(p => !into.has(p.node.id)), sinks = real.filter(p => !out.has(p.node.id) && into.has(p.node.id));
  if (sources.length <= 2) sources.forEach(p => keys.add(p.node.id));
  if (sinks.length <= 2) sinks.forEach(p => keys.add(p.node.id));
 }
 for (const place of layout.places) {
  const node = place.node, pseudo = node.shape === 'start' || node.shape === 'end';
  rank.set(node.id, place.rank);
  labels.set(node.id, node.text ?? node.label);
  items.push({
   key: `n:${node.id}`, type: 'node', order: place.rank + place.order * 0.25,
   props: { x: place.cx, y: place.cy + dy, w: node.w, h: node.h },
   fixed: { shape: node.shape, lines: node.lines, head: node.head || 0, tone: accent, id: node.id, key: pseudo || keys.has(node.id), card: node.card || null, cardKey: node.card?.key || '' },
  });
 }
 const seen = new Map();
 for (const edge of layout.edges) {
  if (edge.style === 'hidden') continue;
  const base = `${edge.from.id}>${edge.to.id}`, n = seen.get(base) || 0;
  seen.set(base, n + 1);
  const key = `e:${base}:${n}`, order = rank.get(edge.from.id) + 0.55;
  items.push({
   key, type: 'edge', order,
   props: { pts: dy ? shiftPts(edge.pts, 0, dy) : edge.pts },
   fixed: { style: edge.style, head: edge.head, both: edge.both, ends: edge.ends || null, tone: accent, a: edge.from.id, b: edge.to.id },
  });
  if (edge.label) {
   items.push({
    key: `l:${key}`, type: 'label', order: order + 0.3,
    props: { x: edge.labelAt[0], y: edge.labelAt[1] + dy },
    fixed: { lines: edge.labelLines, pill: true, w: edge.labelW, h: edge.labelH, lineHeight: 15, cls: 'dg-edge-label', pop: true },
   });
  }
 }
 return { kind: 'flow', dialect, width: Math.max(layout.width, titleW), height: layout.height + dy, items, hints: layout.hints, sideways: beside ? 'beside' : turned ? graph.dir : false, labels, edges: true, corner };
}

function shapePath(shape, w, h) {
 const x = -w / 2, y = -h / 2;
 switch (shape) {
  case 'diamond': return `M0,${f(y)} L${f(-x)},0 L0,${f(-y)} L${f(x)},0 Z`;
  case 'hexagon': { const e = h * 0.3; return `M${f(x + e)},${f(y)} H${f(-x - e)} L${f(-x)},0 L${f(-x - e)},${f(-y)} H${f(x + e)} L${f(x)},0 Z`; }
  case 'lean': return `M${f(x + 12)},${f(y)} H${f(-x)} L${f(-x - 12)},${f(-y)} H${f(x)} Z`;
  case 'flag': return `M${f(x)},${f(y)} H${f(-x)} V${f(-y)} H${f(x)} L${f(x + 10)},0 Z`;
  case 'cylinder': return `M${f(x)},${f(y + 6)} A${f(w / 2)},6 0 0 1 ${f(-x)},${f(y + 6)} V${f(-y - 6)} A${f(w / 2)},6 0 0 1 ${f(x)},${f(-y - 6)} Z`;
 }
 return '';
}

export { flowScene, headPath, endsOf, shapePath };
