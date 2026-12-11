import React, { useEffect, useRef, useState } from 'react';
import { ProgressText } from './ChatMessage.jsx';
import { LuDownload, LuSearch, LuFolder, LuPause, LuPlay, LuX, LuBox, LuRefreshCw, LuEye, LuWrench, LuBrain } from 'react-icons/lu';
import Tooltip from './Tooltip.jsx';
import { TextField, SelectField } from './FormControls';
import '../styles/models-page.css';
const bytes = n => !n ? '0 MB' : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`;
const count = n => new Intl.NumberFormat('en', { notation: 'compact' }).format(n || 0);
function downloadEta(job) {
  if (job.status !== 'downloading' || !Number.isFinite(job.speed) || job.speed <= 0 || !Number.isFinite(job.total) || !Number.isFinite(job.received) || job.total <= job.received) return '';
  const minutes = Math.ceil((job.total - job.received) / job.speed / 60);
  if (!Number.isFinite(minutes)) return '';
  return ` · ~${String(Math.floor(minutes / 60)).padStart(2, '0')}h ${String(minutes % 60).padStart(2, '0')}m left`;
}
function repoAge(createdAt) {
  if (!createdAt) return '';
  const timestamp = Date.parse(createdAt);
  if (!Number.isFinite(timestamp)) return '';
  const days = Math.max(0, Math.floor((Date.now() - timestamp) / 86400000));
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}
const capabilityItems = [['vision', 'Vision', LuEye], ['tools', 'Tool calling', LuWrench], ['thinking', 'Thinking', LuBrain]];
function CapabilityBadges({ capabilities, compact = false, format }) {
  return <span className={`models-capabilities${compact ? ' models-capabilities-compact' : ''}`}>
    {capabilityItems.map(([key, label, Icon]) => {
      const capability = capabilities?.[key]; const status = capability?.status || 'unknown';
      const message = `${label}: ${status === 'supported' ? 'Advertised support' : status === 'unsupported' ? 'Explicitly unsupported' : 'Unknown'}. ${capability?.detail || 'No reliable capability metadata found.'}${capability?.source ? ` Source: ${capability.source}.` : ''} Engine support may differ.`;
      return <Tooltip key={key} content={message} placement="bottom"><span className="models-capability" data-status={status} aria-label={`${label}: ${status}`} aria-description={message}><Icon size={compact ? 12 : 14} aria-hidden="true" />{!compact && <span>{label}{status === 'unknown' ? ' · Unknown' : status === 'unsupported' ? ' · Unsupported' : ''}</span>}</span></Tooltip>;
    })}
    {!compact && ['gguf', 'basalt'].includes(format) && <span className="models-capability models-format-badge" aria-label={`Model format: ${format === 'basalt' ? 'Basalt' : 'GGUF'}`}>{format === 'basalt' ? 'Basalt' : 'GGUF'}</span>}
  </span>;
}
export default function ModelsPage({ active, onDownloaded }) {
  const api = window.api?.modelHub;
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  const [query, setQuery] = useState(''), [sort, setSort] = useState('downloads'), [page, setPage] = useState(0);
  const [results, setResults] = useState([]), [hasMore, setHasMore] = useState(false), [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState(null), [detail, setDetail] = useState(null), [loading, setLoading] = useState(false);
  const [group, setGroup] = useState(''), [projector, setProjector] = useState('');
  const [snapshot, setSnapshot] = useState({ directory: '', jobs: [] }), [hardware, setHardware] = useState(null);
  const [error, setError] = useState(''), [searchError, setSearchError] = useState(''), [starting, setStarting] = useState(false), [retry, setRetry] = useState(0);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const downloadsRef = useRef(null), downloadsButton = useRef(null);
  useEffect(() => {
    if (!downloadsOpen || !active) return;
    const close = e => { if (!downloadsRef.current?.contains(e.target) && !downloadsButton.current?.contains(e.target)) setDownloadsOpen(false); };
    const escape = e => { if (e.key === 'Escape') { setDownloadsOpen(false); downloadsButton.current?.focus(); } };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [downloadsOpen, active]);
  const seen = useRef(new Set()), initialized = useRef(false);
  useEffect(() => {
    if (!api || !visited) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const data = await api.snapshot(); if (cancelled) return;
        setSnapshot(data);
        const completed = data.jobs.filter(j => j.status === 'completed');
        if (initialized.current && completed.some(j => !seen.current.has(j.id))) onDownloaded?.();
        seen.current = new Set(completed.map(j => j.id)); initialized.current = true;
      } catch (e) { if (!cancelled) setError(e.message); }
    };
    void poll(); const timer = setInterval(poll, 1500);
    return () => { cancelled = true; clearInterval(timer); };
  }, [api, onDownloaded, visited]);
  useEffect(() => { if (active && api) api.hardware().then(setHardware).catch(() => {}); }, [active, api]);
  useEffect(() => {
    if (!api || !visited) return;
    let cancelled = false;
    setSearching(true); setSearchError('');
    const timer = setTimeout(async () => {
      try { const data = await api.search({ query, sort, page }); if (!cancelled) { setResults(data.models); setHasMore(data.hasMore); } }
      catch (e) { if (!cancelled) setSearchError(e.message); }
      finally { if (!cancelled) setSearching(false); }
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, sort, page, retry, api, visited]);
  useEffect(() => {
    if (!selected || !api) return;
    let cancelled = false; setLoading(true); setDetail(null); setError(''); setProjector('');
    api.detail({ repo: selected }).then(data => {
      if (cancelled) return; setDetail(data); setGroup(data.groups.find(g => g.complete)?.name || '');
    }).catch(e => { if (!cancelled) setError(e.message); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [selected, retry, api]);
  const chosen = detail?.groups.find(g => g.name === group);
  const size = (chosen?.size || 0) + (detail?.projectors.find(f => f.path === projector)?.size || 0);
  const devices = hardware?.available ? hardware.devices : [];
  const totalVram = devices.reduce((n,d) => n + d.totalMiB * 1024 ** 2, 0);
  const jobForChoice = snapshot.jobs.find(j => j.repo === selected && chosen?.files.every(file => j.files.some(f => f.name === file.split('/').pop())) && j.status !== 'cancelled');
  const control = async (id, action) => { try { await api.control({ id, action }); setSnapshot(await api.snapshot()); } catch (e) { setError(e.message); } };
  const start = async () => {
    setStarting(true); setError('');
    try { await api.start({ repo: detail.id, files: [...chosen.files, ...(projector ? [projector] : [])] }); setSnapshot(await api.snapshot()); setDownloadsOpen(true); }
    catch (e) { setError(e.message); } finally { setStarting(false); }
  };
  if (!api) return active ? <section className="models-page"><h1>Models</h1><p>Restart Continuum to enable model downloads.</p></section> : null;
  return <section className="material-stage sk-app models-page" aria-label="Discover models" style={active ? undefined : { display: 'none' }}>
    <header className="models-heading"><div className="models-title"><span className="ui-page-heading-icon"><LuBox size={18} /></span><div><h1>Models</h1><div className="models-destination" title={snapshot.directory}><LuFolder /><span>Download to <strong>{snapshot.directory || 'Loading model directory…'}</strong></span></div></div></div><button ref={downloadsButton} className="ui-secondary-button material-control sk-button models-download-toggle" aria-expanded={downloadsOpen} aria-controls="model-downloads" onClick={() => setDownloadsOpen(v => !v)}><LuDownload /> Downloads <span>{snapshot.jobs.filter(j => ['queued','downloading','verifying','paused','error'].includes(j.status)).length}</span></button></header>
    <div className="models-browser">
      <aside className="models-results material-panel sk-surface-panel">
        <TextField className="models-search" leadingIcon={<LuSearch size={15} />} type="search" aria-label="Search Hugging Face models" placeholder="Search models or authors…" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} />
        <div className="models-sort"><span>GGUF & Basalt models</span><SelectField aria-label="Sort model results" value={sort} onChange={e => { setSort(e.target.value); setPage(0); }}><option value="downloads">Most downloaded</option><option value="likes">Most liked</option><option value="lastModified">Recently updated</option></SelectField></div>
        <div className="models-result-list" aria-busy={searching}>
          {searching ? <p className="models-empty" role="status">Searching Hugging Face…</p> : searchError ? <div className="models-empty" role="alert"><p>{searchError}</p><button onClick={() => setRetry(n => n+1)}>Retry</button></div> : !results.length ? <p className="models-empty">No GGUF or Basalt models found on this page. Try another name or continue to the next page.</p> : results.map(model => <button key={model.id} className="models-result sk-hover-surface" aria-current={selected === model.id ? "true" : undefined} data-selected={selected === model.id} onClick={() => setSelected(model.id)}><CapabilityBadges compact capabilities={selected === model.id && detail ? detail.capabilities : model.capabilities} /><strong>{model.id.split('/').slice(1).join('/')}</strong><span>{model.id.split('/')[0]}{repoAge(model.createdAt) && ` · ${repoAge(model.createdAt)}`}</span><small>↓ {count(model.downloads)} · ♡ {count(model.likes)}{model.gated ? ' · Gated' : ''}</small></button>)}
        </div>
        <div className="models-pagination"><button className="material-control sk-button" disabled={!page || searching} onClick={() => setPage(n => n-1)}>Previous</button><span>Page {page+1}</span><button className="material-control sk-button" disabled={!hasMore || searching} onClick={() => setPage(n => n+1)}>Next</button></div>
      </aside>
      <main className="models-detail material-panel sk-surface-panel" key={selected}>
        {error && <div className="models-error" role="alert">{error}<button aria-label="Dismiss error" onClick={() => setError('')}><LuX /></button></div>}
        {loading ? <p className="models-empty" role="status">Loading model details…</p> : detail ? <>
          <div className="models-detail-heading"><h2>{detail.id}</h2><span>↓ {count(detail.downloads)} · ♡ {count(detail.likes)}</span></div>
          <CapabilityBadges capabilities={detail.capabilities} format={chosen?.format} />
          <div className="models-tags">{detail.createdAt && Number.isFinite(Date.parse(detail.createdAt)) && <span title="Hugging Face repository creation date; the original model may have been released earlier.">Repository created: {new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(detail.createdAt))}</span>}{detail.license && <span>License: {typeof detail.license === 'string' ? detail.license : 'See model card'}</span>}{detail.gated && <span>Gated</span>}</div>
          <section className="models-download-options material-well sk-surface-inset"><h3>Download options</h3>
            {detail.groups.length ? <><SelectField className="models-file-field" label="Model file" aria-label="Model file" value={group} onChange={e => { setGroup(e.target.value); setProjector(''); }}>{detail.groups.map(g => <option key={g.name} value={g.name} disabled={!g.complete}>{g.format === 'basalt' ? 'Basalt' : 'GGUF'} · {g.name} · {bytes(g.size)}{g.expected > 1 ? ` · ${g.expected} parts` : ''}{!g.complete ? ' · Incomplete' : ''}</option>)}</SelectField>
              {chosen?.format !== 'basalt' && detail.projectors.length > 0 && <SelectField className="models-file-field" label="Vision / audio projector" hint="Select the matching projector to use this model’s vision or audio features." aria-label="Projector file" value={projector} onChange={e => setProjector(e.target.value)}><option value="">Do not download a projector</option>{detail.projectors.map(f => <option key={f.path} value={f.path}>{f.path} · {bytes(f.size)}</option>)}</SelectField>}
              {totalVram > 0 && size > totalVram && <p className="models-warning">Likely exceeds GPU VRAM ({bytes(totalVram)}) · May require partial CPU offloading.</p>}
              <div className="models-download-action"><small>File size is a rough guide. Context and runtime also require memory.</small><button className="models-primary material-primary sk-button sk-primary" disabled={detail.gated || !chosen?.complete || starting || !!jobForChoice} onClick={start}><LuDownload />{detail.gated ? 'Gated · Download unavailable' : starting ? 'Preparing…' : jobForChoice?.status === 'completed' ? 'Downloaded' : jobForChoice ? 'In downloads' : `Download ${bytes(size)}`}</button></div>
            </> : <p className="models-empty">{detail.gated ? 'Gated · Download unavailable.' : 'No GGUF or Basalt files in this repository. Search for a GGUF or Basalt version of this model.'}</p>}
          </section>
          <section className="models-card"><h3>Model card</h3><ProgressText text={detail.readme.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '') || 'No model card available.'} /></section>
        </> : !loading && <div className="models-empty models-welcome"><LuBox size={40} /><h2>Find your next model</h2><p>Search Hugging Face and select a model to see its files and download options.</p>{selected && <button onClick={() => setRetry(n => n+1)}><LuRefreshCw /> Retry details</button>}</div>}
      </main>
    </div>
    {downloadsOpen && <section ref={downloadsRef} id="model-downloads" className="models-downloads material-popover sk-surface-floating" role="dialog" aria-label="Downloads"><div className="models-downloads-heading"><h3><LuDownload /> Downloads</h3><button className="material-control sk-button" aria-label="Close downloads" onClick={() => setDownloadsOpen(false)}><LuX /></button></div><div className="models-downloads-toolbar"><span>Download activity</span><button className="material-control sk-button" disabled={!snapshot.jobs.some(j => ['completed','cancelled'].includes(j.status))} onClick={async () => { for (const job of snapshot.jobs.filter(j => ['completed','cancelled'].includes(j.status))) await control(job.id, 'dismiss'); }}>Clear finished</button></div><div className="models-download-list">{snapshot.jobs.length === 0 && <div className="models-empty">No downloads to show.<p>Your downloads will appear here.</p></div>}{snapshot.jobs.map(job => <div className="models-job" key={job.id}><div className="models-job-info"><strong title={job.directory}>{job.files[0]?.name || job.repo}</strong><small>{job.status === 'error' ? job.error : job.status} · {bytes(job.received)} / {bytes(job.total)}{job.speed > 0 ? ` · ${bytes(job.speed)}/s` : ''}{downloadEta(job)}</small>{!['cancelled','error','completed'].includes(job.status) && <progress aria-label={`Download progress for ${job.repo}`} value={job.received} max={job.total || 1} />}</div><div className="models-job-actions">{['completed','cancelled'].includes(job.status) && <button className="material-control sk-button" aria-label={`Dismiss ${job.repo}`} onClick={() => control(job.id,'dismiss')}><LuX /></button>}{['queued','downloading','verifying'].includes(job.status) && <button className="material-control sk-button" aria-label={`Pause ${job.repo}`} onClick={() => control(job.id,'pause')}><LuPause /></button>}{['paused','error'].includes(job.status) && <button className="material-control sk-button" aria-label={`Resume ${job.repo}`} onClick={() => control(job.id,'resume')}><LuPlay /></button>}{!['completed','cancelled'].includes(job.status) && <button className="material-control sk-button" aria-label={`Cancel ${job.repo}`} onClick={() => control(job.id,'cancel')}><LuX /></button>}</div></div>)}</div></section>}
  </section>;
}
