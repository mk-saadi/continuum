'use strict';

const controls = require('./liveControl');
const os = require('node:os');
const { classifyCompletion, COMPLETION } = require('./completion');

function memoryPressure(error) {
  return /RAM (?:critical|low)\b.*request stopped/i.test(error?.message ?? '');
}

// Shared across local models. Never block remote work or hold a generation
// slot while waiting for the operating system to reclaim memory.
function createPressureGate(available = os.freemem, now = Date.now) {
  let cooldown = 0, serialUntil = 0;
  return {
    report() {
      cooldown = now() + 2000;
      serialUntil = cooldown + 30000;
    },
    capacity(slots) {
      if (now() < cooldown) return 0;
      const mib = available() / 1048576;
      if (mib < 1024) return 0;
      return mib < 2048 || now() < serialUntil ? 1 : slots;
    },
  };
}

// Retry only generation. Tools have not been dispatched for this request.
// Each dispatch passes through the normal scheduler, deadlines and ledger.
async function recoverInference(options, dispatch, note) {
  const { signal, session, summary, engine } = options;
  const limits = options.budgetState?.budgets;
  const unlimited = limits?.maxTurns === null;
  let retries = 0;
  async function generate(request) {
    for (;;) {
      signal?.throwIfAborted();
      if (controls.paused(session)) await controls.boundary(session,signal);
      try { return await dispatch(request); }
      catch (error) {
        signal?.throwIfAborted();
        if (error.code === 'WORKER_CONTROL_CHANGED' && (summary || !controls.pending(session))) continue;
        if (!session || (engine.provider ?? 'local') !== 'local' || !memoryPressure(error) || (!unlimited && retries >= 3)) throw error;
        retries++;
        note('Low RAM. Retrying the pending model request at reduced concurrency (' + retries + (unlimited ? '' : '/3') + '). Completed tools are preserved.');
      }
    }
  }
  const first = await generate(options);
  if (controls.paused(session)) await controls.boundary(session,signal);
  if (retries && first?.ok) first.recoveredInference = true;
  if (!session || summary || !first?.ok || first.result?.loopDetected) return first;
  const choice = first.result?.choices?.[0];
  const message = choice?.message;
  const cleanText = m => typeof m?.content === 'string' && m.content.trim() && !m.tool_calls?.length &&
    !m.function_call && !m.toolMarkupIncomplete && !m.streamInterrupted;
  if (!cleanText(message) || classifyCompletion({ finishReason: choice.finish_reason }) !== COMPLETION.TRUNCATED) return first;

  const payload = options.payload;
  let text = message.content;
  for (let i = 0; unlimited || i < 3; i++) {
    if (controls.pending(session)) break;
    note('Continuing a truncated answer with tools disabled.');
    let next;
    try {
      next = await generate({ ...options, allowTools: false, payload: { ...payload, tools: [], tool_choice: 'none',
        messages: [...payload.messages, { role: 'assistant', content: text },
          { role: 'user', content: 'Continue exactly where your answer stopped. Output only the missing suffix. Do not repeat prior text or call tools.' }] } });
    } catch (error) {
      signal?.throwIfAborted();
      if (error.name === 'AbortError' || error.code === 'ABORT_ERR' || require('./executionDeadline').isRequestTimeoutError(error)) throw error;
      // Never discard a valid prefix if the continuation cannot fit.
      note('Answer continuation stopped: ' + require('./executionBudget').reasonOf(error));
      break;
    }
    if (controls.paused(session)) await controls.boundary(session,signal);
    const tail = next?.result?.choices?.[0];
    if (!next?.ok || next.result?.loopDetected || !cleanText(tail?.message)) break;
    const verdict = classifyCompletion({ finishReason: tail.finish_reason });
    if (verdict === COMPLETION.FILTERED || ['tool_calls','function_call'].includes(tail.finish_reason)) break;
    const suffix = tail.message.content;
    if (text.endsWith(suffix) || suffix.startsWith(text)) break;
    text += suffix;
    message.content = text;
    if (verdict === COMPLETION.COMPLETE) {
      choice.finish_reason = tail.finish_reason;
      break;
    }
  }
  return first;
}

module.exports = { createPressureGate, memoryPressure, recoverInference };
