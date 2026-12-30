'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const basalt = require('../src/main/basaltEngine');

test('engine routing follows artifact extension and independent installations resolve outside PATH', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-paths-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [folder, name] of [['first', 'basalt'], ['second', 'llama-server']]) {
    fs.mkdirSync(path.join(dir, folder, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(dir, folder, 'bin', name), ''); fs.chmodSync(path.join(dir, folder, 'bin', name), 0o755);
  }
  assert.equal(basalt.engineForModel('/a/BASALT.BASALT'), 'basalt');
  assert.equal(basalt.engineForModel('/a/model.gguf'), 'llama.cpp');
  assert.equal(basalt.resolveInstalledEngine('basalt', path.join(dir, 'first')), path.join(dir, 'first/bin/basalt'));
  assert.equal(basalt.resolveInstalledEngine('llama.cpp', path.join(dir, 'second')), path.join(dir, 'second/bin/llama-server'));
  assert.throws(() => basalt.resolveInstalledEngine('basalt', '/does-not-exist'), /No executable/);
  assert.throws(() => basalt.resolveInstalledEngine('basalt', 'relative/path'), /absolute/);
});

test('Basalt launch has its own flags, safe argv, loopback binding and bounded defaults', () => {
  const model = { modelPath: '/models/model $(nope).basalt' };
  const args = basalt.buildBasaltArgs(model, { contextLength: 16384 }, 8081);
  assert.equal(args[0], 'serve');
  assert.equal(args[args.indexOf('--model') + 1], model.modelPath);
  assert.equal(args[args.indexOf('--alias') + 1], model.modelPath);
  assert.equal(args[args.indexOf('--max-context') + 1], '16384');
  assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1');
  assert.equal(args[args.indexOf('--spec') + 1], '0');
  assert.ok(args.includes('--mmap-experts'));
  for (const flag of ['--jinja', '-ngl', '--mmproj', '--ctx-checkpoints', '--idle-unload']) assert.ok(!args.includes(flag));
  assert.throws(() => basalt.buildBasaltArgs(model, { basaltDraftTokens: 2 }, 8080), /no draft/);
  assert.throws(() => basalt.normalizeBasaltConfig({ basaltGpu: '0; echo bad' }), /GPU/);
  assert.throws(() => basalt.normalizeBasaltConfig({ basaltGpu: '0,0' }), /distinct/);
  assert.throws(() => basalt.normalizeBasaltConfig({ parallel: 0 }), /parallel/);
  assert.throws(() => basalt.normalizeBasaltConfig({ basaltExpertCache: -1 }), /expert cache/);
  const bounded = basalt.buildBasaltArgs(model, { basaltExpertCache: 7000 }, 8080);
  assert.equal(bounded[bounded.indexOf('--expert-cache') + 1], '7000');
  const multi = basalt.buildBasaltArgs(model, { basaltGpu: '1,0', basaltGpuMode: 'split' }, 8082);
  assert.equal(multi[multi.indexOf('--gpu-mode') + 1], 'split');
});

test('adaptive expert interval survives saved configuration and reaches the engine, including disabled zero', () => {
  const { normalizeLoadConfig } = require('../src/main/configManager');
  const model = { modelPath: '/models/model.basalt' };
  assert.equal(normalizeLoadConfig({ engine: 'basalt' }).basaltAdaptEvery, 1);
  for (const interval of [0, 1, 4, 2147483647]) {
    const saved = JSON.parse(JSON.stringify(normalizeLoadConfig({ engine: 'basalt', basaltAdaptEvery: interval })));
    const config = normalizeLoadConfig(saved);
    assert.equal(config.basaltAdaptEvery, interval);
    const args = basalt.buildBasaltArgs(model, config, 8080);
    assert.equal(args[args.indexOf('--adapt-every') + 1], String(interval));
  }
  for (const invalid of [-1, 0.5, 2147483648, null, '', '0']) {
    assert.throws(() => normalizeLoadConfig({ engine: 'basalt', basaltAdaptEvery: invalid }), /basaltAdaptEvery/);
  }
});

