import React, { useEffect, useRef, useState } from 'react';
import { NumberField, SelectField, TextField, CheckboxField } from './FormControls';
import { LuCpu, LuHardDrive, LuLayers, LuPlay, LuSlidersHorizontal, LuSparkles, LuX } from 'react-icons/lu';
import Tooltip from './Tooltip';
import advancedFields from '../lib/basaltAdvancedFields.json';
import defaults from '../lib/defaultBasaltLoadConfig.json';
import museUnsupportedFields from '../lib/basaltMuseUnsupportedFields.json';

const cardClass = 'model-settings-section sk-surface-panel material-fill sk-fill min-w-0 p-3';
function Section({ Icon, title, description, children, wide = false }) {
  return <section className={`${cardClass}${wide ? ' sm:col-span-2' : ''}`}>
    <div className="mb-3">
      <h3 className="flex items-center gap-2 text-xs font-semibold"><Icon size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />{title}</h3>
      {description && <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">{description}</p>}
    </div>
    <div className={`grid gap-3${wide ? ' sm:grid-cols-2' : ''}`}>{children}</div>
  </section>;
}

export default function BasaltModelSettingsModal({ model, onClose, onLoaded }) {
  const muse = model.architecture === 'museglimmer';
  const visibleAdvancedFields = advancedFields.filter(field => !muse || !museUnsupportedFields.includes(field.key));
  const dialog = useRef(null);
  const [config, setConfig] = useState(null), [remember, setRemember] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    setConfig(null); setError('');
    dialog.current.showModal(); let active = true;
    window.api.getModelLoadConfig(model.id).then(saved => { if (active) { setConfig({ ...defaults, ...saved.config, engine: 'basalt' }); setRemember(saved.remembered); } }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [model.id]);
  const update = (key, value) => setConfig(previous => ({ ...previous, [key]: value }));
  const number = (key, label, min, max, hint) => <NumberField label={label} min={min} max={max} step={1} required hint={hint} value={config[key]} onChange={e => update(key, e.target.value === '' ? '' : Number(e.target.value))} />;
  const optionalNumber = (key, label, min, max, hint, step = 1) => <NumberField label={label} min={min} max={max} step={step} placeholder="Automatic" hint={hint} value={config[key] ?? ''} onChange={e => update(key, e.target.value === '' ? null : Number(e.target.value))} />;
  const advancedField = field => field.kind === 'number'
    ? optionalNumber(field.key, field.label, field.min, field.max, field.hint, field.step ?? 1)
    : field.kind === 'select'
      ? <SelectField label={field.label} hint={field.hint} value={config[field.key] ?? ''} onChange={e => update(field.key, e.target.value || null)}><option value="">Automatic</option>{field.options.map(v => <option key={v} value={v}>{v}</option>)}</SelectField>
      : <TextField label={field.label} hint={field.hint} placeholder="Automatic" value={config[field.key] ?? ''} onChange={e => update(field.key, e.target.value || null)} />;
  async function submit(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const result = await window.api.launchEngine(model.id, { ...config, rememberSettings: remember });
      if (!result?.success) throw new Error(result?.error || 'Could not start Basalt.');
      onLoaded(result); onClose();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const button = 'ui-secondary-button material-control sk-button inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 px-2.5 text-[11px] font-medium h-10 py-0';
  const buttonStyle = { height: 40, minHeight: 40, boxSizing: 'border-box' };
  return <dialog ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) onClose(); }} aria-labelledby="basalt-load-title" className="model-settings-modal sk-surface-floating material-dialog sk-window sk-dialog fixed inset-0 m-auto h-[85dvh] max-h-[85dvh] w-[calc(100%-24px)] max-w-[1000px] overflow-clip p-0">
    <form onSubmit={submit} className="flex h-full min-h-0 flex-col">
      <header className="material-header sk-window-header sk-texture-grain flex shrink-0 items-center justify-between gap-3 px-4 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="material-fill sk-fill grid size-9 shrink-0 place-items-center text-[var(--accent)]"><LuSlidersHorizontal size={18} aria-hidden="true" /></span>
          <div className="min-w-0"><h2 id="basalt-load-title" className="text-sm font-semibold">Model load settings · Basalt</h2>
            <Tooltip content={model.name || model.id}><p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">{model.generalName || model.name || model.id}</p></Tooltip>
          </div>
        </div>
        <button type="button" className="model-modal-icon ui-secondary-button material-control sk-button flex items-center justify-center size-7 cursor-pointer shrink-0" disabled={busy} onClick={onClose} aria-label="Close settings"><LuX size={17} aria-hidden="true" /></button>
      </header>
      <div className="model-settings-body min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-4">
        <p className={`${cardClass} text-[11px] leading-relaxed text-[var(--text-muted)]`}>This .basalt pack loads with Basalt. It contains its own tokenizer, template, and any vision or draft components.</p>
        {error && <p role="alert" className="whitespace-pre-line break-words ui-radius-surface border border-[var(--error)] bg-[var(--surface)] p-3 text-[11px] leading-relaxed text-[var(--error)]">{error}</p>}
        {!config && !error && <p role="status" className="text-sm text-[var(--text-secondary)]">Loading settings…</p>}
        {config && <fieldset disabled={busy} className="grid min-w-0 items-start gap-3 sm:grid-cols-2 disabled:opacity-40">
          <Section Icon={LuCpu} title="Context & GPU" description="Choose conversation capacity and where the model runs." wide>
          {number('contextLength', 'Context length', 256, 2097152, 'Maximum tokens per conversation. Larger contexts need more memory.')}
          <TextField label="GPU numbers" required value={config.basaltGpu} onChange={e => update('basaltGpu', e.target.value)} hint="Numbers from the system GPU inventory, for example 0 or 0,1." />
          <SelectField label="Multiple GPU mode" disabled={!config.basaltGpu.includes(',')} value={muse ? 'split' : config.basaltGpuMode} onChange={e => update('basaltGpuMode', e.target.value)}>{(muse ? ['split'] : ['peer', 'split', 'tensor', 'pool']).map(v => <option key={v} value={v}>{v}</option>)}</SelectField>
          </Section>
          <Section Icon={LuCpu} title="Processing" description="Control simultaneous predictions and CPU usage." wide>
          {number('parallel', 'Concurrent predictions', 1, 64, 'Limit concurrent requests. Each slot can reach the context length; memory admission is controlled by Basalt.')}
          {optionalNumber('threads', 'CPU workers', 1, 1024, 'Leave empty for Basalt to choose workers from the available CPU cores.')}
          </Section>
          <Section Icon={LuLayers} title="KV cache" description="Choose cache precision for conversation memory.">
          <SelectField label="KV cache precision" value={config.basaltKv} onChange={e => update('basaltKv', e.target.value)} hint="Automatic uses the model’s default. Manual formats depend on the model and are validated by Basalt.">{[...new Set(['auto', ...(model.supportedKvFormats ?? ['int8', 'fp16', 'fp8', 'nvfp4', 'q4_0', 'k8v4', 'k8v5']), config.basaltKv])].map(v => <option key={v} value={v} disabled={v !== 'auto' && model.supportedKvFormats && !model.supportedKvFormats.includes(v)}>{v === 'auto' ? 'Automatic (model default)' : v}</option>)}</SelectField>
          </Section>
          <Section Icon={LuSparkles} title="Generation" description="Configure embedded draft and vision components.">
          {optionalNumber('basaltDraftTokens', 'Speculative window (tokens)', 0, 64, (model.mtpLayers || model.hasDraft) ? 'Empty uses the pack default. 0 or 1 disables speculation; larger values include the accepted token and drafts.' : 'No draft component detected. Keep 0 or 1 to disable speculation.')}
          <SelectField label="Vision" value={config.basaltVision} disabled={!model.hasVisionProjector} onChange={e => update('basaltVision', e.target.value)} hint={model.hasVisionProjector ? 'Vision uses additional memory. Off keeps this load text only.' : 'This pack has no embedded vision projector.'}><option value="off">Off</option><option value="cpu">CPU</option><option value="dynamic">Dynamic GPU</option></SelectField>
          </Section>
          <Section Icon={LuHardDrive} title={muse ? "Memory reserves" : "Expert memory"} description={muse ? "Leave memory available for the desktop and runtime." : "Control expert placement and memory reserves."} wide>
          {!muse && <SelectField label="Expert memory" value={config.basaltExpertMemory} onChange={e => update('basaltExpertMemory', e.target.value)} hint="Memory mapping avoids pinning all experts in RAM; disk reads may reduce speed."><option value="mmap">Memory mapped</option><option value="resident">Resident in RAM</option></SelectField>}
          {!muse && number('basaltAdaptEvery', 'Adaptive expert tier interval', 0, 2147483647, '0 disables adaptation and keeps GPU experts fixed, matching your terminal script. A positive number adapts expert placement every N decode windows; 1 adapts every window.')}
          {number('basaltVramReserveMiB', 'GPU reserve (MiB)', 256, 1048576)}
          {!muse && <NumberField label="GPU expert cache count" min={1} max={2147483647} step={1} placeholder="Automatic" value={config.basaltExpertCache ?? ''} onChange={e => update('basaltExpertCache', e.target.value === '' ? null : Number(e.target.value))} hint="Leave empty for automatic. A smaller count leaves more GPU memory for long prompts and other runtime buffers." />}
          {number('basaltRamReserveMiB', 'RAM reserve (MiB)', 0, 1048576)}
          </Section>
          <Section Icon={LuLayers} title="Prompt cache" description="Host prompt snapshots and context checkpoints." wide>
          {number('promptCacheMiB', 'Checkpoint pool (MiB)', 0, 1048576, 'Host memory budget for conversation checkpoints.')}
          {number('contextCheckpoints', 'Prompt checkpoints', 0, 32)}
          </Section>
          <details className="sm:col-span-2 min-w-0">
            <summary className="cursor-pointer py-2 text-xs font-semibold">Advanced Basalt settings</summary>
            <p className="mb-3 text-[11px] text-[var(--text-muted)]">Empty fields use engine defaults. Model-specific options require support from the selected pack and installed engine.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {[...new Set(visibleAdvancedFields.map(field => field.group))].map(group => <Section key={group} Icon={LuSlidersHorizontal} title={group} wide>{visibleAdvancedFields.filter(field => field.group === group).map(field => <React.Fragment key={field.key}>{advancedField(field)}</React.Fragment>)}</Section>)}
            </div>
          </details>
        </fieldset>}
      </div>
      <footer className="material-footer sk-window-footer flex shrink-0 flex-wrap items-center justify-end gap-2 px-4 py-3">
        <div className="mr-auto"><CheckboxField label="Remember settings for this model" checked={remember} disabled={busy || !config} onChange={e => setRemember(e.target.checked)} /></div>
        <button type="button" className={button} style={buttonStyle} disabled={busy || !config} onClick={() => { setConfig({ ...defaults }); setError(''); }}>Reset to defaults</button>
        <button type="button" className={button} style={buttonStyle} disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" style={buttonStyle} className="material-primary sk-button sk-primary inline-flex h-10 cursor-pointer items-center justify-center gap-2 px-3 py-0 text-xs font-semibold" disabled={!config || busy}>{busy ? <LuSparkles size={16} aria-hidden="true" /> : <LuPlay size={16} aria-hidden="true" />}{busy ? 'Starting…' : 'Load model'}</button>
      </footer>
    </form>
  </dialog>;
}
