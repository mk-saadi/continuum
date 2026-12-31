'use strict';
const SECRET_PREFIXES_RE = /\b(ghp_[A-Za-z0-9]{10,}|gho_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,}|gsk_[A-Za-z0-9]{10,}|sk-[A-Za-z0-9\-_]{10,}|xox[a-z]-[A-Za-z0-9\-]{10,}|AKIA[0-9A-Z]{16})\b/g;
const PRIVATE_KEY_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const URL_CREDS_RE = /(\bhttps?:\/\/)(?:[^/\s:@]+:[^/\s@]+|[^/\s?#@"<>]+)@/gi;
const BEARER_RE = /\bbearer\s+[A-Za-z0-9\-._~+/=]{8,}/gi;
// key\s*[:=]\s*value with quoted or bare keys/values (JSON, k=v, YAML-ish).
const LABELED_KV_RE = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?<![A-Za-z0-9_])[A-Za-z_][A-Za-z0-9_.-]*)(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,}]+)/g;

const LONG_TOKEN_RE = /\b[A-Za-z0-9_+\/-]{48,}={0,2}/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const AUTHORIZATION_RE = /(\bAuthorization\b["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\r\n]+)/gi;
const SPAN_CHAR_RE = /[^\s"'`()\[\]{},]/;
const PATH_RE = /^(?:\/|\.\/|\.\.\/|~\/)?[A-Za-z0-9._~@%+,-]+(?:\/[A-Za-z0-9._~@%+,-]+)*\/?$/;
const MIXED_SEGMENT_RE = /^(?=[A-Za-z0-9]*[A-Z])(?=[A-Za-z0-9]*[a-z])(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{32,}$/;

function pathContext(source, offset, length, workspaceRoot) {
  // A configured root can include whitespace, unlike ordinary lexical spans.
  const root = typeof workspaceRoot === 'string' ? workspaceRoot.replace(/\/+$/, '') : '';
  if (root) {
    const start = source.lastIndexOf(root, offset);
    if (start >= 0 && (start === 0 || !SPAN_CHAR_RE.test(source[start - 1]) || source[start - 1] === '=') &&
        (source[start + root.length] === '/' || !source[start + root.length] || !SPAN_CHAR_RE.test(source[start + root.length]) ||
          /^:\d+(?::\d+)?(?=$|[\s"'`()\[\]{},])/.test(source.slice(start + root.length)))) {
      let end = start + root.length;
      while (end < source.length && SPAN_CHAR_RE.test(source[end])) end++;
      if (offset >= start && offset + length <= end) return { path: true, automatic: true };
    }
  }
  let start = offset, end = offset + length;
  while (start > 0 && SPAN_CHAR_RE.test(source[start - 1])) start--;
  while (end < source.length && SPAN_CHAR_RE.test(source[end])) end++;
  // Assignment syntax belongs to the surrounding output, not the path value.
  const span = source.slice(start, end).replace(/^[^=]*=(?=.)/, '').replace(/:\d+(?::\d+)?$/, '');
  const automatic = /^(?:\/|\.\/|\.\.\/|~\/)/.test(span);
  return { path: (span === '/' || PATH_RE.test(span)) && (automatic || (span.includes('/') && !span.includes('+'))), automatic };
}

// Inspect HTTP(S) components separately. A long URL is not itself an
// opaque token. Preserve original spelling, escapes and parameter order.
const HTTP_URL = /(?:\bhttps?:|(?<![\w:/])(?=\/\/[^/\s]+\.))\/\/[^\s"'<>\\`]+/gi;
const ASSET = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp|tiff?|mp[34]|webm|woff2?|css|js|pdf)$/i;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const DIGEST = /^(?:[a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$/i;
const SENSITIVE = /(?:^|[-_.])(?:key|key[-_]pair[-_]id|access[-_]key[-_]id|oauth|auth|authorization|credentials?|signature|sig|session|sessionid|policy|jwt|code|sas|password|token|secret|ticket|reset|invite|magic-link|webhooks?)$/i;

function decoded(value) {
  try {
    for (let i = 0; i < 3 && /%[a-f\d]{2}/i.test(value); i++) value = decodeURIComponent(value);
    return value;
  } catch { return null; }
}

function sensitive(name) {
  name = name.replace(/[\[\]]+/g,'_').replace(/_+$/, '');
  return isSecretName(name) || SENSITIVE.test(name.replace(/([a-z])([A-Z])/g,'$1_$2'));
}

function opaque(value, asset = false) {
  // Retain only structured asset identifiers. A file extension alone cannot
  // turn arbitrary base64, credentials or a signed path into a public ID.
  let stem = value.replace(/[),.;]+$/, '').replace(ASSET, '');
  if (UUID.test(stem) || (asset && DIGEST.test(stem))) return false;
  if (asset) stem = stem.split('.').map(label => DIGEST.test(label) ? 'digest' : label).join('.');
  if (/[A-Za-z0-9]{32,}/.test(stem)) return true;
  if (stem.length < 32) return false;
  return !stem.split(/[-_.]/).every(word =>
    /^[a-z]{0,24}$/i.test(word) || /^[a-f0-9]{1,16}$/i.test(word) || /^\d{1,16}x\d{1,16}$/i.test(word));
}

function unsafeEncoded(value) {
  // Encoded separators can hide nested credentials or new fields.
  return /[\x00-\x1f]|%[a-f\d]{2}|(?:^|[^\w])(?:bearer\s|gh[pousr]_|github_pat_|sk-|gsk_|xox[a-z]-|AKIA|eyJ[\w-]+\.)/i.test(value) ||
    /(?:^|[?&#;/])(?:[\w.-]*?(?:key|token|sig|signature|secret|password|auth|session))[:=]/i.test(value) ||
    /:\/\/[^/\s]+@/.test(value);
}

function redactUrl(raw) {
  const parts = /^((?:https?:)?\/\/)([^/?#]+)([^?#]*)(.*)$/i.exec(raw);
  if (!parts) return redactGenericTokens(raw);
  const [, scheme, authority, path, suffix] = parts;
  const host = authority.slice(authority.lastIndexOf('@') + 1);
  try { new URL((scheme === '//' ? 'https://' : scheme) + host); } catch { return '[redacted URL]'; }
  const safeHost = host.replace(/[a-z0-9_-]{32,}/gi, label => opaque(label) ? '[redacted]' : label);
  const origin = scheme + (authority.includes('@') ? '[redacted]@' : '') + safeHost;
  const asset = ASSET.test(path.replace(/[),.;]+$/, ''));
  let privateRoute = false;
  let protectNext = false;
  const safePath = path.split('/').map(part => {
    if (!part) return part;
    const value = decoded(part);
    const protect = protectNext || privateRoute;
    protectNext = value !== null && sensitive(value);
    if (/^(?:webhooks?|magic[-_]link|password[-_]reset)$/i.test(value)) privateRoute = true;
    if (protect || value === null || unsafeEncoded(value) || opaque(value,asset)) return '[redacted]';
    return part;
  }).join('/');
  const safeSuffix = suffix.replace(/([?&#;])([^?&#;]*)/g, (all, sep, field) => {
    const equals = field.indexOf('=');
    const key = equals < 0 ? '' : field.slice(0,equals);
    const name = decoded(key);
    const value = decoded(field.slice(equals + 1));
    if (name === null || unsafeEncoded(name) || opaque(name)) return sep + '[redacted]';
    if (sensitive(name) || /^s$/i.test(name) || value === null || unsafeEncoded(value) ||
        /[A-Za-z0-9_+\/-]{32,}/.test(value))
      return sep + (key ? key + '=' : '') + '[redacted]';
    return all;
  });
  return origin + safePath + safeSuffix;
}

function redactText(text, options) {
  let output = '', start = 0;
  for (const match of text.matchAll(HTTP_URL)) {
    output += redactGenericTokens(text.slice(start,match.index),options) + redactUrl(match[0]);
    start = match.index + match[0].length;
  }
  return output + redactGenericTokens(text.slice(start),options);
}

function redactGenericTokens(text, { workspaceRoot } = {}) {
  // Bare relative paths get segment-level filtering even below the generic
  // 48-character threshold. Explicitly rooted paths are exempt from this rule.
  text = text.replace(LONG_TOKEN_RE, (match, offset, source) =>
    !/[A-Za-z]/.test(match) || !/[0-9]/.test(match) ||
    pathContext(source, offset, match.length, workspaceRoot).path ? match : '[redacted token]');
  return text.replace(/[A-Za-z0-9]{32,}/g, (segment, offset, source) => {
    if (/[A-Za-z0-9._~@%+,-]/.test(source[offset - 1] ?? '') ||
        /[A-Za-z0-9._~@%+,-]/.test(source[offset + segment.length] ?? '')) return segment;
    const context = pathContext(source, offset, segment.length, workspaceRoot);
    return context.path && !context.automatic && MIXED_SEGMENT_RE.test(segment)
      ? '[redacted token]' : segment;
  });
}

function isSecretName(rawKey) {
  const key = String(rawKey ?? '').replace(/^["']|["']$/g, '');
  if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) return false;
  const snake = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  const words = ['password', 'passwd', 'secret', 'token', 'api_key', 'apikey', 'client_secret'];
  return words.some(
    (word) => snake === word || snake.endsWith(`_${word}`) || snake.endsWith(`-${word}`) || snake.endsWith(`.${word}`),
  );
}

function redactSecrets(text, options = {}) {
  if (typeof text !== 'string') return '';
  return redactText(
    text
      .replace(PRIVATE_KEY_RE, '[redacted private key]')
      .replace(URL_CREDS_RE, '$1[redacted]@')
      .replace(LABELED_KV_RE, (match, rawKey, sep, rawValue) => {
        if (!isSecretName(rawKey)) return match;
        const value = String(rawValue ?? '');
        const quote = value.startsWith('"') ? '"' : value.startsWith("'") ? "'" : '';
        return `${rawKey}${sep}${quote}[redacted]${quote}`;
      })
      .replace(SECRET_PREFIXES_RE, '[redacted]')
      .replace(BEARER_RE, 'bearer [redacted]')
      .replace(JWT_RE, '[redacted]')
      .replace(AUTHORIZATION_RE, (_match, prefix) => `${prefix}[redacted]`),
    options,
  );
}


module.exports = { redactSecrets, isSecretName };
