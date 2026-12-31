'use strict';

const { readCompletion } = require('./streamCompletion');

const { localEngineFetch } = require('../../localEngineFetch');

// Inference provider for the already-running local model server. The runtime
// depends on this contract instead of the HTTP transport, so other providers can
// be added later without touching session or execution logic.
//
// Requests stream when an activity observer is supplied. Requests are
// tool-free by default — the no-tool invariant is enforced here so an ordinary
// execution cannot opt back in — unless the caller explicitly passes
// `allowTools: true` (only the child agent loop does, through the scheduler),
// in which case the payload's tool list passes through untouched. Returns
// { ok: true, result } on a parsed response, or { ok: false, status } after
// cancelling an error body — the execution layer owns the error messages.
async function chatCompletion({ detectLoops = false, engine, payload, signal, fetchImpl = localEngineFetch, allowTools = false, recoverContext, onProgress, budgetState, onRequestMeasurement }) {
  // Fail closed: an allowTools caller that forgot the tool list still gets a
  // tool-free request rather than an undefined-tools payload.
  const toolsAllowed = allowTools === true && Array.isArray(payload.tools) && payload.tools.length > 0;
  if (budgetState) fetchImpl = require('../executionBudget').budgetedFetch(fetchImpl, budgetState);
  const response = await fetchImpl(`http://127.0.0.1:${engine.port}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    contextWindowLimit: engine.contextLength,
    onRequestMeasurement,
    engineRuntimeIdentity: engine.runtimeIdentity,
    contextRecovery: recoverContext ?? (async () => null),
    body: JSON.stringify({
      ...payload,
      cache_prompt: true,
      messages: payload.messages.map(({ compactionContinuation, compactionHistory, compactionExcerpt, workspacePlanState, planRevision, executionOnly, ...message }) => message),
      stream: typeof onProgress === 'function',
      // Streaming usage arrives in a final, choice-free chunk. Without opting
      // in, successful requests retain their entire conservative reservation.
      ...(typeof onProgress === 'function' ? { stream_options: { include_usage: true } } : {}),
      ...(toolsAllowed
        ? { tool_choice: payload.tool_choice ?? 'auto' }
        : { tools: [], tool_choice: 'none' }),
    }),
  });
  if (!response.ok) {
    if (response.status === 400 || response.status >= 500) {
      const body = await response.clone().text();
      const pressure = body.match(/RAM (?:critical|low)[^"\n]{0,300}request stopped/i);
      if (pressure) {
        await response.body?.cancel();
        throw new Error(pressure[0]);
      }
      if (response.status === 400 && require('../../contextBudget').isContextOverflow({ status: 400, responseBody: body })) {
        await response.body?.cancel();
        const error = new (require('../../contextBudget').ContextBudgetError)('backend context overflow');
        error.confirmedOverflow = true; throw error;
      }
    }
    await response.body?.cancel();
    return { ok: false, status: response.status };
  }
  const result = await readCompletion(response, onProgress, { detectLoops, inactivityMs: budgetState?.runtime?.requestInactivityMs ?? null });
  if (budgetState) require('../executionBudget').settleResponse(response, result?.usage, result);
  return { ok: true, result };
}

const PROVIDER_ID = 'local';
// How many generations one local provider/model lane may run at once. This is a
// scheduling slot count, not a hardware fact: nothing here names GPUs, VRAM, or
// device memory. The default is one — a single model server serving one
// generation — and an engine descriptor may raise it explicitly for its model
// (see capability() below).
const DEFAULT_MAX_CONCURRENCY = 1;

// The capability the scheduler gates on: which provider, which model, and how
// many simultaneous generations that provider/model allows. It is the only
// thing the scheduler reads about a provider; transport stays in chatCompletion.
function capability(engine) {
  if (typeof engine?.modelId !== 'string' || !engine.modelId.trim()) {
    throw new Error('Inference capability requires a model id.');
  }
  const requested = engine.maxConcurrency;
  return {
    provider: PROVIDER_ID,
    model: engine.modelId,
    maxConcurrency: Number.isSafeInteger(requested) && requested >= 1
      ? requested : DEFAULT_MAX_CONCURRENCY,
  };
}

module.exports = { chatCompletion, PROVIDER_ID, DEFAULT_MAX_CONCURRENCY, capability };
