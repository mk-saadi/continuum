import test from 'node:test';
import assert from 'node:assert/strict';
import { runMemoryChat } from '../src/lib/memoryChat.mjs';
import { phaseStats, mergePhaseStats } from '../src/lib/completionStats.mjs';
import { formatLatency } from '../src/lib/durationFormat.mjs';

const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
const stream = events => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n',
  { headers: { 'content-type': 'text/event-stream' } });
const base = {
  baseUrl: 'http://fixture.invalid',
  modelId: 'fixture',
  messages: [{ role: 'system', content: 'Fixture' }, { role: 'user', content: 'Hello' }],
};

test('streaming stats measure system and engine TTFT at the first emitted token', async () => {
  let stats;
  const times = [1000, 1200, 1500, 3000];
  await runMemoryChat({ ...base, now: () => times.shift(), onStats: value => { stats = value; },
    fetchImpl: async () => stream([
      chunk({ role: 'assistant' }),
      chunk({ content: 'Hello' }, 'stop'),
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 20 }, timings: { prompt_ms: 750 } },
    ]),
  });
  assert.equal(stats.time, 2);
  assert.equal(stats.timeToFirstToken, 0.5);
  assert.equal(stats.engineTimeToFirstToken, 0.75);
});

test('reasoning and tool-call deltas count as the first token', async () => {
  let stats, clock = 0;
  await runMemoryChat({ ...base, now: () => (clock += 100), onStats: value => { stats = value; },
    fetchImpl: async () => stream([
      chunk({ reasoning_content: 'Think first.' }),
      chunk({ content: 'Answer' }, 'stop'),
    ]),
  });
  assert.equal(stats.timeToFirstToken, 0.2);
  assert.equal(stats.engineTimeToFirstToken, 0.1);
  assert.ok(stats.time > stats.timeToFirstToken);
});

test('multi-request turns report the first measured request TTFT instead of summing', () => {
  const first = phaseStats({ usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    startTime: 1000, endTime: 2000, firstTokenTime: 1200, timings: { prompt_ms: 300 } });
  const second = phaseStats({ usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
    startTime: 2000, endTime: 4000, firstTokenTime: 2800, timings: { prompt_ms: 600 } });
  assert.equal(first.timeToFirstToken, 0.2);
  assert.equal(second.timeToFirstToken, 0.8);
  assert.equal(first.engineTimeToFirstToken, 0.3);
  assert.equal(second.engineTimeToFirstToken, 0.6);
  const merged = mergePhaseStats([first, second], 1000);
  assert.equal(merged.timeToFirstToken, 0.2);
  assert.equal(merged.engineTimeToFirstToken, 0.3);
  const missing = phaseStats({ usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    startTime: 0, endTime: 1000 });
  assert.equal(missing.timeToFirstToken, null);
  assert.equal(missing.engineTimeToFirstToken, null);
  assert.equal(mergePhaseStats([missing, second], 0).timeToFirstToken, 0.8);
  assert.equal(mergePhaseStats([missing, second], 0).engineTimeToFirstToken, 0.6);
});

test('providers without engine timings derive engine TTFT from dispatch to first token', () => {
  const stats = phaseStats({ usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    startTime: 0, endTime: 1200, firstTokenTime: 1100, engineStartTime: 800 });
  assert.equal(stats.timeToFirstToken, 1.1);
  assert.equal(stats.engineTimeToFirstToken, 0.3);
});

test('non-streaming responses record TTFT at full-response arrival', async () => {
  let stats;
  const times = [1000, 1500, 2500];
  await runMemoryChat({ ...base, now: () => times.shift(), onStats: value => { stats = value; },
    fetchImpl: async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Answer' } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }),
  });
  assert.equal(stats.timeToFirstToken, 1.5);
  assert.equal(stats.engineTimeToFirstToken, 1);
  assert.equal(stats.time, 1.5);
});

test('TTFT formatting keeps sub-second precision and falls back gracefully', () => {
  assert.equal(formatLatency(0.43), '0.4s');
  assert.equal(formatLatency(2.34), '2.3s');
  assert.equal(formatLatency(12.6), '12s');
  assert.equal(formatLatency(null), '—');
});
