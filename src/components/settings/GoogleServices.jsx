import React, { useState, useEffect } from 'react';
import {
  LuCalendar,
  LuMail,
  LuHardDrive,
  LuCopy,
  LuCheck,
} from 'react-icons/lu';
import { SelectField, TextField } from '../FormControls';
import {
  SettingsButton, SettingsCard, SettingsCheckRow, SettingsHint,
  SettingsMessage, SettingsStatus,
} from './SettingsSection';

const services = [
  [
    'calendar',
    'Calendar',
    LuCalendar,
    'View and edit events, find meeting times and respond to invitations. The Calendar page shows your primary calendar.',
  ],
  ['gmail', 'Gmail', LuMail, 'Read, send, archive, label, mark and move messages to Trash.'],
  [
    'drive',
    'Drive & Docs',
    LuHardDrive,
    'Work with files created or opened through Continuum. Shared drive discovery requires Full Drive access.',
  ],
];
export default function GoogleServices() {
  const [saved, setSaved] = useState(null),
    [draft, setDraft] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [copied, setCopied] = useState(false);
  function load(value) {
    setSaved(value);
    setDraft(value);
    setCopied(false);
  }
  useEffect(() => {
    window.api
      .googleStatus()
      .then(load)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!saved?.link) return;
    const timer = setInterval(
      () =>
        window.api
          .googleStatus()
          .then((v) => {
            if (!v.link) load(v);
          })
          .catch((e) => setError(e.message)),
      1000,
    );
    return () => clearInterval(timer);
  }, [saved]);
  async function run(fn) {
    setBusy(true);
    setError('');
    try {
      load(await fn());
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (!draft) return error ? <SettingsMessage>{error}</SettingsMessage> : <SettingsHint>Loading…</SettingsHint>;
  const change = (patch) => setDraft({ ...draft, ...patch });
  const toggle = (field, k) =>
    change({
      [field]: draft[field].includes(k)
        ? draft[field].filter((x) => x !== k)
        : [...draft[field], k],
    });
  const dirty = draft !== saved;
  const locked = busy || !!saved.link;
  return (
    <>
      <SettingsCard
        title="Desktop OAuth credentials"
        description="Credentials are encrypted on this device."
        action={
          <SettingsStatus active={saved.connected || !!saved.link} pulse={!!saved.link}>
            {saved.link ? 'Waiting for Google…' : saved.connected ? 'Connected' : 'Disconnected'}
          </SettingsStatus>
        }
      >
        <details open={!saved.clientId} className="mb-3 text-[11px] leading-relaxed text-[var(--text-secondary)]">
          <summary className="cursor-pointer text-xs font-medium">Google Cloud setup</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Enable the API and MCP API for each service you use (Calendar, Gmail, Drive and Docs).</li>
            <li>Add your test account. Create a <b>Desktop app</b> OAuth client and enable <b>Use this client for an AI-powered agent</b>.</li>
            <li>Enter your credentials, choose at least one service and save settings. Click Log in, then copy the login link into your browser.</li>
          </ol>
          <SettingsHint>In Testing, access can expire after seven days. For regular use, consider publishing the consent screen to Production.</SettingsHint>
        </details>
        <div className="flex flex-wrap gap-3">
          <TextField
            className="min-w-0 flex-[2_1_18rem]"
            label="Client ID"
            disabled={locked}
            autoComplete="off"
            placeholder="…apps.googleusercontent.com"
            value={draft.clientId || ''}
            onChange={(e) => change({ clientId: e.target.value })}
          />
          <TextField
            className="min-w-0 flex-[1_1_14rem]"
            label="Client secret"
            disabled={locked}
            type="password"
            autoComplete="new-password"
            placeholder={saved.clientId ? 'Saved securely · leave blank to keep' : 'Enter your client secret'}
            value={draft.secret || ''}
            onChange={(e) => change({ secret: e.target.value })}
          />
        </div>
        {saved.calendarReconnect && (
          <SettingsMessage tone="info">Reconnect to grant permission to list your Google calendars.</SettingsMessage>
        )}
        {saved.gmailReconnect && (
          <SettingsMessage tone="info">Reconnect to grant Gmail permission to organize and trash messages.</SettingsMessage>
        )}
      </SettingsCard>
      {services.map(([k, label, Icon, hint]) => {
        const enabled = draft.enabled.includes(k);
        return (
          <SettingsCard
            key={k}
            icon={Icon}
            title={label}
            description={hint}
            action={
              <SettingsCheckRow
                label="Enabled"
                aria-label={`Enable ${label}`}
                checked={enabled}
                disabled={locked}
                onChange={() => toggle('enabled', k)}
              />
            }
          >
            {enabled && (
              <div className="space-y-2">
                {k === 'drive' && (
                  <SettingsCheckRow
                    label="Request full Drive access, including existing files"
                    checked={!!draft.fullDrive}
                    disabled={locked}
                    onChange={() => change({ fullDrive: !draft.fullDrive })}
                  />
                )}
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
                  {[
                    ['askReads', 'Reads', true],
                    ['allow', 'Changes', false],
                  ].map(([field, text, invert]) => (
                    <SelectField
                      key={field}
                      label={text}
                      disabled={locked}
                      value={draft[field].includes(k) !== invert ? 'allow' : 'ask'}
                      onChange={(event) => {
                        const shouldInclude = (event.target.value === "allow") !== invert;
                        if (draft[field].includes(k) !== shouldInclude) toggle(field, k);
                      }}
                    >
                      <option value="ask">Ask</option>
                      <option value="allow">Always allow</option>
                    </SelectField>
                  ))}
                </div>
              </div>
            )}
          </SettingsCard>
        );
      })}
      <SettingsHint>Google may ask you to confirm actions separately.</SettingsHint>
      {dirty && saved.connected && (
        <SettingsMessage tone="info">Changing credentials or service scopes requires a new login.</SettingsMessage>
      )}
      {!saved.link && (
        <fieldset disabled={busy} className="flex flex-wrap gap-2">
          <SettingsButton
            variant={dirty ? 'primary' : 'secondary'}
            disabled={!dirty}
            onClick={() => run(() => window.api.googleConfigure(draft))}
          >
            Save settings
          </SettingsButton>
          {saved.clientId && !dirty && saved.enabled.length > 0 && (
            <SettingsButton
              variant="primary"
              onClick={() => run(window.api.googleLogin)}
            >
              {saved.connected ? 'Reconnect' : 'Log in'}
            </SettingsButton>
          )}
          {saved.clientId && (
            <SettingsButton
              onClick={() => {
                if (
                  window.confirm(
                    'Remove saved credentials and disconnect all Google services?',
                  )
                )
                  run(window.api.googleDisconnect);
              }}
            >
              Disconnect
            </SettingsButton>
          )}
        </fieldset>
      )}
      {saved.link && (
        <SettingsCard title="Sign in on this computer" className="space-y-3">
          <SettingsHint>
            Copy this link into your browser within five minutes. Keep Continuum
            running. Google will send you back to the app automatically.
          </SettingsHint>
          <TextField
            readOnly
            aria-label="Google login link"
            onFocus={(e) => e.target.select()}
            value={saved.link}
          />
          <div className="flex gap-2">
            <SettingsButton
              variant="primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(saved.link);
                  setCopied(true);
                } catch {
                  setError('Select the link and copy it manually.');
                }
              }}
            >
              {copied ? <LuCheck /> : <LuCopy />}
              {copied ? 'Copied' : 'Copy login link'}
            </SettingsButton>
            <SettingsButton onClick={() => run(window.api.googleCancel)}>Cancel</SettingsButton>
          </div>
        </SettingsCard>
      )}
      <SettingsMessage>{error || saved.error}</SettingsMessage>
    </>
  );
}
