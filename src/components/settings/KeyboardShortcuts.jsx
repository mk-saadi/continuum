import React, { useState } from 'react';
import { SHORTCUTS, readShortcuts, saveShortcuts, shortcutBinding, shortcutChord } from '../../lib/keyboardShortcuts.mjs';
import { SettingsCard } from './SettingsSection';

export default function KeyboardShortcuts() {
  const [bindings, setBindings] = useState(readShortcuts);
  const [recording, setRecording] = useState(null);
  const [error, setError] = useState('');
  const update = next => {
    try { saveShortcuts(next); setBindings(next); setError(''); setRecording(null); }
    catch { setError('Could not save keyboard shortcuts.'); }
  };
  return <SettingsCard title="Keyboard shortcuts" description="Select a shortcut and press a new combination with Ctrl (Command on Mac). Escape cancels. Delete clears a binding.">
    {error && <p role="alert" className="text-[var(--error)] text-xs">{error}</p>}
    <div className="divide-y divide-[var(--border)]">
      {SHORTCUTS.map(([id, label]) => <div key={id} className="flex items-center justify-between gap-3 py-2">
        <span className="text-xs">{label}</span>
        <div className="flex items-center gap-2">
          <button type="button" aria-label={`Change shortcut for ${label}`} aria-pressed={recording === id} data-shortcut-recorder={recording === id ? "true" : undefined}
            className="ui-secondary-button material-control sk-button px-3 py-1.5 text-xs cursor-pointer"
            onClick={() => { setRecording(id); setError(''); }}
            onBlur={() => setRecording(null)}
            onKeyDown={event => {
              if (recording !== id) return;
              event.preventDefault(); event.stopPropagation();
              if (event.key === 'Escape') { setRecording(null); setError(''); return; }
              if (event.key === 'Backspace' || event.key === 'Delete') { update({ ...bindings, [id]: '' }); return; }
              const chord = shortcutChord(event);
              if (!chord) return;
              const conflict = SHORTCUTS.find(([other]) => other !== id && shortcutBinding(other, bindings).toLowerCase() === chord.toLowerCase());
              if (conflict || chord.toLowerCase() === 'ctrl+tab' || chord.toLowerCase() === 'ctrl+shift+tab') {
                setError(conflict ? `Already used by ${conflict[1]}.` : 'This combination is reserved for switching tabs.'); return;
              }
              update({ ...bindings, [id]: chord });
            }}>
            {recording === id ? 'Press shortcut…' : shortcutBinding(id, bindings) || 'Unassigned'}
          </button>
          <button type="button" aria-label={`Reset shortcut for ${label}`} className="text-xs underline cursor-pointer"
            onClick={() => { const next = { ...bindings }; delete next[id]; const binding = shortcutBinding(id, next); const conflict = SHORTCUTS.find(([other]) => other !== id && shortcutBinding(other, next).toLowerCase() === binding.toLowerCase()); if (conflict) { setError(`Already used by ${conflict[1]}.`); return; } update(next); }}>Reset</button>
        </div>
      </div>)}
    </div>
    <button type="button" className="ui-secondary-button material-control sk-button px-3 py-2 text-xs cursor-pointer" onClick={() => update({})}>Restore all defaults</button>
  </SettingsCard>;
}