test('Muse launch excludes Qwen-only flags even with remembered advanced options', () => {
  const model = { modelPath: '/models/muse.basalt', architecture: 'museglimmer', hasDraft: true };
  const fields = require('../src/lib/basaltAdvancedFields.json');
  const unsupported = require('../src/lib/basaltMuseUnsupportedFields.json');
  const config = { basaltGpu: '0,1', basaltGpuMode: 'peer', parallel: 2,
    basaltDraftTokens: 16, basaltVision: 'dynamic', basaltKv: 'int8', basaltExpertCache: 7000 };
  for (const field of fields) {
    config[field.key] = field.kind === 'number' ? Math.max(field.min, 1)
      : field.kind === 'select' ? field.options[0]
      : field.key === 'basaltPrefill' ? 'auto:16384'
      : field.key === 'basaltGpuShare' ? '3,1' : '/tmp/basalt-option';
  }
  const args = basalt.buildBasaltArgs(model, config, 8080);
  for (const flag of ['adapt-every', 'mmap-experts', 'resident-experts', 'expert-cache']) assert.ok(!args.includes(`--${flag}`), flag);
  for (const field of fields) assert.equal(args.includes(`--${field.flag}`), !unsupported.includes(field.key), field.flag);
  for (const [flag, value] of [['gpu-mode', 'split'], ['spec', '16'], ['vision', 'dynamic'], ['kv', 'int8']])
    assert.equal(args[args.indexOf(`--${flag}`) + 1], value);
  for (const flag of ['prompt-cache', 'checkpoint-pool-mib', 'ram-reserve-mib', 'vram-reserve-mib']) assert.ok(args.includes(`--${flag}`));
  const defaults = basalt.buildBasaltArgs(model, {}, 8080);
  assert.ok(!defaults.includes('--adapt-every'));
  assert.ok(!defaults.includes('--mmap-experts'));
});

function pack(file, { version = 2, badBounds = false, template = '', protocol = null, extraSection = 'vision/mmproj', architecture = 'qwen4exp', tensors = {}, drafter = null } = {}) {
  const meta = Buffer.from(JSON.stringify({ name: 'Stale converter name', tensors, drafter, gguf_kv: { 'general.name': 'Correct model', 'general.architecture': architecture, 'qwen4exp.context_length': 1048576, 'qwen4exp.nextn_predict_layers': 1, 'tokenizer.chat_protocol': protocol, 'tokenizer.chat_template': template } }));
  const header = Buffer.alloc(65536);
  header.write('BASALTMF'); header.writeUInt32LE(version, 8); header.writeUInt32LE(2, 12);
  header.writeBigUInt64LE(BigInt(header.length + meta.length), 16);
  header.write('meta', 64); header.writeBigUInt64LE(BigInt(badBounds ? 999999 : 65536), 128); header.writeBigUInt64LE(BigInt(meta.length), 136);
  header.write(extraSection, 192); header.writeBigUInt64LE(65536n, 256); header.writeBigUInt64LE(0n, 264);
  fs.writeFileSync(file, Buffer.concat([header, meta]));
}
test('scanner reads Basalt v2 metadata, detects embedded vision and does not infer missing draft from GGUF nextn', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'basalt-pack-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'model.basalt'); pack(file);
  const models = await require('../src/main/modelScanner').scanDirectoryForModels(dir);
  assert.equal(models.length, 1); assert.equal(models[0].engine, 'basalt');
  assert.equal(models[0].generalName, 'Correct model'); assert.equal(models[0].contextLength, 1048576);
  assert.equal(models[0].hasVisionProjector, true); assert.equal(models[0].mtpLayers, 0);
  pack(file, { version: 1 }); await assert.rejects(basalt.readBasaltMetadata(file, fs.statSync(file)), /version 2/);
  pack(file, { badBounds: true }); await assert.rejects(basalt.readBasaltMetadata(file, fs.statSync(file)), /bounds/);
});

test('Muse Glimmer detects native vision and DFlash tensors independently through scanning and launch', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'basalt-muse-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'muse.basalt');
  const vision = { 'v.patch_embd': { bytes: 16 } };
  const draft = { 'dflash.fc.0.weight': { bytes: 16 } };
  for (const [tensors, image, hasDraft] of [
    [{ ...vision, ...draft }, true, true], [vision, true, false], [draft, false, true], [{}, false, false],
    [{ 'v.patch_embd': { section: 'missing', bytes: 16 }, 'dflash.fc.0.weight': { section: 'gguf', bytes: 0 } }, false, false],
    [{ 'v.patch_embd': { section: 'gguf', bytes: 16 }, 'dflash.fc.0.weight': { section: 'gguf', bytes: 16 } }, true, true],
  ]) {
    pack(file, { architecture: 'museglimmer', extraSection: 'gguf', tensors, drafter: { dir: 'assistant' } });
    const [model] = await require('../src/main/modelScanner').scanDirectoryForModels(dir);
    assert.equal(model.hasVision, image);
    assert.equal(model.isVision, image);
    assert.equal(model.hasVisionProjector, image);
    assert.equal(model.declaredCapabilities.image, image);
    assert.equal(model.hasDraft, hasDraft);
    assert.equal(model.mtpLayers, hasDraft ? 1 : 0);
    if (hasDraft) {
      const args = basalt.buildBasaltArgs(model, { basaltDraftTokens: 16, basaltVision: image ? 'dynamic' : 'off' }, 8080);
      assert.equal(args[args.indexOf('--spec') + 1], '16');
      assert.equal(args[args.indexOf('--vision') + 1], image ? 'dynamic' : 'off');
    } else assert.throws(() => basalt.buildBasaltArgs(model, { basaltDraftTokens: 16 }, 8080), /no draft/);
  }
  // These prefixes belong to Muse's native format, not every architecture.
  pack(file, { extraSection: 'gguf', tensors: { ...vision, ...draft } });
  const other = await basalt.readBasaltMetadata(file, fs.statSync(file));
  assert.equal(other.hasVision, false);
  assert.equal(other.hasDraft, false);
});

