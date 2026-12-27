import React, { useEffect, useState } from 'react';
const drafts = new Map();
export async function commitDraftToolProfile(sessionId) {
  const id = drafts.get(sessionId);
  if (!id) return;
  await window.api.selectToolProfile(sessionId, id);
  drafts.delete(sessionId);
}
export default function ToolProfileSelector({ sessionId, chatType = 'casual', projectId = null }) {
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    setData(null); setError('');
    const refresh = () => window.api?.getToolProfiles?.(sessionId, chatType, projectId).then(value => { if (alive) setData(value); }).catch(e => { if (alive) setError(e.message); });
    refresh();
    const off = window.api?.onToolProfileChanged?.(event => { if (event.sessionId === sessionId) refresh(); });
    const changed = () => refresh(); window.addEventListener('continuum:tool-profiles-changed', changed);
    return () => { alive = false; off?.(); window.removeEventListener('continuum:tool-profiles-changed', changed); };
  }, [sessionId, chatType, projectId]);
  if (!window.api?.getToolProfiles) return null;
  const selected = !data?.exists && drafts.get(sessionId) || data?.selected?.id || '';
  const profile = data?.profiles.find(p => p.id === selected);
  const pending = data?.exists && (data?.active?.id !== selected || JSON.stringify(data?.active?.groups) !== JSON.stringify(data?.selected?.groups) || data?.active?.discovery !== data?.selected?.discovery);
  return <span className="relative inline-flex min-w-0 items-center gap-1" title={error || `${profile?.label ?? 'Tool profile'} · ~${profile?.estimatedTokens ?? 0} native tool-schema tokens. MCP tools may add more. Changes apply between model requests.`}>
    <select aria-label="Tool profile" value={selected} disabled={!data || busy || !sessionId}
      className="material-control sk-field ui-radius-control max-w-36 min-w-0 cursor-pointer border border-[var(--control-border)] bg-[var(--input)] px-1.5 py-1.5 text-[11px] text-[var(--text-primary)]"
      onChange={async event => {
        const id = event.target.value; setBusy(true); setError('');
        try {
          if (data.exists) await window.api.selectToolProfile(sessionId, id); else drafts.set(sessionId, id);
          setData(await window.api.getToolProfiles(sessionId, chatType, projectId));
        } catch (e) { setError(e.message); } finally { setBusy(false); }
      }}>
      {!data && <option value="">Tools…</option>}
      {data?.profiles.map(p => <option key={p.id} value={p.id}>{p.label}{p.id.startsWith('custom-') ? ' (custom)' : ''} · ~{p.estimatedTokens.toLocaleString()}</option>)}
    </select>
    {pending && <span role="status" className="text-[10px] text-[var(--text-muted)]">Next request</span>}
    {error && <span role="alert" className="absolute bottom-full left-0 z-20 w-64 bg-[var(--surface)] p-2 text-xs text-[var(--error-strong)]">{error}</span>}
  </span>;
}
