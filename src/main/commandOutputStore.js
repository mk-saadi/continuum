'use strict';

// Private, redacted text only. IDs are looked up in the catalog, never paths
// supplied by the model. A command may finish even if the cache is full.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { redactSecrets } = require('../lib/secretRedaction.cjs');
const MB = 1024 ** 2;
const hash = value => createHash('sha256').update(String(value)).digest('hex');
const streams = ['stdout', 'stderr'];
const validId = /^out_[0-9a-f-]{36}$/;
function remaining(measurement, fallback) {
  const usable = measurement?.budgetContract?.usableInputTokens ?? measurement?.budget;
  const used = measurement?.tokens ?? measurement?.budgetContract?.currentInputTokens;
  return Number.isFinite(usable) && Number.isFinite(used) ? Math.max(1,usable-used) : fallback;
}
function budget(contextLength) {
  return Math.min(12000, Math.max(1200, Math.floor((contextLength || 32768) * 0.3)));
}
function createStore(directory, { commandLimit = 50 * MB, workspaceLimit = 250 * MB, ttl = 86400000, activeSessions = () => [] } = {}) {
  const catalog = new Map(), usage = new Map();
  const file = (id, part) => path.join(directory, id + '.' + part);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  function charge(record, bytes) {
    usage.set(record.workspace, (usage.get(record.workspace) || 0) + bytes);
    record.bytes += bytes;
  }
  function remove(record) {
    record.deleted = true;
    for (const part of [...streams, 'json']) {
      try { fs.unlinkSync(file(record.id, part)); } catch (error) { if (error.code !== 'ENOENT') return; }
    }
    charge(record, -record.bytes);
    catalog.delete(record.id);
  }
  function cleanup() {
    const active = new Set(Array.from(activeSessions(), hash));
    for (const r of catalog.values()) {
      if (r.deleted) remove(r);
      else if (r.expires && active.has(r.session)) r.expires = Date.now() + ttl;
      else if (r.expires && r.expires <= Date.now()) remove(r);
    }
  }
  const files = fs.readdirSync(directory);
  for (const name of files) {
    const id = name.split('.')[0];
    if (!validId.test(id) || name !== id + '.json') continue;
    try {
      const record = JSON.parse(fs.readFileSync(file(id,'json'),'utf8'));
      if (record.id !== id || !Number.isFinite(record.expires)) continue;
      catalog.set(id, record);
      usage.set(record.workspace, (usage.get(record.workspace) || 0) + record.bytes);
    } catch { /* incomplete manifest after shutdown */ }
  }
  for (const name of files) {
    const [id, part] = name.split('.');
    if (validId.test(id) && !catalog.has(id) && [...streams,'json'].includes(part) && name === id + '.' + part)
      try { fs.unlinkSync(file(id, part)); } catch {}
  }
  cleanup();
  function begin(owner) {
    const id = 'out_' + randomUUID();
    const fingerprint = owner.command ? hash(owner.command) : null;
    if (!owner.sessionId || !owner.workspace) throw Error('Command output requires an owning session and workspace.');
    const r = { id, workspace: hash(owner.workspace), session: hash(owner.sessionId),
      child: owner.child || null, assignment: owner.assignment || null, mode: owner.mode,
      fingerprint, bytes: 0, sizes: { stdout: 0, stderr: 0 }, lines: { stdout: 0, stderr: 0 } };
    const pending = { stdout:'', stderr:'' }, privateKey = {}, preview = { stdout:'', stderr:'' };
    const cap = budget(owner.contextLength);
    // Most commands fit in the preview. Avoid filesystem writes entirely for
    // these, and coalesce tiny writes from line-buffered processes.
    const buffered = {stdout:'',stderr:''}, persisted = {};
    function flush(stream) {
      if (!buffered[stream] || r.deleted) return;
      fs.writeFileSync(file(id,stream),buffered[stream],{flag:persisted[stream]?'a':'wx',mode:0o600});
      persisted[stream]=true;
      buffered[stream]='';
    }
    const tail = { stdout:'',stderr:'' }, chars = { stdout:0,stderr:0 };
    function excerpt(stream, limit) {
      if (chars[stream] <= limit) return preview[stream];
      if (limit < 40) return limit ? tail[stream].slice(-limit) : '';
      const head = Math.floor(limit / 2);
      return preview[stream].slice(0,head) + '\n[... retained output ...]\n' + tail[stream].slice(-(limit-head-30));
    }
    catalog.set(id, r);
    function write(stream, data) {
      if (!data || r.deleted || r.loss) return;
      const size = Buffer.byteLength(data);
      if (r.bytes + size > commandLimit || (usage.get(r.workspace) || 0) + size > workspaceLimit) {
        r.loss = 'Output storage limit reached'; return;
      }
      try {
        buffered[stream] += data;
        if (buffered[stream].length >= 32768) flush(stream);
        charge(r, size);
        r.sizes[stream] += size;
        r.lines[stream] += (data.match(/\n/g) || []).length + Number(!data.endsWith('\n'));
        chars[stream] += data.length;
        tail[stream] = (tail[stream] + data).slice(-cap);
        if (preview[stream].length < cap) preview[stream] += data.slice(0, cap - preview[stream].length);
      } catch { r.loss = 'Output storage unavailable'; }
    }
    function sanitize(stream, text) {
      // Redact before splitting pages, including key blocks spanning data events.
      if (privateKey[stream]) {
        const end = /-----END [A-Z0-9 ]*PRIVATE KEY-----/.exec(text);
        if (!end) return '';
        privateKey[stream] = false;
        text = text.slice(end.index + end[0].length);
      }
      const begin = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g;
      const clean = text.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,'[redacted private key]');
      const match = begin.exec(clean);
      if (match) privateKey[stream] = true;
      const safe = match ? clean.slice(0, match.index) + '[redacted private key]\n' : clean;
      return redactSecrets(require('./signedImages').protect(safe,owner.sessionId));
    }
    function add(stream, chunk) {
      if (r.loss || r.deleted) return;
      const split = chunk.lastIndexOf('\n') + 1;
      if (split) {
        write(stream, sanitize(stream, pending[stream] + chunk.slice(0, split)));
        pending[stream] = chunk.slice(split);
      } else pending[stream] += chunk;
      if (pending[stream].length > 4 * MB) {
        pending[stream] = '';
        r.loss = 'Single line exceeds 4M character redaction buffer';
      }
    }
    function finish(result) {
      if (r.deleted) return {};
      for (const stream of streams) write(stream, sanitize(stream, pending[stream]));
      const truncated = result.output_truncated || JSON.stringify([result.stdout,result.stderr]).length > 14500 || (result.stdout?.length || 0) + (result.stderr?.length || 0) > cap ||
        (owner.test && Math.max(result.stdout?.length || 0, result.stderr?.length || 0) > 4000);
      if (!truncated) {
        if (persisted.stdout || persisted.stderr) remove(r);
        else { charge(r,-r.bytes); catalog.delete(id); }
        return {};
      }
      r.expires = Date.now() + ttl;
      r.exitCode = result.exitCode;
      try { streams.forEach(flush); fs.writeFileSync(file(id,'json'), JSON.stringify(r), {flag:'wx', mode:0o600}); }
      catch { remove(r); return { full_output_available:false, output_loss:'Output storage unavailable' }; }
      const err = Math.min(chars.stderr, Math.max(cap - chars.stdout,Math.floor(cap / 3)));
      return { output_id:id, full_output_available:!r.loss, output_truncated:true,
        output_lines:r.lines, output_bytes:r.sizes, ...(r.loss ? { output_loss:r.loss } : {}),
        output_hint:'Read retained text with get_command_status(command_id="' + id + '", stream, start_line or query). Do not rerun for omitted output.',
        stdout:excerpt('stdout',cap-err), stderr:excerpt('stderr',err) };
    }
    return { add, finish, discard: () => remove(r) };
  }
  function allowed(r, owner) {
    return r && !r.deleted && r.expires > Date.now() && r.session === hash(owner.sessionId) &&
      r.workspace === hash(owner.workspace) && owner.mode === r.mode &&
      (!owner.child || (r.child === owner.child && r.assignment === (owner.assignment || null)));
  }
  function list(owner, command) {
    const fingerprint = command && hash(command);
    return [...catalog.values()].filter(r=>allowed(r,owner) && (!command || r.fingerprint === fingerprint))
      .sort((a,b)=>b.expires-a.expires).slice(0,12)
      .map(r=>({output_id:r.id, lines:r.lines, exitCode:r.exitCode, child:r.child, available_until:new Date(r.expires).toISOString()}));
  }
  async function read(owner, args, signal) {
    const r = catalog.get(args.command_id);
    if (!allowed(r, owner)) throw Error('Retained output unavailable or expired for this session.');
    const stream = args.stream || 'stdout';
    if (!streams.includes(stream)) throw Error('Choose stdout or stderr.');
    let rows;
    if (args.fields) {
      if (r.loss || !r.sizes[stream] || r.sizes[stream] > 4 * MB) throw Error('Use text pages for incomplete, empty or large output.');
      const raw = await fs.promises.readFile(file(r.id,stream), {encoding:'utf8',signal});
      if (!allowed(r,owner)) throw Error('Output no longer available.');
      try { rows = JSON.parse(raw); } catch { throw Error('Output is not valid JSON. Read text pages instead.'); }
      if (!Array.isArray(rows)) throw Error('Field selection requires a JSON array.');
    }
    const total = rows ? rows.length : r.lines[stream];
    const start = args.tail_lines ? Math.max(1,total-args.tail_lines+1) : args.start_line || 1;
    const end = Math.min(total, args.end_line ?? total);
    const response = { success:true, output_id:r.id, stream, total_lines:total, exitCode:r.exitCode,
      full_output_available:!r.loss, output_loss:r.loss, start_line:start };
    if (!total || start > total) return {...response, content:''};

    const cap = Math.min(Math.floor(budget(owner.contextLength)*0.7), 8000);
    let content = '', line = 0, pending = '', wire = 0;
    function take(value) {
      line++;
      if (line < start || (args.query && !value.includes(args.query))) return false;
      const offset = line === start ? args.offset || 0 : 0;
      const prefix = args.query ? line + ': ' : '';
      const rest = value.slice(offset);
      const space = cap - content.length - prefix.length;
      if (space < rest.length && content) { response.next_start_line = line; return true; }
      let count = Math.min(space,rest.length);
      // Bound the serialized tool result even for control-heavy output.
      const serialized = JSON.stringify(prefix + rest.slice(0,count)).length - 2;
      if (wire + serialized > 14000) {
        if (content) { response.next_start_line = line; return true; }
        count = Math.min(count,2200);
      }
      if (count < rest.length && /[\uD800-\uDBFF]/.test(rest[count-1])) count--;
      wire += serialized;
      content += prefix + rest.slice(0,count);
      if (count < rest.length) {
        response.next_start_line = line; response.next_offset = offset + count; return true;
      }
      return false;
    }
    if (rows) {
      line = start - 1;
      for (let i=start-1; i<end; i++) {
        const row = rows[i];
        const fields = Object.fromEntries(args.fields.filter(k=>row && Object.hasOwn(row,k)).map(k=>[k,row[k]]));
        if (take(JSON.stringify(fields)+'\n')) break;
      }
      return {...response,content};
    }
    const input = fs.createReadStream(file(r.id,stream), {encoding:'utf8',signal});
    outer: for await (const chunk of input) {
      if (!allowed(r,owner)) throw Error('Output no longer available.');
      if (!chunk.includes('\n')) { pending += chunk; continue; }
      const data = pending + chunk;
      let pos = 0, next;
      while ((next = data.indexOf('\n',pos)) !== -1) {
        if (take(data.slice(pos,next+1)) || line >= end) break outer;
        pos = next+1;
      }
      pending = data.slice(pos);
    }
    if (pending && line < end && !response.next_start_line) take(pending);
    return {...response,content};
  }
  return {begin, read, list, cleanup, deleteSession(sessionId) {
    for (const r of catalog.values()) if (r.session === hash(sessionId)) remove(r);
  }};
}
let instance, timer;
function close() {
  clearInterval(timer);
  instance = null;
}
function store(directory) {
  if (!instance) {
    instance = createStore(path.join(directory ?? require('./configStore').getConfig().appDataDirectory,'command-output'),{
      activeSessions: () => require.cache[require.resolve('./engineManager')]?.exports.activeStreams?.keys() ?? []
    });
    timer = setInterval(instance.cleanup, 3600000).unref();
  }
  return instance;
}
module.exports = {store,createStore,budget,remaining,close};
