'use strict';
const { db } = require('./db');
const core = require('./conversationCompaction');
const manager = () => require('./sessionManager');
// Guard conversation meaning, not telemetry/timestamps updated during a run.
const sourceIdentity = rows => core.fingerprint(rows.map(row => ({
  id: row.id, parent: row.parent_id, role: row.role, content: row.content,
  variant: row.active_variant_index, executionSteps: row.executionSteps,
  toolCalls: row.toolCalls, attachments: attachmentIdentity(row.attachments),
})));
const sourceRows = sessionId => manager().withAttachments(manager().activePath(sessionId));
const sources = new WeakMap();
function bindSource(owner, sessionId, openId = null) {
  sources.set(owner, { sessionId, fingerprint: sourceIdentity(sourceRows(sessionId).filter(row => row.id !== openId)) });
}
function read(sessionId) {
  const row = db.prepare('SELECT state_json FROM conversation_compactions WHERE session_id=?').get(sessionId);
  return row ? JSON.parse(row.state_json) : null;
}
function write(sessionId, state) {
  db.prepare('INSERT INTO conversation_compactions(session_id,state_json) VALUES (?,?) ON CONFLICT(session_id) DO UPDATE SET state_json=excluded.state_json')
    .run(sessionId, JSON.stringify(state));
}
// Registration of a legacy managed copy on restart adds metadata without
// changing its read grant or bytes. Keep edits, omissions and versions distinct.
function attachmentIdentity(files) {
  return files?.map(file => {
    if (file.version_id && !file.version_id.startsWith('legacy_')) return file;
    return { id: file.id, path: file.file_path, mime: file.mime_type,
      omitted: file.omitted };
  });
}
function basis(rows, openId = null, original = false) {
  return rows.map(m => ({ id: m.id, parent: m.parent_id, variant: m.active_variant_index, content: m.id === openId ? null : core.fingerprint([m.content, m.executionSteps, m.active_variant_index, original ? m.attachments : attachmentIdentity(m.attachments)]) }));
}
function applicable(state, rows) {
  if (!state) return false;
  const now = basis(rows, state.openId);
  const matches = candidate => state.basis.every((entry, i) => JSON.stringify(entry) === JSON.stringify(candidate[i]));
  return matches(now) || matches(basis(rows, state.openId, true));
}
function stateFor(sessionId) {
  const rows = sourceRows(sessionId);
  let state = read(sessionId);
  if (state) return applicable(state, rows) ? state : null;
  // Migration is atomic, idempotent, and requires no inference. Preserve all
  // legacy context as input for the next consolidation. Original rows remain.
  const summary = manager().getSessionSummary(sessionId);
  let checkpoint = db.prepare("SELECT * FROM workspace_checkpoints WHERE session_id=? AND status='current' ORDER BY id DESC LIMIT 1").get(sessionId);
  if (checkpoint) {
    const ids = new Set(rows.map(row => row.id));
    let covered;
    try { covered = JSON.parse(checkpoint.archived_ids_json ?? '[]'); } catch { covered = null; }
    if (!Array.isArray(covered) || covered.some(id => !ids.has(id)) ||
        (checkpoint.active_leaf_id != null && !ids.has(checkpoint.active_leaf_id))) checkpoint = null;
  }
  const prior = [summary, checkpoint?.summary_text, checkpoint?.checkpoint_json].filter(Boolean);
  if (!prior.length) return null;
  const first = rows.findIndex(m => !m.archived && !m.is_summarized);
  const end = first < 0 ? rows.length : first;
  state = { version: 1, summary: [...new Set(prior)].join('\n\n'), basis: basis(rows.slice(0, end)), retained: [], openId: null, migrated: true };
  write(sessionId, state);
  return state;
}
function context(sessionId, exclude = [], options = {}) {
  const rows = sourceRows(sessionId);
  const candidate = stateFor(sessionId);
  const state = candidate && !candidate.basis.some(row => exclude.includes(row.id)) ? candidate : null;
  const remaining = state ? rows.slice(state.basis.length) : rows;
  const messages = require('./promptBuilder').messagesForModel(remaining.filter(m => !exclude.includes(m.id)), options);
  // Close the checkpoint once at its first subsequent user turn. Keep
  // this boundary stable as later turns append to the same transcript.
  if (state?.summary) {
    const firstUser = messages.findIndex(message => message.role === 'user');
    if (firstUser >= 0) messages.splice(firstUser, 0, {
      role: 'system', compactionHistory: true, compactionContinuation: true,
      content: '[New user turn] The checkpoint describes earlier work. Follow the next user request. Prior answers and tool results apply only to the earlier task. Use tools again when the new request requires fresh information.'
    });
  }
  // A partial live row was represented by complete wire rounds at commit.
  // Its later final prose remains available after restart without replaying tools.
  const open = state?.openId && rows.find(m => m.id === state.openId);
  const prefixMatches = !open || !state.openContentDigest || core.fingerprint(open.content.slice(0, state.openContentLength ?? 0)) === state.openContentDigest;
  const suffix = open && !exclude.includes(open.id) ? (prefixMatches ? open.content.slice(state.openContentLength ?? 0) : open.content) : '';
  const allSteps = open && !exclude.includes(open.id) ? require('./executionSteps').readExecutionSteps(open) : [];
  const changed = new Map(allSteps.filter(step => state.openStepDigests?.[step.id] &&
    state.openStepDigests[step.id] !== core.fingerprint([step.status, step.result, step.error]))
    .map(step => [step.id, step]));
  const stepContent = step => typeof step.result === 'string' ? step.result : JSON.stringify(step.result ?? { error: step.error ?? step.status });
  const retained = (state?.retained ?? []).map(message => message.role === 'tool' && changed.has(message.tool_call_id)
    ? { ...message, content: stepContent(changed.get(message.tool_call_id)) } : message);
  const updates = [...changed.values()].filter(step => !retained.some(message => message.tool_call_id === step.id))
    .map(step => ({ role: 'user', content: `[Updated stored observation for completed tool ${step.id}; do not replay the operation]\n${stepContent(step)}` }));
  // A detached summary closes the archived exchange immediately before
  // the pending input. Replaying it at the front changes the template.
  if (Number.isInteger(state?.summaryIndex)) retained.splice(state.summaryIndex, 0,
    { role: 'assistant', compactionSummary: true, content: core.MARKER + '\n' + state.summary });
  const settled = open && !exclude.includes(open.id) ? allSteps
    .filter(step => step.type === 'tool_call' && !(state.openStepIds ?? []).includes(step.id) && ['complete', 'error', 'cancelled'].includes(step.status))
    .flatMap(step => [{ role: 'assistant', content: null, tool_calls: [{ id: step.id, type: 'function',
      function: { name: step.toolName, arguments: JSON.stringify(step.args ?? {}) } }] },
    { role: 'tool', tool_call_id: step.id, content: typeof step.result === 'string' ? step.result : JSON.stringify(step.result ?? { error: step.error ?? step.status }) }]) : [];
  let resumed = [...settled, ...(suffix ? [{ role: 'assistant', content: suffix }] : [])];
  // Use the normal round reconstruction for steps added after the checkpoint.
  // Text offsets are relative to the original assistant row.
  if (prefixMatches && open && (suffix || settled.length) && Number.isInteger(state.openStepCount)) {
    const offset = state.openContentLength ?? 0;
    const steps = allSteps.slice(state.openStepCount).filter(step =>
      step.type !== 'tool_call' || ['complete', 'error', 'cancelled'].includes(step.status))
      .map(step => step.type === 'text' ? { ...step, startOffset: step.startOffset - offset, endOffset: step.endOffset - offset } : step);
    resumed = require('./toolHistory').assistantHistory({ ...open, content: suffix, executionSteps: steps },
      { local: options.localHistory && open.model_id === options.modelId });
  }
  return { summary: Number.isInteger(state?.summaryIndex) ? null : state?.summary ?? null,
    messages: [...retained, ...updates, ...resumed, ...messages] };
}
// Share cooldowns across short-lived runs without retaining transcripts.
const retries = new Map();
function retryState(sessionId, modelId) {
  const key = JSON.stringify([sessionId, modelId]);
  const state = retries.get(key) ?? {};
  retries.delete(key);
  retries.set(key, state);
  if (retries.size > 128) retries.delete(retries.keys().next().value);
  return state;
}

