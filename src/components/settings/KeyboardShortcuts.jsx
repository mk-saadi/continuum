import React, { useEffect, useState } from 'react';
import { SHORTCUTS, readShortcuts, saveShortcuts, shortcutBinding, shortcutChord } from '../../lib/keyboardShortcuts.mjs';
import { SettingsCard } from './SettingsSection';

export default function KeyboardShortcuts() {
  const [bindings, setBindings] = useState(readShortcuts);
  const [recording, setRecording] = useState(null);
  const [error, setError] = useState('');
  const [floating,setFloating] = useState(null);
  const companion = window.desktopCompanion;
  useEffect(() => {
    if (companion?.preferences) companion.preferences().then(setFloating).catch(e=>setError(e.message));
  },[companion]);
  const saveFloating = async patch => {
    try { setFloating(await companion.preferences(patch)); setRecording(null); setError(''); }
    catch (e) { setError(e.message); }
  };
  const globalId = 'floating-chat';
  const globalChord = floating?.shortcut.replace(/^CommandOrControl/i,'Ctrl') ?? '';
  const entries = floating ? [[globalId, 'Floating window (global)'], ...SHORTCUTS] : SHORTCUTS;
  const display = (id, map=bindings) => id === globalId ? globalChord : shortcutBinding(id,map);
  const normalize = chord => chord.toLowerCase().replace(/\+ $/,'+space');
  const assign = (id,chord,reset=false) => {
    const conflict = chord && entries.find(([other])=>other !== id && normalize(display(other)) === normalize(chord));
    if (conflict || ['ctrl+tab','ctrl+shift+tab'].includes(normalize(chord))) {
      setError(conflict ? 'Already used by '+conflict[1]+'.' : 'This combination is reserved for switching tabs.');
      return;
    }
    if (id === globalId) {
      void saveFloating({shortcut:chord.replace(/^Ctrl/,'CommandOrControl').replace(/\+ $/,'+Space')});
    } else {
      const next = {...bindings,[id]:chord};
      if (reset) delete next[id];
      update(next);
    }
  };
  const update = next => {
    try { saveShortcuts(next); setBindings(next); setError(''); setRecording(null); }
    catch { setError('Could not save keyboard shortcuts.'); }
  };
  return <SettingsCard title="Keyboard shortcuts" description="Select a shortcut and press a new combination with Ctrl (Command on Mac). Escape cancels. Delete clears a binding.">
    {error && <p role="alert" className="text-[var(--error)] text-xs">{error}</p>}
    <div className="divide-y divide-[var(--border)]">
      {entries.map(([id, label]) => <div key={id} className="flex items-center justify-between gap-3 py-2">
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
              if (event.key === 'Backspace' || event.key === 'Delete') { assign(id,''); return; }
              const chord = shortcutChord(event);
              if (!chord) return;
              assign(id,chord);
            }}>
            {recording === id ? 'Press shortcut…' : display(id) || 'Unassigned'}
          </button>
          <button type="button" aria-label={`Reset shortcut for ${label}`} className="text-xs underline cursor-pointer"
            onClick={() => assign(id,id===globalId ? 'Ctrl+Shift+Space' : shortcutBinding(id,{}),true)}>Reset</button>
        </div>
      </div>)}
    </div>
    <button type="button" className="ui-secondary-button material-control sk-button px-3 py-2 text-xs cursor-pointer" onClick={async () => {
      if (floating) {
        try { setFloating(await companion.preferences({shortcut:'CommandOrControl+Shift+Space'})); }
        catch(e) { setError(e.message); return; }
      }
      update({});
    }}>Restore all defaults</button>
    {floating?.shortcut && !floating.registered && <p role="alert">Global shortcut unavailable. Choose another combination.</p>}
  </SettingsCard>;
}
