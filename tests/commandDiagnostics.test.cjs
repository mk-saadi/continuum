'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough, Writable } = require('node:stream');
const diagnostics = require('../src/main/commandDiagnostics');
const { pythonBackend } = require('../src/main/networkExecution');
const fixture = spawnSync('python3', ['tests/helpers/networkFailureEvents.py'], {encoding: 'utf8'});
assert.equal(fixture.status, 0, fixture.stderr);
const events = JSON.parse(fixture.stdout);

test('actual Python worker functions preserve specific and unexpected causes and launch evidence', () => {
  for (const [scenario, code, stage, started] of [
    ['specific', 'NETWORK_WORKSPACE_REPLACED', 'command_validation', false],
    ['unexpected', 'NETWORK_COMMAND_FAILED', 'command_validation', false],
    ['launch', 'NETWORK_COMMAND_FAILED', 'process_launch', false],
    ['supervision', 'NETWORK_COMMAND_FAILED', 'command_supervision', true],
  ]) {
    const event = events[scenario].at(-1);
    assert.equal(event.code, code); assert.equal(event.stage, stage); assert.equal(event.executionStarted, started);
    const result = diagnostics.fromError(diagnostics.eventError(event));
    assert.equal(result.code, code); assert.ok(result.causes[0].type);
    assert.ok(!JSON.stringify(result).includes('private123'));
  }
});

function transport(scenario) {
  return pythonBackend({python: '/unused', helper: '/unused'}, {spawnWorker() {
    const worker = new EventEmitter();
    worker.stdout = new PassThrough(); worker.stderr = new PassThrough();
    worker.kill = () => {worker.exitCode = 0; worker.emit('exit', 0, null);};
    const emit = event => worker.stdout.write(JSON.stringify(event) + '\n');
    worker.stdin = new Writable({write(chunk, encoding, done) {
      const request = JSON.parse(String(chunk));
      queueMicrotask(() => {
        if (request.op === 'start') {
          if (scenario === 'fatal') emit({event: 'fatal', code: 'NETWORK_RESOURCE_CONTAINMENT_UNAVAILABLE', message: 'scope limits unavailable', stage: 'worker_resources', executionStarted: false, causes: [{type: 'NetworkError', message: 'scope limits unavailable'}]});
          else emit({event: 'ready', resolver: '/private/resolver'});
        }
        if (request.op === 'shutdown') worker.kill();
        if (request.op === 'execute') {
          if (scenario === 'malformed') {worker.stdout.write('private-authorization-permit invalid JSON\n'); return;}
          if (scenario === 'started') {
            emit({event: 'running', id: request.id});
            emit({event: 'data', id: request.id, stream: 'stdout', text: 'partial stdout'});
            emit({event: 'data', id: request.id, stream: 'stderr', text: 'partial stderr'});
          }
          if (scenario === 'specific') emit({...events.specific.at(-1), id: request.id});
          else {worker.exitCode = 23; worker.emit('exit', 23, null);}
        }
      }); done();
    }});
    return worker;
  }})({sessionId: 's', workspace: '/work'}, 'standard_outbound');
}

test('worker transport preserves a specific Python failure event', async () => {
  const backend = await transport('specific');
  try {
    await assert.rejects(backend.execute({}, {timeoutMs: 1000, onEvent() {}}), error => {
      const result = diagnostics.fromError(error);
      assert.equal(result.code, 'NETWORK_WORKSPACE_REPLACED');
      assert.equal(result.stage, 'command_validation'); assert.equal(result.executionStarted, false);
      assert.match(result.error, /workspace identity changed/); return true;
    });
  } finally {await backend.close();}
});

test('worker death after running preserves true state; unacknowledged dispatch remains unknown', async () => {
  for (const scenario of ['started', 'unknown']) {
    const backend = await transport(scenario); const output = [];
    await assert.rejects(backend.execute({}, {timeoutMs: 1000, onEvent: event => output.push(event)}), error => {
      const result = diagnostics.fromError(error);
      assert.equal(result.code, 'NETWORK_HELPER_EXITED');
      assert.equal(result.executionStarted, scenario === 'started' ? true : null);
      assert.equal(result.stage, 'worker_transport'); assert.match(result.error, /23/);
      return true;
    });
    if (scenario === 'started') assert.equal(output[1].text, 'partial stdout');
  }
});

