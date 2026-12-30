import { SelectField } from './FormControls';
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
  return <div className="space-y-1">
    <SelectField label="Tool profile" aria-label="Tool profile" openTop value={selected} disabled={!data || busy || !sessionId}
      placeholder="Loading profiles…"
      items={(data?.profiles ?? []).map(p => ({ value: p.id, label: p.label + (p.id.startsWith('custom-') ? ' (custom)' : ''), description: '~' + p.estimatedTokens.toLocaleString() + ' native tool tokens' }))}
      onChange={async event => {
        const id = event.target.value; setBusy(true); setError('');
        try {
          if (data.exists) await window.api.selectToolProfile(sessionId, id); else drafts.set(sessionId, id);
          setData(await window.api.getToolProfiles(sessionId, chatType, projectId));
        } catch (e) { setError(e.message); } finally { setBusy(false); }
      }} />
    <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
      {profile && <span>~{profile.estimatedTokens.toLocaleString()} native tool tokens</span>}
      {pending && <span role="status">Next request</span>}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}
