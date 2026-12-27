import React, { useEffect, useState } from 'react';
import { CheckboxField } from '../FormControls';
import { SettingsCard, SettingsButton, SettingsHint, settingsField, settingsLabel } from './SettingsSection';
const empty = { label: '', groups: [], discovery: false };
export default function ToolProfilesSettings() {
  const [chatType, setChatType] = useState('casual'), [projectId, setProjectId] = useState(null), [projects, setProjects] = useState([]);
  const [data, setData] = useState(null), [draft, setDraft] = useState(empty), [estimate, setEstimate] = useState(null);
  const [defaultId, setDefaultId] = useState('dynamic'), [busy, setBusy] = useState(false), [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const refresh = async () => {
    const value = await window.api.getToolProfiles(null, chatType, projectId); setData(value);
    setDefaultId(value.settings.workspaces[projectId]?.[chatType] ?? value.settings.defaults[chatType]);
  };
  useEffect(() => { window.api?.listProjects?.().then(value => setProjects(Array.isArray(value) ? value : value.projects ?? [])).catch(e => setError(e.message)); }, []);
  useEffect(() => {
    let alive = true; setData(null); setDraft(empty); setNotice(''); setError(''); setConfirmDelete(false);
    window.api.getToolProfiles(null, chatType, projectId).then(value => {
      if (!alive) return; setData(value); setDefaultId(value.settings.workspaces[projectId]?.[chatType] ?? value.settings.defaults[chatType]);
    }).catch(e => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [chatType, projectId]);
  useEffect(() => {
    let alive = true; setEstimate(null);
    const timer = setTimeout(() => window.api.previewToolProfile({ ...draft, chatType, projectId }).then(value => { if (alive) setEstimate(value); }).catch(e => { if (alive) setError(e.message); }), 150);
    return () => { alive = false; clearTimeout(timer); };
  }, [draft.groups, draft.discovery, chatType, projectId]);
  async function change(work) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); await refresh(); window.dispatchEvent(new Event('continuum:tool-profiles-changed')); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const defaultsEstimate = data?.profiles.find(p => p.id === defaultId)?.estimatedTokens;
  return <div className="space-y-3">
    <SettingsCard title="Tool profiles" description="Profiles choose tools and context size. Execution permissions remain in Tools & Permissions.">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={settingsLabel}>Chat type<select aria-label="Profile chat type" className={settingsField} value={chatType} disabled={busy} onChange={e => { setChatType(e.target.value); setProjectId(null); }}>
          <option value="casual">Casual</option><option value="workspace">Workspace</option>
        </select></label>
        {chatType === 'workspace' && <label className={settingsLabel}>Scope<select aria-label="Profile workspace scope" className={settingsField} value={projectId ?? ''} disabled={busy} onChange={e => setProjectId(e.target.value ? e.target.value : null)}>
          <option value="">Global workspace default</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>}
      </div>
      <label className={settingsLabel}>Default profile<select aria-label="Default tool profile" className={settingsField} value={defaultId} disabled={!data || busy} onChange={e => setDefaultId(e.target.value)}>
        {data?.profiles.map(p => <option key={p.id} value={p.id}>{p.label} · ~{p.estimatedTokens.toLocaleString()} native schema tokens</option>)}
      </select></label>
      <div className="mt-2 flex flex-wrap items-center gap-3"><SettingsButton disabled={!data || busy} onClick={() => change(async () => { await window.api.setDefaultToolProfile(chatType, defaultId, projectId); setNotice('Default saved. Chat selections take precedence.'); })}>Save default</SettingsButton>
        <span className="text-xs text-[var(--text-muted)]">~{(defaultsEstimate ?? 0).toLocaleString()} native tool-schema tokens</span></div>
      <SettingsHint>None keeps only Continuum’s name and current time. Dynamic starts small and can activate tools. Workspace Compact keeps essentials; Full exposes all available tools. Full respects MCP Auto/Manual and disabled integrations.</SettingsHint>
    </SettingsCard>
    <SettingsCard title="Custom profile" description="Select groups for a fixed tool list, or allow discovery to add optional tools when needed.">
      <label className={settingsLabel}>Edit profile<select aria-label="Edit custom profile" className={settingsField} value={draft.id ?? ''} disabled={busy || !data} onChange={e => { setDraft(data.profiles.find(p => p.id === e.target.value) ?? empty); setConfirmDelete(false); setNotice(''); }}>
        <option value="">New custom profile</option>{data?.profiles.filter(p => p.id.startsWith('custom-') && (p.projectId ?? null) === projectId).map(p => <option key={p.id} value={p.id}>{p.label}{p.projectId ? ' (workspace)' : ''}</option>)}
      </select></label>
      <label className={settingsLabel}>Name<input aria-label="Custom profile name" className={settingsField} value={draft.label} maxLength={64} disabled={busy} onChange={e => setDraft({ ...draft, label: e.target.value })}/></label>
      <CheckboxField label="Allow discovery and activation" checked={draft.discovery} disabled={busy} onChange={event => setDraft({ ...draft, discovery: event.target.checked })}/>
      <fieldset className="mt-3 space-y-2"><legend className={settingsLabel}>Tool groups</legend>
        {data?.groups.map(group => <div key={group.id} className="material-panel sk-card ui-radius-surface border border-[var(--border)] p-2">
          <CheckboxField label={`${group.id.replaceAll('_', ' ')} · ~${group.estimatedTokens.toLocaleString()} tokens`} checked={draft.groups.includes(group.id)} disabled={busy || !group.tools.length}
            onChange={event => setDraft({ ...draft, groups: event.target.checked ? [...draft.groups, group.id] : draft.groups.filter(g => g !== group.id) })}/>
          <details className="ml-6 text-[11px] text-[var(--text-muted)]"><summary className="cursor-pointer">{group.tools.length} tools</summary>
            <ul className="mt-1 space-y-1">{group.tools.map(tool => <li key={tool.name} className="flex justify-between gap-2"><span>{tool.name}</span><span>~{tool.tokens.toLocaleString()}</span></li>)}</ul>
          </details>
        </div>)}
      </fieldset>
      <div aria-live="polite" className="my-3 text-sm font-semibold">{estimate ? `~${estimate.estimatedTokens.toLocaleString()} native tool-schema tokens · ${estimate.tools.length} tools` : 'Estimating…'}</div>
      <SettingsHint>Estimates use schema characters ÷ 4, not a model tokenizer. Shared groups are counted once. System instructions/history are excluded; MCP schemas and actual availability can change the total. Profile changes apply between requests and may refresh the prompt cache.</SettingsHint>
      <div className="mt-3 flex flex-wrap gap-2">
        <SettingsButton variant="primary" disabled={busy || !draft.label.trim()} onClick={() => change(async () => { const saved = await window.api.saveToolProfile({ id: draft.id, label: draft.label, groups: draft.groups, discovery: draft.discovery, chatType, projectId }); setDraft(saved); setNotice('Profile saved. Active chats apply changes at their next request.'); })}>{draft.id ? 'Save profile' : 'Create profile'}</SettingsButton>
        {draft.id && !confirmDelete && <SettingsButton disabled={busy} onClick={() => setConfirmDelete(true)}>Delete profile</SettingsButton>}
        {draft.id && confirmDelete && <><SettingsButton disabled={busy} onClick={() => change(async () => { await window.api.deleteToolProfile(draft.id); setDraft(empty); setConfirmDelete(false); setNotice('Profile deleted. Chats using it fall back to their built-in default.'); })}>Confirm delete</SettingsButton><SettingsButton onClick={() => setConfirmDelete(false)}>Cancel</SettingsButton></>}
      </div>
    </SettingsCard>
    {notice && <p role="status" className="text-xs text-[var(--text-secondary)]">{notice}</p>}
    {error && <p role="alert" className="text-xs text-[var(--error-strong)]">{error}</p>}
  </div>;
}