test('bounded redaction and cause chain retain supporting recovery separately', () => {
  const underlying = Object.assign(new TypeError('token=private123 Cookie: session=secret\nlaunch={"permit":"hidden"}\n' + 'x'.repeat(5000)), {code: 'NETWORK_COMMAND_FAILED'});
  const error = new Error('Worker failed', {cause: underlying});
  error.recoveryDetails = {recoveryCheckpointId: 103};
  const result = diagnostics.fromError(error, {stage: 'worker_transport', executionStarted: null,
    stdout: 'a'.repeat(40000), stderr: 'api_key=private456'});
  assert.equal(result.recoveryCheckpointId, 103); assert.equal(result.error, 'Worker failed');
  assert.equal(result.executionStarted, null); assert.equal(result.causes.length, 2);
  assert.ok(result.output_truncated); assert.ok(result.stdout.length < 17000);
  const serialized = JSON.stringify(result);
  for (const secret of ['private123', 'private456', 'session=secret', 'hidden']) assert.ok(!serialized.includes(secret));
  assert.ok(result.causes[1].message.length < 850);
});

test('revocation and cancellation retain distinct classifications', () => {
  const error = Object.assign(new Error('authority changed'), {code: 'NETWORK_AUTHORIZATION_REVOKED'});
  const controller = new AbortController(); controller.abort(error);
  const revoked = diagnostics.fromError(error, {executionStarted: true, signal: controller.signal});
  assert.equal(revoked.status, 'cancelled'); assert.equal(revoked.executionStatus, 'permission_denied'); assert.equal(revoked.code, error.code);
  const cancelled = diagnostics.fromError(new Error('worker interrupted'), {executionStarted: true, signal: controller.signal});
  assert.equal(cancelled.status, 'cancelled'); assert.equal(cancelled.error, undefined);
});

test('UI uses structured outcome and shows stage, cause and recovery guidance', async () => {
  const {classifyStep, failureDetail} = await import('../src/lib/executionEvents.mjs');
  const result = diagnostics.fromError(new Error('Permission denied by a dependency; launch outcome unresolved'), {stage: 'worker_transport', executionStarted: null});
  const step = {type: 'tool_call', status: 'error', error: 'A shell command failed.', result};
  assert.equal(classifyStep(step).key, 'failed');
  const detail = failureDetail(step);
  assert.match(detail, /worker_transport/); assert.match(detail, /unknown/); assert.match(detail, /relevant condition changes/);
});

test('runtime summary preserves typed diagnostics instead of inferring rejection from message text', () => {
  const {failedToolReason} = require('../src/main/engineManager');
  const result = diagnostics.fromError(new Error('Permission denied inside a dependency; cause unverified'), {stage: 'command_supervision', executionStarted: true});
  const summary = failedToolReason(result, 'execute_command');
  assert.match(summary, /COMMAND_EXECUTION_FAILED/); assert.match(summary, /command_supervision/);
  assert.ok(!summary.includes('was rejected'));
});

test('worker startup and malformed transport preserve safe causes without protocol bytes', async () => {
  await assert.rejects(transport('fatal'), error => {
    const result = diagnostics.fromError(error);
    assert.equal(result.stage, 'worker_resources'); assert.equal(result.executionStarted, false);
    assert.equal(result.code, 'NETWORK_RESOURCE_CONTAINMENT_UNAVAILABLE'); return true;
  });
  const backend = await transport('malformed');
  await assert.rejects(backend.execute({}, {timeoutMs: 1000, onEvent() {}}), error => {
    const result = diagnostics.fromError(error);
    assert.equal(result.code, 'NETWORK_PROTOCOL_INVALID'); assert.equal(result.executionStarted, null);
    assert.ok(result.causes.some(cause => cause.type === 'SyntaxError'));
    assert.ok(!JSON.stringify(result).includes('private-authorization-permit')); return true;
  });
});

test('Python preexec exceptions remain useful while subprocess command envelopes stay private', () => {
  assert.match(events.preexec.at(-1).message, /preexec_fn/);
  const result = diagnostics.fromError(diagnostics.eventError(events.private_subprocess.at(-1)));
  assert.match(result.error, /code 7/); assert.ok(!JSON.stringify(result).includes('private-authorization-permit'));
});


test('structured denial, revocation, unknown runtime and cancellation suggest distinct recovery', () => {
  const result = code => diagnostics.fromError(Object.assign(new Error('opaque failure'),{code}),{stage:'worker_transport',executionStarted:null});
  assert.match(result('APPROVAL_DENIED').suggested_action,/Respect.*denial.*another tool/);
  assert.match(result('PERMISSION_REVOKED').suggested_action,/Refresh current tool availability.*stale authority/);
  const unknown = result('NETWORK_COMMAND_FAILED');
  assert.equal(unknown.executionStarted,null);
  assert.match(unknown.suggested_action,/cause is unresolved.*stage, cause and captured output/);
  assert.equal(unknown.executionStatus,'runtime_error');
  const cancelled = diagnostics.fromError(Object.assign(new Error('cancelled'),{name:'AbortError'}));
  assert.equal(cancelled.executionStatus,'cancelled');
  assert.match(cancelled.suggested_action,/cancelled.*partial effects/);
});
