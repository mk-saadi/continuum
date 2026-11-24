'use strict';
// Command failure facts only: no arbitrary exception properties, launch envelopes,
// environment, stacks or capabilities cross this boundary.
const { redactSecrets } = require('../lib/secretRedaction.cjs');
const { capture } = require('./foregroundCommand');
function text(value, limit = 800) {
  if (typeof value !== 'string') return '';
  if (/\b(?:env|environment|launch|argv|permit|payload)[\"']?\s*[:=]\s*[\[{]/i.test(value)) return '[Private protocol or environment diagnostic omitted]';
  const safe = redactSecrets(value)
    .replace(/\b(?:cookie|set-cookie)\s*[:=][^\r\n]+/gi, 'Cookie: [redacted]')
    .replace(/\b(?:env|environment|launch|argv|permit|payload)\s*[:=]\s*[^\r\n]+/gi, '[private diagnostic omitted]')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  return safe.length > limit ? safe.slice(0, limit) + '… [truncated]' : safe;
}
const codeOf = (value, fallback) => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,95}$/.test(value) ? value : fallback;
function causes(error) {
  const result = [], seen = new Set();
  for (let current = error; current && !seen.has(current) && result.length < 4; current = current.cause) {
    seen.add(current);
    const source = current.commandFailure;
    if (source?.causes?.length) {
      for (const cause of source.causes.slice(0, 4 - result.length)) result.push({
        type: text(cause.type, 80), code: codeOf(cause.code), message: text(cause.message),
      });
      break;
    }
    result.push({ type: text(current.name || 'Error', 80), code: codeOf(current.code), message: text(current.message || 'No exception message available.') });
  }
  return result;
}
function guidance(code, stage) {
  if (['PERMISSION_REVOKED', 'NETWORK_AUTHORIZATION_REVOKED', 'NETWORK_POLICY_REVOKED'].includes(code))
    return 'Execution authority changed. Refresh current tool availability and stop using stale authority; retry only after intended authorization or networking policy changes.';
  if (['PERMISSION_DENIED', 'APPROVAL_DENIED', 'NETWORK_AUTHORIZATION_DENIED', 'NETWORK_WORKSPACE_DENIED'].includes(code)) return 'Respect the permission or approval denial; do not perform the same denied operation through another tool.';
  if (code === 'SANDBOX_UNAVAILABLE') return 'Use a supported sandbox platform or restore its runtime before retrying; changing permission modes is not a diagnosis.';
  if (['NETWORK_BACKEND_UNAVAILABLE', 'NETWORK_DEPENDENCIES_NOT_PACKAGED', 'NETWORK_RESOURCE_VALIDATION_FAILED', 'NETWORK_RESOURCE_CONTAINMENT_UNAVAILABLE'].includes(code))
    return 'Restore or verify the identified sandbox runtime resources before retrying. Do not repeat the unchanged command.';
  if (['NETWORK_HELPER_EXITED', 'NETWORK_CONTROL_LOST', 'NETWORK_PROTOCOL_INVALID', 'NETWORK_PROTOCOL_LIMIT'].includes(code))
    return 'The sandbox worker connection failed. Check the worker/runtime availability and any partial command effects before retrying after that condition changes.';
  if (stage === 'process_launch') return 'Correct the reported executable, arguments or runtime resource problem before retrying. A launch failure alone does not establish a workspace permission denial.';
  return 'The cause is unresolved; inspect the reported stage, cause and captured output before retrying only after a relevant condition changes. This is not evidence of a permission rejection. Use managed background commands for development servers.';
}
function fromError(error, facts = {}) {
  const prior = error?.commandFailure || {};
  const code = codeOf(prior.code || error?.code, 'COMMAND_EXECUTION_FAILED');
  const stage = text(prior.stage || facts.stage || 'command_execution', 80);
  const executionStarted = Object.hasOwn(prior, 'executionStarted') ? ([true, false].includes(prior.executionStarted) ? prior.executionStarted : null)
    : [true, false].includes(facts.executionStarted) ? facts.executionStarted : null;
  const reason = facts.signal?.reason;
  const cancelled = prior.cancelled || facts.signal?.aborted || ['ABORT_ERR', 'NETWORK_COMMAND_ABORTED', 'NETWORK_COMMAND_CANCELLED_OR_INVALID'].includes(code) || error?.name === 'AbortError';
  const revoked = ['PERMISSION_REVOKED', 'NETWORK_AUTHORIZATION_REVOKED', 'NETWORK_POLICY_REVOKED'].includes(code);
  const denied = ['PERMISSION_DENIED', 'APPROVAL_DENIED', 'NETWORK_AUTHORIZATION_DENIED', 'NETWORK_WORKSPACE_DENIED'].includes(code);
  const status = (revoked || denied) && !facts.signal?.aborted ? 'permission_denied' : cancelled ? (reason?.code === 'SUBAGENT_DEADLINE_EXCEEDED' ? 'agent_deadline_exceeded' : 'cancelled') : executionStarted === false ? 'spawn_failed' : 'failed';
  const message = text(prior.error || error?.message || code);
  const output = {};
  let truncated = !!(prior.output_truncated || facts.output_truncated);
  for (const stream of ['stdout', 'stderr']) {
    const raw = facts[stream] ?? prior[stream] ?? '';
    const safe = redactSecrets(typeof raw === 'string' ? raw : '').replace(/\b(?:cookie|set-cookie)\s*[:=][^\r\n]+/gi, 'Cookie: [redacted]');
    const bounded = capture(); bounded.add(safe);
    output[stream] = bounded.text(); truncated ||= bounded.truncated;
  }
  return { success: false, code, ...(cancelled && !revoked && !denied ? { message } : { error: message }), stage, executionStarted, causes: causes(error),
    status, executionStatus: revoked || denied ? 'permission_denied' : status === 'agent_deadline_exceeded' ? 'timeout' : cancelled ? 'cancelled' : executionStarted === false ? 'launch_failure' : 'runtime_error',
    exitCode: null, ...output, output_truncated: truncated,
    ...(cancelled ? { cancelled: true, ...(reason ? { cancellationReason: { code: codeOf(reason.code), message: text(reason.message || 'Cancellation requested.') } } : {}) } : {}),
    suggested_action: cancelled && !revoked ? 'The command was cancelled. Resume only if the task still requires it; inspect any partial effects first.' : guidance(code, stage),
    ...(error?.recoveryDetails || {}),
  };
}
function attach(error, facts) {
  error.commandFailure = fromError(error, facts);
  return error;
}
function eventError(event) {
  const failure = new Error(text(event.message || event.code || 'Sandbox worker failed.'));
  failure.code = codeOf(event.code, 'NETWORK_COMMAND_FAILED');
  failure.commandFailure = { code: failure.code, error: failure.message, stage: text(event.stage || 'worker', 80),
    executionStarted: [true, false].includes(event.executionStarted) ? event.executionStarted : null,
    causes: Array.isArray(event.causes) ? event.causes.slice(0, 4).map(cause => ({type: text(cause.type, 80), code: codeOf(cause.code), message: text(cause.message)})) : [] };
  return failure;
}
module.exports = { text, fromError, attach, eventError };
