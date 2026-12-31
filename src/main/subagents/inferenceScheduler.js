'use strict';

const { resolveProvider } = require('./providers');
const controls = require('./liveControl');
const prompts = require('./promptContinuity');
const { createRequestTimeout } = require('./executionDeadline');

// The inference scheduler is the single place that decides when a model
// generation may run. It sits between an execution and its provider:
//
//   execution -> submit({ provider, model, maxConcurrency, task, signal })
//                    |
//                    +-- capacity free -> run task now (task = provider call)
//                    |
//                    +-- capacity used  -> enqueue in that provider/model's
//                                          priority queue, start when a slot frees
//
// Capacity belongs to a provider/model lane, never to a session: many logical
// sessions (main, child A, child B ...) can ask at any time, and the scheduler
// translates that into whatever inference capacity the provider/model exposes.
// Lanes are independent, so a busy local lane never blocks a cloud lane.
//
// The scheduler deliberately knows nothing about transport: it never builds a
// request, it only runs the `task` closure it is handed. Waiting work uses bounded priorities with age-based starvation protection;
// equal scores retain FIFO order and active requests are never preempted. This is
// an in-process coordination layer; queueing here does not make the caller's
// await return early — a queued caller simply waits for its turn.
//
// Slot ownership has exactly one path: start() increments `running` once per
// entry (the entry is shifted out of the queue first), and release() decrements
// it once per entry (guarded by `released`), then pumps the queue. Completion,
// failure, and cancellation of a running request all funnel through release(),
// so a slot can never stay occupied or go negative.

function normalizeMaxConcurrency(value) {
  return Number.isSafeInteger(value) && value >= 1 ? value : 1;
}

function abortReason(signal) {
  return signal?.reason ?? Object.assign(new Error('The inference request was cancelled.'),
    { name: 'AbortError' });
}

