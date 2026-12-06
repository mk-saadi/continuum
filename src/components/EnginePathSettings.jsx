import React, { useContext, useEffect, useState } from 'react';
import { LuCpu } from 'react-icons/lu';
import { SettingsButton, SettingsCard, SettingsMaterialContext, SettingsMessage } from './settings/SettingsSection';

export default function EnginePathSettings() {
  const material = useContext(SettingsMaterialContext);
  const [paths, setPaths] = useState(null), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    window.api.getConfig().then(config => { if (active) setPaths({ 'llama.cpp': '', basalt: '', ...config.enginePaths }); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  async function save() {
    setBusy(true); setError(''); setMessage('');
    try { const config = await window.api.setEnginePaths(paths); setPaths(config.enginePaths); setMessage('Saved. Applies to the next model load.'); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function browse(kind) {
    try { const result = await window.api.pickDirectory(); if (result) { setPaths(previous => ({ ...previous, [kind]: result })); setMessage(''); } }
    catch (e) { setError(e.message); }
  }
  return <SettingsCard icon={LuCpu} title="Inference engines" description="GGUF models use llama.cpp. Basalt packs use Basalt. Configure each installation separately, or leave it empty to search PATH.">
    <div className="space-y-4">
      {paths && Object.entries({ 'llama.cpp': 'llama.cpp installation', basalt: 'Basalt installation' }).map(([kind, label]) => <div key={kind}>
        <label htmlFor={`engine-path-${kind}`} className="mb-1 block text-xs font-semibold text-[var(--text-primary)]">{label}</label>
        <input id={`engine-path-${kind}`} type="text" className={`${material ? "material-inset sk-well" : "ui-radius-control border border-[var(--border)] bg-[var(--bg-secondary)]"} w-full min-w-0 px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-secondary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)] disabled:opacity-50`} value={paths[kind]} disabled={busy} placeholder="Automatic (PATH)" onChange={e => { setPaths({ ...paths, [kind]: e.target.value }); setMessage(''); }} />
        <div className="mt-3"><SettingsButton disabled={busy} onClick={() => browse(kind)} aria-label={`Browse ${label}`}>Browse</SettingsButton></div>
      </div>)}
    </div>
    <p className="mt-3 text-[11px] leading-relaxed text-[var(--text-muted)]">Choose an installation folder, its bin folder, or enter the executable’s absolute path. Changes apply to the next model load.</p>
    <div className="mt-3"><SettingsButton disabled={!paths || busy} onClick={save}>Save engine paths</SettingsButton></div>
    <SettingsMessage>{error}</SettingsMessage>
    <SettingsMessage tone="success">{message}</SettingsMessage>
  </SettingsCard>;
}
