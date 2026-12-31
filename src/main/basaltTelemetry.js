'use strict';
// Basalt reports cumulative request wall times on its server's done lines.
function createBasaltTelemetry({ now = () => performance.now(), port, fetchImpl = require('./localEngineFetch').localEngineFetch } = {}) {
  const history = require('./engineTimingHistory').createEngineTimingHistory();
  const buffers = {};
  const totals = { inputTokens: 0, outputTokens: 0, inputMs: 0, outputMs: 0 };
  let cachedTokens = null, cachePromptTokens = 0;
  let lastInputSpeed = null, lastOutputSpeed = null, lastInputAt = null, lastOutputAt = null;
  let live = null, pending = null;
  function recordMetrics(metrics) {
    const state = metrics?.live;
    if (!state || typeof state.state !== 'string') throw new Error('Invalid Basalt metrics');
    // Do not mix the engine's live prefill field with completed request timings.
    const output = state.state === 'generating' && Number.isFinite(state.tok_s) && state.tok_s > 0;
    live = { at: now(), input: false, output, inputSpeed: null, outputSpeed: output ? state.tok_s : null };
    if (output) { lastOutputSpeed = live.outputSpeed; lastOutputAt = live.at; }
    if (output) history.record('output', live.outputSpeed, live.at);
  }
  return {
    // Dashboard-owned polling only: no background timer or inference requests.
    refresh() {
      if (!port) return Promise.resolve();
      if (pending) return pending;
      pending = (async () => {
        try {
          const response = await fetchImpl(`http://127.0.0.1:${port}/metrics`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(1500) });
          if (!response.ok) throw new Error('Basalt metrics unavailable');
          recordMetrics(await response.json());
        } catch { live = null; }
      })().finally(() => { pending = null; });
      return pending;
    },
    append(text, stream = 'stdout') {
      const lines = ((buffers[stream] ?? '') + text).split(/\r?\n/);
      buffers[stream] = lines.pop().slice(-32768);
      for (const line of lines) {
        if (!/\[server\].*\bdone\b/.test(line)) continue;
        live = null;
        const input = line.match(/\bpp=(\d+)\/(\d+)c\s+([\d.]+)s(?:\s+([\d.]+)t\/s)?/);
        const output = line.match(/\btg=(\d+)(?:\s+([\d.]+)t\/s)?/);
        if (input) {
          if (Number(input[1]) >= Number(input[2])) {
            cachedTokens = (cachedTokens ?? 0) + Number(input[2]);
            cachePromptTokens += Number(input[1]);
          }
          const tokens = Math.max(0, Number(input[1]) - Number(input[2])), ms = Number(input[3]) * 1000;
          totals.inputTokens += tokens; totals.inputMs += ms;
          const reportedSpeed = Number(input[4]);
          if (tokens > 0 && Number.isFinite(reportedSpeed) && reportedSpeed > 0) { lastInputSpeed = reportedSpeed; lastInputAt = now(); history.record('input', lastInputSpeed, lastInputAt, { final: true }); }
        }
        if (output) {
          const tokens = Number(output[1]), speed = Number(output[2]);
          totals.outputTokens += tokens;
          if (speed > 0) { totals.outputMs += tokens * 1000 / speed; lastOutputSpeed = speed; lastOutputAt = now(); history.record('output', lastOutputSpeed, lastOutputAt, { final: true }); }
        }
      }
    },
    snapshot() {
      const current = live && now() - live.at < 6000 ? live : null;
      return { ...totals, cachedTokens, cachePromptTokens, speedHistory: history.snapshot(), inputLive: !!current?.input, outputLive: !!current?.output, lastInputSpeed, lastOutputSpeed, lastInputAt, lastOutputAt,
      liveInputSpeed: current?.inputSpeed ?? null, liveOutputSpeed: current?.outputSpeed ?? null, inputSpeed: totals.inputMs > 0 ? totals.inputTokens * 1000 / totals.inputMs : null,
      outputSpeed: totals.outputMs > 0 ? totals.outputTokens * 1000 / totals.outputMs : null }; },
  };
}
module.exports = { createBasaltTelemetry };
