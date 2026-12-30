'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ADVANCED_FIELDS = require('../lib/basaltAdvancedFields.json');
const MUSE_UNSUPPORTED_FIELDS = require('../lib/basaltMuseUnsupportedFields.json');
const DEFAULTS = Object.freeze(require('../lib/defaultBasaltLoadConfig.json'));

function engineForModel(modelPath) { return /\.basalt$/i.test(modelPath) ? 'basalt' : 'llama.cpp'; }
function normalizeBasaltConfig(input = {}) {
  const config = { ...DEFAULTS };
  for (const key of Object.keys(config)) if (input[key] !== undefined) config[key] = input[key];
  config.engine = 'basalt';
  if (config.basaltExpertCache !== null && (!Number.isSafeInteger(config.basaltExpertCache) || config.basaltExpertCache < 1 || config.basaltExpertCache > 2147483647)) throw new Error('Basalt expert cache must be a positive count or automatic.');
  for (const [key, min, max] of [ ['contextLength', 256, 2097152], ['parallel', 1, 64],
    ['basaltDraftTokens', 0, 64], ['basaltAdaptEvery', 0, 2147483647], ['promptCacheMiB', 0, 1048576], ['contextCheckpoints', 0, 32],
    ['basaltRamReserveMiB', 0, 1048576], ['basaltVramReserveMiB', 256, 1048576] ]) {
    if (key === 'basaltDraftTokens' && config[key] === null) continue;
    if (!Number.isSafeInteger(config[key]) || config[key] < min || config[key] > max) throw new Error(`Invalid Basalt ${key} (${min}–${max}).`);
  }
  if (typeof config.basaltGpu !== 'string' || !/^\d+(?:,\d+)*$/.test(config.basaltGpu) || new Set(config.basaltGpu.split(',')).size !== config.basaltGpu.split(',').length) throw new Error('Choose distinct Basalt GPU numbers, for example 0 or 0,1.');
  for (const [key, values] of Object.entries({ basaltGpuMode: ['peer', 'split', 'tensor', 'pool'],
    basaltKv: ['auto', 'fp16', 'int8', 'fp8', 'nvfp4', 'q4_0', 'k8v4', 'k8v5'],
    basaltExpertMemory: ['mmap', 'resident'], basaltVision: ['off', 'cpu', 'dynamic'] })) {
    if (!values.includes(config[key])) throw new Error(`Invalid Basalt ${key}.`);
  }
  if (config.threads !== null && (!Number.isSafeInteger(config.threads) || config.threads < 1 || config.threads > 1024)) throw new Error('Invalid Basalt CPU workers.');
  for (const field of ADVANCED_FIELDS) {
    const value = config[field.key];
    if (value === null) continue;
    if (field.kind === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < field.min || value > field.max || (!field.step && !Number.isSafeInteger(value))) throw new Error(`Invalid Basalt ${field.label}.`);
    } else if (field.kind === 'select') {
      if (!field.options.includes(value)) throw new Error(`Invalid Basalt ${field.label}.`);
    } else if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error(`Invalid Basalt ${field.label}.`);
  }
  if (config.basaltPrefill !== null && !/^(auto(?::(?:8192|16384|32768))?|[1-9]\d*)$/.test(config.basaltPrefill)) throw new Error('Invalid Basalt prompt chunk size.');
  if (config.basaltPrefill !== null && /^\d+$/.test(config.basaltPrefill) && (!Number.isSafeInteger(Number(config.basaltPrefill)) || Number(config.basaltPrefill) < 256 || Number(config.basaltPrefill) > 2097152)) throw new Error('Basalt prompt chunk size must be 256–2097152.');
  if (config.basaltGpuShare !== null) {
    const shares = config.basaltGpuShare.split(',');
    if (shares.length !== config.basaltGpu.split(',').length || shares.length < 2 || shares.some(v => !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(v) || !Number.isFinite(Number(v)) || Number(v) <= 0)) throw new Error('Give one positive GPU share per selected GPU (at least two GPUs).');
  }
  for (const key of ['basaltExpertProfile', 'basaltExpertProfileSave', 'basaltConversationCacheDir']) if (config[key] !== null && !path.isAbsolute(config[key])) throw new Error('Basalt profile and cache paths must be absolute.');
  if (config.basaltKvPool === 'off' && config.parallel < 2) throw new Error('Disabling the KV pool requires at least two concurrent predictions.');
  return config;
}

