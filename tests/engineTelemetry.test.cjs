const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createEngineTelemetry } = require('../src/main/engineTelemetry');
const log = (task, text) => `slot print_timing: id 0 | task ${task} | ${text}\n`;
test('accounts for split streams, live generation, and authoritative final timings without double counting', () => {
  const stats = createEngineTelemetry();
  const prompt = log(7, 'prompt eval time = 2000 ms / 1000 tokens (500 tokens per second)');
  stats.append(prompt.slice(0, 20), 'stderr');
  stats.append('unrelated\n');
  stats.append(prompt.slice(20), 'stderr');
  stats.append(log(7, 'n_gen = 40, tg = 20 t/s'));
  assert.equal(stats.snapshot().outputTokens, 40);
  assert.equal(stats.snapshot().inputSpeed, 500);
  stats.append(log(7, 'eval time = 3000 ms / 60 tokens'));
  stats.append(log(7, 'stop processing: n_tokens = 1060'));
  stats.append(log(8, 'prompt eval time = 1000 ms / 2000 tokens'));
  stats.append(log(8, 'eval time = 1000 ms / 10 tokens'));
  assert.equal(stats.snapshot().inputTokens, 3000);
  assert.equal(stats.snapshot().outputTokens, 70);
  assert.equal(stats.snapshot().inputSpeed, 1000);
  assert.equal(stats.snapshot().outputSpeed, 17.5);
});
test('live prefill excludes reused cache and reconciles provisional timing', () => {
  let clock = 0;
  const stats = createEngineTelemetry({ now: () => clock });
  stats.append(log(9, 'new prompt, n_prompt_tokens = 1500'));
  stats.append(log(9, 'kv cache rm [1000, end)'));
  clock = 1000;
  stats.append(log(9, 'prompt processing progress, n_tokens = 1250, progress = 0.83'));
  assert.equal(stats.snapshot().inputTokens, 250);
  assert.equal(stats.snapshot().inputSpeed, 250);
  stats.append(log(9, 'prompt eval time = 1500 ms / 500 tokens'));
  assert.equal(stats.snapshot().inputTokens, 500);
  assert.equal(stats.snapshot().inputMs, 1500);
});
test('fresh processes have no invented speed and never share session counters', () => {
  const stats = createEngineTelemetry();
  assert.equal(stats.snapshot().inputSpeed, null);
  assert.equal(stats.snapshot().outputSpeed, null);
  stats.append(log(1, 'eval time = 0 ms / 0 tokens'));
  assert.equal(stats.snapshot().outputSpeed, null);
  assert.equal(createEngineTelemetry().snapshot().outputTokens, 0);
});
test('live speeds follow recent phase samples rather than session averages and stop on completion', () => {
  let clock = 0;
  const stats = createEngineTelemetry({ now: () => clock });
  stats.append(log(10, 'prompt processing, n_tokens = 2000, progress = 0.25, t = 2.00 s / 1000.00 tokens per second'));
  assert.equal(stats.snapshot().liveInputSpeed, 1000);
  stats.append(log(10, 'prompt processing, n_tokens = 3000, progress = 0.50, t = 4.00 s / 750.00 tokens per second'));
  assert.equal(stats.snapshot().liveInputSpeed, 500, 'uses the latest interval, not prompt average');
  stats.append(log(10, 'n_gen = 40, tg = 20 t/s, tg_3s = 18 t/s'));
  assert.equal(stats.snapshot().liveInputSpeed, 0);
  assert.equal(stats.snapshot().liveOutputSpeed, 18);
  stats.append(log(10, 'n_gen = 80, tg = 20 t/s, tg_3s = 24 t/s'));
  assert.equal(stats.snapshot().liveOutputSpeed, 24);
  stats.append(log(10, 'eval time = 4000 ms / 80 tokens'));
  assert.equal(stats.snapshot().liveOutputSpeed, 0);
  assert.equal(stats.snapshot().outputTokens, 80);
  stats.append(log(11, 'n_gen = 10, tg = 10 t/s'));
  clock = 6001;
  assert.equal(stats.snapshot().liveOutputSpeed, 0, 'stale samples expire');
});
test('generation falls back to interval deltas when rolling speed is absent', () => {
  const stats = createEngineTelemetry();
  stats.append(log(12, 'n_gen = 20, tg = 10 t/s'));
  stats.append(log(12, 'n_gen = 60, tg = 15 t/s'));
  assert.equal(stats.snapshot().liveOutputSpeed, 20);
  stats.append(log(12, 'stop processing: n_tokens = 60'));
  assert.equal(stats.snapshot().liveOutputSpeed, 0);
  assert.equal(stats.snapshot().outputTokens, 60);
});
test('holds each last sample independently after completion, expiration, and subsequent requests', () => {
  let clock = 0;
  const stats = createEngineTelemetry({ now: () => clock });
  assert.equal(stats.snapshot().lastInputSpeed, null);
  assert.equal(stats.snapshot().inputLive, false);
  stats.append(log(20, 'prompt processing, n_tokens = 2000, t = 2.00 s / 1000.00 tokens per second'));
  assert.equal(stats.snapshot().inputLive, true);
  stats.append(log(20, 'n_gen = 40, tg = 20 t/s, tg_3s = 18 t/s'));
  assert.equal(stats.snapshot().inputLive, false);
  assert.equal(stats.snapshot().lastInputSpeed, 1000);
  assert.equal(stats.snapshot().outputLive, true);
  stats.append(log(20, 'prompt eval time = 3000 ms / 2000 tokens'));
  stats.append(log(20, 'eval time = 2000 ms / 40 tokens'));
  stats.append(log(20, 'stop processing: n_tokens = 2040'));
  assert.equal(stats.snapshot().outputLive, false);
  assert.equal(stats.snapshot().lastOutputSpeed, 18, 'holds the last live sample, not request average');
  assert.equal(stats.snapshot().lastInputSpeed, 1000);
  clock = 10000;
  stats.append(log(21, 'n_gen = 100, tg = 50 t/s'));
  assert.equal(stats.snapshot().lastOutputSpeed, 50);
  clock = 17000;
  assert.equal(stats.snapshot().outputLive, false);
  assert.equal(stats.snapshot().lastOutputSpeed, 50);
  assert.equal(createEngineTelemetry().snapshot().lastOutputSpeed, null, 'new model session resets held speeds');
});
test('short requests supply last speed from final timing without inventing live activity', () => {
  const stats = createEngineTelemetry();
  stats.append(log(30, 'prompt eval time = 100 ms / 100 tokens'));
  stats.append(log(30, 'eval time = 100 ms / 5 tokens'));
  assert.equal(stats.snapshot().lastInputSpeed, 1000);
  assert.equal(stats.snapshot().lastOutputSpeed, 50);
  assert.equal(stats.snapshot().inputLive, false);
  assert.equal(stats.snapshot().outputLive, false);
});

