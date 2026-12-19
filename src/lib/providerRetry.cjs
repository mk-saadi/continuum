'use strict';

const DELAYS = [2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000, 30000, 30000];
const TRANSIENT = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => { clearTimeout(timer); reject(signal.reason ?? new Error('Cancelled')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

// Only retries inference transport. No tools, run cleanup or history mutation.
async function retryRequest(send, { signal, onRetry = () => {}, sleep = wait, random = Math.random, now = Date.now, timeoutMs = 60000, state = { retries: 0 } } = {}) {
  let recovering = false;
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    let response, error;
    const controller = new AbortController();
    const attemptSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(Object.assign(new Error('Provider response timed out'), { code: 'ETIMEDOUT' })), timeoutMs);
    try { response = await send(attemptSignal); }
    catch (failure) {
      if (signal?.aborted) throw failure;
      if (controller.signal.aborted) failure = controller.signal.reason;
      if (!TRANSIENT.has(failure.code ?? failure.cause?.code)) throw failure;
      error = failure;
    } finally { clearTimeout(timer); }
    const retryable = error || [408, 429, 500, 502, 503, 504, 529].includes(response?.status);
    if (!retryable || state.retries >= DELAYS.length) {
      if (recovering) onRetry({ state: retryable ? 'exhausted' : 'connected', retries: state.retries });
      if (error) throw error;
      return response;
    }
    let retryAfter = response?.headers?.get('retry-after');
    retryAfter = retryAfter == null ? 0 : /^\d+(\.\d+)?$/.test(retryAfter)
      ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - now());
    const delayMs = Math.max(Math.round(DELAYS[state.retries] * (0.75 + random() * 0.5)), Number.isFinite(retryAfter) ? retryAfter : 0);
    await response?.body?.cancel();
    recovering = true;
    state.retries++;
    onRetry({ state: 'waiting', attempt: state.retries, maxRetries: DELAYS.length, delayMs,
      retryAt: now() + delayMs, reason: error ? 'connection' : `HTTP ${response.status}` });
    await sleep(delayMs, signal);
  }
}

function isStreamFailure(error) {
  return error?.code === 'STREAM_INTERRUPTED' || TRANSIENT.has(error?.code ?? error?.cause?.code);
}

async function recoverStream(error, { state = { retries: 0 }, signal, onRetry = () => {}, sleep = wait, random = Math.random, now = Date.now } = {}) {
  if (!isStreamFailure(error) || signal?.aborted) throw error;
  if (state.retries >= DELAYS.length) {
    onRetry({ state: 'exhausted', retries: state.retries });
    throw error;
  }
  const delayMs = Math.round(DELAYS[state.retries] * (0.75 + random() * 0.5));
  state.retries++;
  onRetry({ state: 'waiting', attempt: state.retries, maxRetries: DELAYS.length, delayMs,
    retryAt: now() + delayMs, reason: 'stream' });
  await sleep(delayMs, signal);
  signal?.throwIfAborted();
  onRetry({ state: 'retrying', retries: state.retries });
}

function readStreamChunk(reader, signal, inactivityMs) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
    const fail = error => { cleanup(); reject(error); Promise.resolve(reader.cancel()).catch(() => {}); };
    const abort = () => fail(signal.reason ?? new Error('Cancelled'));
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    if (inactivityMs > 0) timer = setTimeout(() => fail(Object.assign(new Error('Provider stream stopped responding'), { code: 'STREAM_INTERRUPTED' })), inactivityMs);
    reader.read().then(value => { cleanup(); resolve(value); }, error => {
      cleanup();
      if (!signal?.aborted && !error.code) error.code = 'STREAM_INTERRUPTED';
      reject(error);
    });
  });
}

module.exports = { retryRequest, recoverStream, isStreamFailure, readStreamChunk, DELAYS };
