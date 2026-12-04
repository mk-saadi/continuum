import { useActiveEffect } from "../../context/ViewActivity.jsx";
import React, { useState } from 'react';
import { FiClock } from 'react-icons/fi';
import { CheckboxField } from '../FormControls';
import { SettingsCard, SettingsMessage } from './SettingsSection';

export default function LocalTaskBackgroundSettings() {
  const [settings, setSettings] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useActiveEffect(() => {
    let live = true;
    window.api?.localTaskBackground?.get().then(value => { if (live) setSettings(value); }).catch(cause => { if (live) setError(cause.message); });
    return () => { live = false; };
  }, []);
  async function save(key, value) {
    setBusy(true); setError('');
    try { setSettings(await window.api.localTaskBackground.save({[key]:value})); } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  }
  return <SettingsCard icon={FiClock} title="Startup & background" description="Tasks run on this PC while Continuum is running. Sleep and shutdown delay execution until the app resumes, following each task’s missed-run setting.">
    <div className="space-y-3">
      <CheckboxField label="Keep running in tray when the main window closes" checked={settings?.keepRunningInTray ?? false} disabled={!settings || busy} onChange={event => save('keepRunningInTray', event.target.checked)} hint="Use Quit Continuum in the tray menu to stop the app and its tasks." />
      <CheckboxField label="Start Continuum at login" checked={settings?.startAtLogin ?? false} disabled={!settings?.loginAvailable || busy} onChange={event => save('startAtLogin', event.target.checked)} hint={settings?.loginAvailable ? 'Starts the local app after you sign in.' : 'Available in the installed desktop app.'} />
      {error && <SettingsMessage tone="error">{error}</SettingsMessage>}
    </div>
  </SettingsCard>;
}
