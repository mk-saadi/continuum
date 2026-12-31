'use strict';
const { createHash } = require('node:crypto');
const { triggerTokens } = require('./compactionPolicy');
const { mergeSystemMessages } = require('../lib/systemMessages.cjs');

class ContextBudgetError extends Error {
  constructor(detail = '') {
    super(`This request cannot fit the model context${detail ? ` (${detail})` : ''}. Required instructions, tools, attachments or protected recent turns may be too large. Reduce the attachment/tool set or continue in a fresh session; your saved history is preserved.`);
    this.name = 'ContextBudgetError';
    this.code = 'CONTEXT_BUDGET_EXCEEDED';
  }
}
function isContextOverflow(error) {
  if (error?.name === 'AbortError') return false;
  if (error?.code === 'CONTEXT_BUDGET_EXCEEDED') return true;
  if (error?.status !== 400) return false;
  let body;
  try { body = JSON.parse(error.responseBody); } catch { return false; }
  const detail = body?.error ?? body;
  if (backendContextUsage(detail)) return true;
  return ['context_length_exceeded', 'prompt_too_long'].includes(detail?.code) ||
    (detail?.type === 'invalid_request_error' && /prompt is too long|input length.*exceeds.*context/i.test(detail?.message ?? '')) ||
    detail?.type === 'exceed_context_size_error' || detail?.code === 'exceed_context_size_error' ||
    (Number.isFinite(detail?.n_prompt_tokens) && Number.isFinite(detail?.n_ctx) && detail.n_prompt_tokens > detail.n_ctx);
}
// Basalt reports the expanded vision prompt here; template tokenizers alone
// cannot count the projector's patches. Accept only its explicit overflow form.
function backendContextUsage(detail) {
  const match = /^request exceeds the context window: prompt \((\d+) tokens\) \+ max tokens \((\d+)\) exceeds the context \((\d+)\)/.exec(detail?.message ?? '');
  if (!match) return null;
  const [, input, output, limit] = match.map(Number);
  return [input, output, limit].every(Number.isSafeInteger) && input >= 0 && output > 0 && limit > 0
    ? { tokens: input, limit } : null;
}
let runtimeProvider = () => null;
function setContextRuntimeProvider(provider) { runtimeProvider = provider; }
function runtimeIdentityFor(url) {
  // Resolve by port: multiple engines may be running concurrently.
  const runtime = runtimeProvider(Number(new URL(url).port));
  return runtime && Number(new URL(url).port) === runtime.port ? runtime.runtimeIdentity ?? null : null;
}
function reserveTokens(payload, limit) {
  const output = payload.max_tokens > 0 ? payload.max_tokens : Math.min(1024, Math.floor(limit / 4));
  // A thinking ceiling limits generation; it does not reserve that many
  // tokens on every request. The wire guard fits generation to remaining room.
  return output + Math.min(128, Math.ceil(limit / 100));
}
function fitGenerationToContext(payload, measured) {
  const safety = Math.min(128, Math.ceil(measured.limit / 100));
  const input = Math.ceil(measured.tokens);
  const remaining = Math.floor(measured.limit - input - safety);
  if (remaining < 1) throw new ContextBudgetError('no room for generation');
  let output = payload.max_tokens > 0 ? Math.min(payload.max_tokens, remaining) : remaining;
  // Media counts may be estimates until the encoder runs. An automatic reply
  // allowance must not consume every estimated free token. Explicit user caps
  // remain ceilings; an explicit thinking budget also needs visible answer room.
  if (measured.imageCount > 0 || measured.note === 'media-tokens-estimated') {
    const thinking = Math.max(0, ...['reasoning_budget_tokens', 'max_thinking_tokens', 'thinking_budget', 'reasoning_budget']
      .map(key => Number.isSafeInteger(payload[key]) ? payload[key] : 0));
    const allowance = thinking > 0 ? thinking + 8192 : Math.max(1024, Math.min(8192, Math.floor(remaining / 4)));
    output = Math.min(output, allowance);
  }
  if (Number.isSafeInteger(measured.modelOutputLimit) && measured.modelOutputLimit > 0) output = Math.min(output, measured.modelOutputLimit);
  const result = { ...payload, max_tokens: output };
  // Keep answer room inside the same output allowance. Never increase a user's
  // cap, and never persist this request-specific reduction as a preference.
  const thinkingRoom = Math.max(0, output - Math.min(1024, output));
  for (const key of ['reasoning_budget_tokens', 'max_thinking_tokens', 'thinking_budget', 'reasoning_budget']) {
    if (Number.isSafeInteger(payload[key]) && payload[key] > 0) result[key] = Math.min(payload[key], thinkingRoom);
  }
  return result;
}
// Capacity and occupancy are independent: cached input still occupies context.
function createRuntimeBudget({ provider = 'local', modelId = null, runtimeIdentity = null,
  configuredContextTokens = null, runtimeContextTokens = null, runtimeSlots = null, fallbackCeilingTokens = 8192, payload = {},
  currentInputTokens = null, measurementMethod = 'approximate-full-request' } = {}) {
  const valid = n => Number.isSafeInteger(n) && n > 0;
  const verified = valid(runtimeContextTokens);
  // Offline local totals may be shared by unknown slots. Bound the fallback;
  // never divide configured totals and present the quotient as measured.
  const limit = verified ? Math.min(runtimeContextTokens, valid(configuredContextTokens) ? configuredContextTokens : runtimeContextTokens) : Math.min(valid(configuredContextTokens) ? configuredContextTokens : 8192, valid(fallbackCeilingTokens) ? Math.min(8192, fallbackCeilingTokens) : 8192);
  const reserve = reserveTokens(payload, limit);
  if (!Number.isSafeInteger(reserve) || reserve < 0 || reserve >= limit)
    throw new ContextBudgetError('invalid output/reasoning reservation');
  const safety = Math.min(128, Math.ceil(limit / 100));
  const usableInputTokens = limit - reserve;
  return { provider, modelId, runtimeIdentity, configuredContextTokens, runtimeSlots,
    runtimeContextTokens: verified && provider === 'local' ? runtimeContextTokens : null,
    advertisedContextTokens: verified && provider !== 'local' ? runtimeContextTokens : null,
    capacityTokens: limit, reservedOutputTokens: reserve - safety, reservedSafetyTokens: safety,
    usableInputTokens, autoCompactionThresholdRatio: triggerTokens(limit, usableInputTokens, measurementMethod) / usableInputTokens,
    compactionHeadroomTokens: measurementMethod === 'server-template-tokenizer' ? 0 : Math.ceil(usableInputTokens * .05),
    autoCompactionTriggerTokens: triggerTokens(limit, usableInputTokens, measurementMethod),
    currentInputTokens, measurementMethod,
    capacityMethod: verified ? (provider === 'local' ? 'runtime-reported' : 'provider-advertised') : 'conservative-fallback',
    capacityConfidence: verified && provider === 'local' ? 'verified' : 'unverified',
    measurementConfidence: measurementMethod === 'server-template-tokenizer' ? 'measured' : 'estimated' };
}
function withEffectiveLimit(measured, payload, ceiling = null) {
  const limit = Number.isSafeInteger(ceiling) && ceiling > 0 ? Math.min(measured.limit, ceiling) : measured.limit;
  const safety = Math.min(128, Math.ceil(limit / 100));
  const reserve = measured.budgetContract ? measured.budgetContract.reservedOutputTokens + safety : reserveTokens(payload, limit);
  const usableInputTokens = limit - reserve;
  return { ...measured, limit, reserve, budget: usableInputTokens,
    ...(measured.budgetContract ? { budgetContract: { ...measured.budgetContract, capacityTokens: limit,
      usableInputTokens, reservedSafetyTokens: safety,
      autoCompactionThresholdRatio: triggerTokens(limit, usableInputTokens, measured.method) / usableInputTokens,
      compactionHeadroomTokens: measured.method === 'server-template-tokenizer' ? 0 : Math.ceil(usableInputTokens * .05),
      autoCompactionTriggerTokens: triggerTokens(limit, usableInputTokens, measured.method) } } : {}) };
}
function atCompactionPressure(budget) {
  return budget.currentInputTokens >= budget.autoCompactionTriggerTokens;
}
function approximateTokens(payload) {
  let images = 0;
  let otherMedia = 0;
  const text = JSON.stringify(payload, (key, value) => {
    if (value?.type === 'image' && value.source?.type === 'base64' && value.source.media_type?.startsWith?.('image/') &&
        typeof value.source.data === 'string') { images++; return '[image tokens unknown]'; }
    if (key === 'image_url' && value) { images++; return '[image tokens unknown]'; }
    if (['input_audio', 'input_video', 'audio_url', 'video_url'].includes(key) && value) { otherMedia++; return '[media tokens unknown]'; }
    return value;
  });
  // Fallback only: full serialized request, conservative text/role allowance.
  // Image patches and audio/video token counts are unknown. Encoded bytes are
  // never ordinary text tokens. This reuses the existing estimated media
  // allowance; it does not establish the backend's duration/context capacity.
  // Model templates are unknown. Reactive recovery is
  // still required; this number is deliberately never labeled exact.
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3) + (payload.messages?.length ?? 0) * 32 + (images + otherMedia) * 4096;
}
// Templates may reformat JSON, so check schema keys/string values rather than
// byte-for-byte JSON. Missing schema material invalidates the exact-count claim;
// the full-request estimate and bounded backend recovery remain the fallback.
function templateIncludesSchema(prompt, schema) {
  const contains = value => prompt.includes(value) || prompt.includes(JSON.stringify(value).slice(1, -1));
  if (typeof schema === 'string') return contains(schema);
  if (Array.isArray(schema)) return schema.every(value => templateIncludesSchema(prompt, value));
  if (schema && typeof schema === 'object') return Object.entries(schema).every(([key, value]) =>
    contains(key) && templateIncludesSchema(prompt, value));
  return schema == null || prompt.includes(String(schema));
}
// Standalone measurer over the same server-template/tokenizer path the guard
// uses: /props capability check, /apply-template rendering, /tokenize count,
// SHA-256 cache keyed on model/template/context/payload, and the documented
// approximate fallback (explicitly labeled, never exact). Lets pre-commit
// verification measure a prospective prompt without sending it.
// Keep only block digests from an existing tokenizer probe. Never retain
// prompt text or token IDs or perform an extra inference for diagnostics.
const renderedBlocks = Symbol.for('continuum.renderedBlocks');
function blockDigests(tokens) {
  const ids = Uint32Array.from(tokens);
  const blocks = [];
  for (let end = 512; end <= ids.length; end += 512)
    blocks.push(createHash('sha256').update(ids.subarray(end - 512, end)).digest('base64'));
  return blocks;
}
function createPromptMeasurer(fetchImpl) {
  const counts = new Map();
  const pending = new Map();
  async function measure(url, payload, options = {}, knownLimit) {
    const runtimeAtStart = runtimeIdentityFor(url);
    const signal = options.signal;
    signal?.throwIfAborted();
    let limit = knownLimit ?? options.contextWindowLimit;
    const registered = runtimeProvider(Number(new URL(url).port));
    const loaded = registered && Number(new URL(url).port) === registered.port &&
      !['stopped', 'idle_unloaded'].includes(registered.contextStatus) ? registered : null;
    const loadedLimits = [loaded?.activeModelConfig?.contextLength, loaded?.capabilities?.contextLength]
      .filter(n => Number.isSafeInteger(n) && n > 0);
    let props, runtimeContextTokens = loadedLimits.length ? Math.min(...loadedLimits, knownLimit ?? Infinity) : null;
    let capacityFromLoadedEngine = runtimeContextTokens !== null;
    const probeSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(2500)]) : AbortSignal.timeout(2500);
    const probe = async (route, body) => {
      const response = await fetchImpl(new URL(route, url).href, {
        method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}), signal: probeSignal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        const detail = await response.text().catch(() => '');
        const error = new Error(`Counting endpoint ${route} failed (HTTP ${response.status})`);
        error.status = response.status;
        error.responseBody = detail.slice(0, 300);
        throw error;
      }
      return response.json();
    };
    try {
      props = await probe('/props');
      const reported = props?.default_generation_settings?.n_ctx;
      if (Number.isSafeInteger(reported) && reported > 0) {
        runtimeContextTokens = Math.min(reported, runtimeContextTokens ?? Infinity, knownLimit ?? Infinity);
        capacityFromLoadedEngine = false;
        limit = runtimeContextTokens;
      }
    } catch { signal?.throwIfAborted(); }
    if (!Number.isSafeInteger(limit) || limit <= 0) limit = 8192;
    let tokens, blocks, method = 'approximate-full-request', note = null;
    const multimodal = payload.messages.some(message => Array.isArray(message.content) && message.content.some(part => ['image_url', 'input_audio', 'input_video', 'audio_url', 'video_url'].includes(part?.type)));
    // Reuse only after verifying the same server model/template/context through
    // props. Cache is bounded; unavailable props and images are never cached.
    const identity = typeof props?.model_path === 'string' && typeof props?.chat_template === 'string' && JSON.stringify([props.model_path, props.chat_template, props.default_generation_settings?.n_ctx]);
    const key = !multimodal && identity && createHash('sha256').update(url + (options.runtimeIdentity ?? runtimeAtStart ?? '') + identity + JSON.stringify(payload)).digest('hex');
    if (!multimodal && key && counts.has(key) && (counts.get(key).expiresAt ?? Infinity) > Date.now()) { ({ tokens, method, note, blocks } = counts.get(key)); }
    else if (!multimodal) {
      try {
        // Strict templates (e.g. Qwen) accept a single leading system turn
        // and require a user message. Measure the merged wire shape, exactly
        // as inference sends it, so template-capable backends count exactly.
        const merged = mergeSystemMessages(payload.messages);
        const rendered = await probe('/apply-template', { ...payload, messages: merged, stream: false });
        if (typeof rendered.prompt !== 'string' || !rendered.prompt.length) throw new Error('Missing template');
        // Old servers may ignore tools in /apply-template. Never claim their
        // message-only template measures a tool-bearing request.
        if (payload.tool_choice !== 'none' && (payload.tools ?? []).some(tool => !rendered.prompt.includes(tool.function?.name) || (tool.function?.description &&
          !rendered.prompt.includes(tool.function.description) && !rendered.prompt.includes(JSON.stringify(tool.function.description).slice(1, -1))) ||
          !templateIncludesSchema(rendered.prompt, tool.function?.parameters))) throw new Error('Tools absent from template');
        const counted = await probe('/tokenize', { content: rendered.prompt, add_special: true, parse_special: true });
        if (!Array.isArray(counted.tokens)) throw new Error('Missing token count');
        tokens = counted.tokens.length; method = 'server-template-tokenizer';
        blocks = blockDigests(counted.tokens);
        if (key) { if (counts.size >= 64) counts.delete(counts.keys().next().value); counts.set(key, { tokens, method, note, blocks }); }
      } catch (error) {
        signal?.throwIfAborted();
        // A template rejection must stay a labeled fallback, never the silent
        // normal path. Empty initial chats carry no user turn yet, which
        // strict templates reject outright; record why instead of pretending.
        if (!payload.messages.some(message => message.role === 'user')) note = 'no-user-message';
        else if (error?.status === 500 && /no user query|system message must be/i.test(error?.responseBody ?? '')) note = 'template-rejected-prompt-shape';
        else if (/tools absent from template/i.test(error?.message ?? '')) note = 'tools-absent-from-template';
        else if ([404, 405, 501].includes(error?.status)) note = 'tokenizer-operation-unsupported';
        else note = 'tokenizer-measurement-failed';
      }
    }
    tokens ??= approximateTokens(payload);
    if (!multimodal && key && method !== 'server-template-tokenizer' && (counts.get(key)?.expiresAt ?? 0) <= Date.now()) {
      if (counts.size >= 64) counts.delete(counts.keys().next().value);
      counts.set(key, { tokens, method, note, expiresAt: Date.now() + 1000 });
    }
    if (runtimeAtStart !== runtimeIdentityFor(url)) throw new ContextBudgetError('backend changed during measurement');
    const budgetContract = createRuntimeBudget({ modelId: payload.model,
      runtimeIdentity: options.runtimeIdentity ?? runtimeAtStart ?? identity ?? url,
      configuredContextTokens: options.contextWindowLimit ?? null,
      runtimeContextTokens, runtimeSlots: Number.isSafeInteger(props?.total_slots) && props.total_slots > 0 ? props.total_slots : null, fallbackCeilingTokens: knownLimit ?? 8192, payload, currentInputTokens: tokens, measurementMethod: method });
    if (capacityFromLoadedEngine) {
      budgetContract.capacityMethod = 'loaded-engine-configuration';
      budgetContract.capacityConfidence = 'configured';
    }
    const imageCount = payload.messages.reduce((n, message) => n + (Array.isArray(message.content)
      ? message.content.filter(part => part?.type === 'image_url').length : 0), 0);
    return { ...(blocks ? { [renderedBlocks]: blocks } : {}), tokens, method, measurementStatus: method === 'server-template-tokenizer' ? 'verified' : note === 'tokenizer-operation-unsupported' ? 'unsupported' : note === 'tokenizer-measurement-failed' ? 'temporarily-unavailable' : 'estimated', limit: budgetContract.capacityTokens, budget: budgetContract.usableInputTokens,
      modelOutputLimit: loaded?.modelMetadata?.maxOutputTokens ?? null, budgetContract, imageCount, imageAllowanceTokens: imageCount * 4096,
      ...(multimodal ? { note: payload.messages.some(message => Array.isArray(message.content) && message.content.some(part => ['input_audio', 'input_video', 'audio_url', 'video_url'].includes(part?.type))) ? 'media-tokens-estimated' : 'image-tokens-estimated' } : note ? { note } : {}) };
  }
  return (url, payload, options = {}, knownLimit) => {
    // Coalesce only callers sharing cancellation ownership.
    const key = JSON.stringify([url, payload, options.contextWindowLimit, options.runtimeIdentity, knownLimit]);
    const existing = pending.get(key);
    if (existing && existing.signal === options.signal) return existing.promise;
    const promise = measure(url, payload, options, knownLimit).finally(() => {
      if (pending.get(key)?.promise === promise) pending.delete(key);
    });
    pending.set(key, { signal: options.signal, promise });
    return promise;
  };
}
function createContextGuardedFetch(fetchImpl) {
  const measure = createPromptMeasurer(fetchImpl);
  const guardedFetch = async function guardedFetch(url, options = {}) {
    if ((options.method ?? 'GET').toUpperCase() !== 'POST' || new URL(url).pathname !== '/v1/chat/completions') return fetchImpl(url, options);
    let payload;
    try { payload = JSON.parse(options.body); } catch { return fetchImpl(url, options); }
    if (!Array.isArray(payload.messages)) return fetchImpl(url, options);
    const normalize = value => ({ ...value, messages: mergeSystemMessages(value.messages) });
    payload = normalize(payload);
    const { contextWindowLimit, contextRecovery, modelRequestBudget, onRequestMeasurement, localEngine, cutoffRecovery, ...wireOptions } = options;
    let recovered = false, knownLimit;
    const recover = async (reason) => {
      options.signal?.throwIfAborted();
      if (recovered || typeof contextRecovery !== 'function') throw new ContextBudgetError(reason);
      recovered = true;
      const previous = JSON.stringify({ messages: payload.messages, tools: payload.tools, chat_template_kwargs: payload.chat_template_kwargs });
      let rebuilt;
      try { rebuilt = await contextRecovery({ payload, contextWindowLimit: knownLimit ?? contextWindowLimit ?? 8192, reason }); }
      catch (error) {
        options.signal?.throwIfAborted();
        if (error?.name === 'AbortError' || (typeof error?.code === 'string' && error.code.startsWith('casual-')) || error?.code === 'CONTEXT_BUDGET_EXCEEDED' || error?.code === 'SUBAGENT_BUDGET_EXCEEDED' || error?.code === 'source-changed') throw error;
        throw new ContextBudgetError(`summarization/rebuild failed: ${error.message}`);
      }
      options.signal?.throwIfAborted();
      if (!rebuilt || !Array.isArray(rebuilt.messages)) throw new ContextBudgetError(reason);
      if (previous === JSON.stringify({ messages: rebuilt.messages, tools: rebuilt.tools, chat_template_kwargs: rebuilt.chat_template_kwargs })) throw new ContextBudgetError('compression did not reduce or rebuild the request');
      payload = normalize(rebuilt);
    };
    const check = async () => {
      if (modelRequestBudget) payload = normalize(modelRequestBudget.prepare(payload));
      let usage = await measure(url, payload, options, knownLimit);
      knownLimit = usage.limit;
      const safety = Math.min(128, Math.ceil(usage.limit / 100));
      const promptFloor = usage.measurementStatus === 'verified' ? 0 : cutoffRecovery?.promptFloor ?? 0;
      if (usage.tokens > usage.budget || (cutoffRecovery && Math.max(usage.tokens, promptFloor) + safety + 128 > usage.limit)) {
        await recover(`${Math.max(usage.tokens, promptFloor)} ${usage.method} input tokens; budget ${usage.budget}`);
        usage = await measure(url, payload, options, knownLimit);
        if (usage.tokens > usage.budget) throw new ContextBudgetError(`${usage.tokens} ${usage.method} input tokens; budget ${usage.budget}`);
      }
      return usage;
    };
    const send = async (measured) => {
      const promptFloor = !recovered && measured.measurementStatus !== 'verified' ? cutoffRecovery?.promptFloor ?? 0 : 0;
      const safety = Math.min(128, Math.ceil(measured.limit / 100));
      const available = measured.limit - Math.max(measured.tokens, promptFloor) - safety;
      if (cutoffRecovery && available < 128) throw new ContextBudgetError('insufficient context for output recovery');
      const reservation = modelRequestBudget?.beforeRequest(payload, measured);
      if (reservation) payload = normalize(reservation.payload);
      const wirePayload = fitGenerationToContext(payload, measured);
      if (cutoffRecovery) wirePayload.max_tokens = Math.min(wirePayload.max_tokens, available);
      if (localEngine?.engine === 'llama.cpp' && (localEngine.modelMetadata?.supportsReasoningBudget || localEngine.capabilities?.reasoning?.supportsBudget) &&
          wirePayload.reasoning_effort !== 'none' && wirePayload.reasoning_effort !== 'off' &&
          wirePayload.reasoning_budget_tokens !== 0) {
        const reserve = Math.min(Math.max(512, Math.floor(wirePayload.max_tokens / 4)), Math.floor(wirePayload.max_tokens / 2));
        const budget = Math.max(0, wirePayload.max_tokens - reserve - 32);
        wirePayload.reasoning_budget_tokens = wirePayload.reasoning_budget_tokens > 0
          ? Math.min(wirePayload.reasoning_budget_tokens, budget) : budget;
        if (wirePayload.max_tokens >= 128) wirePayload.reasoning_budget_message = 'Wrap up your reasoning now and provide the answer or next tool call.';
      }
      options.signal?.throwIfAborted();
      // A fitted reply may consume every remaining token. Its ceiling is
      // request-specific and must never redefine the input/compaction policy.
      onRequestMeasurement?.({ ...measured, dispatchedMaxTokens: wirePayload.max_tokens,
        timestamp: new Date().toISOString() });
      const response = await fetchImpl(url, { ...wireOptions, body: JSON.stringify(wirePayload) });
      if (reservation) modelRequestBudget.trackResponse(response, reservation);
      return response;
    };
    let measured = await check();
    options.signal?.throwIfAborted();
    let response = await send(measured);
    if (response.status !== 400) return response;
    const body = await response.clone().text();
    if (!isContextOverflow({ status: 400, responseBody: body })) return response;
    await response.body?.cancel();
    let detail; try { detail = JSON.parse(body).error ?? JSON.parse(body); } catch { /* classification already checked */ }
    if (cutoffRecovery) {
      const error = new ContextBudgetError('the recovery request exceeded the backend context');
      error.confirmedOverflow = true;
      throw error;
    }
    const actual = backendContextUsage(detail);
    if (actual) {
      const limit = Math.min(knownLimit, actual.limit);
      const safety = Math.min(128, Math.ceil(limit / 100));
      if (actual.tokens < limit - safety) {
        // The input fits: reduce generation, never compact or drop attachments.
        const contract = measured.budgetContract && { ...measured.budgetContract,
          capacityTokens: limit, currentInputTokens: actual.tokens,
          measurementMethod: 'backend-reported-input', measurementConfidence: 'measured' };
        measured = { ...measured, tokens: actual.tokens, limit, method: 'backend-reported-input',
          measurementStatus: 'verified', budgetContract: contract };
        response = await send(measured);
        if (response.status === 400 && isContextOverflow({ status: 400, responseBody: await response.clone().text() })) {
          await response.body?.cancel();
          const error = new ContextBudgetError('the single recovery retry also exceeded context');
          error.confirmedOverflow = true; error.contextWindowLimit = limit; throw error;
        }
        return response;
      }
      knownLimit = limit;
    }
    if (Number.isSafeInteger(detail?.n_ctx) && detail.n_ctx > 0) knownLimit = Math.min(knownLimit, detail.n_ctx);
    try { await recover(`backend reported ${detail?.n_prompt_tokens ?? 'too many'} input tokens`); }
    catch (error) { error.confirmedOverflow = true; error.contextWindowLimit = knownLimit; throw error; }
    measured = await check();
    options.signal?.throwIfAborted();
    response = await send(measured);
    if (response.status === 400 && isContextOverflow({ status: 400, responseBody: await response.clone().text() })) {
      await response.body?.cancel();
      const error = new ContextBudgetError('the single recovery retry also exceeded context');
      error.confirmedOverflow = true; error.contextWindowLimit = knownLimit; throw error;
    }
    return response;
  };
  guardedFetch.contextGuarded = true;
  return guardedFetch;
}
module.exports = { fitGenerationToContext, withEffectiveLimit, setContextRuntimeProvider, createRuntimeBudget, atCompactionPressure, createContextGuardedFetch, createPromptMeasurer, ContextBudgetError, isContextOverflow, approximateTokens, reserveTokens };
