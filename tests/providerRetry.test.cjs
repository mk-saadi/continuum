'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { retryRequest, DELAYS } = require('../src/main/providerRetry');
const immediate = { sleep: async () => {}, random: () => 0.5 };

test('ten retries use the agreed backoff and cancel rejected response bodies', async () => {
  let calls = 0, cancelled = 0;
  const waits = [], events = [];
  const result = await retryRequest(async () => {
    calls++;
    return { status: 503, headers: new Headers(), body: { cancel: async () => cancelled++ } };
  }, { ...immediate, sleep: async ms => waits.push(ms), onRetry: e => events.push(e) });
  assert.equal(calls, 11); assert.equal(cancelled, 10);
  assert.deepEqual(waits, DELAYS); assert.equal(result.status, 503);
  assert.equal(events.at(-1).state, 'exhausted');
});

test('connection failures recover without changing the inference operation', async () => {
  let calls = 0; const events = [];
  const result = await retryRequest(async () => {
    if (++calls < 3) throw Object.assign(new Error('reset'), { code: 'ECONNRESET' });
    return Response.json({ ok: true });
  }, { ...immediate, onRetry: e => events.push(e) });
  assert.equal(calls, 3); assert.equal(result.status, 200);
  assert.equal(events.at(-1).state, 'connected');
});

test('permanent errors and unknown exceptions do not retry', async () => {
  for (const status of [400, 401, 402, 403, 404, 413, 422]) {
    let calls = 0;
    assert.equal((await retryRequest(async () => { calls++; return new Response('', { status }); }, immediate)).status, status);
    assert.equal(calls, 1);
  }
  await assert.rejects(retryRequest(async () => { throw new Error('configuration failure'); }, immediate), /configuration failure/);
});

test('Retry-After is respected and jitter stays within 25 percent', async () => {
  for (const random of [() => 0, () => 1]) {
    let calls = 0; const waits = [];
    await retryRequest(async () => ++calls === 1 ? new Response('', { status: 503 }) : new Response('ok'),
      { sleep: async ms => waits.push(ms), random });
    assert.ok(waits[0] >= 1500 && waits[0] <= 2500);
  }
  let calls = 0; const waits = [];
  await retryRequest(async () => ++calls === 1 ? new Response('', { status: 429, headers: { 'retry-after': '45' } }) : new Response('ok'),
    { ...immediate, sleep: async ms => waits.push(ms) });
  assert.deepEqual(waits, [45000]);
});

test('Stop interrupts the backoff immediately and sends no further request', async () => {
  const controller = new AbortController(); let calls = 0;
  await assert.rejects(retryRequest(async () => { calls++; return new Response('', { status: 503 }); }, {
    signal: controller.signal, onRetry: () => controller.abort(new Error('Stopped')),
  }), /Stopped/);
  assert.equal(calls, 1);
});

test('waiting for headers is bounded and response streams are not aborted by that timer', async () => {
  const controller = new AbortController(); let calls = 0;
  await assert.rejects(retryRequest(signal => {
    calls++; return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  }, { timeoutMs: 5, signal: controller.signal, onRetry: () => controller.abort(new Error('Stopped after timeout')) }), /Stopped after timeout/);
  assert.equal(calls, 1);
  let acceptedSignal;
  await retryRequest(async signal => { acceptedSignal = signal; return new Response('ok'); }, { timeoutMs: 5 });
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(acceptedSignal.aborted, false);
});
