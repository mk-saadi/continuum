'use strict';

// Process-owned accounting, independent of the bounded/clearable UI log.
function createEngineTelemetry({ now = () => performance.now() } = {}) {
  const history = require('./engineTimingHistory').createEngineTimingHistory();
  const buffers = {};
  const tasks = new Map();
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
    if (cache) task.cachedTokens = Number(cache[1]);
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
      for (const field of Object.keys(totals)) totals[field] += task[field];
      tasks.delete(key);
    }
  }
  return {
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
      return { ...values, speedHistory: history.snapshot(),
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
