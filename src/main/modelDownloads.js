'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const BASE = 'https://huggingface.co';
const { inferHubCapabilities, mergeHubCapabilities } = require('./hubCapabilities');
function repoId(value) {
  if (typeof value !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(value) || value.split('/').some(s => s === '.' || s === '..')) throw new Error('Invalid model repository.');
  return value;
}
function modelFile(value) {
  if (typeof value !== 'string' || value.includes('\\') || value.split('/').some(s => !s || s === '.' || s === '..') || !/\.(?:gguf|basalt)$/i.test(value)) throw new Error('Choose a GGUF or Basalt file.');
  return value;
}
const encodedPath = value => value.split('/').map(encodeURIComponent).join('/');
function groupFiles(files) {
  const groups = new Map();
  for (const file of files.filter(f => /\.basalt$/i.test(f.path) || (/\.gguf$/i.test(f.path) && !/mmproj/i.test(path.basename(f.path))))) {
    const match = file.path.match(/^(.*)-(\d{5})-of-(\d{5})\.gguf$/i);
    const key = match ? `${match[1]}-of-${match[3]}` : file.path;
    if (!groups.has(key)) groups.set(key, { name: match ? `${match[1]}.gguf` : file.path, format: /\.basalt$/i.test(file.path) ? 'basalt' : 'gguf', files: [], size: 0, expected: match ? Number(match[3]) : 1 });
    const group = groups.get(key); group.files.push(file.path); group.size += file.size || 0;
  }
  return [...groups.values()].map(g => ({ ...g, files: g.files.sort(), complete: g.files.length === g.expected }));
}
class ModelDownloads {
  constructor({ getConfig, fetchImpl = fetch, queryGpu = async () => null }) {
    this.getConfig = getConfig; this.fetch = fetchImpl; this.queryGpu = queryGpu;
    this.jobs = []; this.searchPages = new Map(); this.controllers = new Map(); this.running = false; this.loaded = false;
  }
  async request(url, options = {}) {
    const response = await this.fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(30000) });
    if (!response.ok) { await response.body?.cancel(); throw new Error(response.status === 429 ? 'Hugging Face is busy. Please retry shortly.' : `Hugging Face request failed (${response.status}).`); }
    return response;
  }
  async search({ query = '', sort = 'downloads', page = 0 } = {}) {
    const params = new URLSearchParams({ search: String(query).slice(0, 200), sort: ['downloads','likes','lastModified'].includes(sort) ? sort : 'downloads', direction: '-1', limit: '100', full: 'true' });
    const key = params.toString();
    const pageIndex = Math.max(0, Math.min(20, Math.floor(Number(page) || 0)));
    let state = this.searchPages.get(key);
    if (!state || Date.now() - state.time > 300000) {
      state = { time: Date.now(), pages: [], buffer: [], next: `${BASE}/api/models?${params}`, pending: Promise.resolve() };
      if (this.searchPages.size >= 32) this.searchPages.delete(this.searchPages.keys().next().value);
      this.searchPages.set(key, state);
    }
    // Serialize requests for the same search so overlapping UI requests cannot
    // consume the same upstream cursor or lose buffered results.
    const pending = state.pending.catch(() => {}).then(async () => {
      while (state.pages.length <= pageIndex) {
        let batches = 0;
        // Bound work for searches containing few supported repositories. Any
        // remaining upstream cursor is retained for the next results page.
        while (state.buffer.length <= 30 && state.next && batches++ < 6) {
          const response = await this.request(state.next);
          const data = await response.json();
          const next = response.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
          if (next) {
            const parsed = new URL(next);
            if (parsed.origin !== BASE || parsed.pathname !== '/api/models') throw new Error('Invalid search cursor.');
          }
          state.next = next || null;
          state.buffer.push(...data.filter(m => !m.private && (
            Array.isArray(m.siblings)
              ? m.siblings.some(f => /\.basalt$/i.test(f.rfilename) || (/\.gguf$/i.test(f.rfilename) && !/mmproj/i.test(path.basename(f.rfilename))))
              : m.gated && (m.tags || []).some(tag => ['gguf','basalt'].includes(tag.toLowerCase()))
          )).map(m => ({ id: m.id, downloads: m.downloads, likes: m.likes, gated: !!m.gated, updated: m.lastModified, createdAt: m.createdAt || null, tags: m.tags || [], capabilities: inferHubCapabilities({ info: m, source: `${m.id} · Hub metadata` }) })));
        }
        const models = state.buffer.splice(0, 30);
        const hasMore = state.pages.length < 20 && (!!state.next || state.buffer.length > 0);
        state.pages.push({ models, hasMore });
        if (!hasMore && state.pages.length <= pageIndex) return { models: [], hasMore: false };
      }
      return state.pages[pageIndex];
    });
    state.pending = pending;
    return pending;
  }
  async capabilityMetadata(info, id, revision) {
    const filenames = new Set((info.siblings || []).map(f => f.rfilename));
    const readMetadata = async (name, json = true) => {
      const empty = json ? {} : '';
      if (!filenames.has(name)) return empty;
      try {
        const response = await this.request(`${BASE}/${id}/resolve/${revision}/${name}`);
        // Templates are metadata, but can still be large. Bound the read.
        const reader = response.body.getReader(); const chunks = []; let size = 0;
        try {
          for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.length; if (size > 2 * 1024 * 1024) { await reader.cancel(); return empty; } chunks.push(Buffer.from(value)); }
          const text = Buffer.concat(chunks).toString('utf8');
          if (!json) return text;
          const parsed = JSON.parse(text);
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } finally { reader.releaseLock(); }
      } catch { return empty; }
    };
    const [config, tokenizer, template] = await Promise.all([readMetadata('config.json'), readMetadata('tokenizer_config.json'), readMetadata('chat_template.jinja', false)]);
    if (!tokenizer.chat_template && template) tokenizer.chat_template = template;
    return inferHubCapabilities({ info, config, tokenizer, source: `${id} · Hub metadata / configuration` });
  }
  async detail(id) {
    repoId(id);
    const info = await (await this.request(`${BASE}/api/models/${id}?blobs=true`)).json();
    if (info.private) throw new Error('This model is private.');
    const revision = info.sha;
    if (!/^[a-f0-9]{40,64}$/i.test(revision || '')) throw new Error('Model revision is unavailable.');
    const files = (info.siblings || []).map(f => ({ path: f.rfilename, size: f.size || f.lfs?.size || 0, sha256: f.lfs?.sha256 || null }));
    let readme = '';
    try { const r = await this.request(`${BASE}/${id}/raw/${revision}/README.md`); readme = (await r.text()).slice(0, 100000); } catch { /* A model card is optional, including on gated repos. */ }
    let capabilities = await this.capabilityMetadata(info, id, revision);
    const baseModels = info.cardData?.base_model;
    const base = typeof baseModels === 'string' ? baseModels : Array.isArray(baseModels) && baseModels.length === 1 ? baseModels[0] : null;
    if (base && base !== id && Object.values(capabilities).some(c => c.status === 'unknown')) {
      try {
        repoId(base);
        const baseInfo = await (await this.request(`${BASE}/api/models/${base}`)).json();
        if (!baseInfo.private && /^[a-f0-9]{40,64}$/i.test(baseInfo.sha || '')) capabilities = mergeHubCapabilities(capabilities, await this.capabilityMetadata(baseInfo, base, baseInfo.sha));
      } catch { /* Optional base metadata must not prevent browsing/downloading. */ }
    }
    return { id, revision, capabilities, createdAt: info.createdAt || null, gated: !!info.gated, downloads: info.downloads, likes: info.likes, license: info.cardData?.license, tags: info.tags || [], readme, files, groups: groupFiles(files), projectors: files.filter(f => /mmproj.*\.gguf$/i.test(path.basename(f.path))) };
  }
  load() {
    if (this.loaded) return; this.loaded = true;
    this.store = path.join(this.getConfig().appDataDirectory, 'model-downloads.json');
    try { this.jobs = JSON.parse(fs.readFileSync(this.store, 'utf8')); if (!Array.isArray(this.jobs)) this.jobs = []; } catch { this.jobs = []; }
    this.jobs = this.jobs.filter(j => /^[a-f0-9-]{36}$/.test(j.id || '') && path.isAbsolute(j.directory || '') && Array.isArray(j.files) && j.status !== 'cancelled');
    this.save();
    for (const job of this.jobs) if (['downloading','queued','verifying'].includes(job.status)) { job.status = 'paused'; job.speed = 0; }
  }
  save() {
    fs.mkdirSync(path.dirname(this.store), { recursive: true });
    fs.writeFileSync(`${this.store}.tmp`, JSON.stringify(this.jobs)); fs.renameSync(`${this.store}.tmp`, this.store);
  }
  async snapshot() {
    this.load(); return { directory: this.getConfig().modelDirectory, jobs: this.jobs.map(j => ({ ...j, files: j.files.map(f => ({ name: f.name, size: f.size })) })) };
  }
  async start(payload) {
    const previous = this.startLock || Promise.resolve();
    const pending = previous.catch(() => {}).then(() => this.createJob(payload));
    this.startLock = pending; return pending;
  }
  async createJob({ repo, files } = {}) {
    this.load(); repoId(repo);
    if (!Array.isArray(files) || !files.length || files.length > 128) throw new Error('Choose model files.');
    files.forEach(modelFile);
    const detail = await this.detail(repo);
    if (detail.gated) throw new Error('Gated model · Download unavailable.');
    const chosen = new Set(files);
    for (const g of detail.groups) if (g.files.some(f => chosen.has(f))) { if (!g.complete) throw new Error('This split model is incomplete on Hugging Face.'); g.files.forEach(f => chosen.add(f)); }
    if (!detail.groups.some(g => g.files.some(f => chosen.has(f)))) throw new Error('Choose model weights.');
    const directory = this.getConfig().modelDirectory;
    await fsp.mkdir(directory, { recursive: true });
    const selected = [...chosen].map(name => { modelFile(name); const f = detail.files.find(f => f.path === name); if (!f || !Number.isSafeInteger(f.size) || f.size <= 0) throw new Error('File size is unavailable.'); return { ...f, name: path.basename(name) }; });
    if (new Set(selected.map(f => f.name)).size !== selected.length) throw new Error('These files have conflicting names.');
    for (const f of selected) {
      if (fs.existsSync(path.join(directory, f.name))) throw new Error(`${f.name} already exists in the model directory.`);
      if (this.jobs.some(j => j.directory === directory && !['completed','cancelled'].includes(j.status) && j.files.some(other => other.name === f.name))) throw new Error('This file is already in the download queue.');
    }
    const total = selected.reduce((n,f) => n + f.size, 0);
    const disk = await fsp.statfs(directory); if (Number(disk.bavail) * Number(disk.bsize) < total) throw new Error('There is not enough free disk space.');
    const job = { id: crypto.randomUUID(), repo, revision: detail.revision, directory, files: selected, total, received: 0, speed: 0, status: 'queued', error: null };
    this.jobs.unshift(job); this.save(); void this.pump(); return job.id;
  }
  async control({ id, action } = {}) {
    this.load(); const job = this.jobs.find(j => j.id === id); if (!job) throw new Error('Download not found.');
    if (action === 'dismiss' && ['completed','cancelled'].includes(job.status)) { this.jobs = this.jobs.filter(j => j.id !== id); this.save(); return; }
    if (action === 'pause' && ['queued','downloading','verifying'].includes(job.status)) { job.status = 'paused'; this.controllers.get(id)?.abort('paused'); }
    else if (action === 'resume' && ['paused','error'].includes(job.status)) { if (this.controllers.has(id)) await this.currentRun; job.status = 'queued'; job.error = null; }
    else if (action === 'cancel' && job.status !== 'completed') { job.status = 'cancelled'; this.controllers.get(id)?.abort('cancelled'); if (!this.controllers.has(id)) await fsp.rm(path.join(job.directory, '.continuum-downloads', id), { recursive: true, force: true }); }
    else throw new Error('This download action is unavailable.');
    job.speed = 0; this.save();
    if (this.controllers.has(id)) await this.currentRun;
    if (action === 'cancel') { this.jobs = this.jobs.filter(j => j.id !== id); this.save(); }
    void this.pump();
  }
  async pump() {
    if (this.running) return; this.running = true;
    try { let job; while ((job = this.jobs.find(j => j.status === 'queued'))) { this.currentRun = this.run(job); await this.currentRun; } } finally { this.running = false; }
  }
  async run(job) {
    const controller = new AbortController(); this.controllers.set(job.id, controller); job.status = 'downloading';
    const staging = path.join(job.directory, '.continuum-downloads', job.id);
    try {
      await fsp.mkdir(staging, { recursive: true });
      job.received = 0;
      for (const file of job.files) { const partial = path.join(staging, `${file.name}.part`); const stat = await fsp.lstat(partial).catch(() => null); if (stat?.isSymbolicLink()) throw new Error('Invalid partial download.'); if (stat) job.received += stat.size; }
      let tick = Date.now(), previous = job.received;
      for (const file of job.files) {
        if (controller.signal.aborted) throw new Error('Download interrupted.');
        const partial = path.join(staging, `${file.name}.part`);
        let offset = (await fsp.stat(partial).catch(() => null))?.size || 0;
        if (offset > file.size) throw new Error('Partial file is larger than expected.');
        if (offset < file.size) {
          const response = await this.request(`${BASE}/${job.repo}/resolve/${job.revision}/${encodedPath(file.path)}`, { headers: offset ? { Range: `bytes=${offset}-` } : {}, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(24 * 60 * 60 * 1000)]) });
          if (offset && response.status !== 206) { job.received -= offset; offset = 0; }
          if (response.status === 206 && !response.headers.get('content-range')?.startsWith(`bytes ${offset}-`)) { await response.body?.cancel(); throw new Error('Invalid download resume response.'); }
          let written = offset;
          const meter = new Transform({ transform(chunk, _encoding, done) {
            written += chunk.length;
            if (written > file.size) return done(new Error('Download exceeds the expected file size.'));
            job.received += chunk.length;
            if (Date.now() - tick > 500) { job.speed = (job.received - previous) * 1000 / (Date.now() - tick); previous = job.received; tick = Date.now(); }
            done(null, chunk);
          } });
          await pipeline(Readable.fromWeb(response.body), meter, fs.createWriteStream(partial, { flags: offset ? 'a' : 'w' }), { signal: controller.signal });
        }
        if ((await fsp.stat(partial)).size !== file.size) throw new Error('Download was interrupted before the file was complete. Resume to continue.');
        if (file.sha256) {
          job.status = 'verifying'; const hash = crypto.createHash('sha256');
          for await (const chunk of fs.createReadStream(partial)) { if (controller.signal.aborted) throw new Error('Verification interrupted.'); hash.update(chunk); }
          if (hash.digest('hex') !== file.sha256) { await fsp.unlink(partial); throw new Error('File verification failed. Retry to download it again.'); }
          job.status = 'downloading';
        }
      }
      if (controller.signal.aborted) throw new Error('Download interrupted.');
      // Publish weights only after every companion has downloaded and verified;
      // shard 1 goes last so scans cannot discover an incomplete split model.
      const priority = f => /mmproj/i.test(f.name) ? 0 : /-00001-of-/.test(f.name) ? 2 : 1;
      const ordered = [...job.files].sort((a,b) => priority(a) - priority(b));
      const published = [];
      try {
        for (const f of ordered) { const destination = path.join(job.directory, f.name); await fsp.link(path.join(staging, `${f.name}.part`), destination); published.push(destination); }
      } catch (error) { for (const destination of published) await fsp.unlink(destination); throw error; }
      job.status = 'completed';
      await fsp.rm(staging, { recursive: true, force: true });
    } catch (error) {
      if (controller.signal.aborted && ['paused','cancelled'].includes(controller.signal.reason)) job.status = controller.signal.reason;
      if (!['paused','cancelled'].includes(job.status)) { job.status = 'error'; job.error = error.message; }
      if (job.status === 'cancelled') await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
    } finally { job.speed = 0; this.controllers.delete(job.id); this.save(); }
  }
  dispose() { for (const controller of this.controllers.values()) controller.abort('paused'); }
}
function registerModelDownloads({ ipcMain, isTrustedSender }) {
  const service = new ModelDownloads({ getConfig: () => require('./configStore').getConfig(), queryGpu: () => require('./gpuMemory').queryGpuMemory() });
  const handlers = { search: p => service.search(p), detail: p => service.detail(p?.repo), snapshot: () => service.snapshot(), hardware: () => service.queryGpu(), start: p => service.start(p), control: p => service.control(p) };
  for (const [name, handler] of Object.entries(handlers)) ipcMain.handle(`model-hub:${name}`, (event, payload) => { if (!isTrustedSender(event)) throw new Error('Unauthorized sender.'); return handler(payload); });
  return () => { service.dispose(); for (const name of Object.keys(handlers)) ipcMain.removeHandler(`model-hub:${name}`); };
}
module.exports = { ModelDownloads, groupFiles, repoId, modelFile, registerModelDownloads };