test('Qwen4 membership declaration exposes selectable efforts through Basalt scanning and request mapping', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'basalt-reasoning-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'qwen4.basalt');
  pack(file, { template: `{% if reasoning_effort is not none and reasoning_effort not in ('xhigh', 'high', 'low', 'off') %}
    {{ raise_exception('Unsupported effort') }}{% endif %}
    {% if reasoning_effort == 'off' %}</think>{% endif %}` });
  const [model] = await require('../src/main/modelScanner').scanDirectoryForModels(dir);
  const controls = require('../src/lib/reasoningControls.cjs');
  const capabilities = controls.resolveCapabilities({ target: { type: 'local' }, localModel: model });
  assert.deepEqual(capabilities.efforts, ['low', 'high', 'xhigh']);
  for (const effort of capabilities.efforts) {
    const resolution = controls.resolveReasoning({ intent: { reasoningEffort: effort }, capabilities });
    assert.deepEqual(controls.localRequestFields(resolution), { reasoning_effort: effort });
  }
});

test('health readiness waits for loaded weights and cancellation prevents stale ready', async () => {
  const statuses = [], progress = []; let calls = 0;
  const startup = basalt.createBasaltStartup({ port: 8888, intervalMs: 2, onStatus: s => statuses.push(s), onProgress: p => progress.push(p),
    fetchImpl: async () => ({ ok: true, json: async () => ++calls < 2 ? { loaded: false, loading: true, percent: 25 } : { loaded: true, loading: false } }) });
  await new Promise(r => setTimeout(r, 30)); startup.cancel();
  assert.deepEqual(statuses, ['ready']); assert.deepEqual(progress, [25, 100]);
  let release;
  const pending = basalt.createBasaltStartup({ port: 8889, onStatus: s => statuses.push(s), fetchImpl: () => new Promise(r => { release = r; }) });
  await new Promise(r => setTimeout(r, 5)); pending.cancel();
  release({ ok: true, json: async () => ({ loaded: true }) });
  await new Promise(r => setTimeout(r, 5)); assert.deepEqual(statuses, ['ready']);
});

test('sampling mapping preserves tools and reasoning while mapping llama repetition field', () => {
  const source = { repeat_penalty: 1.15, cache_prompt: true, tools: [{ function: { name: 'read_file' } }], reasoning_budget_tokens: 128, max_tokens: -1 };
  const mapped = basalt.normalizeBasaltRequest(source);
  assert.equal(mapped.repetition_penalty, 1.15); assert.equal(mapped.repeat_penalty, undefined); assert.equal(mapped.cache_prompt, undefined);
  assert.deepEqual(mapped.tools, source.tools); assert.equal(mapped.reasoning_budget_tokens, 128);
});

test('Basalt telemetry separates cached input, counts completed tokens and survives fragmented logs', () => {
  const telemetry = require('../src/main/basaltTelemetry').createBasaltTelemetry();
  telemetry.append('[server] s1 do'); telemetry.append('ne  pp=96/89c 0.1s  tg=20 10.0t/s end=stop\n');
  assert.equal(telemetry.snapshot().inputTokens, 7); assert.equal(telemetry.snapshot().outputTokens, 20);
  assert.equal(telemetry.snapshot().lastOutputSpeed, 10);
});

