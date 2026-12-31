'use strict';

const dns = require('node:dns/promises');
const net = require('node:net');
const { Agent } = require('undici');

const MAX_PAGE_CHARS = 12000;
const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024;
const pageCache = new Map();
const WEB_TOOL_NAME = /(?:web[_-]?search|search[_-]?web|get[_-]?single[_-]?web[_-]?page[_-]?content|fetch[_-]?(?:web[_-]?)?page|scrap(?:e|ing))/i;
const PAGE_TOOL_NAME = /(?:get[_-]?single[_-]?web[_-]?page[_-]?content|fetch[_-]?(?:web[_-]?)?page|scrap(?:e|ing))/i;

function publicWebUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Provide a valid web URL.'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      /^(?:localhost|.*\.localhost|.*\.local|\[.*\])$/i.test(url.hostname) ||
      net.isIP(url.hostname) && !isPublicAddress(url.hostname)) {
    throw new Error('Only public HTTP or HTTPS pages are supported.');
  }
  return url;
}

function isPublicAddress(address) {
  const family = net.isIP(address);
  if (family === 4) {
    const [a, b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      a === 100 && b >= 64 && b <= 127 || a === 169 && b === 254 ||
      a === 172 && b >= 16 && b <= 31 || a === 192 && [0, 168].includes(b) ||
      a === 198 && [18, 19].includes(b));
  }
  if (family === 6) return /^[23][0-9a-f]{3}:/i.test(address) && !/^2001:db8:/i.test(address);
  return false;
}

// Pin one validated address so DNS cannot change between validation and connect.
// Two transport shapes consume this callback and they disagree on its contract:
// Node's http.get (via nodeHttpFetch) asks for a single address and reads
// `(error, address, family)`, while undici's connect asks for the whole list
// (`all: true`) and reads `addresses[0]`. A callback that ignores `all` hands
// undici a bare string, so `addresses[0]` is the first character and the
// connection dies with ERR_INVALID_IP_ADDRESS ("Invalid IP address: undefined").
function pinnedLookup(address, family) {
  return (_hostname, options, callback) => options?.all
    ? callback(null, [{ address, family }])
    : callback(null, address, family);
}

async function publicDispatcher(url, { resolve = dns.lookup } = {}) {
  const addresses = await resolve(url.hostname, { all: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error('Web page host does not resolve to a public address.');
  }
  // Prefer IPv4: nodeHttpFetch (the shared Node HTTP transport for sub-agent
  // GETs) pins its connection to family 4, so an IPv6-first host would be
  // rejected as a family mismatch before the request is ever sent.
  const { address, family } = addresses.find(entry => entry.family === 4) ?? addresses[0];
  const lookup = pinnedLookup(address, family);
  const dispatcher = new Agent({ connect: { lookup } });
  // The Node HTTP fetch replacement uses the same validated address.
  dispatcher.nodeLookup = lookup;
  return dispatcher;
}

function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…' };
  return text.replace(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== '#') return named[entity.toLowerCase()] ?? match;
    const point = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return Number.isInteger(point) && point >= 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)
      ? String.fromCodePoint(point) : '';
  });
}

function sanitizeWebPageContent(input, limit = MAX_PAGE_CHARS) {
  if (typeof input !== 'string') return '';
  let html = input.replace(/<!--[^]*?-->/g, '');
  html = html.replace(/<(script|style|svg|nav|footer|header|noscript)\b[^>]*>[^]*?<\/\1\s*>/gi, ' ');
  html = html.replace(/data:image\/[a-z0-9.+-]+(?:;base64)?,[^\s"'<>)]*/gi, '[inline image omitted]');
  const core = /<(?:main|article)\b[^>]*>([^]*?)<\/(?:main|article)\s*>/i.exec(html);
  if (core) html = core[1];
  else html = /<body\b[^>]*>([^]*?)<\/body\s*>/i.exec(html)?.[1] ?? html;
  html = html.replace(/<\s*br\b[^>]*\/?\s*>|<\/(?:p|div|section|article|main|h[1-6]|li|tr|blockquote)\s*>/gi, '\n');
  html = html.replace(/<[^>]+>/g, ' ');
  return decodeEntities(html).replace(/\r/g, '').replace(/[ \t]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, limit);
}

function sanitizeWebToolResult(output, toolName = '') {
  if (!WEB_TOOL_NAME.test(toolName)) return output;
  if (PAGE_TOOL_NAME.test(toolName) && output && typeof output === 'object' && !output.isError && output.success !== false) {
    const texts = [];
    const collect = value => {
      if (typeof value === 'string') texts.push(value);
      else if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === 'object') {
        for (const [key, item] of Object.entries(value)) if (/^(?:text|content|structuredContent|result|body|html|title|description)$/i.test(key)) collect(item);
      }
    };
    collect(output);
    return sanitizeWebPageContent(texts.join('\n'));
  }
  const clean = value => {
    if (typeof value === 'string') return /<\s*(?:html|body|main|article|script|nav|div|p)\b/i.test(value)
      ? sanitizeWebPageContent(value) : value.replace(/data:image\/[a-z0-9.+-]+(?:;base64)?,[^\s"'<>)]*/gi, '[inline image omitted]').slice(0, MAX_PAGE_CHARS);
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)]));
    return value;
  };
  return clean(output);
}

