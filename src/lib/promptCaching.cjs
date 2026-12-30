'use strict';

// Provider-aware prompt-cache request fields (Phase 2.0C-2, corrected in
// Phase 2.0C-2A for direct Anthropic stable-prefix reuse).
//
// Prompt caching is a *provider capability*, not a client-wide switch. This
// module turns the actual request target (API type, base URL and model ID) into
// the cache-control fields that provider documents, and nothing more:
//
//   - Direct Anthropic Messages API: explicit `cache_control` markers on the
//     stable tools/system prefix and up to three durable conversation content
//     blocks (within Anthropic's four-breakpoint limit). Transient tail blocks
//     (memory, plan, environment, session notes) are excluded from message
//     breakpoints so the cache ends at reusable history. Automatic top-level
//     caching is used only when no eligible boundary exists.
//     https://platform.claude.com/docs/en/build-with-claude/prompt-caching
//   - OpenRouter: OpenAI, DeepSeek, Google (implicit), Grok, Moonshot, Groq and
//     Z.AI cache automatically with no request field at all. Anthropic models
//     routed through OpenRouter use explicit stable blocks plus the top-level ephemeral field. Every other
//     OpenRouter family must NOT receive Anthropic-only fields, so an unknown
//     vendor gets no cache field (safe fallback).
//     https://openrouter.ai/docs/features/prompt-caching
//   - Any other OpenAI-compatible endpoint keeps its existing behavior; no
//     cache field is invented for it.
//
// The 5-minute ephemeral TTL is the only cache policy used. No 1-hour TTL is
// introduced; explicit breakpoints stay within Anthropic's limit of four.

const { providerFamily } = require('./reasoningControls.cjs');
const { isDynamicTailMessage } = require('./systemMessages.cjs');

// OpenRouter IDs for Claude are `anthropic/<model>` (and the `~anthropic/`
// newest-alias form). Aliases are matched by prefix, never by a hard-coded
// model list, so new Claude versions keep working without a code change.
const OPENROUTER_ANTHROPIC = /^(?:~)?anthropic\//i;

const EPHEMERAL = Object.freeze({ type: 'ephemeral' });

function openRouterAnthropic(modelId) {
  return OPENROUTER_ANTHROPIC.test(String(modelId || '').trim());
}

// Anthropic's minimum cacheable prefix depends on the model family. A
// breakpoint below the minimum is harmless (the request is processed without
// caching and no error is returned), but skipping it avoids an ineffective
// write. Unknown models use the conservative Sonnet 5 floor.
// https://platform.claude.com/docs/en/build-with-claude/prompt-caching
const MIN_CACHEABLE_TOKENS_DEFAULT = 1024;

function minimumCacheableTokens(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (/sonnet-5\.5/.test(id)) return 512;
  if (/sonnet-5(?!\.\d)/.test(id)) return 1024;
  if (/opus-5|fable-5|mythos-5|haiku-5\.5/.test(id)) return 512;
  if (/opus-4\.8/.test(id)) return 1024;
  if (/opus-4\.[56]/.test(id)) return 4096;
  if (/opus-4\.7/.test(id)) return 2048;
  if (/haiku-4\.5/.test(id)) return 4096;
  if (/haiku-3\.5/.test(id)) return 2048;
  return MIN_CACHEABLE_TOKENS_DEFAULT;
}

// Four characters per token is a deliberately rough estimate. It is only used
// to decide whether a stable boundary is plausibly cacheable; an underestimate
// skips an eligible breakpoint, which is safer than claiming a cache that will
// not happen. Tools are included because Anthropic orders the cache prefix as
// tools -> system -> messages.
function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

function asSystemBlocks(system) {
  if (typeof system === 'string') return system ? [{ type: 'text', text: system }] : [];
  return Array.isArray(system) ? system : [];
}

function firstStableSystemIndex(blocks) {
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (block && block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
      return index;
    }
  }
  return -1;
}

function countExplicitBreakpoints(body) {
  let count = 0;
  for (const block of asSystemBlocks(body?.system)) if (block?.cache_control) count++;
  for (const tool of body?.tools || []) if (tool?.cache_control) count++;
  for (const message of body?.messages || []) {
    if (!Array.isArray(message?.content)) continue;
    for (const block of message.content) if (block?.cache_control) count++;
  }
  return count;
}

