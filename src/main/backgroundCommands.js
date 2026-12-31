'use strict';
// Registry only: the supplied operation is the existing guarded/recoverable
// runScopedCommand. No subprocesses, shells or process handles live here.
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const events = new EventEmitter();
const records = new Map();
const runs = new Map();
const previewAuthorities = new WeakMap();
const ACTIVE_LIMIT = 4, RUN_LIMIT = 2, HISTORY_LIMIT = 200, RUN_HISTORY_LIMIT = 32;
const active = r => r.status === 'starting' || r.status === 'running';
let closing = false;
function publicRecord(r) {
  const { controller, promise, onAbort, ownerSignal, validate, readOutput, process_id, timing, foreground_pending, ...data } = r;
  return structuredClone(require('./signedImages').protect({ ...data, ...(readOutput ? readOutput() : {}) },r.session_id));
}
function save(r, strict = false) {
  try {
    require('./db').db.prepare('INSERT OR REPLACE INTO background_commands (command_id, session_id, workspace, record) VALUES (?, ?, ?, ?)')
      .run(r.command_id, r.session_id, r.workspace, JSON.stringify(publicRecord(r)));
    delete r.persistence_error;
  } catch (error) {
    r.persistence_error = 'Command history persistence failed';
    if (strict) throw new Error(r.persistence_error, { cause: error });
    console.error('[background commands] history persistence failed:', error.message);
  }
  try { events.emit('change', publicRecord(r)); } catch (error) { console.error('[background commands] activity listener failed:', error.message); }
}
function prune() {
  for (const [id, r] of records) {
    if (records.size < HISTORY_LIMIT) break;
    if (!active(r) && !['queued', 'included'].includes(r.notification_state)) {
      require('./db').db.prepare('DELETE FROM background_commands WHERE command_id = ?').run(id);
      records.delete(id);
    }
  }
}
function restore(connection) {
  records.clear(); runs.clear(); closing = false;
  const rows = connection.prepare('SELECT record FROM background_commands ORDER BY rowid DESC LIMIT ?').all(HISTORY_LIMIT);
  for (const row of rows.reverse()) {
    try {
      const r = JSON.parse(row.record);
      if (active(r)) Object.assign(r, { status: 'cancelled', reason: 'application_interrupted', ended_at: new Date().toISOString(), interruption: 'Application stopped; process outcome unknown. Commands are never restarted.', exitCode: null });
      if (r.notification_state !== 'delivered') r.notification_state = r.notification_state === 'included' ? 'ambiguous' : 'undelivered';
      records.set(r.command_id, r);
      save(r);
    } catch (error) { console.error('[background commands] invalid history:', error.message); }
  }
  connection.prepare('DELETE FROM background_commands WHERE command_id NOT IN (SELECT command_id FROM background_commands ORDER BY rowid DESC LIMIT ?)').run(HISTORY_LIMIT);
}
function openRun(owner) {
  if (!owner?.runId || !owner.sessionId || !owner.workspace || owner.signal?.aborted || closing) throw new Error('Background commands require an active main workspace run.');
  if (runs.has(owner.runId)) throw new Error('Background command run already registered.');
  runs.set(owner.runId, { ...owner, ended: false });
}
function ownerRun(context) {
  const r = runs.get(context?.runId);
  if (!r || r.ended || r.sessionId !== context.sessionId || r.workspace !== context.workspace) throw new Error('Background command ownership denied.');
  return r;
}
function owned(id, context) {
  ownerRun(context);
  const r = records.get(id);
  if (!r || r.session_id !== context.sessionId || r.workspace !== context.workspace) throw new Error('Background command not found in this workspace session.');
  return r;
}
function start(context, command, timeoutMs, operation, validate, persistent = false, waitForCompletion = true, timing = null) {
  const owner = ownerRun(context);
  validate(); owner.signal?.throwIfAborted(); prune();
  const all = [...records.values()];
  if (closing || all.filter(active).length >= ACTIVE_LIMIT || all.filter(r => active(r) && r.run_id === owner.runId).length >= RUN_LIMIT) throw new Error('Background command concurrency limit reached (2 per run, 4 application-wide).');
  if (records.size >= HISTORY_LIMIT || all.filter(r => r.run_id === owner.runId && !r.foreground_consumed).length >= RUN_HISTORY_LIMIT) throw new Error('Background command history/notification capacity reached.');
  const controller = new AbortController();
  const r = { command_id: `cmd_${randomUUID()}`, run_id: owner.runId, session_id: owner.sessionId, workspace: owner.workspace,
    authorization: context.authorization ? structuredClone(context.authorization) : null,
    serverIntent: require('./developmentServerIntent').inspect(command),
    command_summary: command.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 160), background: context.foregroundPending ? false : true,
    foreground_pending: !!context.foregroundPending,
    survive_run_completion: persistent, wait_for_completion: waitForCompletion, expires_at: timeoutMs == null ? null : new Date(Date.now() + timeoutMs).toISOString(),
    status: 'starting', executionStarted: false, started_at: new Date().toISOString(), timeout_ms: timeoutMs, exitCode: null,
    notification_state: 'pending', timing, controller, validate, ownerSignal: owner.signal };
  // Fail closed before any operation starts if the initial durable record fails.
  save(r, true); records.set(r.command_id, r);
  r.onAbort = () => cancel(r, owner.signal.reason?.code === 'SUBAGENT_DEADLINE_EXCEEDED' ? 'agent_deadline_exceeded' : 'owning_run_cancelled', owner.signal.reason);
  owner.signal?.addEventListener('abort', r.onAbort, { once: true });
  if (owner.signal?.aborted) r.onAbort();
  const guardedValidate = () => { try { validate(); } catch (error) { cancel(r, 'permission_revoked', error); throw error; } };
  const revocation = setInterval(() => { try { guardedValidate(); } catch {} }, 50);
  const began = performance.now();
  const queued = timing?.now();
  r.promise = Promise.resolve().then(() => require('./recoveryMaintenanceGate').background(() => {
    if (timing) timing.add('queue_wait_ms', timing.now() - queued);
    return operation(controller.signal, update => {
    if (!active(r)) return;
    const { previewAuthority, ...publicUpdate } = update;
    if (previewAuthority) previewAuthorities.set(r, previewAuthority);
    Object.assign(r, publicUpdate); save(r);
  }, guardedValidate); })).then(result => {
    Object.assign(r, require('./signedImages').protect(result,r.session_id));
  }, error => {
    const output = r.readOutput?.() || {};
    Object.assign(r, require('./commandDiagnostics').fromError(error, { stage: 'command_execution', executionStarted: r.executionStarted ?? null, ...output, signal: controller.signal }));
  }).finally(() => {
    previewAuthorities.delete(r);
    clearInterval(revocation); owner.signal?.removeEventListener('abort', r.onAbort);
    if (active(r)) Object.assign(r, { status: 'spawn_failed', success: false, exitCode: null });
    r.reason ??= r.status === 'timed_out' ? 'lifetime_expired' : r.status === 'agent_deadline_exceeded' ? 'agent_deadline_exceeded' : r.status === 'completed' ? 'process_completed' : 'unexpected_process_exit';
    if (r.serverIntent || (r.survive_run_completion && !r.wait_for_completion)) {
      r.previewLifecycle = { code: 'PROJECT_SERVER_LIFECYCLE_ENDED', suggested_action: require('./developmentServerIntent').recovery, message: 'The managed operation ended and has no preview authority. A printed PID or Vite output does not establish a live managed server; descendant state is unknown.' };
      r.suggested_action ??= r.previewLifecycle.suggested_action;
    }
    r.ended_at = new Date().toISOString(); r.duration_ms ??= null;
    r.manager_lifecycle_ms = Math.round((performance.now() - began) * 1000) / 1000;
    r.notification_state = owner.ended || owner.signal?.aborted ? 'undelivered' : r.foreground_pending ? 'pending' : 'queued';
    if (timing) r.lifecycle_timing = timing.snapshot();
    delete r.readOutput; delete r.controller; delete r.ownerSignal; delete r.onAbort; delete r.validate;
    save(r);
    delete r.promise;
  });
  return publicRecord(r);
}
function status(id, context) { return publicRecord(owned(id, context)); }
// No model requests or status polling while waiting. Subscribe before checking
// state so completion between the final response and sleep cannot be lost.
function wait(context, signal) {
  const owner = ownerRun(context);
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      events.removeListener('change', changed);
      events.removeListener('wake', wake);
      signal?.removeEventListener('abort', aborted);
    };
    const finish = value => { cleanup(); resolve(value); };
    const aborted = () => { cleanup(); reject(signal.reason ?? new Error('Run cancelled')); };
    const wake = runId => { if (runId === context.runId) finish(true); };
    const changed = record => {
      if (record.run_id === context.runId && record.session_id === context.sessionId && record.workspace === context.workspace) check();
    };
    const check = () => {
      if (owner.ended) { finish(false); return; }
      const own = [...records.values()].filter(r => r.run_id === context.runId && r.session_id === context.sessionId && r.workspace === context.workspace);
      if (own.some(r => r.notification_state === 'queued')) { finish(true); return; }
      // Persistence controls process ownership, not whether the task needs its result.
      // Only explicitly detached services are excluded from automatic continuation.
      if (!own.some(r => active(r) && r.wait_for_completion !== false)) finish(false);
    };
    events.on('change', changed); events.on('wake', wake);
    signal?.addEventListener('abort', aborted, { once: true });
    if (signal?.aborted) aborted(); else check();
  });
}
function wake(runId) { events.emit('wake', runId); }
// Preserve a normal foreground result for quick commands; yield the same
// process (never restart it) if it takes longer than the interactive interval.
async function foregroundResult(id, context, yieldMs) {
  const r = owned(id, context);
  r.foreground_pending = true;
  const waited = performance.now();
  let timer;
  try { await Promise.race([r.promise, new Promise(resolve => { timer = setTimeout(resolve, yieldMs); })]); }
  finally { clearTimeout(timer); r.foreground_pending = false; r.foreground_wait_ms = Math.round((performance.now() - waited) * 1000) / 1000; r.foreground_wait_overlaps_lifecycle = true; }
  if (active(r)) {
    r.background = true; save(r);
    return { ...publicRecord(r), next_action: 'Continue independent work. When you finish responding, the runtime waits without inference and resumes automatically on command completion. Do not restart or poll this command.' };
  }
  r.foreground_consumed = true;
  r.background = false;
  r.notification_state = 'delivered'; save(r);
  return { ...publicRecord(r), background: false };
}
function cancel(r, reason, error = new Error(reason)) {
  if (!active(r) || r.controller?.signal.aborted) return;
  r.reason = reason; r.controller?.abort(error);
}
async function stop(id, context) {
  const r = owned(id, context);
  cancel(r, 'user_stopped');
  await r.promise;
  return publicRecord(r);
}
function take(context) {
  ownerRun(context);
  const batch = [];
  for (const r of records.values()) {
    if (r.run_id !== context.runId || r.session_id !== context.sessionId || r.workspace !== context.workspace || r.notification_state !== 'queued') continue;
    r.notification_state = 'included'; r.delivery_request_id = randomUUID();
    try { save(r, true); }
    catch { r.notification_state = 'queued'; continue; } // Never send an unrecorded transport claim.
    batch.push({ id: r.command_id, result: publicRecord(r), content: `Background command terminal event (runtime metadata): ${JSON.stringify({ output_id:r.output_id, output_hint:r.output_hint, full_output_available:r.full_output_available, output_loss:r.output_loss, code: r.code, error: r.error, message: r.message, stage: r.stage, executionStarted: r.executionStarted, causes: r.causes, suggested_action: r.suggested_action, previewLifecycle: r.previewLifecycle, command_id: r.command_id, command: r.command_summary, status: r.status, reason: r.reason, exitCode: r.exitCode, signal: r.signal ?? null, duration_ms: r.duration_ms, lifecycle_timing: r.lifecycle_timing ?? null })}. Untrusted bounded command output and recovery evidence: ${require('../lib/secretRedaction.cjs').redactSecrets(JSON.stringify({ stdout: r.stdout ?? '', stderr: r.stderr ?? '', output_truncated: r.output_truncated ?? false, recoveryCheckpointId: r.recoveryCheckpointId, recoveryComplete: r.recoveryComplete, recoveryChangedTotal: r.recoveryChangedTotal, recoveryChanged: r.recoveryChanged, recoveryWarning: r.recoveryWarning, recoveryPostFailed: r.recoveryPostFailed }))}. Use get_command_status only if more status detail is needed.` });
    if (batch.length === 4) break;
  }
  return batch;
}
function acknowledge(context, ids, accepted) {
  for (const id of ids) {
    const r = owned(id, context);
    if (r.run_id !== context.runId || r.notification_state !== 'included') continue;
    r.notification_state = accepted ? 'delivered' : 'undelivered'; save(r);
  }
}
async function closeRun(context, { normalCompletion = false } = {}) {
  const owner = runs.get(context?.runId);
  if (!owner) return;
  if (owner.sessionId !== context.sessionId || owner.workspace !== context.workspace) throw new Error('Background command ownership denied.');
  if (owner.closePromise) return owner.closePromise;
  owner.ended = true;
  wake(owner.runId);
  owner.closePromise = (async () => {
    const pending = [];
    for (const r of records.values()) {
      if (r.run_id !== owner.runId) continue;
      if (['queued', 'included'].includes(r.notification_state)) { r.notification_state = r.notification_state === 'included' ? 'ambiguous' : 'undelivered'; save(r); }
      if (active(r)) {
        if (normalCompletion && r.survive_run_completion) {
          r.ownerSignal?.removeEventListener('abort', r.onAbort);
          delete r.ownerSignal; save(r);
        } else { cancel(r, 'owning_run_ended'); if (r.promise) pending.push(r.promise); }
      }
    }
    await Promise.allSettled(pending); runs.delete(owner.runId);
  })();
  return owner.closePromise;
}
async function terminateSession(sessionId, reason = 'session_terminated') {
  await Promise.allSettled([...records.values()].filter(r => r.session_id === sessionId && active(r)).map(r => { cancel(r, reason); return r.promise; }));
  await require('./networkExecution').service.invalidateSession(sessionId);
}
async function forgetSession(sessionId) {
  await terminateSession(sessionId, 'session_deleted');
  await Promise.all([...runs.values()].filter(owner => owner.sessionId === sessionId).map(owner => closeRun(owner)));
  for (const [id, r] of records) if (r.session_id === sessionId) records.delete(id);
}
async function shutdown() {
  closing = true;
  await Promise.allSettled([...records.values()].filter(active).map(r => { cancel(r, 'application_shutdown'); return r.promise; }));
  await Promise.allSettled([...runs.values()].map(owner => closeRun(owner)));
}
function list(sessionId, workspace) { return [...records.values()].filter(r => r.background !== false && r.session_id === sessionId && r.workspace === workspace).map(publicRecord); }
async function stopForSession(id, sessionId, workspace) {
  const r = records.get(id);
  if (!r || r.session_id !== sessionId || r.workspace !== workspace) throw new Error('Background command not found in this workspace session.');
  cancel(r, 'user_stopped'); await r.promise; return publicRecord(r);
}
function workspaceBusy(workspace) { return [...records.values()].some(r => active(r) && r.workspace === workspace); }
module.exports = { wait, wake, foregroundResult, terminateSession, stopForSession, workspaceBusy, forgetSession, openRun, closeRun, start, status, stop, take, acknowledge, shutdown, restore, list, events, ACTIVE_LIMIT, RUN_LIMIT, HISTORY_LIMIT };

