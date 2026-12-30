import React, { useState, useEffect } from 'react';
import {
  LuCalendar,
  LuMail,
  LuHardDrive,
  LuCopy,
  LuCheck,
} from 'react-icons/lu';
import '../calendar.css';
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
  if (!draft) return <p>{error || 'Loading…'}</p>;
  const change = (patch) => setDraft({ ...draft, ...patch });
  const toggle = (field, k) =>
    change({
      [field]: draft[field].includes(k)
        ? draft[field].filter((x) => x !== k)
        : [...draft[field], k],
    });
  const dirty = draft !== saved;
  return (
    <div className="cal-ui g-services space-y-4 text-sm">
      <div className="flex items-center justify-between">
        <strong>Desktop OAuth credentials</strong>
        <span>
          {saved.connected
            ? 'Connected'
            : saved.link
              ? 'Waiting for Google…'
              : 'Disconnected'}
        </span>
      </div>
      <p>
        In Google Cloud, enable both the API and MCP API for each service you use
        (Calendar, Gmail, Drive and Docs). Add your test account and create a
        <b> Desktop app</b> OAuth client with <b>Use this client for an AI-powered agent</b>
        {' '}enabled. Google may ask you to confirm actions separately. Choose at least one service,
        save settings, then click Log in to copy a link. Credentials are
        encrypted on this device.
      </p>
      <p>
        In Testing, access can expire after seven days. For regular use,
        consider publishing the consent screen to Production.
      </p>
      {saved.calendarReconnect && (
        <p>Reconnect to grant permission to list your Google calendars.</p>
      )}
      {saved.gmailReconnect && (
        <p>Reconnect to grant Gmail permission to organize and trash messages.</p>
      )}
      <fieldset disabled={busy || !!saved.link} className="space-y-3">
        <label>
          Client ID
          <input
            autoComplete="off"
            placeholder="…apps.googleusercontent.com"
            value={draft.clientId || ''}
            onChange={(e) => change({ clientId: e.target.value })}
          />
        </label>
        <label>
          Client secret
          <input
            type="password"
            autoComplete="new-password"
            placeholder={
              saved.clientId
                ? 'Saved securely · leave blank to keep'
                : 'Enter your client secret'
            }
            value={draft.secret || ''}
            onChange={(e) => change({ secret: e.target.value })}
          />
        </label>
        {services.map(([k, label, Icon, hint]) => (
          <div key={k} className="cal-card space-y-2">
            <label className="flex items-center gap-2">
              <Icon />
              <b>{label}</b>
              <input
                className="ml-auto"
                type="checkbox"
                checked={draft.enabled.includes(k)}
                onChange={() => toggle('enabled', k)}
              />
            </label>
            <p>{hint}</p>
            {draft.enabled.includes(k) && (
              <>
                {k === 'drive' && (
                  <label>
                    <input
                      type="checkbox"
                      checked={!!draft.fullDrive}
                      onChange={() => change({ fullDrive: !draft.fullDrive })}
                    />{' '}
                    Request full Drive access, including existing files
                  </label>
                )}
                <div className="flex gap-3">
                  {[
                    ['askReads', 'Reads', true],
                    ['allow', 'Changes', false],
                  ].map(([field, text, invert]) => (
                    <label className="flex-1" key={field}>
                      {text}
                      <select
                        value={
                          draft[field].includes(k) !== invert ? 'allow' : 'ask'
                        }
                        onChange={() => toggle(field, k)}
                      >
                        <option value="ask">Ask</option>
                        <option value="allow">Always allow</option>
                      </select>
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
        ))}
        {dirty && saved.connected && (
          <p>Changing credentials or service scopes requires a new login.</p>
        )}
        <div className="flex gap-2">
          <button
            disabled={!dirty}
            onClick={() => run(() => window.api.googleConfigure(draft))}
          >
            Save settings
          </button>
          {saved.clientId && !dirty && saved.enabled.length > 0 && (
            <button
              className="primary"
              onClick={() => run(window.api.googleLogin)}
            >
              {saved.connected ? 'Reconnect' : 'Log in'}
            </button>
          )}
          {saved.clientId && (
            <button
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
            </button>
          )}
        </div>
      </fieldset>
      {saved.link && (
        <div className="cal-card space-y-3">
          <strong>Sign in on this computer</strong>
          <p>
            Copy this link into your browser within five minutes. Keep Continuum
            running. Google will send you back to the app automatically.
          </p>
          <input
            readOnly
            aria-label="Google login link"
            onFocus={(e) => e.target.select()}
            value={saved.link}
          />
          <div className="flex gap-2">
            <button
              className="primary"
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
            </button>
            <button onClick={() => run(window.api.googleCancel)}>Cancel</button>
          </div>
        </div>
      )}
      {(error || saved.error) && <p role="alert">{error || saved.error}</p>}
    </div>
  );
}