// A configured installation folder or executable wins over PATH; never search a user's model tree.
function resolveInstalledEngine(kind, configured = '', env = process.env) {
  const name = kind === 'basalt' ? 'basalt' : 'llama';
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const names = kind === 'basalt' ? [name] : ['llama', 'llama-server'];
  const explicit = configured || (kind === 'basalt' ? env.CONTINUUM_BASALT : env.CONTINUUM_LLAMA_SERVER) || '';
  const executable = candidate => { try { return fs.statSync(candidate).isFile() && (fs.accessSync(candidate, fs.constants.X_OK), true); } catch { return false; } };
  if (explicit) {
    if (!path.isAbsolute(explicit) || explicit.includes('\0')) throw new Error(`Choose an absolute ${name} installation path.`);
    const candidates = names.flatMap(binary => [explicit, path.join(explicit, binary + suffix), path.join(explicit, 'bin', binary + suffix)]);
    const found = candidates.find(executable);
    if (!found) throw new Error(`No executable ${name} found at ${explicit}. Choose its installation folder or executable in Settings → General.`);
    return fs.realpathSync(found);
  }
  const directories = [...new Set([...String(env.PATH ?? '').split(path.delimiter), ...(env.HOME ? [path.join(env.HOME, '.local', 'bin')] : []), '/usr/local/bin', '/usr/bin', '/opt/homebrew/bin'])].filter(p => p && path.isAbsolute(p));
  for (const binary of names) for (const dir of directories) { const file = path.join(dir, binary + suffix); if (executable(file)) return fs.realpathSync(file); }
  throw new Error(`Could not find ${name}. Choose its installation folder or executable in Settings → General, or add it to PATH.`);
}

function buildBasaltArgs(model, input, port) {
  const c = normalizeBasaltConfig(input);
  const muse = model?.architecture === 'museglimmer';
  if (c.basaltDraftTokens > 1 && !(model?.mtpLayers || model?.hasDraft)) throw new Error('This Basalt pack has no draft components. Set the speculative window to 0 or 1.');
  if (c.basaltKv !== 'auto' && model?.supportedKvFormats && !model.supportedKvFormats.includes(c.basaltKv)) throw new Error('This Basalt model does not support the selected KV cache precision.');
  if (!model?.modelPath || model.modelPath.includes('\0') || !/\.basalt$/i.test(model.modelPath)) throw new Error('Select a .basalt model pack.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid server port.');
  const args = ['serve', '--model', model.modelPath, '--alias', model.modelPath, '--host', '127.0.0.1', '--port', String(port),
    '--max-context', String(c.contextLength), '--max-running', String(c.parallel), '--gpu', c.basaltGpu,
    '--prompt-cache', String(c.contextCheckpoints), '--checkpoint-pool-mib', String(c.promptCacheMiB),
    '--ram-reserve-mib', String(c.basaltRamReserveMiB), '--vram-reserve-mib', String(c.basaltVramReserveMiB),
    '--vision', c.basaltVision];
  if (!muse) args.push('--adapt-every', String(c.basaltAdaptEvery));
  if (c.basaltKv !== 'auto') args.push('--kv', c.basaltKv);
  if (c.threads !== null) args.push('--pool-workers', String(c.threads));
  if (c.basaltDraftTokens !== null) args.push('--spec', String(c.basaltDraftTokens));
  for (const field of ADVANCED_FIELDS) {
    if (muse && MUSE_UNSUPPORTED_FIELDS.includes(field.key)) continue;
    const value = c[field.key];
    if (value === null) continue;
    if (field.key === 'basaltVramElastic') { if (value === 'on') args.push('--vram-elastic'); }
    else args.push(`--${field.flag}`, String(value));
  }
  if (c.basaltGpu.includes(',')) args.push('--gpu-mode', muse ? 'split' : c.basaltGpuMode);
  if (!muse && c.basaltExpertCache !== null) args.push('--expert-cache', String(c.basaltExpertCache));
  if (!muse) args.push(c.basaltExpertMemory === 'mmap' ? '--mmap-experts' : '--resident-experts');
  return args;
}

// Poll actual health; HTTP availability alone is not loaded-model readiness.
function createBasaltStartup({ port, onStatus, onProgress, fetchImpl = require('./localEngineFetch').localEngineFetch, intervalMs = 750, timeoutMs = 15 * 60_000 }) {
  const controller = new AbortController();
  let timer, cancelled = false;
  const deadline = Date.now() + timeoutMs;
  async function poll() {
    if (cancelled) return;
    try {
      const response = await fetchImpl(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(2500)]) });
      const health = await response.json();
      if (cancelled) return;
      const percent = health.percent ?? health.load?.percent;
      if (Number.isFinite(percent)) onProgress?.(Math.max(0, Math.min(99, percent)));
      if (response.ok && health.loaded === true && !health.loading) {
        if (!cancelled) { onProgress?.(100); await onStatus('ready'); }
        return;
      }
    } catch { /* The server and its model start asynchronously. */ }
    if (cancelled) return;
    if (Date.now() >= deadline) { onStatus('startup-failed', 'Basalt did not become ready. Check its engine log.'); return; }
    timer = setTimeout(poll, intervalMs);
  }
  timer = setTimeout(poll, 0);
  return { onOutput() {}, cancel() { cancelled = true; clearTimeout(timer); controller.abort(); } };
}

