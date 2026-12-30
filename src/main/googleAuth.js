'use strict';
const http = require('node:http');
const { randomBytes, createHash } = require('node:crypto');
const scopes = {
  calendar: ['calendar.events', 'calendar.calendarlist.readonly'],
  gmail: ['gmail.modify'],
  drive: ['drive.file'],
};
const services = Object.keys(scopes);
const key = 'google-services-v1';
let pending,
  failure = '',
  refreshing,
  revision = 0;
function read() {
  const row = require('./db')
    .db.prepare('SELECT value_json FROM app_settings WHERE key=?')
    .get(key);
  return row
    ? JSON.parse(row.value_json)
    : { enabled: [], allow: [], askReads: [] };
}
function save(value) {
  require('./db')
    .db.prepare(
      'INSERT INTO app_settings(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json',
    )
    .run(key, JSON.stringify(value));
}
function storage() {
  const { safeStorage: s } = require('electron');
  if (
    !s?.isEncryptionAvailable() ||
    s.getSelectedStorageBackend?.() === 'basic_text'
  )
    throw Error('Unlock your system keyring to use Google credentials.');
  return s;
}
function seal(data) {
  return storage().encryptString(JSON.stringify(data)).toString('base64');
}
function unlock(value) {
  return JSON.parse(storage().decryptString(Buffer.from(value, 'base64')));
}
function status() {
  const { clientId, enabled, allow, askReads, tokens, fullDrive, gmailModify, calendarList } = read();
  return {
    clientId,
    enabled,
    allow,
    askReads,
    fullDrive,
    connected: !!tokens,
    calendarReconnect: !!tokens && enabled.includes('calendar') && !calendarList,
    gmailReconnect: !!tokens && enabled.includes('gmail') && !gmailModify,
    link: pending?.link,
    error: failure,
  };
}
function cancel() {
  const old = pending;
  pending = null;
  if (old) {
    clearTimeout(old.timer);
    old.server.close();
    old.server.closeAllConnections();
  }
}
function configure({
  clientId,
  secret,
  enabled = [],
  allow = [],
  askReads = [],
  fullDrive = false,
}) {
  const prev = read();
  clientId = clientId?.trim();
  if (
    !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) ||
    (!secret?.trim() && (!prev.secret || clientId !== prev.clientId))
  )
    throw Error('Enter a Desktop client ID and client secret.');
  const selected = services.filter((k) => enabled.includes(k));
  const full = selected.includes('drive') && fullDrive === true;
  const changed =
    secret?.trim() ||
    prev.fullDrive !== full ||
    String(prev.enabled) !== String(selected);
  if (!changed && prev.tokens) unlock(prev.tokens);
  const value = {
    clientId,
    secret: secret?.trim() ? seal(secret.trim()) : prev.secret,
    enabled: selected,
    fullDrive: full,
    allow: selected.filter((k) => allow.includes(k)),
    askReads: selected.filter((k) => askReads.includes(k)),
    tokens: changed ? null : prev.tokens,
    calendarList: !changed && !!prev.calendarList,
    gmailModify: !changed && !!prev.gmailModify,
  };
  cancel();
  save(value);
  revision++;
  failure = '';
  return status();
}
function disconnect() {
  cancel();
  save({ enabled: [], allow: [], askReads: [] });
  revision++;
  failure = '';
  return status();
}
async function exchange(config, fields) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      ...fields,
      client_id: config.clientId,
      client_secret: unlock(config.secret),
    }),
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) {
    if (
      data.error === 'invalid_grant' &&
      fields.refresh_token &&
      read().tokens === config.tokens
    ) {
      save({ ...read(), tokens: null });
      revision++;
      failure = 'Google access expired or was revoked. Log in again.';
    }
    throw Error(
      'Google authorization failed. Check the Desktop credentials and log in again.',
    );
  }
  return {
    access: data.access_token,
    refresh: data.refresh_token || fields.refresh_token,
    expiry: Date.now() + data.expires_in * 1000,
    scope: data.scope,
  };
}
async function login() {
  const config = read();
  if (!config.secret || !config.enabled.length)
    throw Error('Save credentials and select at least one service first.');
  storage();
  cancel();
  failure = '';
  const random = () => randomBytes(32).toString('base64url');
  const state = random(),
    verifier = random();
  const requested = config.enabled
    .flatMap((k) => (k === 'drive' && config.fullDrive ? ['drive'] : scopes[k]))
    .map((k) => 'https://www.googleapis.com/auth/' + k);
  const attempt = {};
  pending = attempt;
  const server = (attempt.server = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const url = new URL('http://localhost/' + req.url.slice(1));
    if (
      req.method !== 'GET' ||
      req.headers.host !== attempt.host ||
      url.pathname !== '/' ||
      url.searchParams.get('state') !== state ||
      attempt.used
    ) {
      res.writeHead(400);
      return res.end('Invalid login request.');
    }
    attempt.used = true;
    try {
      const code = url.searchParams.get('code');
      if (!code) throw Error('Sign-in was cancelled.');
      const tokens = await exchange(config, {
        code,
        code_verifier: verifier,
        redirect_uri: attempt.redirect,
        grant_type: 'authorization_code',
      });
      if (
        !tokens.refresh ||
        !requested.every((scope) => tokens.scope?.split(' ').includes(scope))
      )
        throw Error(
          'Grant all selected services or disable the ones you do not need.',
        );
      if (pending !== attempt) return;
      save({
        ...config, tokens: seal(tokens),
        gmailModify: config.enabled.includes('gmail'),
        calendarList: config.enabled.includes('calendar'),
      });
      revision++;
      res.end(
        'Google connected. You can close this tab and return to Continuum.',
      );
    } catch (e) {
      if (pending === attempt) failure = e.message;
      res.end('Login incomplete. Return to Continuum to retry.');
    } finally {
      if (pending === attempt) {
        pending = null;
        clearTimeout(attempt.timer);
        server.close();
      }
    }
  }));
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
  } catch (e) {
    if (pending === attempt) pending = null;
    throw e;
  }
  if (pending !== attempt) {
    server.close();
    return status();
  }
  attempt.host = '127.0.0.1:' + server.address().port;
  attempt.redirect = 'http://' + attempt.host + '/';
  attempt.link =
    'https://accounts.google.com/o/oauth2/v2/auth?' +
    new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: attempt.redirect,
      response_type: 'code',
      scope: requested.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
  attempt.timer = setTimeout(() => {
    if (pending === attempt) {
      failure = 'Link expired. Generate another link.';
      cancel();
    }
  }, 300000);
  return status();
}
function enabled(service) {
  const c = read();
  return !!c.tokens && c.enabled.includes(service);
}
async function token(service, force = false, requireGmailModify = false) {
  const c = read();
  if (!c.tokens || !c.enabled.includes(service))
    throw Error('Connect this service in Settings → Google Services.');
  if (requireGmailModify && !c.gmailModify)
    throw Error('Reconnect in Settings → Google Services and grant gmail.modify before changing messages.');
  const t = unlock(c.tokens);
  if (!force && t.expiry > Date.now() + 60000) return t.access;
  if (refreshing?.key === c.tokens) return refreshing.promise;
  const promise = exchange(c, {
    grant_type: 'refresh_token',
    refresh_token: t.refresh,
  })
    .then((next) => {
      if (read().tokens !== c.tokens || read().secret !== c.secret)
        throw Error('Google account changed.');
      save({ ...read(), tokens: seal(next) });
      return next.access;
    })
    .finally(() => {
      if (refreshing?.promise === promise) refreshing = null;
    });
  refreshing = { key: c.tokens, promise };
  return promise;
}
module.exports = {
  status,
  configure,
  disconnect,
  login,
  cancel,
  enabled,
  token,
  revision: () => revision,
};
