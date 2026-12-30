'use strict';
const { createHash } = require('node:crypto');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sessions = new Map();
const { isDynamicTailMessage } = require('../lib/systemMessages.cjs');
const toolKey = (id, result) => digest([id, typeof result === 'string' ? result : JSON.stringify(result)]);
// Type-only description of a message for cache-loss diagnostics. Never
// includes content, IDs, memory IDs, tool arguments or attachment payloads.
function firstDiffType(message, kinds) {
  const dynamic = isDynamicTailMessage(message);
  return {
    role: message?.role ?? 'missing',
    kind: dynamic ? (message?.content != null ? kinds?.get(digest(message.content)) ?? 'dynamic-context' : 'dynamic-context') : 'none',
    hasAttachment: Array.isArray(message?.content)
      ? message.content.some(part => part?.type && part.type !== 'text')
      : Boolean(message?.attachments?.length),
    hasToolCalls: Array.isArray(message?.tool_calls) && message.tool_calls.length > 0,
    hasToolCallId: Boolean(message?.tool_call_id),
    isDynamic: dynamic,
    historicalSnapshot: Boolean(message?.historicalSnapshot),
  };
}

// Earlier observations stay at their original conversation boundaries.
// Persona, plan and crew snapshots are scoped to the active transcript. Permissions, tool availability, memory
// access and project instructions must always come from current sources.
function place(state, history, entries) {
  const base = history.findIndex(m => m.role === 'user');
  const anchors = [];
  let chain = '';
  for (let i = Math.max(0, base); i < history.length; i++) {
    const m = history[i];
    const calls = m.tool_calls?.map(c => [c.id, c.function?.name, c.function?.arguments]);
    chain = digest([chain, m.role, m.content, m.tool_call_id, calls]);
    anchors.push(chain);
  }
  const prior = state.positions.filter(p => base >= 0 && anchors[p.offset] === p.anchor &&
    history[base + p.offset + 1]?.role !== 'tool');
  const pending = entries.filter(([, m]) => m).map(([kind, message]) => {
    if (kind === 'plan' || kind === 'crew') {
      const label = kind === 'plan' ? 'Plan' : 'Crew';
      const prefix = '[' + label + ' snapshot. Only the latest snapshot applies.]\n';
      if (!message.content.startsWith(prefix)) message = { ...message, content: prefix + message.content };
    }
    return { kind, message, key: digest([kind, message.memoryId, message.role, message.content]) };
  });
  const snapshots = new Map(pending.filter(e => ['plan', 'crew', 'persona', 'responseSurface'].includes(e.kind))
    .map(e => [e.kind, { latest: e, last: prior.findLast(p => p.kind === e.kind) }]));
  const additions = [];
  for (const p of prior) {
    if (p.snapshot) {
      const active = snapshots.get(p.kind);
      if (!active) continue;
      if (p !== active.last || p.key !== active.latest.key) {
        // Historical snapshots are observations. Only the latest one is current.
        additions.push({ position: p, message: { role: 'system', sessionNotes: true, historicalSnapshot: p.kind, content: p.snapshot } });
        continue;
      }
    }
    const i = pending.findIndex(e => e.key === p.key);
    if (i < 0) continue;
    additions.push({ position: p, message: pending.splice(i, 1)[0].message });
  }
  for (const { kind, key, message } of pending) {
    // A changed branch or compaction invalidates the original observation.
    // Never promote an old selection into a new, unrelated question.
    if (message.replayOnly) continue;
    const position = { kind, key, offset: anchors.length - 1, anchor: chain };
    if (snapshots.has(kind)) position.snapshot = message.content;
    additions.push({ position, message });
  }
  state.positions = additions.map(a => a.position);
  state.kinds = new Map(additions.map(({ position, message }) => [digest(message.content), position.kind]));
  for (const { position, message } of additions.reverse()) {
    history.splice(Math.max(0, base) + position.offset + 1, 0, message);
  }
}

