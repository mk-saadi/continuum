import React, { useEffect, useState } from 'react';
import { CheckboxField, SelectField } from '../FormControls';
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
  const custom = data?.profiles.filter(p => p.id.startsWith('custom-') && (p.projectId ?? null) === projectId) ?? [];
  const groups = data?.groups.filter(group => group.tools.length) ?? [];
  const tokens = n => '~' + n.toLocaleString() + ' tokens';
  const locked = busy || !data;
  return <div className="space-y-4">
    <SettingsCard title="Default profile" description="Individual chat selections override this default.">
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))' }}>
        <SelectField label="Chat type" aria-label="Profile chat type" value={chatType} disabled={busy}
          items={[{value:'casual',label:'Casual'}, {value:'workspace',label:'Workspace'}]}
          onChange={e => { setChatType(e.target.value); setProjectId(null); }}/>
        {chatType === 'workspace' && <SelectField label="Scope" aria-label="Profile workspace scope" value={projectId ?? ''} disabled={busy}
          items={[{value:'',label:'All workspaces'}, ...projects.map(p => ({value:p.id,label:p.name}))]}
          onChange={e => setProjectId(e.target.value || null)}/>}
        <SelectField label="Profile" aria-label="Default tool profile" value={defaultId} disabled={locked}
          items={(data?.profiles ?? []).map(p => ({value:p.id,label:p.label + ' · ' + tokens(p.estimatedTokens)}))}
          onChange={e => setDefaultId(e.target.value)}/>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <SettingsHint>{({none:'Only the app name and time. No tools.', compact:'Essential workspace tools without discovery.', dynamic:'Activate additional tools as needed.', full:'All available tools, respecting MCP Auto and Manual.'})[defaultId] ?? 'Uses your selected groups and discovery setting.'}</SettingsHint>
        <SettingsButton disabled={locked} onClick={() => change(async () => { await window.api.setDefaultToolProfile(chatType, defaultId, projectId); setNotice('Default saved.'); })}>Save default</SettingsButton>
      </div>
    </SettingsCard>
    {notice && <p role="status" className="text-xs text-[var(--text-secondary)]">{notice}</p>}
    {error && <p role="alert" className="text-xs text-[var(--error-strong)]">{error}</p>}
    <SettingsCard title="Custom profiles" description="Choose the tools available in this chat type. Permissions stay separate.">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Edit profile" aria-label="Edit custom profile" value={draft.id ?? ''} disabled={locked}
          items={[{value:'',label:'New custom profile'}, ...custom.map(p => ({value:p.id,label:p.label}))]}
          onChange={e => { setDraft(custom.find(p => p.id === e.target.value) ?? empty); setConfirmDelete(false); setNotice(''); }}/>
        <div><label htmlFor="profile-name" className={settingsLabel}>Name</label>
          <input id="profile-name" aria-label="Custom profile name" placeholder="e.g. Research" className={settingsField} value={draft.label} maxLength={64} disabled={locked} onChange={e => setDraft({ ...draft, label: e.target.value })}/></div>
      </div>
      <div className="mt-3"><CheckboxField label="Allow discovery and activation" checked={draft.discovery} disabled={locked}
        onChange={event => setDraft({ ...draft, discovery: event.target.checked })}/></div>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2 border-y border-[var(--border)] py-3">
        <div aria-live="polite" className="text-sm font-semibold">{estimate ? `~${estimate.estimatedTokens.toLocaleString()} native tool-schema tokens · ${estimate.tools.length} ${estimate.tools.length === 1 ? 'tool' : 'tools'}` : 'Estimating…'}</div>
      <div className="flex flex-wrap gap-2">
        <SettingsButton variant="primary" disabled={locked || !draft.label.trim()} onClick={() => change(async () => { const saved = await window.api.saveToolProfile({ id: draft.id, label: draft.label, groups: draft.groups, discovery: draft.discovery, chatType, projectId }); setDraft(saved); setNotice('Profile saved. Active chats apply changes at their next request.'); })}>{draft.id ? 'Save profile' : 'Create profile'}</SettingsButton>
        {draft.id && !confirmDelete && <SettingsButton disabled={busy} onClick={() => setConfirmDelete(true)}>Delete profile</SettingsButton>}
        {draft.id && confirmDelete && <><SettingsButton disabled={busy} onClick={() => change(async () => { await window.api.deleteToolProfile(draft.id); setDraft(empty); setConfirmDelete(false); setNotice('Profile deleted. Chats using it fall back to their built-in default.'); })}>Confirm delete</SettingsButton><SettingsButton onClick={() => setConfirmDelete(false)}>Cancel</SettingsButton></>}
      </div>
      </div>
      <SettingsHint>Estimates use four characters per token and exclude history, instructions and external MCP tools. Changes apply on the next request and may refresh the cache.</SettingsHint>
      <fieldset className="mt-4"><legend className={settingsLabel}>Tool groups</legend>
        <div className="grid items-start gap-2" style={{gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 240px), 1fr))'}}>
          {groups.map(group => {
            const checked = draft.groups.includes(group.id);
            const label = group.id.replaceAll('_',' ').replace(/^./, c => c.toUpperCase());
            return <div key={group.id} className="material-panel sk-card ui-radius-surface border p-2" style={{borderColor:checked ? 'var(--accent)' : 'var(--border)'}}>
              <CheckboxField label={label} checked={checked} disabled={locked}
                onChange={event => setDraft({ ...draft, groups: event.target.checked ? [...draft.groups, group.id] : draft.groups.filter(g => g !== group.id) })}/>
              <details className="mt-1 px-2 text-xs text-[var(--text-muted)]">
                <summary className="cursor-pointer">{group.tools.length} {group.tools.length === 1 ? 'tool' : 'tools'} · {tokens(group.estimatedTokens)}</summary>
                <ul className="mt-2 space-y-1">{group.tools.map(tool => <li key={tool.name} className="flex justify-between gap-2"><span className="break-all">{tool.name}</span><span>~{tool.tokens.toLocaleString()}</span></li>)}</ul>
              </details>
            </div>;
          })}
        </div>
      </fieldset>
    </SettingsCard>
  </div>;
}
