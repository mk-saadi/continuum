import React, { useId } from 'react';
import { SelectField } from '../FormControls';
import options from '../../lib/personalityOptions.json';

export default function CharacteristicsFields({ value = {}, onChange, disabled = false, inherit = false }) {
  const id = useId();
  return <div className="divide-y divide-[var(--border)]">
    {Object.entries(options).map(([key, definition]) => <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(120px,180px)] items-center gap-3 py-2 first:pt-0 last:pb-0">
      <label htmlFor={`${id}-${key}`} className="text-xs">{definition.label}</label>
      <SelectField id={`${id}-${key}`} aria-label={definition.label} value={value[key] ?? (inherit ? '' : 'default')} disabled={disabled}
        onChange={event => {
          const next = { ...value };
          if (event.target.value === '') delete next[key]; else next[key] = event.target.value;
          onChange(next);
        }}>
        {inherit && <option value="">Use global setting</option>}
        {Object.entries(definition.options).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </SelectField>
    </div>)}
  </div>;
}
