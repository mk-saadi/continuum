import React, {useState} from 'react';
import {useActiveEffect} from '../context/ViewActivity.jsx';
import {CheckboxField} from './FormControls.jsx';
import SubagentModelSelect from './SubagentModelSelect.jsx';
const roles=[['research','Research'],['workspace_worker','Workspace Worker'],['reviewer','Reviewer']];
export default function DelegationRoleModels() {
  const [inherit,setInherit]=useState(true),[ready,setReady]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('');
  useActiveEffect(()=>{let active=true;window.api.getDelegationRoleModels().then(value=>{if(active){setInherit(value.crewInherit);setReady(true);}}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
  const toggle=async event=>{setSaving(true);try{const next=await window.api.saveDelegationRoleModel({scope:'crew',inherit:event.target.checked});setInherit(next.crewInherit);setError('');}catch(e){setError(e.message);}finally{setSaving(false);}};
  return <div className="space-y-5">
    <section className="space-y-3"><h3 className="text-sm font-semibold">Subagent role models</h3><p className="text-xs text-[var(--text-muted)]">Override the default for a role. Changes apply to newly created members.</p>{roles.map(([role,label])=><SubagentModelSelect key={role} role={role} label={label}/>)}</section>
    <section className="space-y-3"><h3 className="text-sm font-semibold">Crew member models</h3><CheckboxField label="Use subagent model settings" checked={inherit} onChange={toggle} disabled={!ready||saving}/><p className="text-xs text-[var(--text-muted)]">When enabled, Crew follows the subagent model for each role. Existing members keep their model and context.</p>{ready&&!inherit&&roles.map(([role,label])=><SubagentModelSelect key={role} scope="crew" role={role} label={`Crew ${label}`}/>)}</section>
    <p className="text-xs text-[var(--text-muted)]">Reusable workspace Crew roles can select a model for individual members. Existing personas contribute style and instructions; the capability profile still controls access. Team size does not change inference slots.</p>
    {error&&<p role="alert" className="text-xs text-[var(--error)]">{error}</p>}
  </div>;
}
