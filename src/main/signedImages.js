'use strict';

// The renderer only receives random capabilities. The main process opens
// encrypted links on demand and never writes image bytes to disk.
const {randomUUID,createHash} = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {publicDispatcher,publicWebUrl} = require('./tools/webSearch');
const {redactSecrets} = require('../lib/secretRedaction.cjs');
const limit = 8 * 1024 * 1024;
const reference = /^media:\/\/signed\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.webp$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const imagePath = /\.(?:jpe?g|png|gif|webp|avif)$/i;
const candidate = /\bhttps:\/\/[^\s"'<>\\`]+/gi;

async function download(url, signal) {
  const dispatcher = await publicDispatcher(url);
  try {
    const response = await require('undici').fetch(url, {
      dispatcher, signal, credentials:'omit', redirect:'error',
      headers:{accept:'image/jpeg,image/png,image/webp,image/gif,image/avif'}
    });
    if (response.status !== 200 || !/^image\/(?:jpeg|png|gif|webp|avif)(?:;|$)/i.test(response.headers.get('content-type') || '') ||
        Number(response.headers.get('content-length')) > limit) throw Error('Image unavailable');
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > limit) throw Error('Image too large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally { await dispatcher.destroy(); }
}

async function pixels(data) {
  if (!data.length || data.length > limit) throw Error('Invalid image size');
  const source = require('sharp')(data,{limitInputPixels:24000000,failOn:'error'});
  const meta = await source.metadata();
  if (!['jpeg','png','webp','gif','heif'].includes(meta.format)) throw Error('Unsupported image');
  // Re-encode without metadata, animation, embedded resources or trailing data.
  const bytes = await source.rotate().resize({width:4096,height:4096,fit:'inside',withoutEnlargement:true}).webp({quality:90}).toBuffer();
  if (bytes.length > limit) throw Error('Image too large');
  return bytes;
}

function secureStorage() {
  const {safeStorage} = require('electron');
  if (!safeStorage?.isEncryptionAvailable() || safeStorage.getSelectedStorageBackend?.() === 'basic_text')
    throw Error('Secure storage unavailable');
  return safeStorage;
}

function chatStore(database, storage = secureStorage) {
  return {
    put(id, sessionId, link) {
      const ciphertext = storage().encryptString(JSON.stringify({id,link}));
      database().prepare('INSERT INTO signed_image_links(id,session_id,ciphertext) VALUES (?,?,?)')
        .run(id,sessionId,ciphertext);
    },
    has(id) {
      return !!database().prepare('SELECT 1 FROM signed_image_links WHERE id=? LIMIT 1').get(id);
    },
    get(id) {
      const row = database().prepare('SELECT ciphertext FROM signed_image_links WHERE id=? LIMIT 1').get(id);
      if (!row) return null;
      const data = JSON.parse(storage().decryptString(row.ciphertext));
      return data.id === id && typeof data.link === 'string' ? data.link : null;
    }
  };
}

function createVault({store,load=download}={}) {
  const volatile = new Map(), index = new Map(), pending = new Map();
  let active = 0, warned = false;
  const queue = [];
  async function limited(job) {
    if (active >= 4) await new Promise(resolve => queue.push(resolve));
    else active++;
    try { return await job(); }
    finally {
      if (queue.length) queue.shift()();
      else active--;
    }
  }
  function forget(sessionId) {
    for (const [key,entry] of index) {
      if (!sessionId || entry.sessionId === sessionId) {
        index.delete(key);
        volatile.delete(entry.id);
      }
    }
    for (const [id,entry] of pending) {
      if (!sessionId || (!volatile.has(id) && !store?.has?.(id))) entry.controller.abort();
    }
  }
  function protectString(value, sessionId, imageField) {
    if (!sessionId || !/https:\/\//i.test(value)) return value;
    return value.replace(candidate, raw => {
      const original = raw.replace(/[),.;\]}]+$/, '');
      const link = original.replace(/&amp;/gi,'&');
      let url;
      try { url = publicWebUrl(link); } catch { return raw; }
      if (url.protocol !== 'https:' || url.port || link.length > 16384 || link.includes('[redacted') ||
          !(imageField || imagePath.test(url.pathname) || /^(?:jpe?g|png|gif|webp|avif)$/i.test(url.searchParams.get('format') || ''))) return raw;
      if (redactSecrets(link) === link) return raw;
      const key = hash(JSON.stringify([sessionId,link]));
      let id = index.get(key)?.id;
      if (!id) {
        id = randomUUID();
        try {
          if (!store) throw Error('No persistent store');
          store.put(id,sessionId,link);
        } catch {
          // Includes unavailable OS keyrings and ephemeral, non-chat scopes.
          // Never downgrade to plaintext or the Linux basic_text backend.
          if (store && !warned) {
            console.warn('Signed image link storage unavailable. New links are memory-only.');
            warned = true;
          }
          volatile.set(id,link);
        }
        index.set(key,{id,sessionId});
        // This only bounds the in-process lookup. Durable links remain in SQLite.
        if (index.size > 4096) {
          const [oldKey,old] = index.entries().next().value;
          index.delete(oldKey);
          volatile.delete(old.id);
        }
      }
      return 'media://signed/'+id+'.webp'+raw.slice(original.length);
    });
  }
  function protect(value, sessionId, imageField = false) {
    if (typeof value === 'string') return protectString(value,sessionId,imageField);
    if (!value || !sessionId || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
    if (Array.isArray(value)) {
      const safe = value.map(item=>protect(item,sessionId,imageField));
      return safe.some((item,i)=>item!==value[i]) ? safe : value;
    }
    if (Object.getPrototypeOf(value)!==Object.prototype) return value;
    let result = value;
    for (const [key,item] of Object.entries(value)) {
      const image = /^(?:(?:og:|featured[_-]?)?image(?:[_-]?url)?|thumbnail(?:[_-]?url)?|poster)$/i.test(key);
      const clean = protect(item,sessionId,image || (imageField && key==='url'));
      if (item !== clean) {
        if (result === value) result = {...value};
        Object.defineProperty(result,key,{value:clean,enumerable:true,writable:true,configurable:true});
      }
    }
    return result;
  }
  async function resolve(id, controller) {
    const signal = AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]);
    return limited(async () => {
      signal.throwIfAborted();
      const link = volatile.get(id) ?? store?.get(id);
      if (!link) return null;
      // Enforce the same URL and DNS rules again on every post-restart load.
      const url = publicWebUrl(link);
      if (url.protocol !== 'https:' || url.port) return null;
      const data = await pixels(await load(url,signal));
      signal.throwIfAborted();
      return data;
    });
  }
  async function serve(request) {
    const id = reference.exec(request.url)?.[1];
    if (!id || !['GET','HEAD'].includes(request.method)) return new Response(null,{status:404});
    if (!pending.has(id)) {
      if (pending.size >= 64) return new Response(null,{status:429});
      const controller = new AbortController();
      const response = resolve(id,controller).catch(()=>null).finally(()=>pending.delete(id));
      pending.set(id,{controller,response});
    }
    const bytes = await pending.get(id).response;
    if (!bytes) return new Response(null,{status:404});
    return new Response(request.method==='HEAD'?null:bytes,{headers:{
      'Content-Type':'image/webp','Content-Length':String(bytes.length),'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"
    }});
  }
  return {protect,serve,forget};
}

// Remove only the previous implementation's generated pixel cache and owner files.
async function clearLegacyCache(directory) {
  const dir = path.join(directory,'signed-images');
  if (!(await fs.lstat(dir).catch(()=>null))?.isDirectory()) return;
  for (const name of await fs.readdir(dir)) {
    if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.webp(?:\.owner)?$/.test(name))
      await fs.unlink(path.join(dir,name)).catch(()=>{});
  }
}

const vault = createVault({store:chatStore(()=>require('./db').db)});
module.exports = {createVault,chatStore,clearLegacyCache,...vault};