test('Basalt metrics supplies live speeds before completion without counting samples as tokens', async () => {
  let time = 100, metrics = { live: { state: 'reading', prefill_tok_s_mean: 400 } };
  const telemetry = require('../src/main/basaltTelemetry').createBasaltTelemetry({ port: 9876, now: () => time,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:9876/metrics');
      assert.equal(options.headers.Accept, 'application/json');
      return { ok: true, json: async () => metrics };
    } });
  await telemetry.refresh();
  assert.equal(telemetry.snapshot().inputLive, false);
  assert.equal(telemetry.snapshot().liveInputSpeed, null);
  assert.equal(telemetry.snapshot().lastInputSpeed, null);
  assert.equal(telemetry.snapshot().speedHistory.input.length, 0);
  metrics = { live: { state: 'generating', tok_s: 35, prefill_tok_s_mean: 400 } };
  time += 1000; await telemetry.refresh();
  const { updateEngineSpeedHistory } = await import('../src/lib/engineSpeedHistory.mjs');
  const reading = () => ({ modelPath: '/test.basalt', pid: 1, ...telemetry.snapshot() });
  let history = updateEngineSpeedHistory({}, [reading()], time);
  assert.equal(telemetry.snapshot().inputLive, false);
  assert.equal(telemetry.snapshot().outputLive, true);
  assert.equal(telemetry.snapshot().liveOutputSpeed, 35);
  assert.equal(telemetry.snapshot().lastOutputAt, time);
  time += 1000; await telemetry.refresh();
  assert.equal(telemetry.snapshot().lastOutputAt, time);
  history = updateEngineSpeedHistory(history, [reading()], time);
  assert.equal(Object.values(history)[0].output.length, 2, 'graph receives successive samples before completion');
  assert.equal(telemetry.snapshot().outputTokens, 0);
  telemetry.append('[server] s1 done pp=96/89c 0.1s tg=20 10.0t/s end=stop\n');
  assert.equal(telemetry.snapshot().outputLive, false);
  assert.equal(telemetry.snapshot().outputTokens, 20);
  metrics = { live: { state: 'idle', tok_s: null } };
  await telemetry.refresh(); await telemetry.refresh();
  assert.equal(telemetry.snapshot().outputTokens, 20);
  assert.equal(telemetry.snapshot().lastOutputSpeed, 10);
});

test('Basalt metrics coalesces concurrent reads and clears failed or stale live readings', async () => {
  let resolve, time = 100, fail = false, calls = 0;
  const telemetry = require('../src/main/basaltTelemetry').createBasaltTelemetry({ port: 9876, now: () => time,
    fetchImpl: () => { calls++; return fail ? Promise.reject(new Error('offline')) : new Promise(r => { resolve = r; }); } });
  const first = telemetry.refresh(), second = telemetry.refresh();
  assert.equal(calls, 1);
  resolve({ ok: true, json: async () => ({ live: { state: 'generating', tok_s: 30 } }) });
  await Promise.all([first, second]);
  assert.equal(telemetry.snapshot().outputLive, true);
  time += 6001;
  assert.equal(telemetry.snapshot().outputLive, false);
  fail = true; await telemetry.refresh();
  assert.equal(telemetry.snapshot().liveOutputSpeed, null);
  assert.equal(telemetry.snapshot().lastOutputSpeed, 30);
});

test('Basalt automatic options omit overrides and preserve remembered manual settings', () => {
  const model = { modelPath: '/models/auto.basalt' };
  const automatic = basalt.buildBasaltArgs(model, { threads: null, basaltKv: 'auto', basaltDraftTokens: null }, 8080);
  for (const flag of ['--pool-workers', '--kv', '--spec', '--prefill', '--vram-elastic']) assert.ok(!automatic.includes(flag), flag);
  const saved = JSON.parse(JSON.stringify(basalt.normalizeBasaltConfig({ threads: 2, basaltKv: 'int8', basaltDraftTokens: 1 })));
  const args = basalt.buildBasaltArgs(model, saved, 8080);
  for (const [flag, value] of [['--pool-workers', '2'], ['--kv', 'int8'], ['--spec', '1']]) assert.equal(args[args.indexOf(flag) + 1], value);
  assert.throws(() => basalt.buildBasaltArgs({ ...model, supportedKvFormats: ['fp16'] }, { basaltKv: 'fp8' }, 8080), /KV cache/);
});