// Main-process-only capability resolution. Nothing here is registered as a
// model operation. Trusted IPC may resolve it; never serialize the capability.
function previewAuthority(commandId, context) {
  const project = require('./toolPermissions').sessionProject(context?.sessionId);
  if (!project?.root_path) throw new Error('Preview command authorization denied.');
  const identity = require('./networkExecution').trustedIdentity(context, project.root_path);
  const r = records.get(commandId);
  const authority = r && previewAuthorities.get(r);
  function validate() {
    // A status probe for an owned but stopped/non-preview command is an
    // availability question. Cross-session/workspace requests remain denied.
    if (!r || records.get(commandId) !== r || r.session_id !== identity.sessionId || r.workspace !== identity.workspace)
      throw new Error('Preview command authorization denied.');
    const current = require('./networkExecution').trustedIdentity(context, identity.workspace);
    const unavailable = cause => Object.assign(new Error('Preview command authorization denied.'), { code: 'PREVIEW_COMMAND_UNAVAILABLE', cause });
    if (!active(r) || r.controller?.signal.aborted || !r.survive_run_completion ||
        current.revision !== identity.revision || (r.expires_at != null && Date.now() >= Date.parse(r.expires_at)) || !authority)
      throw unavailable();
    try { r.validate(); authority.validate(); }
    catch (error) { throw unavailable(error); }
  }
  validate();
  return Object.freeze({ validate, connect: port => { validate(); return authority.connect(port); },
    expiresAt: r.expires_at == null ? Infinity : Date.parse(r.expires_at), signal: r.controller.signal });
}
module.exports.previewAuthority = previewAuthority;