async function readBasaltMetadata(filePath, stats) {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const header = Buffer.alloc(65536);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead !== header.length || header.toString('ascii', 0, 8) !== 'BASALTMF' || header.readUInt32LE(8) !== 2) throw new Error('Unsupported or invalid Basalt pack (version 2 required).');
    const fileBytes = Number(header.readBigUInt64LE(16));
    if (!Number.isSafeInteger(fileBytes) || fileBytes !== stats.size) throw new Error('Truncated Basalt pack.');
    const count = header.readUInt32LE(12);
    if (count < 1 || count > 511) throw new Error('Invalid Basalt section table.');
    const sections = new Map();
    for (let i = 0; i < count; i++) {
      const start = 64 + i * 128;
      const name = header.subarray(start, start + 64).toString('utf8').split('\0')[0];
      const offset = Number(header.readBigUInt64LE(start + 64)), size = Number(header.readBigUInt64LE(start + 72));
      if (!name || sections.has(name) || !Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 65536 || size < 0 || offset + size > stats.size) throw new Error('Invalid Basalt section bounds.');
      sections.set(name, { offset, size });
    }
    async function readSection(name, max) {
      const section = sections.get(name);
      if (!section) return null;
      if (section.size > max) throw new Error(`Basalt ${name} metadata is too large.`);
      const buffer = Buffer.alloc(section.size);
      const result = await handle.read(buffer, 0, buffer.length, section.offset);
      if (result.bytesRead !== buffer.length) throw new Error('Truncated Basalt metadata.');
      return buffer.toString('utf8');
    }
    const meta = JSON.parse(await readSection('meta', 32 * 1024 * 1024));
    const kv = meta.gguf_kv ?? {}, arch = kv['general.architecture'];
    const template = await readSection('tokenizer/chat_template.jinja', 1024 * 1024) ?? kv['tokenizer.chat_template'] ?? '';
    // Basalt selects its built-in Qwen4 encoder from the pack protocol even without a Jinja template.
    const builtInQwen4 = ['qwen4exp', 'qwen35', 'qwen35moe'].includes(arch) && kv['tokenizer.chat_protocol'] === 'qwen4';
    const positive = key => Number.isSafeInteger(kv[`${arch}.${key}`]) && kv[`${arch}.${key}`] > 0 ? kv[`${arch}.${key}`] : null;
    // Muse Glimmer stores its native vision tower and DFlash drafter as tensors
    // inside gguf, rather than the separate component sections used by other packs.
    const museTensors = arch === 'museglimmer' && meta.tensors && typeof meta.tensors === 'object'
      ? Object.entries(meta.tensors) : [];
    const hasMuseTensor = prefix => sections.has('gguf') && museTensors.some(([name, tensor]) =>
      name.startsWith(prefix) && (tensor?.section === undefined || tensor.section === 'gguf') && tensor?.bytes > 0);
    const mtp = [...sections.keys()].some(name => /^(mtp|dspark|dfly2|dflash2)(?:\/|$)/.test(name)) || hasMuseTensor('dflash.');
    const hasVision = sections.has('vision/mmproj') || hasMuseTensor('v.');
    return { engine: 'basalt', format: 'basalt', metadataStatus: 'parsed', architecture: arch ?? null,
      generalName: kv['general.name'] ?? meta.name ?? path.basename(filePath), chatTemplate: template,
      contextLength: positive('context_length'), layerCount: positive('block_count'), expertCount: positive('expert_count'), activeExpertCount: positive('expert_used_count'),
      isMoe: !!positive('expert_count'), hasDraft: mtp, supportedKvFormats: arch === 'qwen4exp' ? ['fp16', 'int8', 'q4_0', 'nvfp4', 'k8v4', 'k8v5'] : null, mtpLayers: mtp ? positive('nextn_predict_layers') ?? 1 : 0,
      hasVision, isVision: hasVision, hasVisionProjector: hasVision,
      hasTools: /<tools>|tool_calls|tool_call/.test(template), hasReasoning: builtInQwen4 || /think|reasoning/.test(template),
      supportsReasoningEffort: builtInQwen4 || /reasoning_effort/.test(template), supportsReasoningBudget: builtInQwen4 || /think/.test(template), supportsDisableReasoning: builtInQwen4 || /enable_thinking|reasoning_effort/.test(template),
      reasoningEfforts: builtInQwen4 ? ['xhigh', 'high', 'low', 'off'] : require('./templateReasoningEfforts').templateReasoningEfforts(template),
      declaredCapabilities: { source: 'pack', image: hasVision, audio: null, video: null },
      fileIdentity: { size: stats.size, mtimeMs: stats.mtimeMs }, sizeFormatted: `${(stats.size / 1024 ** 3).toFixed(2)} GB`,
      quantization: path.basename(filePath).match(/(?:IQ\d+_[A-Z0-9_]+|Q\d+_[A-Z0-9_]+|NVFP4|BF16|F16)(?=[.-]|$)/i)?.[0]?.toUpperCase() ?? null,
      projectorCandidates: [], mmprojPath: null };
  } finally { await handle.close(); }
}
function normalizeBasaltRequest(payload) {
  const { repeat_penalty, cache_prompt, ...wire } = payload;
  if (wire.reasoning_effort === 'none') wire.enable_thinking = false;
  if (repeat_penalty !== undefined && wire.repetition_penalty === undefined) wire.repetition_penalty = repeat_penalty;
  return wire;
}
module.exports = { DEFAULTS, engineForModel, normalizeBasaltConfig, resolveInstalledEngine, buildBasaltArgs, createBasaltStartup, readBasaltMetadata, normalizeBasaltRequest };
