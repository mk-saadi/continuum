'use strict';
// Phase 1.5 — completion reporting and streaming reliability.
//
// Deterministic and model-free: every provider shape is scripted, so the test
// asserts exact classifications rather than trusting a live model. It covers
// the two false-completion defects Phase 1.5 fixes (a non-`length` truncation
// reported as completed, and an interrupted SSE stream reported as completed)
// plus the surrounding guarantees: no tool dispatch from an interrupted stream,
// a bounded continuation for every no-visible-content turn, and a structured
// completion verdict in the terminal accounting.
//
// Run with: node --test tests/subagentCompletionReliability.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'subagent-completion-'));
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory } };
  return load.call(this, name, ...args);
};

const db = require('../src/main/db');
db.initDatabase(directory);
const settings = require('../src/main/subagents/budgetSettings');
const completion = require('../src/main/subagents/completion');
const { runInvestigationExecution } = require('../src/main/subagents/agentLoop');
const { runWebExtractionExecution, runFileAnalysisExecution } = require('../src/main/subagents/executionManager');
const { readCompletion } = require('../src/main/subagents/providers/streamCompletion');

const engine = { provider: 'local', port: 9, modelId: 'fixture', contextLength: 32768 };
const { COMPLETION } = completion;

const json = (content, finish_reason = 'stop', extra = {}) => Response.json({
  choices: [{ finish_reason, message: { content, ...extra } }],
  usage: { prompt_tokens: 50, completion_tokens: 10 },
});
const sseBody = frames => frames.map(frame => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`).join('');
const sse = frames => new Response(sseBody(frames), { headers: { 'Content-Type': 'text/event-stream' } });
const toolCall = (id, name = 'list_directory', args = {}) =>
  ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });

function script(responses) {
  const requests = [];
  return { requests, fetchImpl: async (_url, options) => {
    requests.push(JSON.parse(options.body));
    assert.ok(responses.length, 'unexpected extra generation');
    return responses.shift();
  } };
}
function configure(patch = { }) {
  settings.saveBudgetSettings({ mode: 'custom', maxInputTokens: null, maxOutputTokens: null,
    maxToolCalls: null, maxTurns: null, maxAggregateToolCalls: null, ...patch });
}
const run = (session, s, options = {}) =>
  runInvestigationExecution({ session, task: 'Inspect the project.', rootPath: directory, engine, ...s, ...options });

test.beforeEach(() => configure());
test.after(() => { db.closeDatabase(); fs.rmSync(directory, { recursive: true, force: true }); });

// ---- Pure classification -----------------------------------------------------

test('every backend finish vocabulary classifies truthfully', () => {
  for (const reason of ['stop', 'end_turn', 'stop_sequence', 'eos', 'eos_token', 'completed', 'complete',
    null, undefined, '', 'something-new']) {
    assert.equal(completion.classifyCompletion({ finishReason: reason }), COMPLETION.COMPLETE, String(reason));
  }
  for (const reason of ['length', 'max_tokens', 'max_output_tokens', 'max_completion_tokens',
    'token_limit', 'length_limit', 'truncated', 'MAX_TOKENS']) {
    assert.equal(completion.classifyCompletion({ finishReason: reason }), COMPLETION.TRUNCATED, reason);
  }
  for (const reason of ['content_filter', 'content-filter', 'safety', 'blocked', 'prohibited_content']) {
    assert.equal(completion.classifyCompletion({ finishReason: reason }), COMPLETION.FILTERED, reason);
  }
  // Interruption outranks any finish reason that may have been seen earlier.
  assert.equal(completion.classifyCompletion({ finishReason: 'stop', streamInterrupted: true }), COMPLETION.INTERRUPTED);
  assert.equal(completion.stopReasonFor(COMPLETION.COMPLETE), 'completed');
  for (const kind of [COMPLETION.TRUNCATED, COMPLETION.FILTERED, COMPLETION.INTERRUPTED]) {
    assert.equal(completion.stopReasonFor(kind), 'incomplete_response');
  }
});

// ---- Streaming identity ------------------------------------------------------

test('an SSE stream that ends without [DONE] or a finish reason is flagged interrupted', async () => {
  const interrupted = await readCompletion(sse([{ choices: [{ delta: { content: 'PARTIAL' } }] }]));
  assert.equal(interrupted.choices[0].message.streamInterrupted, true);

  const done = await readCompletion(new Response(sseBody([
    { choices: [{ delta: { content: 'CLEAN' } }] }, '[DONE]',
  ]), { headers: { 'Content-Type': 'text/event-stream' } }));
  assert.equal(done.choices[0].message.streamInterrupted, undefined);

  const finished = await readCompletion(sse([
    { choices: [{ delta: { content: 'CLEAN' } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ]));
  assert.equal(finished.choices[0].message.streamInterrupted, undefined);

  // A JSON body is never a stream; it carries no interruption flag.
  const plain = await readCompletion(Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'x' } }] }));
  assert.equal(plain.choices[0].message.streamInterrupted, undefined);

  // An empty stream is a genuinely empty completion, not a false interruption.
  const empty = await readCompletion(new Response('', { headers: { 'Content-Type': 'text/event-stream' } }));
  assert.equal(empty.choices[0].message.streamInterrupted, undefined);
});

// ---- Agent loop: no false completion ----------------------------------------

test('truncated and filtered answers with visible content are never reported completed', async () => {
  for (const [label, reason, expectedClass] of [
    ['max_tokens', 'max_tokens', COMPLETION.TRUNCATED],
    ['length', 'length', COMPLETION.TRUNCATED],
    ['content_filter', 'content_filter', COMPLETION.FILTERED],
  ]) {
    const session = {}; const s = script([json('PARTIAL ANSWER.', reason), json('', 'length')]);
    const result = await run(session, s);
    assert.notEqual(result.outcome, 'completed', label);
    assert.equal(result.outcome, 'partial', label);
    assert.equal(result.stopReason, 'incomplete_response', label);
    assert.equal(result.completionClass, expectedClass, label);
    assert.equal(s.requests.length, expectedClass === COMPLETION.TRUNCATED ? 2 : 1, label);
    assert.match(result.output, /PARTIAL ANSWER\./);
  }
});

test('a clean finish with visible content still completes', async () => {
  const session = {}; const s = script([json('FINAL ANSWER.', 'stop')]);
  const result = await run(session, s);
  assert.equal(result.outcome, 'completed');
  assert.equal(result.stopReason, 'completed');
  assert.equal(result.completionClass, COMPLETION.COMPLETE);
  assert.equal(result.accounting.completionClass, COMPLETION.COMPLETE);
  assert.equal(result.accounting.evidence, true);
});

test('an interrupted stream with content is incomplete, never completed', async () => {
  const session = {}; const s = script([sse([{ choices: [{ delta: { content: 'PARTIAL ANSWER' } }] }])]);
  const result = await run(session, s);
  assert.equal(result.outcome, 'partial');
  assert.equal(result.stopReason, 'incomplete_response');
  assert.equal(result.completionClass, COMPLETION.INTERRUPTED);
  assert.match(result.output, /PARTIAL ANSWER/);
});

test('an interrupted stream carrying a tool call is refused without any dispatch', async () => {
  const tools = require('../src/main/tools/agentTools');
  const execute = tools.executeAgentTool;
  let effects = 0;
  tools.executeAgentTool = async () => { effects += 1; return 'evidence'; };
  try {
    const session = {};
    // The argument JSON is deliberately cut mid-string and the stream ends
    // without a finish reason: exactly what a dropped connection produces.
    const s = script([sse([{ choices: [{ delta: { tool_calls: [
      { index: 0, id: 'x1', function: { name: 'list_directory', arguments: '{"relative_path":".' } },
    ] } }] }])]);
    const result = await run(session, s);
    assert.equal(effects, 0, 'no tool may run from a half-received stream');
    assert.equal(session.budgetState.toolCalls, 0);
    assert.equal(result.stopReason, 'malformed_response');
    assert.equal(result.completionClass, COMPLETION.INTERRUPTED);
    // The batch is paired with an explicit skipped result: protocol-valid and replay-safe.
    const toolMessages = session.context.filter(message => message.role === 'tool');
    assert.equal(toolMessages.length, 1);
    assert.match(toolMessages[0].content, /interrupted stream/i);
  } finally {
    tools.executeAgentTool = execute;
  }
});

// ---- Bounded continuation for every no-content shape -------------------------

test('a clean-but-empty stop is retried once and never becomes a completed child', async () => {
  const session = {}; const s = script([json(null, 'stop'), json(null, 'stop')]);
  const result = await run(session, s);
  assert.equal(s.requests.length, 2, 'exactly one bounded continuation');
  assert.equal(result.stopReason, 'empty_response');
  assert.equal(result.outcome, 'failed');
  assert.equal(result.accounting.evidence, false);
});

test('a transient empty stop recovers on the single bounded continuation', async () => {
  const session = {}; const s = script([json(null, 'stop'), json('Recovered.', 'stop')]);
  const result = await run(session, s);
  assert.equal(s.requests.length, 2);
  assert.equal(result.outcome, 'completed');
  assert.equal(result.output, 'Recovered.');
});

test('reasoning-only turns never report completed without visible content', async () => {
  const session = {};
  const s = script([
    json(null, 'stop', { reasoning_content: 'thinking very hard' }),
    json(null, 'max_tokens', { reasoning_content: 'still thinking' }),
  ]);
  const result = await run(session, s);
  assert.equal(s.requests.length, 2);
  assert.notEqual(result.outcome, 'completed');
  assert.equal(result.stopReason, 'incomplete_response');
  assert.equal(result.completionClass, COMPLETION.TRUNCATED);
});

// ---- One-shot executions -----------------------------------------------------

test('one-shot completions cannot report a truncated or filtered answer as complete', async () => {
  fs.writeFileSync(path.join(directory, 'oneshot.txt'), 'source evidence text');
  for (const [label, reason, expectedClass] of [
    ['max_tokens', 'max_tokens', COMPLETION.TRUNCATED],
    ['content_filter', 'content_filter', COMPLETION.FILTERED],
  ]) {
    const session = {}; const s = script([json(`PARTIAL SUMMARY (${label}).`, reason), json('', 'length')]);
    const result = await runFileAnalysisExecution({
      session, task_description: 'Summarize the file.', target_files: ['oneshot.txt'],
      rootPath: directory, engine, fetchImpl: s.fetchImpl,
    });
    assert.equal(result.stopReason, 'incomplete_response', label);
    assert.equal(result.completionClass, expectedClass, label);
    assert.equal(s.requests.length, expectedClass === COMPLETION.TRUNCATED ? 2 : 1, label);
    assert.match(result.output, /PARTIAL SUMMARY/);
  }
  // A clean one-shot answer is still a normal completed child.
  const session = {}; const s = script([json('Complete summary.', 'stop')]);
  const ok = await runFileAnalysisExecution({
    session, task_description: 'Summarize the file.', target_files: ['oneshot.txt'],
    rootPath: directory, engine, fetchImpl: s.fetchImpl,
  });
  assert.equal(ok.outcome, 'completed');
  assert.equal(ok.completionClass, COMPLETION.COMPLETE);
});

// ---- Forced-answer continuation for reasoning-only turns ---------------------
//
// docs/SESSION-HANDOFF.md: thinking saturates the ceiling -> finish_reason=length
// -> futile identical retries. The bounded continuation must therefore be a
// different request: an explicit forced-answer instruction, not a replay.

test('a reasoning-only truncated one-shot retries with a forced-answer turn, not an identical request', async () => {
  fs.writeFileSync(path.join(directory, 'forced.txt'), 'source evidence text');
  const session = {};
  const s = script([
    json(null, 'length', { reasoning_content: 'thinking very hard' }),
    json('Recovered answer.', 'stop'),
  ]);
  const result = await runFileAnalysisExecution({
    session, task_description: 'Summarize the file.', target_files: ['forced.txt'],
    rootPath: directory, engine, fetchImpl: s.fetchImpl,
  });
  assert.equal(s.requests.length, 2);
  assert.equal(result.outcome, 'completed');
  assert.equal(result.output, 'Recovered answer.');
  assert.equal(s.requests[0].messages.length, 2, 'the first attempt is the plain two-message request');
  const retry = s.requests[1].messages;
  assert.equal(retry.length, 3, 'the forced-answer turn is appended to the retry');
  assert.deepEqual(retry.slice(0, -1), s.requests[0].messages);
  assert.equal(retry.at(-1).role, 'user', 'runtime notes stay after the task on the wire');
  assert.match(retry.at(-1).content, /hidden reasoning/i);
  assert.match(retry.at(-1).content, /final answer/i);
  // The retry is a genuinely different request, not a replay of the first.
  assert.notDeepEqual(s.requests[1].messages, s.requests[0].messages);
});

test('a reasoning-only investigation continuation carries the forced-answer turn', async () => {
  const session = {};
  const s = script([
    json(null, 'length', { reasoning_content: 'still thinking' }),
    json('Recovered.', 'stop'),
  ]);
  const result = await run(session, s);
  assert.equal(s.requests.length, 2);
  assert.equal(result.outcome, 'completed');
  assert.equal(result.output, 'Recovered.');
  const retry = s.requests[1].messages;
  assert.deepEqual(retry.slice(0, -1), s.requests[0].messages);
  assert.equal(retry.at(-1).role, 'user', 'runtime notes stay after the task on the wire');
  assert.match(retry.at(-1).content, /final answer/i);
});

test('the forced-answer continuation still leaves room for a truncated retry (no forbidden reasoning params)', async () => {
  fs.writeFileSync(path.join(directory, 'room.txt'), 'source evidence text');
  const session = {};
  const s = script([
    json(null, 'length', { reasoning_content: 'thinking...' }),
    json('Escalated answer.', 'stop'),
  ]);
  await runFileAnalysisExecution({
    session, task_description: 'Summarize.', target_files: ['room.txt'],
    rootPath: directory, engine, fetchImpl: s.fetchImpl,
  });
  // The retry escalated the ceiling above the base file-analysis value.
  assert.ok(s.requests[1].max_tokens > s.requests[0].max_tokens, 'truncation escalates the ceiling before the retry');
  for (const key of ['thinking_budget', 'reasoning_budget', 'max_thinking_tokens', 'reasoning_effort']) {
    assert.ok(!(key in s.requests[1]), `${key} must not be sent (unsupported by the verified backend)`);
  }
});

test('a complete web answer is preserved without a hidden result clipping limit', async () => {
  const answer='Supported finding. '.repeat(400);
  const result = await runWebExtractionExecution({
    session: {}, url: 'https://example.com/page', query: 'Analyze the page.', engine,
    pageFetchImpl: async () => new Response('<article>Source evidence.</article>', { headers: { 'content-type': 'text/html' } }),
    fetchImpl: async () => json(answer),
  });
  assert.equal(result.stopReason, 'completed');
  assert.equal(result.output, answer.trim());
});

test('unlimited output removes the hidden file generation ceiling, bounded by prompt context', async () => {
  configure({ maxOutputTokens: 'unbounded' });
  fs.writeFileSync(path.join(directory, 'unlimited.txt'), 'Read this source.');
  const s = script([json('Complete analysis.')]);
  const result = await runFileAnalysisExecution({ session: {}, task_description: 'Analyze.',
    target_files: ['unlimited.txt'], rootPath: directory, engine, fetchImpl: s.fetchImpl });
  assert.equal(result.outcome, 'completed');
  assert.ok(s.requests[0].max_tokens > 3072, 'must not retain the old task-kind cap');
  assert.ok(s.requests[0].max_tokens < engine.contextLength, 'prompt still occupies context');
});
test('reasoning exhausting both generations without an answer fails rather than returning source as findings', async () => {
  fs.writeFileSync(path.join(directory, 'no-answer.txt'), 'SOURCE_MUST_NOT_BECOME_FINDINGS');
  const s = script([json(null, 'length', { reasoning_content: 'thinking' }),
    json(null, 'length', { reasoning_content: 'still thinking' })]);
  const result = await runFileAnalysisExecution({ session: {}, task_description: 'Analyze.',
    target_files: ['no-answer.txt'], rootPath: directory, engine, fetchImpl: s.fetchImpl });
  assert.equal(result.outcome, 'failed');
  assert.equal(result.stopReason, 'incomplete_response');
  assert.equal(result.completionClass, COMPLETION.TRUNCATED);
  assert.equal(result.accounting.evidence, false);
  assert.match(result.output, /exhausted its generation allowance/);
  assert.doesNotMatch(result.output, /SOURCE_MUST_NOT_BECOME_FINDINGS|Source evidence/);
});

test('unlimited investigation output leaves input room for automatic compaction planning', async () => {
  configure({ maxInputTokens: 'unbounded', maxOutputTokens: 'unbounded', maxTurns: 'unbounded',
    maxToolCalls: 'unbounded', maxAggregateToolCalls: 'unbounded' });
  const session = { id: 'unlimited-compaction-planning' };
  const s = script([json('Complete investigation.')]);
  const result = await run(session, s);
  assert.equal(result.outcome, 'completed');
  assert.equal(s.requests.length, 1);
  assert.ok(s.requests[0].max_tokens > 2048);
  assert.ok(s.requests[0].max_tokens < engine.contextLength);
});

test('resumed children append plan changes and expiry notices after the previously dispatched prefix', async t => {
  let plan = 'parent step one';
  t.mock.method(require('../src/main/workspacePlan'), 'buildPlanStateSection', () => plan
    ? { role: 'system', workspacePlanState: true, content: plan } : null);
  const session = {};
  const s = script([json(null, 'length'), json('Initial answer'), json('Next answer'), json('Done'), json('Done again')]);
  await run(session, s);
  plan = 'parent step two';
  session.context.push({ role: 'user', content: 'continue with new evidence' });
  await run(session, s);
  plan = null;
  session.context.push({ role: 'user', content: 'another question' });
  await run(session, s);
  session.context.push({ role: 'user', content: 'last question' });
  await run(session, s);
  assert.equal(s.requests.length, 5);
  for (let i = 1; i < s.requests.length; i++) {
    const prior = s.requests[i - 1].messages;
    assert.deepEqual(s.requests[i].messages.slice(0, prior.length), prior);
  }
  assert.match(s.requests[2].messages.at(-1).content, /parent step two/);
  assert.match(s.requests[3].messages.at(-1).content, /plan was removed/);
  assert.equal(s.requests[4].messages.at(-1).content, 'last question');
  assert.equal(s.requests[4].messages.filter(m => m.content?.includes('instructions have expired')).length, 1);
  const reports = session.activity.filter(event => event.cacheReport);
  assert.equal(reports.length, 4);
  assert.ok(reports.every(event => event.cacheReport.change === 'prefix-intact'));
});

test('child cancels repeating reasoning even without DONE and discards pending calls', async () => {
  let cancelled = false;
  const frames = [{ choices: [{ delta: { tool_calls: [toolCall('pending')] } }] }];
  for (const word of ['really','probably','certainly','really','probably']) {
    frames.push({ choices: [{ delta: { reasoning: `I should ${word} inspect the implementation carefully before choosing the next approach.\n` } }] });
  }
  const s = script([new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode(sseBody(frames) + 'data: invalid\n\n')); },
    cancel() { cancelled = true; },
  }), { headers: { 'Content-Type': 'text/event-stream' } })]);
  const session = {};
  const result = await run(session, s);
  assert.equal(cancelled, true);
  assert.equal(result.stopReason, 'no_progress');
  assert.notEqual(result.outcome, 'completed');
  assert.equal(s.requests.length, 1);
  assert.equal(session.budgetState.toolCalls, 0);
});

test('repeated XML tool payload is data and cloud-style loop stops are terminal', async () => {
  const text = 'The following template line should be repeated exactly as provided.\n'.repeat(8);
  const parsed = await readCompletion(json('<tool_call><function=write_file><parameter=text>' + text + '</parameter></function></tool_call>'));
  assert.equal(parsed.choices[0].message.tool_calls.length, 1);
  const stopped = await readCompletion(sse([{choices:[{delta:{thinking:text}}]}]), null, { recoverInterruptions:true });
  assert.equal(stopped.loopDetected, true);
  assert.ok(!stopped.choices[0].message.streamInterrupted);
});

test('one-shot file analysis does not force another turn after a loop', async () => {
  fs.writeFileSync(path.join(directory, 'loop.txt'), 'Analyze this source.');
  const s = script([json('', 'length', { reasoning_content:
    'I should inspect the implementation carefully before choosing the next approach.\n'.repeat(4) })]);
  const result = await runFileAnalysisExecution({ session: {}, task_description: 'Analyze.',
    target_files: ['loop.txt'], rootPath: directory, engine, fetchImpl: s.fetchImpl });
  assert.equal(result.stopReason, 'no_progress');
  assert.equal(s.requests.length, 1);
});

test('RAM stop resumes the pending turn and rejects a regenerated completed operation with a fresh ID', async () => {
  const tools = require('../src/main/tools/agentTools');
  const execute = tools.executeAgentTool;
  let effects = 0;
  tools.executeAgentTool = async () => { effects++; return 'saved evidence'; };
  try {
    const s = script([
      json('', 'tool_calls', { tool_calls: [toolCall('original')] }),
      sse([{ error: { message: 'RAM critical (940 MiB free < 1024 MiB hard floor): request stopped' } }]),
      json('', 'tool_calls', { tool_calls: [toolCall('duplicate')] }),
      json('Report begins', 'length'), json(' and ends.', 'stop'),
    ]);
    const result = await run({}, s);
    assert.equal(result.output, 'Report begins and ends.');
    assert.equal(effects, 1);
    assert.equal(result.accounting.toolCalls, 1);
    assert.equal(result.accounting.turns, 5);
    assert.deepEqual(s.requests[1].messages, s.requests[2].messages);
    assert.match(JSON.stringify(s.requests[2].messages), /saved evidence/);
    assert.deepEqual(s.requests[4].tools, []);
    assert.equal(s.requests[4].tool_choice, 'none');
  } finally { tools.executeAgentTool = execute; }
});

test('local generated token timings reconcile a missing completion counter', async () => {
  const s = script([Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Done' } }],
    timings: { predicted_n: 19 } })]);
  const result = await run({}, s);
  assert.equal(result.accounting.outputMeasured, 19);
  assert.equal(result.accounting.outputReserved, 0);
});

test('memory gate pauses, serializes and restores local concurrency', () => {
  const { createPressureGate } = require('../src/main/subagents/inferenceRecovery');
  let now = 0, mib = 900;
  const gate = createPressureGate(() => mib * 1048576, () => now);
  assert.equal(gate.capacity(6), 0);
  mib = 1500;
  assert.equal(gate.capacity(6), 1);
  gate.report();
  mib = 5000;
  assert.equal(gate.capacity(6), 0);
  now = 2200;
  assert.equal(gate.capacity(6), 1);
  now = 33000;
  assert.equal(gate.capacity(6), 6);
});

test('unmetered unlimited responses distinguish estimates from measured and reserved output', async () => {
  const s = script([Response.json({choices:[{finish_reason:'stop',message:{content:'A short response.'}}]})]);
  const result = await run({}, s);
  assert.equal(result.accounting.outputMeasured,0);
  assert.equal(result.accounting.outputReserved,0);
  assert.equal(result.accounting.outputCoverage,'estimated');
  assert.ok(result.accounting.outputEstimated > 0 && result.accounting.outputEstimated < 100);
});

test('pause + steer preserves the exact request prefix and tool schema and blocks stale actions', async () => {
  const sessions = require('../src/main/subagents/sessionManager');
  const controls = require('../src/main/subagents/liveControl');
  const session = sessions.createSession({parentSessionId:'steering-parent'});
  sessions.startSession(session);
  const target = {parentSessionId:session.parentSessionId,childSessionId:session.id};
  const requests = [];
  let ready;
  const started = new Promise(resolve=>{ready=resolve;});
  const running = run(session,{fetchImpl:async (_,options)=>{
    requests.push(JSON.parse(options.body));
    if (requests.length===1) {
      controls.command({...target,action:'pause'});
      ready();
      return json('', 'tool_calls',{tool_calls:[toolCall('stale')]});
    }
    return json('Revised answer','stop');
  }});
  await started;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(controls.snapshot(session).atBoundary,true);
  assert.throws(()=>controls.command({...target,parentSessionId:'other',action:'resume'}));
  controls.command({...target,action:'steer',text:'Do not run tools. Answer from the supplied material.'});
  assert.equal(requests.length,1);
  controls.command({...target,action:'resume'});
  const result=await running;
  assert.equal(result.output,'Revised answer');
  assert.equal(result.accounting.toolCalls,0);
  assert.equal(requests.length,2);
  assert.deepEqual(requests[1].messages.slice(0,requests[0].messages.length),requests[0].messages);
  assert.deepEqual(requests[1].tools,requests[0].tools);
  assert.equal(requests[1].messages.at(-2).tool_call_id,'stale');
  assert.equal(requests[1].messages.at(-1).role,'user');
  assert.match(requests[1].messages.at(-1).content,/Do not run tools/);
  assert.equal(controls.snapshot(session).messages[0].status,'Acknowledged');
});

test('unlimited requests survive four memory stops and more than three truncated answer segments', async () => {
  const {recoverInference}=require('../src/main/subagents/inferenceRecovery');
  let attempts=0;
  const reply=await recoverInference({session:{},engine,budgetState:{budgets:{maxTurns:null}},payload:{messages:[]}},async request=>{
    if (++attempts<=4) throw Error('RAM critical: request stopped');
    if (attempts>5) assert.equal(request.allowTools,false);
    return {ok:true,result:{choices:[{message:{content:'part'+attempts},finish_reason:attempts===10?'stop':'length'}]}};
  },()=>{});
  assert.equal(reply.result.choices[0].message.content,'part5part6part7part8part9part10');
  assert.equal(reply.result.choices[0].finish_reason,'stop');
});

test('RAM status and grouped notifications appear at 30s, 2m and 10m and are cleared on recovery',()=>{
  const alarms=new Map(),notifications=[];
  const enter=require('../src/main/subagents/ramWait').createMonitor(entries=>notifications.push(entries.length),{
    setTimeout(fn,ms){alarms.set(fn,ms);return fn;},clearTimeout(fn){alarms.delete(fn);},
  });
  const trigger=ms=>{for (const [fn,at] of alarms) if(at===ms)fn();};
  const a={id:'first'},b={id:'second'};
  const leaveA=enter(a), leaveB=enter(b);
  const controls=require('../src/main/subagents/liveControl');
  assert.equal(controls.snapshot(a).waitingForRam,false);
  trigger(30000);
  assert.equal(controls.snapshot(a).waitingForRam,true);
  trigger(120000);leaveA();trigger(600000);leaveB();
  assert.deepEqual(notifications,[2,1]);
  assert.equal(controls.snapshot(a).waitingForRam,false);
  assert.equal(alarms.size,0);
});

test('a queued prompt is remeasured with steering before any stale inference dispatch',async()=>{
  const controls=require('../src/main/subagents/liveControl');
  const sessions=require('../src/main/subagents/sessionManager');
  const session=sessions.createSession({parentSessionId:'queue-test'});
  sessions.startSession(session);
  const target={childSessionId:session.id,parentSessionId:session.parentSessionId};
  let release;
  const busy=require('../src/main/subagents/inferenceScheduler').scheduleInference({
    engine,payload:{messages:[]},fetchImpl:()=>new Promise(resolve=>{release=resolve;})});
  const s=script([json('Final','stop')]);
  const job=run(session,s);
  for(let n=0;n<100 && !session.activity.some(e=>e.type==='queued');n++) await new Promise(r=>setTimeout(r,5));
  assert.ok(session.activity.some(e=>e.type==='queued'));
  controls.command({...target,action:'steer',text:'Include the queued instruction.'});
  release(json('Other worker','stop'));
  await busy;
  assert.equal((await job).output,'Final');
  assert.equal(s.requests.length,1);
  assert.match(s.requests[0].messages.at(-1).content,/queued instruction/);
});

test('a paused child releases its wait immediately on cancellation', async()=>{
  const sessions=require('../src/main/subagents/sessionManager');
  const controls=require('../src/main/subagents/liveControl');
  const session=sessions.createSession({parentSessionId:'cancel-test'});
  sessions.startSession(session);
  const controller=new AbortController();
  controls.command({action:'pause',parentSessionId:session.parentSessionId,childSessionId:session.id});
  const waiting=controls.boundary(session,controller.signal);
  controller.abort();
  await assert.rejects(waiting,{name:'AbortError'});
  assert.equal(controls.snapshot(session).atBoundary,false);
});