function prefixText(body, boundary) {
  const tools = Array.isArray(body.tools) ? JSON.stringify(body.tools) : '';
  if (boundary.kind === 'tools') return tools;
  const blocks = asSystemBlocks(body.system).slice(0, boundary.index + 1);
  return tools + blocks.map((block) => block.text || '').join('');
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((block) => {
    if (typeof block === 'string') return block;
    if (block?.type === 'text') return block.text || '';
    if (block?.type === 'tool_result') return contentText(block.content);
    if (block?.type === 'tool_use') return block.name + JSON.stringify(block.input ?? {});
    if (block?.type === 'image') return '[image]';
    return '';
  }).join('');
}

function nonDynamicMessageBlocks(body) {
  const refs = [];
  for (let messageIndex = 0; messageIndex < (body?.messages || []).length; messageIndex++) {
    const message = body.messages[messageIndex];
    if (!Array.isArray(message?.content)) continue;
    for (let blockIndex = 0; blockIndex < message.content.length; blockIndex++) {
      const block = message.content[blockIndex];
      if (!block || isDynamicTailMessage(block)) continue;
      refs.push({ messageIndex, blockIndex, block });
    }
  }
  return refs;
}

function tokensThroughMessageBlock(body, target, systemPrefixTokens) {
  let text = '';
  for (let messageIndex = 0; messageIndex <= target.messageIndex; messageIndex++) {
    const message = body.messages?.[messageIndex];
    if (!message) continue;
    const limit = messageIndex === target.messageIndex && Array.isArray(message.content)
      ? target.blockIndex + 1 : (Array.isArray(message.content) ? message.content.length : 1);
    if (Array.isArray(message.content)) {
      for (let blockIndex = 0; blockIndex < limit; blockIndex++) {
        text += contentText([message.content[blockIndex]]);
      }
    } else if (messageIndex < target.messageIndex) {
      text += contentText(message.content);
    }
  }
  return systemPrefixTokens + estimateTokens(text);
}

/**
 * Decide how a direct Anthropic request should be cached.
 *
 * Two kinds of stable boundaries are marked, within Anthropic's four-breakpoint
 * limit:
 *   1. the leading stable tools/system prefix, and
 *   2. up to the last three non-transient message content blocks.
 *
 * Continuum now places per-turn/per-round context (memory, skills, browser tab,
 * plan, environment) at the tail as transient blocks. Those blocks are excluded
 * from conversation breakpoints, so a cache entry ends exactly at durable
 * history and stays reusable after the transient tail is replaced.
 *
 * If nothing crosses Anthropic's minimum cacheable prefix, caching falls back
 * to the top-level automatic field.
 */
function anthropicCachePlan(body, { modelId, historySeam = null } = {}) {
  const minimum = minimumCacheableTokens(modelId);
  const automatic = { strategy: 'automatic', kind: null, index: -1, tokens: 0, minimum, messageBreakpoints: [] };
  if (!body || typeof body !== 'object') return automatic;

  // Never add a second strategy on top of caller-provided explicit markers.
  if (countExplicitBreakpoints(body) > 0) return { ...automatic, strategy: 'preserve' };

  const systemIndex = firstStableSystemIndex(asSystemBlocks(body.system));
  const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
  const boundary = systemIndex >= 0
    ? { kind: 'system', index: systemIndex }
    : hasTools ? { kind: 'tools', index: body.tools.length - 1 } : null;
  const boundaryTokens = boundary ? estimateTokens(prefixText(body, boundary)) : 0;

  // Prefix tokens up to a message block include tools + system + earlier
  // message content. This mirrors Anthropic's ordered cache hierarchy.
  const systemPrefixBytes = boundary
    ? prefixText(body, { kind: boundary.kind, index: boundary.index })
    : '';
  const systemPrefixTokens = estimateTokens(systemPrefixBytes);
  const allBlocks = nonDynamicMessageBlocks(body);
  const seam = historySeam && allBlocks.find(ref => ref.messageIndex === historySeam.messageIndex && ref.blockIndex === historySeam.blockIndex);
  const messageBlocks = seam
    ? [...allBlocks.slice(-2).filter(ref => ref !== seam), seam]
    : allBlocks.slice(-3);
  const eligibleMessageBlocks = messageBlocks
    .map((ref) => ({
      ...ref,
      tokens: tokensThroughMessageBlock(body, ref, systemPrefixTokens),
    }))
    .filter((ref) => ref.tokens >= minimum)
    .slice(-3);

  const eligibleBoundary = boundaryTokens >= minimum ? boundary : null;
  if (!eligibleBoundary && !eligibleMessageBlocks.length) {
    // Too short to cache at a stable boundary. Automatic remains a safe
    // fallback: it is a no-op below the minimum and can still help a long,
    // growing message history.
    return { ...automatic, kind: boundary?.kind ?? null, index: boundary?.index ?? -1, tokens: boundaryTokens };
  }

  const lastTokens = eligibleMessageBlocks.length
    ? eligibleMessageBlocks.at(-1).tokens : boundaryTokens;
  return {
    strategy: 'explicit',
    kind: eligibleBoundary?.kind ?? 'messages',
    index: eligibleBoundary?.index ?? -1,
    tokens: lastTokens,
    minimum,
    messageBreakpoints: eligibleMessageBlocks.map(({ messageIndex, blockIndex }) => ({ messageIndex, blockIndex })),
  };
}