// Rebuild from this branch's durable user rows, never from generated text.
// Keep untrusted content in the user role. The current plan stays pinned.
function protectTask(rows, capacity, pending, verbatim = new Set()) {
  const users = rows.filter(row => row.role === 'user');
  if (!users.length) return [];
  const chars = Math.min(16000, Math.floor(capacity * .7));
  const files = [];
  let remaining = Math.floor(chars * .35);
  for (const row of [...users].reverse()) {
    for (const file of row.attachments ?? []) {
      if (file.omitted || remaining < 64) continue;
      const ref = require('./attachmentReader').describe(file, row.id);
      if (!ref.attachment_id) continue;
      const entry = JSON.stringify({ attachment_id: ref.attachment_id, name: ref.name?.slice(0,120) });
      if (entry.length <= remaining) { files.push(entry); remaining -= entry.length; }
    }
  }
  remaining += Math.floor(chars * .65);
  const excerpts = new Map();
  for (const row of new Set([users.at(-1), users[0], ...[...users].reverse()])) {
    if (remaining < 64) break;
    const text = row.content?.trim();
    if (!text) continue;
    const size = Math.min(remaining, Math.floor(chars * .32));
    // For large pasted tables/logs keep the surrounding request lines,
    // not arbitrary partial records that look like a tool answer.
    const half = Math.floor(size / 2);
    const first = text.indexOf('\n'), last = text.lastIndexOf('\n');
    const framed = first >= 64 && first <= half && last > first && text.length - last >= 32 &&
      text.length - last <= half && text.length > size * 8;
    const excerpt = text.length <= size ? text : framed
      ? text.slice(0, first) + '\n[… original text available by reference …]\n' + text.slice(last + 1)
      : text.slice(0, half) + ' […] ' + text.slice(-half);
    const note = text.length <= size ? excerpt : {
      excerpt, original_request_attachment_id: require('./attachmentReader').messageReference(row)
    };
    excerpts.set(row, note);
    remaining -= JSON.stringify(note).length;
  }
  // Keep the active request last, separate from the historical brief. This
  // prevents a summary of an older task from becoming the current objective.
  const latest = users.at(-1);
  const isCurrentRequest = pending?.role === 'user' &&
    (pending.attachmentQuestion ?? pending.content) === latest.content;
  const unanswered = isCurrentRequest && !rows.slice(rows.indexOf(latest) + 1).some(row =>
    row.content || row.toolCalls?.length || require('./executionSteps').readExecutionSteps(row).some(step => step.type === 'tool_call'));
  const active = unanswered ? excerpts.get(latest) : null;
  const notes = users.filter(row => excerpts.has(row) && !verbatim.has(row.content) && !(active && row === latest)).map(row => excerpts.get(row));
  if (!notes.length && !files.length && !active) return [];
  return [{role: 'user', compactionTask: true, content: [
    '[Historical user requests in order. Apply later corrections. Continue only unfinished work in the current task and plan.]',
    JSON.stringify(notes),
    ...(active?.original_request_attachment_id || notes.some(note => typeof note === 'object') ? [
      'For omitted request text use read_project_file with attachment_id set to original_request_attachment_id. Follow next_start_line to page through the original.'
    ] : []),
    ...(files.length ? ['Available via read_project_file with attachment_id:', ...files] : [])
  ].join('\n')}, ...(active ? [{ role: 'user', compactionTask: true, activeRequest: true,
    originalReference: active.original_request_attachment_id,
    content: '[Current user request. This supersedes earlier tasks and the summary.]\n' +
      (typeof active === 'string' ? active : 'Original request attachment_id: ' + active.original_request_attachment_id + '\n' + active.excerpt) }] : [])];
}
async function performBoundary(options) {
  const { sessionId, modelId, owner, payload, signal, measure, generate, isCurrent = () => true, messageId } = options;
  signal?.throwIfAborted();
  if (!require('./profileSettings').getSessionSettings(sessionId, modelId).effective.compactionEnabled)
    return { compressed: false, reason: 'disabled' };
  const rows = sourceRows(sessionId);
  if (!sources.has(owner)) bindSource(owner, sessionId, messageId);
  const source = sources.get(owner);
  const branchCurrent = () => source.sessionId === sessionId && source.fingerprint === sourceIdentity(sourceRows(sessionId).filter(row => row.id !== messageId));
  if (!branchCurrent()) throw Object.assign(new Error('Conversation branch changed during this run'), { code: 'source-changed' });
  const identity = sourceIdentity(rows), prior = stateFor(sessionId);
  const current = () => isCurrent() && branchCurrent() && identity === sourceIdentity(sourceRows(sessionId));
  const modelPayload = { ...payload, messages: options.conversationMessages ?? payload.messages };
  const prepare = options.preparePayload ?? (request => request);
  const measured = async request => {
    const actual = prepare(request);
    const result = await measure(actual);
    return require('./contextBudget').withEffectiveLimit(result, actual, options.contextWindowLimit);
  };
  const generateSummary = async (request, controls) => {
    const id = require('node:crypto').randomUUID();
    const wire = prepare(request);
    const input = require('./contextBudget').approximateTokens(wire);
    db.prepare('INSERT INTO compaction_generations(id,session_id,status,estimated_input_tokens,reserved_output_tokens) VALUES (?,?,?,?,?)')
      .run(id, sessionId, 'dispatched', input, request.max_tokens);
    let reply;
    try {
      reply = await generate(wire, controls);
      db.prepare('UPDATE compaction_generations SET status=?,usage_json=? WHERE id=?').run('returned', JSON.stringify(reply?.usage ?? null), id);
      const usage = reply?.usage;
      if (Number.isSafeInteger(usage?.prompt_tokens) && Number.isSafeInteger(usage?.completion_tokens)) {
        require('./tokenUsage').logTokenUsage({ turnId: `compaction:${id}`, chatId: sessionId,
          projectId: db.prepare('SELECT project_id FROM sessions WHERE id=?').get(sessionId)?.project_id ?? null,
          promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens,
          modelId, provider: options.providerId ?? 'local', usageCoverage: 'measured' });
      }
      return reply;
    } catch (failure) {
      db.prepare('UPDATE compaction_generations SET status=? WHERE id=?').run(signal?.aborted ? 'cancelled' : 'failed', id);
      throw failure;
    }
  };
  let activity;
  const priorMessage = prior && modelPayload.messages.find(message =>
    (message.role === 'system' || message.compactionSummary === true) && message.content === `${core.MARKER}\n${prior.summary}`);
  const priorInRequest = Boolean(priorMessage);
  const result = await core.compact({ owner, retryState: retryState(sessionId, modelId), protection: (capacity, pending, verbatim) => protectTask(rows, capacity, pending, verbatim), payload: modelPayload, oldSummary: priorInRequest ? prior.summary : '', signal, measure: measured, generate: generateSummary,
    force: options.force, compareSummaryPrefix: options.compareSummaryPrefix, modelOutputLimit: options.modelOutputLimit, summaryRequestFields: options.summaryRequestFields, isCurrent: current,
    onStatus: (status, details) => {
      activity ??= require('./workspaceCompactionActivity').create({ sessionId, runId: owner?.runId, messageId,
        anchorStepId: messageId ? require('./executionSteps').readExecutionSteps(rows.find(row => row.id === messageId) ?? {}).at(-1)?.id : null,
        broadcast: options.onActivity });
      activity.update(status, { code: details.reason, beforeTokens: details.before?.tokens, afterTokens: details.after?.tokens,
        durationMs: details.durationMs, phase: details.phase, retryReason: details.retryReason, requestCount: details.requestCount, summaryDraft: details.summaryDraft, generationStage: details.generationStage, measurementMethod: details.before?.method, afterMeasurementMethod: details.after?.method, generationStages: details.generations, conversationTokens: details.conversationTokens, compactionUsage: details.compactionUsage, compactionSummary: details.compactionSummary });
      if (status === 'failed' || status === 'deferred')
        console.warn('[compaction]', JSON.stringify({ sessionId, status, code: details.reason, beforeTokens: details.before?.tokens }));
      options.onStatus?.(status, details);
    },
    save: async candidate => {
      signal?.throwIfAborted();
      if (!current()) throw Object.assign(new Error('Conversation changed during compaction'), { code: 'source-changed' });
      try {
        db.transaction(() => {
          signal?.throwIfAborted();
          if (!current()) throw Object.assign(new Error('Conversation changed during compaction'), { code: 'source-changed' });
          const open = rows.find(m => m.id === messageId && m.status === 'in_progress');
          const summaryAt = candidate.payload.messages.findIndex(m => m.role === 'assistant' && m.compactionSummary);
          const summaryIndex = summaryAt < 0 ? null : candidate.payload.messages.slice(0, summaryAt)
            .filter(m => candidate.tail.includes(m)).length;
          write(sessionId, { summaryIndex, openStepCount: open ? require('./executionSteps').readExecutionSteps(open).length : 0,
            version: (prior?.version ?? 0) + 1, summary: candidate.summary, status: 'completed',
            basis: basis(rows, open?.id), retained: candidate.tail, openId: open?.id ?? null,
            openStepDigests: Object.fromEntries((open ? require('./executionSteps').readExecutionSteps(open) : []).filter(step => step.type === 'tool_call')
              .map(step => [step.id, core.fingerprint([step.status, step.result, step.error])])),
            openContentDigest: open ? core.fingerprint(open.content) : null,
            openContentLength: open?.content.length ?? 0, openStepIds: open ? require('./executionSteps').readExecutionSteps(open).map(step => step.id) : [], before: candidate.before, after: candidate.after, conversationTokens: candidate.conversationTokens, compactionUsage: candidate.compactionUsage });
        }).immediate();
      } catch (cause) { throw Object.assign(new Error('Could not save compaction; original history preserved', { cause }), { code: 'persistence-failed' }); }
    } });
  if (result.compressed) {
    require('./promptMeasurement').invalidateMeasuredContext(sessionId);
    result.history = result.payload.messages;
    if (options.preparePayload) result.payload = options.preparePayload(result.payload);
  }
  return result;
}
const pending = new Map();
function compactAtBoundary(options) {
  if (pending.has(options.sessionId)) return Promise.reject(Object.assign(new Error('Compaction is already running'), { code: 'compaction-busy' }));
  const promise = performBoundary({ ...options, signal: options.signal ?? options.owner?.signal })
    .finally(() => pending.delete(options.sessionId));
  pending.set(options.sessionId, { promise, owner: options.owner });
  return promise;
}
async function cancelSessionCompression(sessionId) {
  const running = pending.get(sessionId);
  running?.owner?.abort?.();
  if (running) await running.promise.catch(() => {});
}
async function shutdownCompression() { await Promise.all([...pending.keys()].map(cancelSessionCompression)); }
module.exports = { read, stateFor, context, bindSource, compactAtBoundary, applicable, cancelSessionCompression, shutdownCompression };
