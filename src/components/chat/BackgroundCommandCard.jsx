import { useActiveEffect } from "../../context/ViewActivity.jsx";
import { openPreview, isLocalPreviewUrl } from "../../lib/previewRequests.mjs";
import { useToastMessage } from "../../hooks/useAppToast.jsx";
import React, { useRef, useState } from 'react';
import { FiList, FiTerminal, FiCheck, FiX, FiClock, FiLoader, FiMinusCircle, FiChevronRight, FiMonitor, FiExternalLink } from 'react-icons/fi';
import Tooltip from '../Tooltip';
import { NumberField, TextField } from '../FormControls';
import './backgroundCommands.css';

const isActive = r => ['starting', 'running'].includes(r.status);
function outcome(r) {
  if (isActive(r)) return { key: 'running', label: r.status === 'starting' ? 'Starting' : 'Running', Icon: FiLoader };
  if (r.status === 'completed' && r.success !== false && (r.exitCode == null || r.exitCode === 0)) return { key: 'completed', label: 'Completed', Icon: FiCheck };
  if (r.status === 'cancelled') return { key: 'stopped', label: 'Cancelled', Icon: FiMinusCircle };
  if (['timed_out', 'agent_deadline_exceeded'].includes(r.status)) return { key: 'timed_out', label: 'Timed out', Icon: FiClock };
  if (r.status === 'spawn_failed' || r.executionStarted === false) return { key: 'failed', label: 'Couldn’t start command', Icon: FiX };
  if (typeof r.exitCode === 'number' && r.exitCode !== 0) return { key: 'failed', label: `Command failed · exit ${r.exitCode}`, Icon: FiX };
  return { key: 'failed', label: 'Command failed', Icon: FiX };
}
function duration(ms) {
  if (!Number.isFinite(ms)) return 'Unavailable';
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`;
}
function delivery(r) {
  if (r.wait_for_completion === false && !isActive(r)) return 'Independent service ended';
  if (r.notification_state === 'delivered') return 'Agent informed';
  if (isActive(r)) return r.wait_for_completion === false ? 'Runs independently' : 'Agent continues when finished';
  if (['queued', 'included'].includes(r.notification_state)) return 'Sending result to agent…';
  if (r.notification_state === 'undelivered') return 'Result not delivered · agent run ended';
  if (r.notification_state === 'ambiguous') return 'Result delivery unconfirmed';
  return 'Result awaiting delivery';
}


export function CommandPreview({ sessionId, record }) {
  const [preview, setPreview] = useState(null);
  const [port, setPort] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useToastMessage(error);
  const detected = [record.stdout, record.stderr].filter(Boolean).join('\n').match(/https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/[^\s<>"'\x1b]*)?/i)?.[0];
  const suggestedUrl = detected || 'http://localhost:5173';
  let suggestedPort = '5173';
  try { if (detected) suggestedPort = new URL(detected).port || (detected.startsWith('https:') ? '443' : '80'); } catch {}
  useActiveEffect(() => {
    let disposed = false, timer;
    const poll = async () => {
      try { const value = await window.memoryPalace?.getCommandPreview?.(sessionId, record.command_id); if (!disposed) setPreview(value || {available: false}); }
      catch { if (!disposed) setPreview({available: false}); }
      finally { if (!disposed) timer = setTimeout(poll, 2000); }
    };
    poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [sessionId, record.command_id]);
  const act = async action => {
    setBusy(true); setError('');
    try { await action(); } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  };
  const commandPreview = preview?.available;
  const hostCommand = record.commandEnvironment?.sandboxed === false || record.authorization?.mode === 'full_access';
  const sandboxed = record.commandEnvironment?.sandboxed || record.authorization?.mode === 'workspace_write' || !hostCommand;
  if (preview && !commandPreview && sandboxed) return <p className="mt-2 text-xs text-[var(--text-muted)]" role="status">Sandbox preview unavailable. Start the project as a persistent background command and use its current command entry.</p>;
  const prepare = async () => {
    if (!commandPreview) return null;
    if (preview.status === 'ready') return preview;
    const ready = { available: true, ...await window.memoryPalace.createCommandPreview(sessionId, record.command_id, Number(port || suggestedPort)) };
    if (ready.status !== 'ready') throw new Error(ready.error || 'The project preview is not ready.');
    setPreview(ready); return ready;
  };
  const button = 'material-control sk-button material-fill sk-fill bc-icon-action cursor-pointer disabled:opacity-50';
  return <div className="bc-preview" aria-label="Development preview">
    <div className="bc-preview-buttons">
      <Tooltip content="Open localhost view"><button aria-label="Open localhost view" type="button" className={button} disabled={busy || !preview || (commandPreview && preview.status !== 'ready' && (!Number.isInteger(Number(port || suggestedPort)) || Number(port || suggestedPort) < 1 || Number(port || suggestedPort) > 65535))} onClick={() => act(async () => {
        const ready = await prepare();
        openPreview({ kind: 'local', sessionId, ...(ready ? {commandId: record.command_id, url: ready.url} : {url: url || suggestedUrl}) });
      })}><FiMonitor aria-hidden="true" /></button></Tooltip>
      <Tooltip content="Open in Browser"><button aria-label="Open in Browser" type="button" className={button} disabled={busy || !preview} onClick={() => act(async () => {
        if (commandPreview) { await prepare(); await window.memoryPalace.openCommandPreview(sessionId, record.command_id); }
        else { const target = url || suggestedUrl; if (!isLocalPreviewUrl(target)) throw new Error('Enter a localhost HTTP or HTTPS URL.'); window.open(target, '_blank', 'noopener,noreferrer'); }
      })}><FiExternalLink aria-hidden="true" /></button></Tooltip>
    </div>
    {commandPreview ? <NumberField className="bc-preview-field" label="Project port" aria-label="Preview guest port" min="1" max="65535" value={port || suggestedPort} onChange={event => setPort(event.target.value)} />
      : <TextField className="bc-preview-field" label="Project URL" aria-label="Localhost project URL" value={url || suggestedUrl} onChange={event => setUrl(event.target.value)} />}
  </div>;
}

export default function BackgroundCommandCard({ sessionId }) {
  const [records, setRecords] = useState([]);
  const eventVersion = useRef(0);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  useToastMessage(error);
  const [waiting, setWaiting] = useState(false);
  const [filter, setFilter] = useState('all');
  const [stopping, setStopping] = useState(null);
  const [expanded, setExpanded] = useState({});
  useActiveEffect(() => {
    let disposed = false;
    const api = window.memoryPalace;
    setRecords([]);
    setWaiting(false);
    const offStatus = window.chatAPI?.onStreamStatus?.(event => {
      if (!disposed && event.sessionId === sessionId) setWaiting(event.status === 'waiting_commands');
    });
    // Subscribe before loading; merge so a slower snapshot cannot overwrite
    // completion events that arrived while the request was in flight.
    const updates = new Map();
    const unsubscribe = api?.onBackgroundCommand?.(event => {
      if (disposed || event.sessionId !== sessionId) return;
      eventVersion.current++;
      updates.set(event.record.command_id, event.record);
      setRecords(previous => [...previous.filter(r => r.command_id !== event.record.command_id), ...(event.record.background === false ? [] : [event.record])]);
    });
    api?.getBackgroundCommands?.(sessionId).then(rows => {
      if (!disposed) setRecords([...new Map([...rows, ...updates.values()].map(r => [r.command_id, r])).values()].filter(r => r.background !== false));
    }).catch(() => {});
    return () => { disposed = true; unsubscribe?.(); offStatus?.(); };
  }, [sessionId]);
  const hasRunning = records.some(isActive);
  useActiveEffect(() => {
    if (!hasRunning) return;
    let disposed = false;
    let pending = false;
    const timer = setInterval(async () => {
      setNow(Date.now());
      if (pending) return;
      pending = true;
      const version = eventVersion.current;
      try {
        const rows = await window.memoryPalace?.getBackgroundCommands?.(sessionId);
        if (!disposed && rows && version === eventVersion.current) setRecords(rows.filter(row => row.background !== false));
      } catch { /* Events and the next visible poll reconcile status. */ }
      finally { pending = false; }
    }, 1000);
    return () => { disposed = true; clearInterval(timer); };
  }, [sessionId, hasRunning]);
  if (!records.length) return null;
  const counts = records.reduce((all, r) => { all[outcome(r).key]++; return all; }, { running: 0, completed: 0, failed: 0, timed_out: 0, stopped: 0 });
  const visible = records.filter(r => filter === 'all' || outcome(r).key === filter)
    .sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || Date.parse(b.started_at) - Date.parse(a.started_at));
  return <section className="ui-card material-panel sk-panel sk-surface-panel background-commands" aria-label="Background commands">
    <header className="bc-header"><FiTerminal aria-hidden="true" /><h3>Background commands</h3><span className={`bc-count ${counts.running ? 'bc-count-active' : ''}`}>{counts.running} running</span></header>
    <div className="bc-filters ui-tab-strip" role="group" aria-label="Filter commands">
      {[['all', 'All', records.length], ['running', 'Running', counts.running], ['completed', 'Done', counts.completed], ['failed', 'Failed', counts.failed], ['timed_out', 'Timed out', counts.timed_out], ['stopped', 'Cancelled', counts.stopped]].map(([key, label, count]) => { const Icon = {all: FiList, running: FiLoader, completed: FiCheck, failed: FiX, timed_out: FiClock, stopped: FiMinusCircle}[key]; return <Tooltip key={key} content={`${label} (${count})`}><button type="button" aria-label={`${label} (${count})`} aria-pressed={filter === key} onClick={() => setFilter(key)}><Icon aria-hidden="true" /><span>{count}</span></button></Tooltip>; })}
    </div>
    {waiting && <p role="status" className="bc-waiting"><FiClock aria-hidden="true" />Waiting for results. The agent will continue automatically.</p>}

    <div className="bc-list">
      {!visible.length && <p className="bc-empty">No {filter === 'all' ? '' : filter} commands.</p>}
      {visible.map(r => {
        const { key, label, Icon } = outcome(r);
        const endedService = r.wait_for_completion === false && !isActive(r);
        const TechnicalDetails = endedService ? 'details' : 'div';
        const OutputDetails = endedService ? 'details' : 'div';
        const elapsed = isActive(r) ? now - Date.parse(r.lifecycle_timing?.lifecycle_started_at ?? r.started_at) : r.duration_ms;
        const failureDetail = ['failed', 'timed_out'].includes(key)
          ? String(r.stderr || r.error || r.causes?.find(cause => cause.message)?.message || '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trim().slice(0, 240) : '';
        const output = [r.stdout, r.stderr].filter(Boolean).join('\n').slice(-2000);
        return <details key={r.command_id} onToggle={event => { const open = event.currentTarget.open; setExpanded(previous => previous[r.command_id] === open ? previous : {...previous, [r.command_id]: open}); }} className={`bc-command sk-surface-inset bc-${key}`}>
          <summary className="bc-summary">
            <div className="bc-state-row"><span className="bc-state"><Icon aria-hidden="true" />{label}</span><span className="bc-time" title={isActive(r) ? "Elapsed since lifecycle start (wall-clock estimate)" : "Process runner time"}>{elapsed != null && duration(elapsed)}<FiChevronRight className="bc-chevron" aria-hidden="true" /></span></div>
            <code className="bc-command-name">{r.command_summary}</code>
            {failureDetail && <span className="bc-failure-excerpt">{failureDetail}</span>}
            <span className={`bc-delivery ${!isActive(r) && r.wait_for_completion !== false && r.notification_state === 'undelivered' ? 'bc-delivery-warning' : ''}`}>{delivery(r)}</span>
          </summary>
          <div className="bc-details">
            <TechnicalDetails className={endedService ? "bc-secondary-details" : undefined}>
            {endedService && <summary><FiChevronRight aria-hidden="true" />Technical details</summary>}
            <dl className="bc-metadata"><div><dt>Started</dt><dd>{new Date(r.started_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</dd></div>
              {r.lifecycle_timing && <><div><dt>Lifecycle</dt><dd>{duration(r.lifecycle_timing.total_ms)}</dd></div>
                <div><dt>Process runner</dt><dd>{r.lifecycle_timing.subprocess_ms == null ? 'Unavailable' : duration(r.lifecycle_timing.subprocess_ms)}</dd></div></>}
              {r.exitCode != null && <div><dt>Exit code</dt><dd>{r.exitCode}</dd></div>}
              <div><dt>Lifetime</dt><dd>{r.expires_at ? (isActive(r) ? `${duration(Math.max(0, Date.parse(r.expires_at) - now))} remaining` : `${duration(r.timeout_ms ?? 0)} limit`) : 'No time limit'}</dd></div>
            </dl>
            <p className="bc-command-id">{r.command_id}</p>
            {r.stage && <p className="bc-command-id">{r.code} · {r.stage} · Execution started: {r.executionStarted === null ? 'unknown' : String(r.executionStarted)}</p>}
            </TechnicalDetails>
            <div className="bc-actions">
            {isActive(r) && <Tooltip content={stopping === r.command_id ? 'Stopping…' : 'Stop command'}><button className="bc-stop bc-icon-action ui-secondary-button material-control sk-button" aria-label={stopping === r.command_id ? 'Stopping…' : 'Stop command'} type="button" disabled={stopping === r.command_id} onClick={async () => {
              setStopping(r.command_id);
              try {
                const record = await window.memoryPalace.stopBackgroundCommand(sessionId, r.command_id);
                setRecords(rows => rows.map(row => row.command_id === record.command_id ? record : row)); setError('');
              } catch (failure) { setError(failure.message); }
              finally { setStopping(null); }
            }}>{stopping === r.command_id ? <FiLoader aria-hidden="true" /> : <FiX aria-hidden="true" />}</button></Tooltip>}
            {isActive(r) && expanded[r.command_id] && <CommandPreview key={sessionId + r.command_id} sessionId={sessionId} record={r} />}
            </div>
            {r.error && !(endedService && key === 'stopped') && <p className="bc-error">{r.error}</p>}
            {r.causes?.filter(cause => !r.error || cause.message?.trim() !== r.error.trim()).map((cause, index) => <p className="bc-error" key={index}>{cause.type}: {cause.message}</p>)}
            {r.suggested_action && !(endedService && key === 'stopped') && <p className="bc-no-output">{r.suggested_action}</p>}
            {r.persistence_error && <p className="bc-error">{r.persistence_error}</p>}
            <OutputDetails className={endedService ? "bc-secondary-details" : undefined}>
            {endedService ? <summary><FiChevronRight aria-hidden="true" />Output</summary> : <div className="bc-output-heading">Output{r.output_truncated && <span>Latest excerpt</span>}</div>}
            {output ? <pre className="bc-output sk-surface-output">{output}</pre> : <p className="bc-no-output">{isActive(r) ? 'No output yet. Command is still running.' : 'No output captured.'}</p>}
            </OutputDetails>
          </div>
        </details>;
      })}
    </div>
  </section>;
}
