import { FiChevronRight } from 'react-icons/fi';
import React, { useEffect, useRef, useState } from 'react';
import { TextField, TextAreaField, SelectField } from '../FormControls';
import { SettingsButton, SettingsCard, SettingsHint, SettingsMessage } from './SettingsSection';
import CharacteristicsFields from './CharacteristicsFields';
import { optimizeImage } from '../../utils/imageUtils.mjs';

const blank = () => ({ name: '', description: '', system_prompt: '', avatar_url: null, model_id: null, characteristics: {} });
export default function PersonaLibrary({ models = [] }) {
  const [personas, setPersonas] = useState([]);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [discardTarget, setDiscardTarget] = useState(null);
  const locked = useRef(false);
  const refresh = async () => setPersonas(await window.api.listAgents());
  useEffect(() => { refresh().catch(error => setError(error.message)); }, []);
  function edit(next) {
    if (dirty) { setDiscardTarget({ next }); return; }
    setDraft(next); setDirty(false); setDiscardTarget(null); setError(''); setStatus(''); setConfirmDelete(null);
  }
  function patch(value) { setDraft(previous => ({ ...previous, ...value })); setDirty(true); }
  async function change(action, message) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError(''); setStatus('');
    try {
      const result = await action();
      await refresh();
      window.dispatchEvent(new Event('personas-changed'));
      setStatus(message);
      return result;
    } catch (error) { setError(error.message); return false; }
    finally { locked.current = false; setBusy(false); }
  }
  async function save(event) {
    event.preventDefault();
    const result = await change(() => draft.id ? window.api.updateAgent(draft.id, draft) : window.api.createAgent(draft), 'Persona saved. Select it from the chat sidebar.');
    if (result) { setDraft(null); setDirty(false); }
  }
  async function upload(event) {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file || locked.current) return;
    if (file.size > 20 * 1024 * 1024) { setError('Choose an image smaller than 20 MB.'); return; }
    locked.current = true; setBusy(true); setError('');
    try { patch({ avatar_url: await optimizeImage(file, 128, 128) }); }
    catch (error) { setError(error.message); }
    finally { locked.current = false; setBusy(false); }
  }
  return <SettingsCard title="Saved personas" description="Reusable identities and response preferences. Choose one from the right sidebar for a conversation.">
    <div className="space-y-3">
      <SettingsButton disabled={busy} onClick={() => edit(blank())}>Create persona</SettingsButton>
      <ul className="divide-y divide-[var(--border)]">
        {personas.map(persona => <li key={persona.id} className="flex flex-wrap items-center gap-3 py-3">
          {persona.avatar_url && <img src={persona.avatar_url} alt="" className="size-9 rounded object-cover" />}
          <div className="min-w-0 flex-1"><p className="text-xs font-semibold break-words">{persona.name}</p><p className="text-[11px] text-[var(--text-muted)] break-words">{persona.description}</p></div>
          <SettingsButton aria-label={`Edit ${persona.name}`} disabled={busy} onClick={() => edit({ ...persona })}>Edit</SettingsButton>
          <SettingsButton aria-label={`Duplicate ${persona.name}`} disabled={busy} onClick={() => change(() => window.api.duplicateAgent(persona.id), 'Persona duplicated.')}>Duplicate</SettingsButton>
          <SettingsButton aria-label={`Delete ${persona.name}`} disabled={busy} onClick={async () => {
            if (confirmDelete !== persona.id) { setConfirmDelete(persona.id); return; }
            const result = await change(() => window.api.deleteAgent(persona.id), 'Persona deleted. Existing chats keep their saved copy.');
            if (result) { setConfirmDelete(null); if (draft?.id === persona.id) { setDraft(null); setDirty(false); } }
          }}>{confirmDelete === persona.id ? 'Confirm delete' : 'Delete'}</SettingsButton>
        </li>)}
      </ul>
      {!personas.length && <SettingsHint>No saved personas yet. Create one to use across conversations.</SettingsHint>}
      {discardTarget && <div role="alert" className="space-y-2"><p>Discard unsaved persona changes?</p><SettingsButton disabled={busy} onClick={() => { setDraft(discardTarget.next); setDirty(false); setDiscardTarget(null); }}>Discard changes</SettingsButton> <SettingsButton onClick={() => setDiscardTarget(null)}>Keep editing</SettingsButton></div>}
      {draft && <form onSubmit={save} className="space-y-3 border-t border-[var(--border)] pt-3">
        <h4 className="text-sm font-semibold">{draft.id ? 'Edit persona' : 'New persona'}</h4>
        <TextField label="Persona name" required maxLength={120} value={draft.name} disabled={busy} onChange={event => patch({ name: event.target.value })} />
        <TextField label="Description" maxLength={2000} value={draft.description || ''} disabled={busy} onChange={event => patch({ description: event.target.value })} />
        <label className="block text-xs font-semibold">Persona avatar<input className="mt-2 block w-full text-xs" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={upload} /></label>
        {draft.avatar_url && <div className="flex items-center gap-3"><img src={draft.avatar_url} alt="Persona avatar preview" className="size-12 rounded object-cover" /><SettingsButton disabled={busy} onClick={() => patch({ avatar_url: null })}>Remove avatar</SettingsButton></div>}
        <CharacteristicsFields value={draft.characteristics} disabled={busy} onChange={characteristics => patch({ characteristics })} />
        <TextAreaField label="Custom instructions" hint="Describe the role, personality, speech, or behavior you want." maxLength={32000} rows={6} value={draft.system_prompt} disabled={busy} onChange={event => patch({ system_prompt: event.target.value })} />
        <details className="group/persona-advanced"><summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-semibold [&::-webkit-details-marker]:hidden"><FiChevronRight aria-hidden="true" className="shrink-0 transition-transform group-open/persona-advanced:rotate-90" />Advanced</summary><div className="mt-3"><SelectField label="Preferred model" value={draft.model_id || ''} disabled={busy} onChange={event => patch({ model_id: event.target.value || null })}><option value="">Keep the current model</option>{draft.model_id && !models.some(model => model.id === draft.model_id) && <option value={draft.model_id}>{draft.model_id} (unavailable)</option>}{models.map(model => <option key={model.id} value={model.id}>{model.name || model.id}</option>)}</SelectField></div></details>
        <SettingsHint>Changes to this library do not change saved copies in existing chats. Use Reapply persona in the sidebar to update a chat.</SettingsHint>
        <div className="flex gap-2"><SettingsButton type="submit" variant="primary" disabled={busy || !draft.name.trim()}>Save persona</SettingsButton><SettingsButton disabled={busy} onClick={() => edit(null)}>Cancel</SettingsButton></div>
      </form>}
      <SettingsMessage>{error}</SettingsMessage><SettingsMessage tone="info">{status}</SettingsMessage>
    </div>
  </SettingsCard>;
}
