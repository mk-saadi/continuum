import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createChartScene, pathOf } from '../../lib/charts/chartScene.mjs';
import { barPath, setLayoutFont } from '../../lib/charts/vendor/openGhostLayouts.mjs';
import ChartTooltip from './ChartTooltip';
import FlowPrimitive from './FlowPrimitives';
import { radarAxisAt } from '../../lib/charts/chartInteraction.mjs';
import '../interactiveChart.css';

const EMPTY_HIDDEN = new Set();
const noop = () => {};
const layers = { back: 0, edges: 1, nodes: 2, labels: 3, front: 4 };
const pointsOf = vs => vs.reduce((s, v, i) => `${s}${i % 2 ? ',' : ' '}${v}`, '').trim();
function Primitive({ item, color, hot, gradient, pie, hidden, toggleSlice, activeNode, onActivate }) {
  const p = item.props, f = item.fixed || {}, cls = `${f.cls || ''}${hot ? ' is-hot' : ''}`;
  if (item.type === 'node' || item.type === 'cluster' || (item.type === 'edge' && f.a !== undefined)) return <FlowPrimitive item={item} activeNode={activeNode} onActivate={onActivate}/>;
  const common = { 'data-chart-key': item.key, className: cls, style: { '--series-color': f.color || color } };
  if (item.type === 'label') {
    let lines = f.lines || [];
    if (pie?.index != null && item.key === 'c:v') lines = [pie.value(pie.index)];
    if (pie?.index != null && item.key === 'c:l') lines = [pie.label(pie.index)];
    const text = <text x={p.x} y={p.y} textAnchor={f.anchor || 'middle'} dominantBaseline={f.baseline === 'below' ? 'hanging' : f.baseline === 'above' ? 'auto' : 'central'}>
      {lines.map((line, i) => <tspan key={i} x={p.x} dy={i ? f.lineHeight || 16 : 0}>{line}</tspan>)}
    </text>;
    return <g {...common}>{f.pill && <rect className={f.cls === 'dg-edge-label' ? 'flow-label-bg' : 'chart-price-tag'} x={p.x - f.w / 2} y={p.y - f.h / 2} width={f.w} height={f.h} rx={3} />}{text}</g>;
  }
  if (item.type === 'line') return <line {...common} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} />;
  if (item.type === 'bar') return <path {...common} className={`chart-bar ${cls}`} d={barPath(p.x, p.top, p.w, p.base, f.r ?? 3)} />;
  if (item.type === 'edge') return <path {...common} className={`chart-line ${cls}`} d={pathOf(p.pts)} />;
  if (item.type === 'area') return <path {...common} className="chart-area" fill={`url(#${gradient})`} d={`${pathOf(p.pts)} L${p.pts.at(-2)},${p.base} L${p.pts[0]},${p.base} Z`} />;
  if (item.type === 'dot') return <circle {...common} className={`chart-dot ${cls}`} cx={p.x} cy={p.y} r={hot ? Math.max(3.5, p.r) : p.r} />;
  if (item.type === 'poly') return <polygon {...common} points={pointsOf(p.vs)} />;
  if (item.type === 'rect') return <rect {...common} x={p.x} y={p.y} width={p.w} height={p.h} rx={f.rx || 0} />;
  if (item.type === 'hit') return <rect {...common} fill="transparent" x={p.x} y={p.y} width={p.w} height={p.h} />;
  if (item.type === 'span') {
    if (f.milestone) return <path {...common} d={`M${p.x},${p.y-p.h/2}l${p.h/2},${p.h/2}l${-p.h/2},${p.h/2}l${-p.h/2},${-p.h/2}Z`} />;
    return <rect {...common} x={p.x} y={p.y-p.h/2} width={p.w} height={p.h} rx={p.h/2} />;
  }
  if (item.type === 'column') return <rect {...common} x={p.x} y={Math.min(p.top,p.base)} width={p.w} height={Math.abs(p.base-p.top)} />;
  if (item.type === 'candle') return <g {...common} className={`chart-candle ${cls}`}>
    <line x1={p.x} x2={p.x} y1={p.h} y2={p.l} />
    <rect x={p.x-p.w/2} y={Math.min(p.o,p.c)} width={p.w} height={Math.max(1,Math.abs(p.o-p.c))} rx={1} />
  </g>;
  if (item.type === 'ribbon') {
    const [x0,a0,a1,x1,b0,b1] = p.band, mid=(x0+x1)/2;
    return <path {...common} className={`chart-ribbon ${cls}`} d={`M${x0},${a0} C${mid},${a0} ${mid},${b0} ${x1},${b0} L${x1},${b1} C${mid},${b1} ${mid},${a1} ${x0},${a1} Z`} />;
  }
  if (item.type === 'arc') return <circle {...common} className={`chart-arc ${cls}`} cx={f.cx} cy={f.cy} r={f.r} pathLength={100} strokeWidth={f.width} strokeDasharray={`${Math.max(0,p.sweep-f.gap)} 100`} strokeDashoffset={-p.start} transform={`rotate(-90 ${f.cx} ${f.cy})`} />;
  if (item.type === 'legend') return <g {...common} className={`chart-pie-row ${hot ? 'is-hot' : ''} ${hidden ? 'is-hidden' : ''}`} transform={`translate(${p.x} ${p.y})`} role="button" tabIndex={0} aria-pressed={!hidden} aria-label={`${hidden ? 'Show' : 'Hide'} ${f.label}`} onClick={() => toggleSlice(String(f.index))} onKeyDown={e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleSlice(String(f.index)); }
  }}>
    <rect className="chart-pie-row-bg" x={-6} y={-12} width={f.w+12} height={24} rx={3} />
    <rect className="chart-pie-swatch" x={0} y={-4} width={8} height={8} rx={2} />
    <text x={18} dominantBaseline="central">{f.label}</text>
    <text className="chart-pie-value" x={f.valueX} textAnchor="end" dominantBaseline="central">{f.value}</text>
    {f.share && <text className="dg-tick" x={f.w} textAnchor="end" dominantBaseline="central">{f.share}</text>}
  </g>;
  if (item.type === 'chip') return <g {...common} transform={`translate(${p.x} ${p.y})`}><circle r={3} fill={color}/><text x={14} dominantBaseline="central">{f.text}</text></g>;
  return null;
}

