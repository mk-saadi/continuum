import { headerModelName } from '../lib/headerModelName.mjs';
import { useActiveEffect } from '../context/ViewActivity.jsx';
import React, { useContext, useState } from 'react';
import { LuServer } from 'react-icons/lu';
import { TextField, SelectField } from './FormControls';
import { SettingsMaterialContext, SettingsButton, SettingsCard, SettingsMessage, SettingsStatus } from './settings/SettingsSection';

export default function LocalApiSettings({ embedded = false, engines = [] } = {}) {
  const [selection, setSelection] = useState('');
  const model = engines.find(engine => engine.modelPath === selection) ?? engines[0];
  return <SettingsCard embedded={embedded} icon={LuServer} title="Local API server"
    description={embedded ? undefined : 'OpenAI-compatible access for local apps.'}>
    <div className="space-y-3">
      <SelectField label="Model API" value={model?.modelPath ?? ''} onChange={event => setSelection(event.target.value)}>
        {engines.length ? engines.map(engine => <option key={engine.modelPath} value={engine.modelPath}>{headerModelName(engine.modelName || engine.modelPath)}</option>) : <option value="">Default for future loads</option>}
      </SelectField>
      <ModelApiForm key={`${model?.modelPath ?? 'default'}:${model?.pid ?? ''}`} model={model} engines={engines} embedded={embedded} />
    </div>
  </SettingsCard>;
}
function ModelApiForm({ model, engines, embedded }) {
  const material = useContext(SettingsMaterialContext);
  const [ready, setReady] = useState(false);
  const [draft, setDraft] = useState('');
  const [configuredPort, setConfiguredPort] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useActiveEffect(() => {
    let active = true;
    Promise.resolve().then(() => model ? window.api.getModelApiConfig(model.modelPath) : window.api.getAppSettings()).then(value => {
      if (!active) return;
      const port = model ? value.port : value.apiServerPort;
      setConfiguredPort(port);
      setDraft(port == null ? '' : String(port));
      setReady(true);
    }).catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, []);
  const proposedPort = draft.trim() === '' ? null : Number(draft);
  const conflict = proposedPort !== null && engines.find(engine => engine.modelPath !== model?.modelPath && engine.port === proposedPort);
  const conflictMessage = conflict ? `Port ${proposedPort} belongs to ${conflict.modelName || 'another model'}. Choose a different port.` : '';
  const activePort = model?.port;
  const port = activePort ?? configuredPort;
  const endpoint = port ? `http://127.0.0.1:${port}/v1` : null;
  return <>
    <form className="space-y-3" onSubmit={async event => {
      event.preventDefault();
      if (!ready || busy || conflict) return;
      setBusy(true); setError(''); setNotice('');
      try {
        const saved = model ? await window.api.saveModelApiConfig(model.modelPath, proposedPort) : await window.api.saveAppSettings({ apiServerPort: proposedPort });
        setConfiguredPort(model ? saved.port : saved.apiServerPort);
        setNotice(model ? 'Saved for this model. Applies when it is reloaded; the running endpoint is unchanged.' : 'Saved. Applies on the next engine load.');
      } catch (cause) { setError(cause.message); }
      finally { setBusy(false); }
    }}>
      <TextField label="Port" type="number" min="1" max="65535" step="1" value={draft} disabled={busy || !ready} placeholder="Automatic"
        aria-invalid={Boolean(conflict)} hint="Blank = automatic. Each model needs a different port."
        onChange={event => { setDraft(event.target.value); setNotice(''); setError(''); }} />
      <SettingsMessage>{conflictMessage}</SettingsMessage>
      <SettingsButton type="submit" variant="primary" disabled={busy || !ready || Boolean(conflict)}>{busy ? 'Saving…' : 'Save port'}</SettingsButton>
    </form>
    <div className={`${embedded ? 'engine-api-endpoint' : material ? 'material-inset sk-well' : 'ui-radius-surface border border-[var(--border)] bg-[var(--bg-secondary)]'} mt-3 space-y-2 p-3`}>
      <SettingsStatus active={Boolean(activePort)} className="text-[var(--text-secondary)]">{activePort ? 'Selected model endpoint' : 'Engine stopped · configured URL'}</SettingsStatus>
      <code className="block select-text break-all font-mono text-[11px] text-[var(--text-secondary)]">{endpoint || 'Load the model to get its automatic port.'}</code>
      <SettingsButton disabled={!endpoint} onClick={async () => {
        try { await navigator.clipboard.writeText(endpoint); setError(''); setNotice('OpenAI Base URL copied.'); }
        catch (cause) { setError(cause.message); }
      }}>Copy URL</SettingsButton>
    </div>
    <SettingsMessage tone="success">{notice}</SettingsMessage>
    <SettingsMessage>{error}</SettingsMessage>
  </>;
}
