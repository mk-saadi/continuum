import React, { useEffect, useState } from 'react';
import { LuShieldCheck } from 'react-icons/lu';
import { SettingsCard } from './SettingsSection';

export default function RememberedToolApprovals({ sessionId, projectId = null, active = true }) {
  const [rules, setRules] = useState([]);
  const [error, setError] = useState('');
  const refresh = () => window.chatAPI.listToolRules(projectId, sessionId).then(setRules);
  useEffect(() => {
    if (!active) return;
    let current = true;
    setRules([]); setError('');
    const update = () => window.chatAPI.listToolRules(projectId, sessionId).then(value => { if (current) setRules(value); })
      .catch(cause => { if (current) setError(cause.message); });
    update();
    window.addEventListener('tool-approvals-changed', update);
    return () => { current = false; window.removeEventListener('tool-approvals-changed', update); };
  }, [sessionId, projectId, active]);
  async function revoke(id) {
    try { await window.chatAPI.deleteToolRule(projectId, id, sessionId); await refresh(); }
    catch (cause) { setError(cause.message); }
  }
  return <SettingsCard icon={LuShieldCheck} title="Saved tool approvals"
    description="Remembered tool approvals. This chat persists here across restarts; All casual chats persists across chats and restarts. Read-only rules still apply.">
    {rules.length ? rules.map(rule => <div key={rule.id} className="flex items-center justify-between gap-3 py-2">
      <div><p>{rule.label || rule.tool}</p><p className="text-xs text-[var(--text-secondary)]">{rule.scope === 'chat' ? 'This chat · Saved' : rule.scope === 'project' ? 'This workspace · Persistent' : 'All casual chats · Persistent'}</p></div>
      <button type="button" className="ui-secondary-button material-control sk-button cursor-pointer px-3 py-1.5" onClick={() => revoke(rule.id)}>Revoke</button>
    </div>) : <p className="text-sm">No remembered tool approvals.</p>}
    {error && <p role="alert">{error}</p>}
  </SettingsCard>;
}