export default function NativeChart({ chart, hidden = EMPTY_HIDDEN, toggleSlice = noop, height, compact = false, onInspect, tooltipContent }) {
  const host = useRef(null), svg = useRef(null), [width, setWidth] = useState(640), [hot, setHot] = useState(null);
  const id = `chart-${useId().replace(/:/g, '')}`;
  const pad = compact ? 0 : 8;
  const flowLayout = useRef(null);
  useLayoutEffect(() => {
    const element = host.current;
    setLayoutFont(getComputedStyle(element).fontFamily);
    const measure = () => setWidth(Math.max(compact ? 40 : 240, Math.round(element.clientWidth || 640)));
    measure();
    const observer = new ResizeObserver(measure); observer.observe(element);
    return () => observer.disconnect();
  }, [compact]);
  const scene = useMemo(() => {
    try { const previous=flowLayout.current?.chart===chart?flowLayout.current:null; return createChartScene(chart, { width, height, hidden, compact, hints:previous?.hints, sideways:previous?.sideways }); }
    catch (error) { console.warn('Chart layout failed:', error); return { width, height: height || 180, items: [], error: 'Unable to lay out this chart.' }; }
  }, [chart, width, height, hidden, compact]);
  useLayoutEffect(() => { flowLayout.current=scene.kind==='flow'?{chart,hints:scene.hints,sideways:scene.sideways}:null; }, [scene,chart]);
  const activateNode = node => setHot(previous => previous?.node===node ? previous : node ? {node} : null);
  // Resizing must not discard a keyboard inspection made during layout.
  useEffect(() => { setHot(null); }, [chart, hidden]);
  useEffect(() => { onInspect?.(hot?.tip?.rowIndex ?? null); }, [hot?.tip?.rowIndex, onInspect]);
  const inspecting = hot !== null;
  useEffect(() => {
    if (!inspecting || scene.kind === 'flow') return;
    const dismiss = () => setHot(null);
    window.addEventListener('scroll', dismiss, true);
    return () => window.removeEventListener('scroll', dismiss, true);
  }, [inspecting, scene.kind]);
  const clientPoint = (x, y) => {
    const matrix = svg.current?.getScreenCTM();
    return matrix ? new DOMPoint(x, y).matrixTransform(matrix) : { x: 0, y: 0 };
  };
  const tooltipBounds = () => {
    const rect = host.current.getBoundingClientRect();
    const pane = host.current.closest('.chat-transcript-scroll')?.getBoundingClientRect();
    return {
      left: Math.max(8, rect.left, pane?.left ?? 0),
      right: Math.min(innerWidth - 8, rect.right, pane?.right ?? innerWidth),
      top: Math.max(8, rect.top, pane?.top ?? 0),
      bottom: Math.min(innerHeight - 8, rect.bottom, pane?.bottom ?? innerHeight),
    };
  };
  const color = tone => {
    const i = Number(tone?.slice(1)) - 1;
    return chart.type === 'pie' ? `var(--chart-series-${(i >= 0 ? i : 0) + 1})` : chart.series[i >= 0 ? i : 0]?.color || 'var(--chart-series-1)';
  };
  const selectIndex = (index, client = null) => {
    const p = scene.probe, i = Math.max(0, Math.min(p.xs.length - 1, index));
    setHot({ index: i, keys: p.keys(i), tip: p.tip(i), x: p.xs[i], y: p.y0, client });
  };
  const pointer = event => {
    if (scene.kind === 'flow') { activateNode(event.target.closest?.('[data-flow-node]')?.dataset.flowNode); return; }
    const matrix = svg.current.getScreenCTM();
    if (!matrix) return;
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const client = { x: event.clientX, y: event.clientY };
    const p = scene.probe;
    if (p && x >= p.x0-8 && x <= p.x1+8 && y >= p.y0-12 && y <= p.y1+12) {
      let index = 0, distance = Infinity;
      p.xs.forEach((px, i) => { if (Math.abs(px-x) < distance) { distance=Math.abs(px-x); index=i; } });
      selectIndex(index, client); return;
    }
    if (scene.radar) {
      const index = radarAxisAt(scene.radar, x, y);
      setHot(index === null ? null : { index, keys:scene.radar.keys(index), tip:scene.radar.tip(index), x, y, client });
      return;
    }
    let key = event.target.closest?.('[data-chart-key]')?.dataset.chartKey;
    if (scene.near && !scene.tips?.has(key)) {
      let distance=22**2;
      for (const point of scene.near) { const d=(point.x-x)**2+(point.y-y)**2; if(d<distance){distance=d;key=point.key;} }
    }
    if (scene.pie && key && /^(s|r):\d+$/.test(key)) {
      const index = Number(key.split(':')[1]);
      setHot({ index, keys:[`s:${index}`,`r:${index}`], pie:true }); return;
    }
    const tip = scene.tips?.get(key);
    setHot(tip && !tip.silent ? { keys:tip.hot || [key], tip, x, y, client } : null);
  };
  const keyboard = event => {
    if (event.key === 'Escape') { setHot(null); return; }
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    if (scene.kind === 'flow') {
      const nodes=[...svg.current.querySelectorAll('[data-flow-node]')],current=nodes.indexOf(document.activeElement);
      const index=event.key==='Home'?0:event.key==='End'?nodes.length-1:Math.max(0,Math.min(nodes.length-1,current+(event.key==='ArrowLeft'?-1:1)));
      nodes[index]?.focus();return;
    }
    const delta = event.key==='ArrowLeft' ? -1 : 1;
    if (scene.probe) selectIndex(event.key==='Home' ? 0 : event.key==='End' ? scene.probe.xs.length-1 : (hot?.index ?? -1)+delta);
    else if (scene.radar) {
      const radar = scene.radar;
      const index = Math.max(0, Math.min(radar.count - 1, event.key === 'Home' ? 0 : event.key === 'End' ? radar.count - 1 : (hot?.index ?? -1) + delta));
      const [x, y] = radar.point(index);
      setHot({ index, keys:radar.keys(index), tip:radar.tip(index), x, y });
    } else if (scene.tips?.size) {
      const keys=[...scene.tips.keys()], i=Math.max(0,Math.min(keys.length-1,event.key==='Home'?0:event.key==='End'?keys.length-1:(hot?.index??-1)+delta)), key=keys[i];
      setHot({ index:i, keys:[key], tip:scene.tips.get(key), x:scene.width/2, y:20 });
    }
  };
  const ordered = useMemo(() => [...scene.items].sort((a,b) => (layers[a.layer || 'nodes'] - layers[b.layer || 'nodes'])), [scene]);
  return <div ref={host} className={`native-chart ${compact ? 'is-compact' : ''}`} data-chart-engine="native-svg">
    {scene.empty || scene.error ? <p className="chart-empty">{scene.error || 'No visible values'}</p> : <>
      <div className="chart-scroll">
        <svg ref={svg} className="chart-svg" viewBox={`${-pad} ${-pad} ${scene.width+pad*2} ${scene.height+pad*2}`} style={compact ? { height:height || 84 } : scene.kind==='flow' ? {width:Math.max(Math.min(width,scene.width+pad*2),(scene.width+pad*2)*.8),maxWidth:'none',marginInline:'auto'} : { minWidth:chart.type==='gantt'?Math.min(440,scene.width):undefined }} role="group" aria-describedby={hot?.tip && !compact ? `${id}-tooltip` : undefined} aria-label={chart.title || `${chart.type} chart. Use left and right arrow keys to inspect values.`} tabIndex={0} onPointerMove={pointer} onPointerLeave={() => activateNode(scene.kind === 'flow' && svg.current.contains(document.activeElement) ? document.activeElement.dataset.flowNode : null)} onBlur={e => {if(!e.currentTarget.contains(e.relatedTarget))setHot(null);}} onKeyDown={keyboard}>
          <defs>{Array.from({ length:8 },(_,i) => <linearGradient key={i} id={`${id}-s${i+1}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color(`s${i+1}`)} stopOpacity={compact?0.45:0.2}/><stop offset="100%" stopColor={color(`s${i+1}`)} stopOpacity={0.02}/></linearGradient>)}</defs>
          {ordered.map(item => <Primitive key={item.key} item={item} color={color(item.fixed?.tone)} hot={hot?.keys?.includes(item.key)} gradient={`${id}-${item.fixed?.tone || 's1'}`} pie={scene.pie && hot?.pie ? {...scene.pie,index:hot.index}:null} hidden={hidden.has(String(item.fixed?.index))} toggleSlice={toggleSlice} activeNode={hot?.node} onActivate={activateNode} />)}
          {compact && hot?.tip && scene.probe?.ys && <circle className="chart-dot" style={{'--series-color':color('s1')}} cx={hot.x} cy={scene.probe.ys[hot.index]} r={3.5} />}
          {scene.probe && hot?.tip && <line className="chart-crosshair" x1={hot.x} x2={hot.x} y1={scene.probe.y0} y2={scene.probe.y1} />}
        </svg>
      </div>
      {hot?.tip && !compact && <ChartTooltip id={`${id}-tooltip`} anchor={hot.client || clientPoint(hot.x, hot.y)} bounds={tooltipBounds()}>
        {tooltipContent ? tooltipContent(hot.tip.rowIndex) : <><strong>{hot.tip.title}</strong>{hot.tip.rows.map((row,i) => <div className={`chart-tooltip-row ${row.cls || ''}`} key={i}>{row.tone && <i style={{background:color(row.tone)}}/>}<span>{row.name}</span><b>{row.value}</b></div>)}</>}
      </ChartTooltip>}
    </>}
  </div>;
}
