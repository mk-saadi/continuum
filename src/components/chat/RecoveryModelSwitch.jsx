import React, { useEffect, useRef, useState } from 'react';
import { prepareRecoveryModel } from '../../lib/prepareRecoveryModel.mjs';

export default function RecoveryModelSwitch({ controls, currentModel, onSwitch }) {
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);
  const [metadata, setMetadata] = useState([]);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    window.api?.getCloudModelMetadata?.().then(rows => {
      if (active) setMetadata(Array.isArray(rows) ? rows : []);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const choices = new Map();
  for (const model of controls?.models ?? []) {
    if (model.id && !model.id.startsWith('cloud:'))
      choices.set(model.id, { label: model.name || model.id.split('/').pop(), local: true });
  }
  for (const provider of controls?.cloudProviders ?? []) {
    if (!provider.configured) continue;
    const ids = new Set([provider.modelId, provider.model,
      ...metadata.filter(row => row.providerId === provider.id).map(row => row.modelId)].filter(id => typeof id === 'string' && id));
    for (const id of ids) choices.set(`cloud:${provider.id}:${id}`, { label: `${provider.name || provider.id} · ${id}`, local: false });
  }
  choices.delete(currentModel);
  const change = async () => {
    if (!selected || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      if (choices.get(selected)?.local) {
        await prepareRecoveryModel(selected, {
          api: window.terminalAPI,
          load: controls?.onLoadModel ? id => controls.onLoadModel(id, { throwOnError: true }) : null,
          signal: controller.signal,
        });
      }
      controller.signal.throwIfAborted();
      await onSwitch(selected);
    } catch (failure) { if (!controller.signal.aborted) setError(failure.message || 'Could not switch models.'); }
    finally { pending.current = null; if (!controller.signal.aborted) setBusy(false); }
  };
  return <div className="mt-3 flex flex-wrap items-center gap-2">
    <select aria-label="Recovery model" value={selected} disabled={busy}
      className="max-w-full rounded border bg-[var(--surface)] px-2 py-1"
      onChange={event => setSelected(event.target.value)}>
      <option value="">Choose another model…</option>
      <optgroup label="Cloud models">
        {[...choices].filter(([, item]) => !item.local).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
      </optgroup>
      <optgroup label="Installed local models">
        {[...choices].filter(([, item]) => item.local).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
      </optgroup>
    </select>
    <button type="button" disabled={!selected || busy} onClick={change}
      className="rounded border px-3 py-1 disabled:opacity-40">
      {busy ? 'Preparing model…' : choices.get(selected)?.local ? 'Use / load local model' : 'Switch cloud model'}
    </button>
    {error && <p role="alert">{error}</p>}
  </div>;
}