const { createPressureGate, memoryPressure, recoverInference } = require('./inferenceRecovery');
function createInferenceScheduler(pressure = createPressureGate()) {
  // Minimal lane state, keyed by provider+model so queues are isolated:
  //   { maxConcurrency, running, queue: [] }
  const lanes = new Map();
  let runningLocal = 0;

  function laneFor({ provider, model, maxConcurrency }) {
    const key = `${provider}\u0000${model}`;
    let lane = lanes.get(key);
    if (!lane) {
      lane = { local: provider === 'local', maxConcurrency: normalizeMaxConcurrency(maxConcurrency), running: 0, queue: [] };
      lanes.set(key, lane);
    } else {
      // The latest declaration for a lane is authoritative (e.g. a restarted
      // engine reporting a different slot count for the same provider/model).
      lane.maxConcurrency = normalizeMaxConcurrency(maxConcurrency);
    }
    return lane;
  }

  // The only caller that starts work. Synchronous and reentrancy-safe: it
  // increments `running` before any await, so two overlapping pumps can never
  // over-commit a lane, and each entry is started at most once.
  function pump(lane) {
    clearTimeout(lane.poll);
    while (lane.running < lane.maxConcurrency && lane.queue.length > 0) {
      if (lane.local && runningLocal >= pressure.capacity(Infinity)) {
        for (const entry of lane.queue) {
          if (!entry.notified) entry.leavePressure = entry.onPressure?.();
          entry.notified = true;
        }
        lane.poll = setTimeout(() => pump(lane), 1000);
        return;
      }
      const now=Date.now();
      let best=0;
      const score=entry=>entry.priority+Math.floor((now-entry.queuedAt)/1000);
      for(let i=1;i<lane.queue.length;i++)if(score(lane.queue[i])>score(lane.queue[best]))best=i;
      const [entry] = lane.queue.splice(best,1);
      if (entry.settled) continue; // already removed/cancelled: never start it
      start(lane, entry);
    }
  }

  function start(lane, entry) {
    entry.leavePressure?.();
    entry.started = true;
    if (entry.signal && entry.onAbort) {
      // From here the task owns the signal (the provider's existing abort
      // mechanism); the scheduler only waits for the task to settle.
      entry.signal.removeEventListener('abort', entry.onAbort);
      entry.onAbort = null;
    }
    lane.running += 1;
    if (lane.local) runningLocal++;
    let outcome;
    try {
      outcome = entry.task();
    } catch (error) {
      release(lane, entry, () => entry.reject(error));
      return;
    }
    Promise.resolve(outcome).then(
      value => release(lane, entry, () => entry.resolve(value)),
      error => {
        if (lane.local && memoryPressure(error)) pressure.report();
        release(lane, entry, () => entry.reject(error));
      },
    );
  }

  // One release per started entry: decrement, settle the caller, then schedule
  // the next queued request. Safe to call from simultaneous completions —
  // JavaScript runs these sequentially and the `released` flag makes each
  // decrement happen exactly once.
  function release(lane, entry, settle) {
    if (entry.released) return;
    entry.released = true;
    lane.running -= 1;
    if (lane.local) runningLocal--;
    if (lane.running < 0) lane.running = 0; // unreachable guard: never negative
    if (!entry.settled) {
      entry.settled = true;
      settle();
    }
    pump(lane);
  }

  // submit() -> Promise for this one inference. The caller awaits it normally;
  // if the slot is busy the promise simply settles later, when the queue
  // reaches it. A signal that fires while the entry is queued removes it from
  // the queue and rejects it without ever touching a slot.
  function submit({ provider, model, maxConcurrency, task, signal, onPressure, priority=0 }) {
    if (typeof task !== 'function') throw new TypeError('Inference request requires a task.');
    if (typeof provider !== 'string' || !provider.trim() ||
        typeof model !== 'string' || !model.trim()) {
      throw new TypeError('Inference request requires a provider and a model id.');
    }
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const lane = laneFor({ provider, model, maxConcurrency });
    return new Promise((resolve, reject) => {
      const entry = { task, signal, onPressure, resolve, reject,queuedAt:Date.now(),priority:Number.isFinite(priority)?Math.max(-100,Math.min(100,priority)):0,
        started: false, settled: false, released: false, onAbort: null };
      if (signal && typeof signal.addEventListener === 'function') {
        entry.onAbort = () => {
          if (entry.started) return; // running: the task's own abort path settles it
          const index = lane.queue.indexOf(entry);
          if (index >= 0) lane.queue.splice(index, 1); // dequeue: never starts
          if (entry.settled) return;
          entry.settled = true;
          signal.removeEventListener('abort', entry.onAbort);
          entry.onAbort = null;
          entry.leavePressure?.();
          reject(abortReason(signal));
          pump(lane);
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }
      lane.queue.push(entry);
      pump(lane);
    });
  }

  return { submit };
}

// The scheduler shared by every subagent execution in this process. One local
// model server, one lane, one queue — and each queued caller still awaits its
// own result as before.
const defaultScheduler = createInferenceScheduler();

// Execution -> scheduler -> provider -> model. Resolves the provider and its
// capability from the execution's engine descriptor, then hands the scheduler a
// task closure that performs the actual generation through the provider. Both
// failure modes surface as clean rejections: an unknown provider or a missing
// model id is reported before anything is queued or sent.
//
// `allowTools` is a capability flag, not scheduling state: the scheduler still
// only gates when the generation may run. It is forwarded to the provider so
// the default request shape stays tool-free (see the local provider), and only
// the child agent loop — which must model tool calls across its turns — opts in.
function scheduleInference(options) {
  return recoverInference(options, dispatchInference, text => {
    require('./sessionManager').pushActivity(options.session, { type: 'note', text });
  });
}

async function dispatchInference({ engine, payload, signal, fetchImpl, recoverContext, allowTools = false, session, budgetState, requestTimeoutMs, timers, summary = false }) {
  const provider = resolveProvider(engine);
  const { pushActivity } = require('./sessionManager');
  // The effective total-duration request timeout: an explicit argument wins,
  // otherwise the child's resolved runtime limit (null under Automatic). The
  // request signal always also carries the caller's signal — which for a child
  // turn already includes the execution deadline — so the request can never
  // outlive the remaining child deadline.
  const totalTimeoutMs = Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0
    ? requestTimeoutMs
    : budgetState?.runtime?.requestTimeoutMs ?? null;
  if (session) pushActivity(session, { type: 'queued' });
  return defaultScheduler.submit({
    ...provider.capability(engine),
    onPressure: () => require('./ramWait').enter(session),
    priority:require('../crewScheduling').priority(session),
    signal,
    task: async () => {
      // A queued prompt may have gone stale. Return the slot before waiting
      // or remeasuring, without charging a request or rebuilding the prefix.
      if (controls.paused(session) || (!summary && controls.pending(session)))
        throw Object.assign(new Error('Worker control changed'),{code:'WORKER_CONTROL_CHANGED'});
      if (!summary) controls.advance(session,'Appended','Delivered');
      const activity = session && pushActivity(session, { type: 'generating' });
      const prompt = session && !summary ? prompts.projectPrompt(payload, allowTools) : payload;
      let measurement;
      const onProgress = session ? (progress) => {
        session.liveProgress = { ...progress, t: Date.now() };
      } : undefined;
      // The guard is disabled (and allocates nothing) when no timeout is set,
      // so the Automatic path is byte-for-byte the previous behavior.
      const guard = createRequestTimeout({ signal, timeoutMs: totalTimeoutMs, timers });
      try {
        const generation = provider.chatCompletion({
          engine, detectLoops: !!session, payload: prompt, onRequestMeasurement: value => { measurement = value; }, signal: guard.signal, fetchImpl, recoverContext, allowTools, onProgress, budgetState, cacheIdentity: session?.id,
        });
        const complete = async reply => {
          if (session && !summary && reply?.ok && !guard.signal?.aborted) {
            controls.advance(session,'Delivered','Acknowledged');
            const report = await prompts.observe(session, engine, prompt, reply.result, measurement);
            if (report && activity) activity.cacheReport = report;
          }
          return reply;
        };
        if (!guard.enabled) return complete(await generation);
        // Race the generation against the timeout so a transport that ignores
        // abort still settles the request deterministically; the loser is
        // observed so a late rejection can never become unhandled.
        Promise.resolve(generation).catch(() => {});
        try {
          return complete(await Promise.race([generation, guard.timeout]));
        } catch (error) {
          // When the guard fired, the timeout is the authoritative cause even if
          // the transport surfaced its own generic abort first. Re-throwing the
          // guard's error keeps the request timeout distinguishable from a
          // cancellation (its code and total/inactivity kind are preserved).
          if (guard.fired) throw guard.error ?? error;
          throw error;
        }
      } finally {
        guard.clear();
        if (session) session.liveProgress = null;
      }
    },
  });
}

module.exports = { scheduleInference, createInferenceScheduler };
