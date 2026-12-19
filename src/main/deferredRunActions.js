'use strict';

// Trusted runtime bookkeeping shared by a main run and its owned children.
// The final response persists these facts; they never grant tool authority.
const runs = new Map();
function begin(sessionId, runId) { if (sessionId) runs.set(sessionId, { runId, actions: new Map() }); }
function record(sessionId, action) {
  const run = runs.get(sessionId);
  if (run) run.actions.set(JSON.stringify([action.name, action.path, action.code]), action);
}
function resolve(sessionId, action) { runs.get(sessionId)?.actions.delete(JSON.stringify([action.name, action.path, action.code])); }
function list(sessionId, runId) {
  const run = runs.get(sessionId);
  return run?.runId === runId ? [...run.actions.values()] : [];
}
function end(sessionId, runId) { if (runs.get(sessionId)?.runId === runId) runs.delete(sessionId); }
function failure(sessionId, action) {
  record(sessionId, action);
  return Object.assign(new Error(action.message), {
    code: action.code, status: 'deferred', deferred: true, executionStarted: false,
    suggested_action: action.suggested_action,
  });
}
module.exports = { begin, record, resolve, list, end, failure };