/**
 * Apply the direct-Anthropic cache strategy to an already-built Messages body.
 *
 * Exactly one strategy is emitted: explicit block breakpoints (stable
 * tools/system prefix plus durable conversation blocks), the top-level
 * automatic field, or nothing at all when caller markers already exist.
 * The top-level field is always removed first so a previous automatic decision
 * can never coexist with an explicit one.
 *
 * @param {object} body Anthropic Messages request body
 * @param {{ modelId?: string }} [options]
 * @returns {object} a shallow copy with cache fields applied
 */
function applyAnthropicCaching(body, { modelId, historySeam = null } = {}) {
  if (!body || typeof body !== 'object') return body;
  const next = { ...body };
  delete next.cache_control;

  const plan = anthropicCachePlan(body, { modelId, historySeam });
  if (plan.strategy === 'preserve') return next;

  if (plan.strategy === 'explicit') {
    if (plan.kind === 'system') {
      next.system = asSystemBlocks(body.system).map((block, index) =>
        index === plan.index ? { ...block, cache_control: { ...EPHEMERAL } } : block);
    } else if (plan.kind === 'tools') {
      next.tools = body.tools.map((tool, index) =>
        index === plan.index ? { ...tool, cache_control: { ...EPHEMERAL } } : tool);
    }
    if (plan.messageBreakpoints.length && Array.isArray(body.messages)) {
      const byMessage = new Map();
      for (const { messageIndex, blockIndex } of plan.messageBreakpoints) {
        if (!byMessage.has(messageIndex)) byMessage.set(messageIndex, new Set());
        byMessage.get(messageIndex).add(blockIndex);
      }
      next.messages = body.messages.map((message, messageIndex) => {
        const blocks = byMessage.get(messageIndex);
        if (!blocks || !Array.isArray(message.content)) return message;
        return {
          ...message,
          content: message.content.map((block, blockIndex) =>
            blocks.has(blockIndex) ? { ...block, cache_control: { ...EPHEMERAL } } : block),
        };
      });
    }
    return next;
  }

  next.cache_control = { ...EPHEMERAL };
  return next;
}

// OpenRouter Chat Completions accepts explicit content-block markers alongside
// automatic caching. Keep the reusable prefix/history marked before a changing
// tail; reserve one of the four slots for its automatic final-block marker.
function applyOpenRouterAnthropicCaching(body, originalMessages) {
  if (!body?.cache_control || !Array.isArray(body.messages)) return body;
  const existing = countExplicitBreakpoints(body);
  if (existing) {
    if (existing < 4) return body;
    const next = { ...body }; delete next.cache_control; return next;
  }
  const candidates = [];
  for (let index = 0; index < body.messages.length; index++) {
    if (isDynamicTailMessage(originalMessages[index])) continue;
    const message = body.messages[index];
    const content = typeof message.content === 'string'
      ? [{ type: 'text', text: message.content }] : message.content;
    if (!Array.isArray(content) || !content.length || content.some(block => block?.cache_control)) continue;
    const blockIndex = content.findLastIndex(block => block?.type === 'text' && block.text?.trim());
    if (blockIndex >= 0) candidates.push({ index, blockIndex, content });
  }
  if (!candidates.length) return body;
  const firstSystem = candidates.find(ref => ['system', 'developer'].includes(body.messages[ref.index].role));
  const refs = [...new Set([firstSystem, ...candidates.filter(ref => ref !== firstSystem).slice(-2)].filter(Boolean))];
  // Keep prior text in block form when the rolling breakpoint moves on.
  // Otherwise a previously marked message changes back to a string.
  const eligible = new Map(candidates.map(candidate => [candidate.index, candidate.content]));
  return { ...body, messages: body.messages.map((message, index) => {
    const ref = refs.find(ref => ref.index === index);
    if (!ref && eligible.has(index)) return { ...message, content: eligible.get(index) };
    return ref ? { ...message, content: ref.content.map((block, blockIndex) => blockIndex === ref.blockIndex
      ? { ...block, cache_control: { ...EPHEMERAL } } : block) } : message;
  }) };
}