test('counter snapshots replace log estimates without double counting or mixing up graph reuse', async () => {
  let requests = 0;
  const stats = createEngineTelemetry({ port: 8091, fetchImpl: async url => {
    requests++;
    assert.equal(url, 'http://127.0.0.1:8091/metrics');
    return new Response('# TYPE llamacpp:prompt_tokens_cached_total counter\nllamacpp:prompt_tokens_cached_total 1.5e+04\nllamacpp:prompt_tokens_total 5000\n');
  } });
  assert.equal(stats.snapshot().cachedTokens, null);
  stats.append(log(1,'new prompt, n_ctx_slot = 4096, n_keep = 0, task.n_tokens = 1500'));
  stats.append(log(1,'prompt eval time = 100 ms / 500 tokens') + log(1,'graphs reused = 45') + log(1,'stop processing: n_tokens = 1600'));
  assert.equal(stats.snapshot().cachedTokens,1000);
  assert.equal(stats.snapshot().cachePromptTokens,1500);
  await Promise.all([stats.refresh(),stats.refresh()]);
  assert.equal(requests,1);
  await stats.refresh();
  assert.equal(stats.snapshot().cachedTokens,15000);
  assert.equal(stats.snapshot().cachePromptTokens,20000);
});

test('unavailable cache metrics stay unknown until a measured miss', async () => {
  const stats=createEngineTelemetry({port:1234,fetchImpl:async()=>new Response('llamacpp:prompt_tokens_total 5000')});
  await stats.refresh();
  stats.append(log(2,'kv cache rm [32, end)')+log(2,'stop processing'));
  assert.equal(stats.snapshot().cachedTokens,null);
  stats.append(log(3,'new prompt, n_prompt_tokens = 512')+log(3,'prompt eval time = 123 ms / 512 tokens')+log(3,'stop processing'));
  assert.equal(stats.snapshot().cachedTokens,0);
  assert.equal(stats.snapshot().cachePromptTokens,512);
});

test('only host model allocations count toward weight buffers', () => {
  const stats=createEngineTelemetry();
  stats.append('load_tensors: CUDA0 model buffer size = 10000 MiB\nload_tensors: CPU_Mapped model buffer size = 8192 MiB\n');
  assert.equal(stats.snapshot().hostBufferMiB,null);
  stats.append('load_tensors: CUDA_Host model buff','stderr');
  stats.append('er size =  1089.24 MiB\nCPU KV buffer size = 34 MiB\nCPU model buffer size =  2 MiB\n','stderr');
  assert.equal(stats.snapshot().hostBufferMiB,1091.24);
});

test('Linux residency counts only this model and its shards, independent of process RSS and swap', () => {
  const {parseResidency}=require('../src/main/modelResidency');
  const status='VmRSS: 8192 kB\nVmSwap: 512 kB\n';
  const file='/models/Big model-00001-of-00002.gguf';
  const region=name=>'abcd-ef01 r--p 00000000 08:01 1234    '+name+'\nSize: 2048 kB\nRss: 512 kB\n';
  const text=region(file)+region(file.replace('00001','00002'))+region('/unrelated')+region('/other/Big model-00001-of-00002.gguf');
  assert.deepEqual(parseResidency(status,text,file),{processRamMiB:8,processSwapMiB:0.5,mappedRamMiB:1,nonresidentMiB:3});
  assert.equal(parseResidency(status,text,'/other.gguf').nonresidentMiB,0);
  assert.equal(parseResidency(status,null,file).nonresidentMiB,undefined);
});
