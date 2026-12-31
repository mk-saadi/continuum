import { useViewActive } from "../context/ViewActivity.jsx";
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import './engineDashboard.css';
import { SelectField } from './FormControls';
import { SettingsButton } from './settings/SettingsSection';
import { headerModelName } from '../lib/headerModelName.mjs';
import NativeChart from './charts/NativeChart';

import { engineModelColor as modelColor } from '../lib/engineModelColors.mjs';

const number = value => value == null ? '—' : Math.round(value).toLocaleString();
const memory = mib => !Number.isFinite(mib) ? '—' : mib >= 1024
  ? (mib / 1024).toFixed(2) + ' GiB' : mib > 0 && mib < 0.1 ? '<0.1 MiB' : Number(mib.toFixed(1)) + ' MiB';
const reuse = (cached, total) => Number.isFinite(cached) && total > 0 ? (100 * cached / total).toFixed(1) + '%' : '—';
function point(angle, radius) {
  const radians = angle * Math.PI / 180;
  return [100 + Math.sin(radians) * radius, 100 - Math.cos(radians) * radius];
}
function Speedometer({ label, samples, baseMax }) {
  const value = Math.max(0, ...samples.map(sample => sample.value ?? 0));
  const rimGradientId = `engine-rim-${useId().replace(/:/g, '')}`;
  // Fixed engineering ranges, so the scale never oscillates with small changes.
  const max = value > baseMax ? baseMax * 2 ** Math.ceil(Math.log2(value / baseMax)) : baseMax;
  return <div className="engine-instrument engine-speedometer">
    <h2>{label}</h2>
    <svg viewBox="0 0 200 196" role="img" aria-label={`${label}: ${samples.map(sample => `${sample.name}: ${sample.value == null ? 'awaiting speed' : sample.value.toFixed(1) + ' tokens per second'}`).join('; ') || 'No model loaded'}`}>
      <defs>
        <linearGradient id={rimGradientId} x1="0" y1="0" x2="1" y2="1">
          <stop className="engine-rim-highlight" offset="0%" />
          <stop className="engine-rim-midpoint" offset="48%" />
          <stop className="engine-rim-shade" offset="100%" />
        </linearGradient>
      </defs>
      <circle className="engine-dial-rim" style={{ '--engine-rim-gradient': `url(#${rimGradientId})` }} cx="100" cy="100" r="88" />
      <circle className="engine-dial-face" cx="100" cy="100" r="81" />
      <path className="engine-dial-track" d="M 34.18 138 A 76 76 0 1 1 165.82 138" />
      {Array.from({ length: 41 }, (_, index) => {
        const a = -120 + index * 6;
        const major = index % 10 === 0;
        const [x1, y1] = point(a, major ? 64 : 69);
        const [x2, y2] = point(a, 75);
        const [x, y] = point(a, 53);
        return <g key={index}><line className={major ? 'engine-tick major' : 'engine-tick'} x1={x1} y1={y1} x2={x2} y2={y2} />{major && <text x={x} y={y + 3}>{number(max * index / 40)}</text>}</g>;
      })}
      {samples.filter(sample => sample.value != null).map(sample => <g key={sample.path} className="engine-needle" style={{ fill: sample.color, transform: `rotate(${-120 + Math.min(1, Math.max(0, sample.value / max)) * 240}deg)` }}><path d="M 98 108 L 100 36 L 102 108 Z" /></g>)}
      <circle className="engine-dial-hub" cx="100" cy="100" r="6" />
      <text className="engine-dial-unit" x="100" y="126">TOK / SEC</text>
    </svg>
    <div className="engine-speed-legend">{samples.map(sample => <div key={sample.path}><span><i style={{ background: sample.color }} />{sample.name}</span><strong style={{ color: sample.color }}>{sample.value == null ? '—' : sample.value.toFixed(1)}</strong><p>{sample.value == null ? 'Awaiting speed' : sample.live ? 'Live speed' : 'Last speed'}</p>{sample.note && <p>{sample.note}</p>}</div>)}</div>
  </div>;
}
function Counter({ label, value, detail }) {
  return <div className="engine-counter"><h3>{label}</h3><div className="engine-digital">{value}</div><p>{detail}</p></div>;
}
function uptime(loadedAt, now) {
  if (!loadedAt) return '—';
  const seconds = Math.max(0, Math.floor((now - loadedAt) / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}
function SpeedHistory({ points, color, label, currentSpeed, heading }) {
  const [hovered, setHovered] = useState(null);
  const chart = useMemo(() => ({ type: 'area', title: label, xAxisKey: 'time', rows: points,
    series: [{ key: 'speed', label, color }] }), [points, color, label]);
  const inspect = useCallback(index => setHovered(index === null ? null : points[index]), [points]);
  return <><h3>{heading}</h3><strong style={{ color }}>{hovered ? `${hovered.speed.toFixed(1)} tok/s · ${new Date(hovered.time).toLocaleTimeString()}` : currentSpeed}</strong>
    <div className="engine-speed-history" onMouseLeave={() => setHovered(null)} onBlur={() => setHovered(null)} data-empty={points.length === 0} role="group" aria-label={`${label}: ${points.length} recent timing samples`}>
    {points.length > 0 ? <NativeChart chart={chart} compact height={84} onInspect={inspect} /> : <p>Awaiting timing samples</p>}
  </div></>;
}
export default function EngineDashboard({ engines = [], active = true, onUnload, unloading = false }) {
  const visible = useViewActive();
  active = active && visible;
  const [snapshot, setSnapshot] = useState(null);
  const [modelScope, setModelScope] = useState('');
  const [now, setNow] = useState(Date.now());
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let timer;
    async function poll() {
      try {
        const result = await window.api?.getEngineTelemetry?.();
        if (!disposed) { setSnapshot(result ?? null); setUnavailable(!result); setNow(Date.now()); }
      } catch { if (!disposed) setUnavailable(true); }
      if (!disposed) timer = setTimeout(poll, 1000);
    }
    poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [active]);
  const allLoaded = engines.filter(engine => engine.isLoaded);
  const selectedPath = engines.some(engine => engine.modelPath === modelScope) ? modelScope : '';
  const loaded = allLoaded.filter(engine => !selectedPath || engine.modelPath === selectedPath);
  const readings = (snapshot?.engines ?? []).filter(reading => loaded.some(engine => engine.modelPath === reading.modelPath && engine.pid === reading.pid));
  const sum = key => readings.reduce((total, reading) => total + (reading[key] ?? 0), 0);
  const measured = key => !unavailable && loaded.length && readings.length === loaded.length &&
    readings.every(row => Number.isFinite(row[key])) ? sum(key) : null;
  const cached = measured('cachedTokens'), prompts = measured('cachePromptTokens');
  const samples = phase => loaded.map(engine => {
    const reading = readings.find(item => item.modelPath === engine.modelPath);
    const suffix = phase === 'input' ? 'Input' : 'Output';
    return { note: phase === 'input' && engine.engine === 'basalt' ? 'Basalt prefill: completed requests only; live prefill is not shown.' : null, path: engine.modelPath, name: headerModelName(engine.modelName || engine.modelPath), color: modelColor(engines.indexOf(engine)), live: reading?.[`${phase}Live`], value: unavailable ? null : reading?.[`${reading?.[`${phase}Live`] ? 'live' : 'last'}${suffix}Speed`] ?? null };
  });
  const devices = snapshot?.gpu?.available && !unavailable ? snapshot.gpu.devices.filter(device => Number.isFinite(device.usedMiB)) : [];
  return <section className="engine-dashboard material-panel sk-surface-panel" aria-label="Live engine performance">
    <div className="engine-dashboard-heading"><span>Performance instruments</span>
      {engines.length > 0 && <SelectField className="engine-model-scope" label="Performance view" value={selectedPath} onChange={event => setModelScope(event.target.value)}>
        <option value="">All models ({engines.length})</option>{engines.map(engine => <option key={engine.modelPath} value={engine.modelPath}>{headerModelName(engine.modelName || engine.modelPath)}</option>)}
      </SelectField>}<span className="engine-dashboard-session">{unavailable ? 'Telemetry unavailable' : loaded.length ? 'Live · since model loaded' : 'No model loaded'}</span></div>
    <div className="engine-dashboard-instruments">
      <Speedometer label="Input · prefill" samples={samples('input')} baseMax={2000} />
      <Speedometer label="Output · generation" samples={samples('output')} baseMax={100} />
      <div className="engine-instrument engine-runtime">
        <div className="engine-uptimes"><Counter label={loaded.length > 1 ? 'Longest model uptime' : 'Model uptime'} value={unavailable ? '—' : uptime(readings.map(reading => reading.loadedAt).filter(Boolean).sort((a, b) => a - b)[0], now)} detail="Hours : minutes : seconds" /></div>
        <div className="engine-memory"><h3>GPU memory usage</h3>{devices.length ? devices.map(device => {
          // Match the system monitor's GB display convention (reported MiB / 1000).
          const used = device.usedMiB;
          const fraction = device.totalMiB > 0 ? Math.min(1, used / device.totalMiB) : 0;
          return <div key={device.index} className="engine-memory-device"><div className="engine-memory-reading"><strong>{(used / 1000).toFixed(2)} <small>/ {(device.totalMiB / 1000).toFixed(2)} GB</small></strong><span>{Math.round(fraction * 100)}%</span></div><div className="engine-memory-segments" role="meter" aria-label={`${device.name} memory usage`} aria-valuenow={used} aria-valuemin={0} aria-valuemax={device.totalMiB}>{Array.from({ length: 24 }, (_, index) => <i key={index} data-lit={index < Math.ceil(fraction * 24)} />)}</div><p>System GPU {device.index} · {device.name} · device total</p></div>;
        }) : <p className="engine-memory-unavailable">GPU reading unavailable</p>}</div>
      <div className="engine-counters">
        <Counter label="Input tokens processed" value={unavailable || !readings.length ? '—' : number(sum('inputTokens'))} detail="Evaluated tokens · excludes cache reuse" />
        <Counter label="Output tokens generated" value={unavailable || !readings.length ? '—' : number(sum('outputTokens'))} detail="All engine requests · includes warmup" />
        <Counter label="Cache reuse" value={reuse(cached, prompts)} detail={prompts > 0 && cached != null
          ? number(cached) + ' of ' + number(prompts) + ' input tokens' : 'Awaiting cache counters'} />
        <Counter label="Active requests" value={unavailable || !readings.length ? '—' : number(sum('activeRequests'))} detail="Across selected model processes" />
      </div>
        <div className="engine-residency">
          <div><h3>Engine RAM</h3><strong>{memory(measured('processRamMiB'))}</strong></div>
          <div><h3>Host model buffers</h3><strong>{memory(measured('hostBufferMiB'))}</strong></div>
          <div><h3>Mapped model in RAM</h3><strong>{memory(measured('mappedRamMiB'))}</strong></div>
          <div><h3>SSD / disk · nonresident</h3><strong>{memory(measured('nonresidentMiB'))}</strong></div>
          <p>Engine RAM includes runtime overhead. Nonresident file pages may still be in the OS cache.</p>
        </div>
      </div>
    </div>
    <p className="engine-history-caption">Speed history · up to 3,600 timing samples per phase, collected while the model runs. Engine totals include all chats and API requests.</p>
    <div className="engine-models" aria-label="All local model processes">
      {engines.map((engine, index) => {
        const reading = !unavailable && snapshot?.engines?.find(value => value.modelPath === engine.modelPath && value.pid === engine.pid);
        const config = reading?.config ?? engine.activeModelConfig;
        const speed = phase => {
          if (!reading) return '—';
          const live = reading[`${phase}Live`];
          const suffix = phase === 'input' ? 'Input' : 'Output';
          const value = reading[`${live ? 'live' : 'last'}${suffix}Speed`];
          return value == null ? '—' : `${value.toFixed(1)} tok/s · ${live ? 'live' : 'last'}`;
        };
        const status = engine.contextStatus === 'loading' ? `Loading · ${engine.loadProgress ?? 0}%` : reading?.outputLive ? 'Generating' : reading?.inputLive ? 'Processing prompt' : reading?.activeRequests > 0 ? 'Request active' : engine.contextStatus === 'ready' ? reading ? 'Ready · idle' : 'Ready · activity unavailable' : engine.contextStatus;
        const points = reading?.speedHistory ?? { input: [], output: [] };
        return <article key={`${engine.modelPath}:${engine.pid}`} className="engine-model-card material-panel sk-surface-panel">
          <div className="engine-model-heading"><h3><i className="engine-model-dot" style={{ background: modelColor(index) }} />{headerModelName(engine.modelName || engine.modelPath)}</h3><span>{status}</span></div>
          <div className="engine-model-speeds">{['input', 'output'].map(phase => <div key={phase}><SpeedHistory heading={phase === 'input' ? 'Prefill' : 'Generation'} currentSpeed={speed(phase)} points={points[phase]} color={modelColor(index)} label={phase === 'input' ? 'Prefill speed' : 'Generation speed'} /></div>)}</div>
          {engine.engine === 'basalt' && <p className="engine-history-caption">Basalt prefill uses reported completed-request speeds only. Live prefill is not shown; unavailable speeds are left blank.</p>}
          <dl>{[
            ['Engine', engine.engine === 'basalt' ? 'Basalt' : 'llama.cpp'],
            ['API', engine.port ? `http://127.0.0.1:${engine.port}/v1` : '—'],
            ['Process', engine.pid ?? '—'],
            ['Tokens · input / output', reading ? `${number(reading.inputTokens)} / ${number(reading.outputTokens)}` : '—'],
            ['Cache reuse', reading?.cachePromptTokens > 0 ? number(reading.cachedTokens) + ' tokens · ' + reuse(reading.cachedTokens, reading.cachePromptTokens) : '—'],
            ['Active requests', reading?.activeRequests ?? '—'],
            ['GPU selection', engine.engine === 'basalt' ? config?.basaltGpu ?? 'Automatic' : config ? config.gpuOffload === 0 ? 'CPU only' : config.gpuDevices?.length ? config.gpuDevices.join(', ') : 'Automatic' : '—'],
            ['GPU split', config?.gpuDevices?.length > 1 ? config.tensorSplit?.length ? `Layers · ${config.tensorSplit.join(' : ')}` : 'Layers · automatic proportions' : '—'],
            ['Layers on GPU', engine.offloadDiagnostics ? `${engine.offloadDiagnostics.offloaded} / ${engine.offloadDiagnostics.total ?? 'unknown'}` : 'Not reported'],
            ['Uptime', uptime(reading?.loadedAt, now)],
            ['Host model buffers', memory(reading?.hostBufferMiB)],
            ['Model mappings in RAM', memory(reading?.mappedRamMiB)],
            ['SSD / disk · nonresident mappings', memory(reading?.nonresidentMiB)],
            ['Engine RAM · RSS', memory(reading?.processRamMiB)],
            ['Engine swap', memory(reading?.processSwapMiB)],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          <p className="engine-history-caption">Host buffers are engine-reported weight allocations. RAM includes resident mappings and runtime overhead. Disk figures cover file mappings outside process RAM, not physical reads. A dash means unavailable.</p>
          {onUnload && <div className="engine-model-actions"><SettingsButton disabled={unloading} onClick={() => onUnload(engine.modelPath)} aria-label={`Unload ${engine.modelName}`}>Unload model</SettingsButton></div>}
          {(engine.offloadWarning || engine.warmupError) && <p role="status" className="engine-model-warning">{engine.offloadWarning || engine.warmupError}</p>}
        </article>;
      })}
    </div>
  </section>;
}
