import React, { useEffect, useState } from 'react';
import { SelectField } from '../FormControls';
import { SettingsCard, SettingsButton, SettingsHint, settingsField, settingsLabel } from './SettingsSection';
import { BUILTIN_MODES, PERMISSION_MODE_LABELS, setCustomModes } from '../../lib/permissionModes.mjs';

const blank = () => ({ label:'', base:'read_only', defaults:{native:'inherit',external:'inherit'}, perTool:{} });
const actions = [
  {value:'inherit',label:'Use preset'}, {value:'allow',label:'Allow'},
  {value:'ask',label:'Ask every time'}, {value:'deny',label:'Deny'},
];
export default function PermissionModesSettings() {
  const [data,setData] = useState({modes:[],tools:[],external:[]});
  const [draft,setDraft] = useState(blank);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  const [confirm,setConfirm] = useState(false);
  const [query,setQuery] = useState('');
  async function refresh() {
    const next = await window.api.getPermissionModes();
    setData(next);
    setCustomModes(next.modes);
  }
  useEffect(() => { refresh().catch(e=>setError(e.message)); }, []);
  function change(next) {
    setDraft(next);
    setConfirm(false);
    setNotice('');
    setError('');
  }
  async function submit(remove) {
    setBusy(true);
    try {
      if (remove) {
        await window.api.deletePermissionMode(draft.id);
        change(blank());
      } else change(await window.api.savePermissionMode(draft));
      await refresh();
      setNotice(remove ? 'Mode deleted. Chats and tasks using it fall back to Read Only.' : 'Saved. Select this mode in a chat or scheduled task.');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  const tools = data.tools.map(key=>({key,label:key,kind:'native'}));
  for (const item of data.external) tools.push({...item,kind:'external'});
  for (const key of Object.keys(draft.perTool)) {
    if (!tools.some(t=>t.key===key)) tools.push({key,label:key+' (offline)',kind:'external'});
  }
  const filter = query.trim().toLowerCase();
  return <div className="space-y-4">
    <SettingsCard title="Custom permission mode" description="Start with a built-in preset. A tool rule overrides its category default.">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Edit mode" aria-label="Edit mode" disabled={busy} value={draft.id ?? ''}
          items={[{value:'',label:'New custom mode'}, ...data.modes.map(m=>({value:m.id,label:m.label}))]}
          onChange={e=>change(data.modes.find(m=>m.id===e.target.value) ?? blank())}/>
        <div><label className={settingsLabel} htmlFor="mode-name">Name</label>
          <input className={settingsField} id="mode-name" maxLength={60} disabled={busy} placeholder="e.g. Review and stage" value={draft.label} onChange={e=>change({...draft,label:e.target.value})}/></div>
        <SelectField label="Base preset" aria-label="Base preset" value={draft.base} disabled={busy}
          items={BUILTIN_MODES.map(value=>({value,label:PERMISSION_MODE_LABELS[value]}))}
          onChange={e=>change({...draft,base:e.target.value})}/>
        <div className="flex items-end"><SettingsHint>{draft.base==='full_access' ? 'Full Access includes unsandboxed host commands. Inherited tools keep that access.' : 'Allow uses workspace safeguards. Commands outside a workspace still need approval.'}</SettingsHint></div>
        {['native','external'].map(kind=><SelectField key={kind} label={kind==='native'?'Native tools':'External MCP tools'} aria-label={kind+' default'} disabled={busy}
          items={actions} value={draft.defaults[kind]} onChange={e=>change({...draft,defaults:{...draft.defaults,[kind]:e.target.value}})}/>)}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <SettingsButton variant="primary" disabled={busy || !draft.label.trim()} onClick={()=>submit(false)}>{draft.id?'Save changes':'Create mode'}</SettingsButton>
        {draft.id && <SettingsButton disabled={busy} onClick={()=>confirm?submit(true):setConfirm(true)}>{confirm?'Confirm deletion':'Delete mode'}</SettingsButton>}
        {confirm && <SettingsButton disabled={busy} onClick={()=>setConfirm(false)}>Cancel</SettingsButton>}
      </div>
      {confirm && <SettingsHint>Chats and tasks using this mode will switch to Read Only.</SettingsHint>}
      {notice && <p role="status" className="mt-2 text-xs">{notice}</p>}
      {error && <p role="alert" className="mt-2 text-xs text-[var(--error-strong)]">{error}</p>}
    </SettingsCard>
    <SettingsCard title="Tool overrides" description="Ask every time requires a fresh decision, even with saved approvals. Deny blocks the tool across profiles.">
      <input className={settingsField} aria-label="Filter tools" placeholder="Filter by tool or MCP server" value={query} onChange={e=>setQuery(e.target.value)}/>
      {['native','external'].map(kind=>{
        const rows = tools.filter(t=>t.kind===kind && t.label.toLowerCase().includes(filter));
        return <section key={kind} className="mt-4">
          <h3 className={settingsLabel}>{kind==='native'?'Native':'External MCP'} · {rows.length}</h3>
          {!rows.length && <SettingsHint>{filter?'No matching tools.':'Connect a server to configure individual MCP tools.'}</SettingsHint>}
          {rows.map(({key,label})=><div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(150px,45%)] items-center gap-3 border-t border-[var(--subtle-border)] py-2">
            <span className="break-all text-xs">{label}</span>
            <SelectField aria-label={label} disabled={busy} value={draft.perTool[key] ?? ''}
              items={[{value:'',label:'Default · '+actions.find(a=>a.value===draft.defaults[kind]).label}, ...actions]}
              onChange={e=>{
                const perTool = {...draft.perTool};
                if (e.target.value) perTool[key]=e.target.value;
                else delete perTool[key];
                change({...draft,perTool});
              }}/>
          </div>)}
        </section>;
      })}
    </SettingsCard>
  </div>;
}
