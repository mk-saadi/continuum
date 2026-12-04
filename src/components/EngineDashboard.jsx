import { useViewActive } from "../context/ViewActivity.jsx";
import React, { useEffect, useId, useState } from 'react';
import './engineDashboard.css';

const number = value => value == null ? '—' : Math.round(value).toLocaleString();
function point(angle, radius) {
  const radians = angle * Math.PI / 180;
  return [100 + Math.sin(radians) * radius, 100 - Math.cos(radians) * radius];
}
function Speedometer({ label, value, baseMax, live = false }) {
  const rimGradientId = `engine-rim-${useId().replace(/:/g, '')}`;
  // Fixed engineering ranges, so the scale never oscillates with small changes.
  const max = value > baseMax ? baseMax * 2 ** Math.ceil(Math.log2(value / baseMax)) : baseMax;
  const angle = -120 + Math.min(1, Math.max(0, (value ?? 0) / max)) * 240;
  return <div className="engine-instrument engine-speedometer">
    <h2>{label}</h2>
    <svg viewBox="0 0 200 174" role="img" aria-label={`${label}: ${value == null ? 'No timing data yet' : `${live ? 'Live' : 'Last'} speed ${value.toFixed(1)} tokens per second`}`}>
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
      <g className="engine-needle" style={{ transform: `rotate(${angle}deg)` }}><path d="M 97 108 L 100 36 L 103 108 Z" /></g>
      <circle className="engine-dial-hub" cx="100" cy="100" r="6" />
      <text className="engine-dial-unit" x="100" y="126">TOK / SEC</text>
    </svg>
    <div className="engine-digital engine-speed-value">{value == null ? '—' : value.toFixed(1)}</div>
    <p>{value == null ? 'Awaiting speed' : live ? 'Live speed' : 'Last speed'}</p>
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
export default function EngineDashboard({ engines = [], active = true }) {
  const visible = useViewActive();
  active = active && visible;
  const [snapshot, setSnapshot] = useState(null);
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
  const loaded = engines.filter(engine => engine.isLoaded);
  const readings = (snapshot?.engines ?? []).filter(reading => loaded.some(engine => engine.modelPath === reading.modelPath && engine.pid === reading.pid));
  const sum = key => readings.reduce((total, reading) => total + (reading[key] ?? 0), 0);
  const gauge = phase => {
    const live = readings.some(reading => reading[`${phase}Live`]);
    const suffix = phase === 'input' ? 'Input' : 'Output';
    if (live) return { live: true, value: sum(`live${suffix}Speed`) };
    const latest = readings.filter(reading => reading[`last${suffix}Speed`] != null)
      .sort((a, b) => b[`last${suffix}At`] - a[`last${suffix}At`])[0];
    return { live: false, value: latest?.[`last${suffix}Speed`] ?? null };
  };
  const inputGauge = gauge('input');
  const outputGauge = gauge('output');
  const devices = snapshot?.gpu?.available && !unavailable ? snapshot.gpu.devices.filter(device => Number.isFinite(device.usedMiB)) : [];
  return <section className="engine-dashboard" aria-label="Live engine performance">
    <div className="engine-dashboard-heading"><span>Performance instruments</span><span className="engine-dashboard-session">{unavailable ? 'Telemetry unavailable' : loaded.length ? 'Live · since model loaded' : 'No model loaded'}</span></div>
    <div className="engine-dashboard-instruments">
      <Speedometer label="Input · prefill" live={!unavailable && inputGauge.live} value={unavailable ? null : inputGauge.value} baseMax={2000} />
      <Speedometer label="Output · generation" live={!unavailable && outputGauge.live} value={unavailable ? null : outputGauge.value} baseMax={100} />
      <div className="engine-instrument engine-counters">
        <Counter label="Input tokens processed" value={unavailable || !readings.length ? '—' : number(sum('inputTokens'))} detail="Evaluated tokens · excludes cache reuse" />
        <Counter label="Output tokens generated" value={unavailable || !readings.length ? '—' : number(sum('outputTokens'))} detail="All engine requests · includes warmup" />
      </div>
      <div className="engine-instrument engine-runtime">
        <div className="engine-uptimes">{loaded.length ? loaded.map(engine => <Counter key={engine.modelPath} label={loaded.length > 1 ? engine.modelName : 'Model uptime'} value={unavailable ? '—' : uptime(readings.find(reading => reading.modelPath === engine.modelPath)?.loadedAt, now)} detail="Hours : minutes : seconds" />) : <Counter label="Model uptime" value="—" detail="Starts when the model is loaded" />}</div>
        <div className="engine-memory"><h3>GPU memory usage</h3>{devices.length ? devices.map(device => {
          // Match the system monitor's GB display convention (reported MiB / 1000).
          const used = device.usedMiB;
          const fraction = device.totalMiB > 0 ? Math.min(1, used / device.totalMiB) : 0;
          return <div key={device.index} className="engine-memory-device"><div className="engine-memory-reading"><strong>{(used / 1000).toFixed(2)} <small>/ {(device.totalMiB / 1000).toFixed(2)} GB</small></strong><span>{Math.round(fraction * 100)}%</span></div><div className="engine-memory-segments" role="meter" aria-label={`${device.name} memory usage`} aria-valuenow={used} aria-valuemin={0} aria-valuemax={device.totalMiB}>{Array.from({ length: 24 }, (_, index) => <i key={index} data-lit={index < Math.ceil(fraction * 24)} />)}</div><p>{device.name} · device total</p></div>;
        }) : <p className="engine-memory-unavailable">GPU reading unavailable</p>}</div>
      </div>
    </div>
  </section>;
}
