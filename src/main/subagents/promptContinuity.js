'use strict';

const { createPromptMonitor } = require('../promptContinuity');
const { mergeSystemMessages, markDynamicTail } = require('../../lib/systemMessages.cjs');

// The child transcript already retains exact tool rounds. Do not rebuild it
// from raw evidence or reinsert current instructions ahead of those rounds.
function appendUpdate(messages, flag, content) {
  if (messages.findLast(m => m[flag])?.content === content) return;
  messages.push({ role: 'system', [flag]: true, content });
}

// Convert late instructions before either provider can hoist them into the
// system prompt. Internal policy markers stay on the durable transcript only.
function projectPrompt(payload, allowTools) {
  const messages = payload.messages.map(({ crewWorkspacePolicy, crewMemberPolicy, crewRolePolicy,
    crewBaseRefresh, workspacePlanState, planRevision, executionOnly, executionResumed, compactionContinuation,
    compactionHistory, compactionExcerpt, ...message }) => markDynamicTail(message,
      Boolean(crewWorkspacePolicy || crewMemberPolicy || crewRolePolicy || workspacePlanState || executionOnly || executionResumed)));
  const enabled = allowTools && payload.tools?.length;
  return { ...payload, messages: mergeSystemMessages(messages), tools: enabled ? payload.tools : [],
    tool_choice: enabled ? payload.tool_choice ?? 'auto' : 'none' };
}

const monitors = new WeakMap();
async function observe(session, engine, prompt, result, measurement) {
  const { phaseStats } = await import('../../lib/completionStats.mjs');
  // Failed summaries leave the live transcript intact. Only a committed
  // compaction or assignment handoff changes its version.
  const source = require('../crewCollaboration').memberIdentity(session) ? 'crew' : 'subagent';
  const key = JSON.stringify([source, engine.provider, engine.chatTarget?.provider, engine.modelId,
    engine.chatTarget?.model, session.compactionState?.version ?? 0]);
  let entry = monitors.get(session);
  if (entry?.key !== key) {
    entry = { key, monitor: createPromptMonitor({}, source) };
    monitors.set(session, entry);
  }
  const stats = phaseStats({ usage: result?.usage ?? result?.usageMetadata, timings: result?.timings });
  return entry.monitor.observe(prompt, stats, entry.monitor.rendered(measurement));
}

module.exports = { appendUpdate, projectPrompt, observe };
