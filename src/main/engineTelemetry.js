'use strict';

// Process-owned accounting, independent of the bounded/clearable UI log.
function createEngineTelemetry({ now = () => performance.now(), port, fetchImpl = globalThis.fetch } = {}) {
  const history = require('./engineTimingHistory').createEngineTimingHistory();
  const buffers = {};
  const tasks = new Map();
  let metrics = null, pending = null, unsupported = false;
  let hostBufferMiB = null;
  let cachedTokens = null, cachePromptTokens = 0;
  // Read the process counters directly. A dashboard poll must never acquire
  // an inference lease, reset idle unloading, or submit a generation.
  async function pollMetrics() {
    try {
      const response = await fetchImpl('http://127.0.0.1:' + port + '/metrics', {
        signal: AbortSignal.timeout(1200), redirect: 'error',
      });
      if (!response.ok) {
        unsupported = [403, 404, 501].includes(response.status);
        await response.body?.cancel();
        metrics = null;
        return;
      }
      const text = await response.text();
      const counter = key => Number(text.match(new RegExp('^llamacpp[:_]' + key + '[ \t]+(\\S+)', 'm'))?.[1]);
      const cached = counter('prompt_tokens_cached_total');
      const evaluated = counter('prompt_tokens_total');
      if ([cached, evaluated].every(n => Number.isSafeInteger(n) && n >= 0)) {
        metrics = { cachedTokens: cached, cachePromptTokens: cached + evaluated };
      } else {
        metrics = null;
        unsupported = !text.includes('prompt_tokens_cached_total') && text.includes('prompt_tokens_total');
      }
    } catch { metrics = null; }
  }
  const last = { input: null, output: null };
  const totals = { inputTokens: 0, outputTokens: 0, inputMs: 0, outputMs: 0 };
  function recordLive(task, phase, tokens, elapsedMs, reportedSpeed = null) {
    const previous = task.samples?.[phase];
    task.samples ??= {};
    task.samples[phase] = { tokens, elapsedMs };
    const deltaMs = previous ? elapsedMs - previous.elapsedMs : elapsedMs;
    const deltaTokens = previous ? tokens - previous.tokens : tokens;
    const speed = reportedSpeed ?? (deltaMs > 0 && deltaTokens >= 0 ? deltaTokens * 1000 / deltaMs : 0);
    task.live = { phase, speed: Number.isFinite(speed) ? Math.max(0, speed) : 0, at: now() };
    last[phase] = { speed: task.live.speed, at: task.live.at };
    history.record(phase, task.live.speed, task.live.at);
  }
  function line(text) {
    // Exclude GPU, KV, scratch and memory-mapped buffers. Host allocation
    // is distinct from physical residency and process-wide RSS.
    const host = text.match(/\b(?:CPU|CPU_Repack|[\w-]+_Host)\s+model buffer size\s*=\s*([\d.]+) MiB/i);
    if (host && Number.isFinite(Number(host[1]))) hostBufferMiB = (hostBufferMiB ?? 0) + Number(host[1]);
    const identity = text.match(/\bid\s+(\d+)\s*\|\s*task\s+(\d+)/);
    if (!identity) return;
    const key = `${identity[1]}:${identity[2]}`;
    const timing = text.match(/\b(prompt eval|eval) time\s*=\s*([\d.]+)\s*ms\s*\/\s*(\d+)\s*tokens/);
    const progress = text.match(/\bn_gen\s*=\s*(\d+).*?\btg\s*=\s*([\d.]+)\s*t\/s/);
    const prefill = text.match(/prompt processing(?: progress)?.*?\bn_tokens\s*=\s*(\d+)/);
    const prefillTime = text.match(/\bt\s*=\s*([\d.]+)\s*s\s*\/\s*([\d.]+)\s*tokens per second/);
    const cache = text.match(/kv cache rm\s*\[\s*(\d+)/);
    if (!timing && !progress && !prefill && !cache && !/new prompt|stop processing/.test(text)) return;
    const task = tasks.get(key) || { inputTokens: 0, outputTokens: 0, inputMs: 0, outputMs: 0, startedAt: now(), cachedTokens: null };
    const prompt = text.match(/new prompt.*?(?:n_prompt_tokens|task\.n_tokens(?:\(\))?)\s*=\s*(\d+)/);
    if (prompt) task.promptTotal = Number(prompt[1]);
    if (cache && task.cachedTokens == null) task.cachedTokens = Number(cache[1]);
    // Only count live prompt progress when the cache boundary is known.
    if (prefill && prefillTime) {
      // This engine reports evaluated prompt tokens and its own elapsed time.
      task.inputTokens = Number(prefill[1]);
      task.inputMs = Number(prefillTime[1]) * 1000;
      recordLive(task, 'input', task.inputTokens, task.inputMs);
    } else if (prefill && task.cachedTokens !== null) {
      task.inputTokens = Math.max(0, Number(prefill[1]) - task.cachedTokens);
      task.inputMs = Math.max(0, now() - task.startedAt);
      recordLive(task, 'input', task.inputTokens, task.inputMs);
    }
    if (timing) {
      const prefix = timing[1] === 'prompt eval' ? 'input' : 'output';
      if (prefix === 'input') task.timed = true;
      task[`${prefix}Tokens`] = Number(timing[3]);
      task[`${prefix}Ms`] = Number(timing[2]);
      // Short requests may finish between progress reports. Use their final
      // timing only when no live sample was available for this phase.
      if (!task.samples?.[prefix] && Number(timing[2]) > 0 && Number(timing[3]) > 0) {
        last[prefix] = { speed: Number(timing[3]) * 1000 / Number(timing[2]), at: now() };
      }
      if (Number(timing[2]) > 0 && Number(timing[3]) > 0) {
        history.record(prefix, Number(timing[3]) * 1000 / Number(timing[2]), now(), { final: true });
      }
      if (task.live?.phase === prefix) task.live = null;
    } else if (progress && Number(progress[2]) > 0) {
      task.outputTokens = Number(progress[1]);
      task.outputMs = task.outputTokens / Number(progress[2]) * 1000;
      const recent = text.match(/\btg_3s\s*=\s*([\d.]+)\s*t\/s/);
      recordLive(task, 'output', task.outputTokens, task.outputMs, recent ? Number(recent[1]) : null);
    }
    tasks.set(key, task);
    if (/stop processing/.test(text)) {
      // Older builds without the counter can expose both prompt length
      // and final evaluated count. Never infer reuse from a KV trim alone.
      if (task.timed && task.promptTotal >= task.inputTokens && !/truncated = 1/.test(text)) {
        cachedTokens = (cachedTokens ?? 0) + task.promptTotal - task.inputTokens;
        cachePromptTokens += task.promptTotal;
      }
      for (const field of Object.keys(totals)) totals[field] += task[field];
      tasks.delete(key);
    }
  }
  return {
    refresh() {
      if (!port || unsupported) return;
      pending ??= pollMetrics().finally(() => { pending = null; });
      return pending;
    },
    append(text, stream = 'stdout') {
      const parts = ((buffers[stream] || '') + text).split(/\r?\n/);
      buffers[stream] = parts.pop().slice(-32768);
      parts.forEach(line);
    },
    snapshot() {
      const values = { ...totals };
      for (const task of tasks.values()) for (const field of Object.keys(values)) values[field] += task[field];
      const live = { input: 0, output: 0 };
      const livePhases = { input: false, output: false };
      for (const task of tasks.values()) {
        // Missed completion/cancellation logs must not leave a moving needle forever.
        if (task.live && now() - task.live.at < 6000) {
          live[task.live.phase] += task.live.speed;
          livePhases[task.live.phase] = true;
        }
      }
      return { ...values, hostBufferMiB, ...(metrics ?? { cachedTokens, cachePromptTokens }), speedHistory: history.snapshot(),
        inputLive: livePhases.input, outputLive: livePhases.output,
        lastInputSpeed: last.input?.speed ?? null, lastOutputSpeed: last.output?.speed ?? null,
        lastInputAt: last.input?.at ?? null, lastOutputAt: last.output?.at ?? null,
        liveInputSpeed: live.input, liveOutputSpeed: live.output,
        inputSpeed: values.inputMs > 0 ? values.inputTokens * 1000 / values.inputMs : null,
        outputSpeed: values.outputMs > 0 ? values.outputTokens * 1000 / values.outputMs : null,
      };
    },
  };
}
module.exports = { createEngineTelemetry };