/**
 * The cache-control fields a request to `target` should carry, or an empty
 * object when caching is automatic server-side, unsupported, or handled by the
 * explicit Anthropic strategy (`applyAnthropicCaching`).
 *
 * @param {{ apiType?: string, baseUrl?: string, modelId?: string }} target
 * @returns {{ cache_control?: { type: 'ephemeral' } }}
 */
function cacheRequestFields({ apiType, baseUrl, modelId } = {}) {
  const family = providerFamily({ apiType, baseUrl });
  // Direct Anthropic uses block-scoped explicit breakpoints so the cache
  // boundary stays on the stable prefix instead of the changing tail.
  if (family === 'anthropic') return {};
  if (family === 'openrouter' && openRouterAnthropic(modelId)) {
    return { cache_control: { ...EPHEMERAL } };
  }
  return {};
}

/**
 * Descriptive capability view for reporting and tests. It never adds wire
 * fields; `cacheRequestFields` is the single source of request behavior.
 *
 * `mode`:
 *   - 'explicit': the provider accepts block-level breakpoints; direct
 *      Anthropic places one on the stable base system block.
 *   - 'automatic': the provider caches automatically. OpenRouter-Anthropic
 *      accepts the top-level `cache_control` field.
 *   - 'server-side': the provider caches implicitly and accepts no cache field.
 *   - 'unknown': caching support is not established for this target.
 */
function cacheCapability({ apiType, baseUrl, modelId } = {}) {
  const family = providerFamily({ apiType, baseUrl });
  if (family === 'anthropic') {
    return {
      family, transport: 'anthropic', mode: 'explicit',
      requestFields: {},
      // The stable boundary is the first system block; tools are the fallback
      // when no system block exists. Durable message blocks extend the cache
      // through history while excluding transient tail blocks.
      explicitBreakpoints: true,
      breakpoint: 'stable-prefix-and-history-blocks',
      automaticFallback: true,
      minCacheableTokens: minimumCacheableTokens(modelId),
      reportsReads: true, reportsWrites: true,
      readFields: ['cache_read_input_tokens'],
      writeFields: ['cache_creation_input_tokens'],
    };
  }
  if (family === 'openrouter') {
    const anthropic = openRouterAnthropic(modelId);
    return {
      family, transport: anthropic ? 'anthropic' : 'openrouter',
      mode: 'automatic',
      requestFields: cacheRequestFields({ apiType, baseUrl, modelId }),
      explicitBreakpoints: false,
      reportsReads: true,
      reportsWrites: anthropic,
      readFields: anthropic
        ? ['prompt_tokens_details.cached_tokens', 'cache_read_input_tokens']
        : ['prompt_tokens_details.cached_tokens', 'prompt_cache_hit_tokens'],
      writeFields: anthropic ? ['prompt_tokens_details.cache_write_tokens'] : [],
    };
  }
  if (family === 'openai' || family === 'deepseek' || family === 'gemini') {
    return {
      family, transport: family, mode: 'server-side',
      requestFields: {},
      explicitBreakpoints: false,
      reportsReads: true, reportsWrites: family === 'openai',
      readFields: family === 'gemini'
        ? ['usageMetadata.cachedContentTokenCount', 'prompt_tokens_details.cached_tokens']
        : ['prompt_tokens_details.cached_tokens'],
      writeFields: family === 'openai' ? ['prompt_tokens_details.cache_write_tokens'] : [],
    };
  }
  return {
    family, transport: 'compatible', mode: 'unknown',
    requestFields: {}, explicitBreakpoints: false,
    reportsReads: null, reportsWrites: null, readFields: [], writeFields: [],
  };
}

module.exports = {
  cacheRequestFields, cacheCapability, openRouterAnthropic,
  applyAnthropicCaching, applyOpenRouterAnthropicCaching, anthropicCachePlan, minimumCacheableTokens,
};
