import CharacteristicsFields from './settings/CharacteristicsFields';
import React, { useContext, useEffect, useState } from 'react';
import { FiChevronRight } from 'react-icons/fi';
import { LuChevronDown, LuSlidersHorizontal } from 'react-icons/lu';
import { SliderField, KnobField, NumberField, TextAreaField } from './FormControls';
import {
  SettingsMaterialContext,
  SettingsButton,
  SettingsCheckRow,
  SettingsHint,
  SettingsMessage,
  settingsCard,
} from './settings/SettingsSection';

const controls = [
  ['temperature', 'Temperature', 0, 2, 0.05], ['topP', 'Top-P', 0, 1, 0.05],
  ['repeatPenalty', 'Repeat penalty', 1, 1.5, 0.01],
  ['minP', 'Min-P', 0, 1, 0.01],
  ['presencePenalty', 'Presence penalty', -2, 2, 0.01],
  ['frequencyPenalty', 'Frequency penalty', -2, 2, 0.01],
  ['topK', 'Top-K', 1, 100, 1],
  ['maxTokens', 'Max tokens', -1, undefined, 1],
];
export default function ModelProfileSettings({ modelPath, section = 'all', heading, nested = false, samplingControl = 'slider', initiallyOpen = false }) {
  const material = useContext(SettingsMaterialContext);
  const [open, setOpen] = useState(initiallyOpen);
  const [effective, setEffective] = useState(null);
  const [patch, setPatch] = useState({});
  const [modelCharacteristics, setModelCharacteristics] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    window.api?.getEffectiveSettings?.(null, modelPath).then(result => {
      if (active) { setEffective(result.effective); setModelCharacteristics(result.characteristicsOverrides || {}); setPatch({}); }
    }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [open, modelPath]);
  async function save(reset = false) {
    setSaving(true); setError('');
    try {
      await window.api.saveProfileSettings(modelPath, reset ? null : patch);
      const result = await window.api.getEffectiveSettings(null, modelPath);
      setEffective(result.effective); setModelCharacteristics(result.characteristicsOverrides || {}); setPatch({});
      window.dispatchEvent(new Event('generation-settings-changed'));
    } catch (error) { setError(error.message); }
    finally { setSaving(false); }
  }
  const label = section === 'personalization' ? (modelPath ? 'Response preferences' : 'Default response preferences') : section === 'all' ? 'Memory, prompt & sampling' : section === 'memory'
    ? (modelPath ? 'Model memory overrides' : 'Global memory defaults')
    : (modelPath ? 'Model default prompt & sampling' : 'Global default prompt & sampling');
  return <details className={`${material ? `material-panel sk-panel ${nested ? "material-fill sk-fill" : ""} p-3` : settingsCard} group`} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-semibold text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
      <span className="flex min-w-0 items-center gap-2">
        <LuSlidersHorizontal size={16} aria-hidden="true" className="shrink-0 text-[var(--accent)]" />
        <span className="truncate">{heading ? `${heading} — ${label}` : label}</span>
      </span>
      <LuChevronDown size={14} aria-hidden="true" className="shrink-0 text-[var(--text-muted)] transition-transform duration-200 group-open:rotate-180" />
    </summary>
    {open && effective && <div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3">
      {section !== 'generation' && section !== 'personalization' && <SettingsCheckRow role="switch" label="Enable Memory (Facts & Past Chats)" disabled={saving}
        checked={patch.memoryEnabled ?? effective.memoryEnabled ?? true}
        onChange={event => setPatch(value => ({ ...value, memoryEnabled: event.target.checked }))} />}
      {section === 'personalization' && <CharacteristicsFields value={patch.characteristics ?? (modelPath ? modelCharacteristics : effective.characteristics)} inherit={!!modelPath} disabled={saving}
        onChange={characteristics => setPatch(value => ({ ...value, characteristics }))} />}
      {section !== 'memory' && <TextAreaField label={modelPath ? 'Model Default System Prompt' : 'Global Default System Prompt'}
        value={patch.systemPrompt ?? effective.systemPrompt} maxLength={32000} rows={4} disabled={saving}
        onChange={event => setPatch(value => ({ ...value, systemPrompt: event.target.value }))} />}
      {section !== 'memory' && <details className="group/advanced-generation space-y-3"><summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-semibold [&::-webkit-details-marker]:hidden"><FiChevronRight aria-hidden="true" className="shrink-0 transition-transform group-open/advanced-generation:rotate-90" />Advanced generation</summary><div className={samplingControl === 'knob' ? 'grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4' : 'space-y-3'}>{controls.map(([key, itemLabel, min, max, step]) => {
        const numeric = key === 'maxTokens' || key === 'topK';
        const Control = numeric ? NumberField : samplingControl === 'knob' ? KnobField : SliderField;
        return <Control className={samplingControl === 'knob' && numeric ? 'col-span-full' : undefined} {...(!numeric && samplingControl === 'knob' ? { snapStep: 0.05 } : {})} key={key} label={itemLabel} min={min} max={max} step={step} disabled={saving}
          value={patch[key] ?? effective[key]} {...(numeric ? {} : { valueLabel: patch[key] ?? effective[key] })}
          onChange={event => setPatch(value => ({ ...value, [key]: event.target.value === '' ? '' : Number(event.target.value) }))} />;
      })}</div></details>}
      <SettingsHint>Only edited fields are saved. Unset model fields inherit global defaults. {section !== 'memory' && 'Max tokens: -1 means unlimited.'}</SettingsHint>
      <div className="flex flex-wrap items-center gap-2">
        <SettingsButton type="button" variant="primary" disabled={saving || !Object.keys(patch).length} onClick={() => save()}>Save defaults</SettingsButton>
        {modelPath && <SettingsButton type="button" disabled={saving} onClick={() => save(true)}>Inherit all global defaults</SettingsButton>}
      </div>
      <SettingsMessage>{error}</SettingsMessage>
    </div>}
    {!open && error && <SettingsMessage>{error}</SettingsMessage>}
  </details>;
}