test('Basalt advanced settings survive persistence and produce complete, separate launch arguments', () => {
  const { normalizeLoadConfig } = require('../src/main/configManager');
  const fields = require('../src/lib/basaltAdvancedFields.json');
  const config = { engine: 'basalt', basaltGpu: '0,1', parallel: 2 };
  for (const field of fields) {
    config[field.key] = field.kind === 'number' ? Math.max(field.min, 1)
      : field.kind === 'select' ? field.options[0]
      : field.key === 'basaltPrefill' ? 'auto:16384'
      : field.key === 'basaltGpuShare' ? '3,1' : '/tmp/Basalt profile $(literal)';
  }
  config.basaltVramElastic = 'on';
  const saved = normalizeLoadConfig(JSON.parse(JSON.stringify(normalizeLoadConfig(config))));
  const args = basalt.buildBasaltArgs({ modelPath: '/model.basalt', hasDraft: true }, saved, 8080);
  for (const field of fields) {
    assert.equal(saved[field.key], config[field.key]);
    assert.ok(args.includes(`--${field.flag}`), field.flag);
    if (field.key !== 'basaltVramElastic') assert.equal(args[args.indexOf(`--${field.flag}`) + 1], String(config[field.key]));
  }
});

test('Basalt refuses malformed advanced settings and incompatible combinations before launch', () => {
  for (const input of [{ threads: 0 }, { basaltPrefill: '128' }, { basaltPrefill: 'auto:123' },
    { basaltPrefillCpuShare: 1.1 }, { basaltAdaptSwaps: 1.5 }, { basaltResidentBudgetGiB: Infinity },
    { basaltGpuShare: '3,1' }, { basaltGpu: '0,1', basaltGpuShare: '1,0' },
    { basaltKvPool: 'off' }, { basaltConversationCacheDir: 'relative' },
    { basaltExpertProfile: '/tmp/a\0b' }, { basaltVramSegmentMiB: 32 }, { basaltDrafter: '--bad' }]) {
    assert.throws(() => basalt.normalizeBasaltConfig(input), /Basalt|GPU|KV/);
  }
  assert.equal(basalt.normalizeBasaltConfig({ parallel: 2, basaltKvPool: 'off' }).basaltKvPool, 'off');
});


test('Basalt pack metadata detects block drafters and exposes known KV formats', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'basalt-drafter-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'draft.basalt');
  pack(file, { extraSection: 'dflash2/weights' });
  const metadata = await basalt.readBasaltMetadata(file, fs.statSync(file));
  assert.equal(metadata.hasDraft, true);
  assert.ok(!metadata.supportedKvFormats.includes('fp8'));
  assert.ok(basalt.buildBasaltArgs({ ...metadata, modelPath: file }, { basaltDraftTokens: 4 }, 8080).includes('--spec'));
});

 test('Basalt prefill displays only an explicitly reported completed speed', () => {
  const telemetry = require('../src/main/basaltTelemetry').createBasaltTelemetry();
  telemetry.append('[server] s1 done pp=1000/900c 0.1s tg=20 40t/s end=stop\n');
  assert.equal(telemetry.snapshot().lastInputSpeed, null);
  assert.equal(telemetry.snapshot().speedHistory.input.length, 0);
  telemetry.append('[server] s1 done pp=55661/24217c 11.9s 2636t/s tg=9867 46.3t/s end=length\n');
  assert.equal(telemetry.snapshot().lastInputSpeed, 2636);
  assert.equal(telemetry.snapshot().inputLive, false);
  assert.equal(telemetry.snapshot().speedHistory.input.length, 1);
});

test('Qwen4 protocol exposes reasoning controls without a template and does not guess from architecture', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'basalt-reasoning-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'model.basalt');
  pack(file, { protocol: 'qwen4' });
  const metadata = await basalt.readBasaltMetadata(file, fs.statSync(file));
  assert.equal(metadata.chatTemplate, '');
  assert.equal(metadata.hasReasoning, true);
  assert.equal(metadata.supportsReasoningEffort, true);
  assert.equal(metadata.supportsDisableReasoning, true);
  const controls = require('../src/lib/reasoningControls.cjs');
  const capabilities = controls.resolveCapabilities({ target: { type: 'local' }, localModel: metadata });
  assert.deepEqual(capabilities.efforts, ['low', 'high', 'xhigh']);
  const high = controls.resolveReasoning({ intent: { mode: 'effort', effort: 'high' }, capabilities });
  assert.deepEqual(controls.localRequestFields(high), { reasoning_effort: 'high' });
  const off = controls.resolveReasoning({ intent: { mode: 'off' }, capabilities });
  assert.equal(controls.localRequestFields(off).reasoning_effort, 'none');
  pack(file);
  const unknown = await basalt.readBasaltMetadata(file, fs.statSync(file));
  assert.equal(unknown.hasReasoning, false);
  assert.deepEqual(unknown.reasoningEfforts, []);
});