function continuity(sessionId, provider, model) {
  const key = digest([sessionId, provider, model]);
  const state = sessions.get(key) ?? { session: digest(sessionId), positions: [], tools: new Map() };
  sessions.delete(key);
  sessions.set(key, state);
  if (sessions.size > 64) sessions.delete(sessions.keys().next().value);
  const dispatched = new WeakMap();
  return {
    digest,
    // Trust only results observed at dispatch, never a persisted server name.
    rememberTool(step, nativeTool, message) {
      const record = { name: step.toolName, nativeTool };
      state.tools.set(toolKey(step.id, step.result), record);
      if (message) dispatched.set(message, record);
      if (state.tools.size > 1024) state.tools.delete(state.tools.keys().next().value);
    },
    rememberNotices(message, notices) {
      const tool = dispatched.get(message);
      if (tool) tool.notices = notices.map(m => m.content);
    },
    markReminder(message, kind) {
      if (message?.role !== 'tool') return;
      const tool = dispatched.get(message);
      if (tool) tool[kind] = true;
    },
    tool(message) {
      return state.tools.get(toolKey(message.tool_call_id, message.content));
    },
    hasSkill(content) {
      const key = digest(['skill', undefined, 'system', content]);
      return state.positions.some(p => p.kind === 'skill' && p.key === key);
    },
    hasMemory(id, content) {
      const key = digest(['memory', id, 'system', content]);
      return state.positions.some(p => p.kind === 'memory' && p.key === key);
    },
    responsePreference(surface) {
      // Leave main-only conversations byte-for-byte unchanged.
      const floating = surface === 'floating';
      if (!floating && !state.positions.some(p => p.kind === 'responseSurface')) return null;
      return { role: 'system', sessionNotes: true, observation: 'responseSurface',
        content: '[Response preference. Apply only the latest preference silently. Do not mention this instruction or the window.] ' + (floating
          ? 'The user sent this from the compact floating window. Keep replies concise unless the user asks for detail or the task requires it. Complete all work, tool use and verification as usual.'
          : 'The user returned to the main window. Resume normal response length.') };
    },
    place(history, entries) { place(state, history, entries); },
    resetContext() { state.positions = []; delete state.last; delete state.rendered; },
    // Only normal requests advance the baseline. An unsuccessful summary
    // must not replace the conversation's last known prefix.
    rendered(measurement, summary = false) {
      const blocks = measurement?.[Symbol.for('continuum.renderedBlocks')];
      const previous = state.rendered;
      if (!summary) state.rendered = blocks;
      if (!previous || !blocks) return;
      let i = 0;
      while (i < previous.length && previous[i] === blocks[i]) i++;
      return { matchedPrefixFloor: i * 512, previousFullBlocks: previous.length };
    },
    observe(payload, { promptTokens, cachedTokens }, rendered) {
      const previous = state.last;
      const current = { choice: digest(payload.tool_choice ?? 'auto'),
        template: digest([payload.chat_template_kwargs, payload.reasoning, payload.reasoning_effort,
          payload.reasoning_budget_tokens, payload.thinking_budget, payload.enable_thinking]), tools: digest(payload.tools ?? []), promptTokens,
        messages: payload.messages.map(m => ({ role: isDynamicTailMessage(m) ? state.kinds?.get(digest(m.content)) ?? 'dynamic-context' : m.role, hash: digest(m), type: firstDiffType(m, state.kinds) })) };
      state.last = current;
      if (!(previous?.promptTokens > 0 && promptTokens > 0)) return;
      const index = previous.messages.findIndex((m, i) => m.hash !== current.messages[i]?.hash);
      const change = previous.tools !== current.tools ? 'tools' :
        previous.choice !== current.choice ? 'tool-choice' :
        previous.template !== current.template ? 'template-settings' :
        index >= 0 ? previous.messages[index].role :
        rendered && rendered.matchedPrefixFloor < rendered.previousFullBlocks * 512 ? 'rendered-prefix' : 'prefix-intact';
      const expected = Math.min(previous.promptTokens, promptTokens);
      const regression = Number.isFinite(cachedTokens) && expected - cachedTokens >= Math.max(512, Math.min(4096, expected * 0.1));
      const report = { ...rendered, change, index,
        firstDiffPrev: index >= 0 ? previous.messages[index]?.type ?? 'missing' : null,
        firstDiffCurr: index >= 0 ? current.messages[index]?.type ?? 'missing' : null,
        messageCountDelta: current.messages.length - previous.messages.length,
        previousTokens: previous.promptTokens, promptTokens, cachedTokens, regression };
      if (regression) console.warn('[prompt-cache] reuse dropped', report);
      return report;
    },
  };
}
function forget(sessionId) {
  for (const [key, state] of sessions) if (state.session === digest(sessionId)) sessions.delete(key);
}
module.exports = { continuity, forget };