// Textual JSON media types: application/json, text/json and structured-syntax
// suffix types such as application/problem+json, application/ld+json or
// application/vnd.api+json. Parameters (e.g. "; charset=utf-8") are ignored.
const JSON_MEDIA_TYPE = /^(?:application|text)\/(?:[\w!#$&^_.+-]+\+)?json$/i;

function isJsonMediaType(contentType) {
  return JSON_MEDIA_TYPE.test(String(contentType || '').split(';')[0].trim());
}

// Strip anything that is not printable ASCII and bound the length, so an
// untrusted header value is safe to embed in errors and output metadata.
function safeContentType(value) {
  return String(value || '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 200);
}

// A response mislabelled as HTML or plain text can still carry a JSON body;
// the body itself decides, but only when it both looks like JSON and parses —
// real HTML/JavaScript never satisfies both, so normal pages keep their path.
function looksLikeJsonBody(text) {
  const body = text.trimStart();
  if (!body.startsWith('{') && !body.startsWith('[')) return false;
  try { JSON.parse(body); return true; } catch { return false; }
}

// Present a JSON body the model can read directly: valid JSON is
// pretty-printed under a content-type header so the original type stays
// visible in the output; a malformed body (or a JSON content type on non-JSON
// text) degrades to a diagnostic note plus the raw text instead of failing
// the fetch. HTML extraction never runs on a JSON body. Capped like every
// other page read so oversized JSON cannot flood the context.
function formatJsonBody(text, contentType, limit = MAX_PAGE_CHARS) {
  const body = text.trim();
  if (!body) return '';
  const declared = safeContentType(contentType) || 'application/json';
  let header = `[Content-Type: ${declared}]`;
  let formatted = body;
  try {
    formatted = JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    header = `[Content-Type: ${declared}] body was not valid JSON; raw response text follows:`;
  }
  return `${header}\n\n${formatted}`.slice(0, limit);
}

// Stream a response body to text under the download cap. The size check runs
// before decoding, so an oversized body is rejected the same way for HTML,
// plain text and JSON alike.
async function readBoundedText(reader) {
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > MAX_DOWNLOAD_BYTES) { await reader.cancel(); throw Object.assign(new Error('WEB_PAGE_TOO_LARGE: Web page exceeds the download limit (8 MiB). Use a browser or a smaller page/section; repeating this fetch will not help.'), { code: 'WEB_PAGE_TOO_LARGE' }); }
    text += decoder.decode(chunk.value, { stream: true });
  }
  return text + decoder.decode();
}

async function fetchPage({ url, signal, fetchImpl = fetch }) {
  let target = publicWebUrl(url);
  for (let redirects = 0; redirects <= 5; redirects++) {
    signal?.throwIfAborted();
    let dispatcher;
    try {
      let response;
      try {
        dispatcher = fetchImpl === fetch ? await publicDispatcher(target) : null;
        response = await fetchImpl(target, {
          method: 'GET',
          headers: {
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.5',
          },
          // Validate and pin each redirect destination before connecting to it.
          redirect: 'manual',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
          ...(dispatcher ? { dispatcher } : {}),
        });
      } catch (err) {
        if (signal?.aborted) throw err;
        const cause = err.cause?.code ? ` (${err.cause.code})` : '';
        throw Object.assign(new Error(`SUBAGENT_FETCH_ERROR: ${err.name} - ${err.message}${cause} (Target: ${target.href}). ${err.name === 'TimeoutError' ? 'WEB_PAGE_TIMEOUT (30 seconds).' : 'WEB_PAGE_NETWORK_ERROR.'} Retry once for a transient failure, then use a browser or another source.`, { cause: err }), { code: err.name === 'TimeoutError' ? 'WEB_PAGE_TIMEOUT' : 'WEB_PAGE_NETWORK_ERROR' });
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        if (redirects === 5) throw new Error('Too many web page redirects.');
        target = publicWebUrl(new URL(response.headers.get('location') || '', target).href);
        continue;
      }
      if (!response.ok) { await response.body?.cancel(); throw Object.assign(new Error(`WEB_PAGE_HTTP_ERROR: Web page request failed (HTTP ${response.status}). ${[401, 403, 429].includes(response.status) ? 'Use an authorized browser to read this page or choose another source; do not repeat this request immediately.' : 'Choose another source if this persists.'}`), { code: 'WEB_PAGE_HTTP_ERROR', status: response.status }); }
      const type = response.headers.get('content-type') || '';
      const json = isJsonMediaType(type);
      if (type && !json && !/(?:text\/html|text\/plain|application\/xhtml\+xml)/i.test(type)) {
        await response.body?.cancel();
        throw new Error(`Web page did not return HTML, plain text or JSON (content-type: ${safeContentType(type) || 'unknown'}).`);
      }
      const reader = response.body?.getReader();
      const text = reader ? await readBoundedText(reader) : await response.text();
      const content = json || looksLikeJsonBody(text) ? formatJsonBody(text, type, MAX_DOWNLOAD_BYTES) : sanitizeWebPageContent(text, MAX_DOWNLOAD_BYTES);
      if (!content.trim()) throw Object.assign(new Error(`WEB_PAGE_NO_READABLE_CONTENT: HTTP ${response.status} returned a page, but no readable text was extracted. The page may require JavaScript rendering. Use a browser or a different source; this is not evidence that the website has no content.`), { code: 'WEB_PAGE_NO_READABLE_CONTENT' });
      return content;
    } finally { await dispatcher?.close(); }
  }
}

// Cache only within the caller's scope; custom transports remain isolated in tests.
async function getSingleWebPageContent({ url, signal, fetchImpl = fetch, scope = null, offset = 0, query = '' }) {
  publicWebUrl(url);
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('offset must be a non-negative integer.');
  if (typeof query !== 'string' || query.length > 5000) throw new Error('query must be text of at most 5,000 characters.');
  signal?.throwIfAborted();
  const key = scope ? JSON.stringify([scope, url]) : null;
  const now = Date.now();
  for (const [id, entry] of pageCache) if (entry.expires <= now) pageCache.delete(id);
  let entry = key && pageCache.get(key);
  if (entry?.fetchImpl !== fetchImpl) entry = null;
  if (entry?.error) throw Object.assign(new Error(`WEB_PAGE_REPEAT_FAILURE: Previous fetch failed: ${entry.error.message} Use a browser or another source instead.`), { code: 'WEB_PAGE_REPEAT_FAILURE' });
  let text = entry?.text;
  if (text === undefined) {
    try {
      text = await fetchPage({ url, signal, fetchImpl });
      if (scope) text = require('../signedImages').protect(text,scope);
    }
    catch (error) {
      if (key && !signal?.aborted && error.name !== 'AbortError' && !['WEB_PAGE_TIMEOUT', 'WEB_PAGE_NETWORK_ERROR'].includes(error.code) && !(error.status >= 500)) {
        if (pageCache.size >= 8) pageCache.delete(pageCache.keys().next().value);
        pageCache.set(key, { error, fetchImpl, expires: now + 60000 });
      }
      throw error;
    }
    if (key) {
      if (pageCache.size >= 8) pageCache.delete(pageCache.keys().next().value);
      pageCache.set(key, { text, fetchImpl, expires: Date.now() + 300000 });
    }
  }
  if (!offset && text.length <= MAX_PAGE_CHARS) return text;
  // Select a relevant window without hiding the rest of the source.
  if (query && offset === 0 && text.length > MAX_PAGE_CHARS) {
    const terms = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [])];
    let best = -1;
    for (let start = 0; start < text.length; start += 6000) {
      const part = text.slice(start, start + 11500).toLowerCase();
      const score = terms.reduce((n, term) => n + Number(part.includes(term)), 0);
      if (score > best) { best = score; offset = start; }
    }
  }
  const end = Math.min(offset + 11500, text.length);
  return `[WEB PAGE SECTION: characters ${offset}-${end} of ${text.length}. ${end < text.length ? `More available: call get_single_web_page_content with offset=${end}.` : 'End of page.'} This section is partial evidence; earlier sections may also be relevant.]\n` + text.slice(offset, end);
}

module.exports = { publicWebUrl, MAX_PAGE_CHARS, sanitizeWebPageContent, sanitizeWebToolResult, getSingleWebPageContent, publicDispatcher, pinnedLookup, decodeEntities, isPublicAddress };
