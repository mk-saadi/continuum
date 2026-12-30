'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'conversation-compaction-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, Notification: { isSupported: () => false } };
  return load.call(this, name, ...args);
};
const storage = require('../src/main/db'); storage.initDatabase(directory);
const { db } = storage;
const sessions = require('../src/main/sessionManager');
const builder = require('../src/main/promptBuilder');
const service = require('../src/main/mainChatCompaction');
const budget = require('../src/main/contextBudget');
const cloud = require('../src/main/cloudProviders');
const core = require('../src/main/conversationCompaction');
const project = require('../src/main/projectManager').createProject({ name: 'Compaction fixture' });
let serial = 0;
const reply = content => ({ choices: [{ finish_reason: 'stop', message: { content } }], usage: { prompt_tokens: 80, completion_tokens: 30 } });
function fixture(workspace = false) {
  const id = `main-compaction-${++serial}`;
  sessions.getOrCreateSession(id, 'model', workspace ? project.id : null);
  for (let i = 0; i < 24; i++) sessions.saveMessage(id, i % 2 ? 'assistant' : 'user', `message ${i}: ${'source '.repeat(400)}`);
  const payload = { model: 'model', messages: builder.rebuildChatMessages({ sessionId: id, modelId: 'model' }), max_tokens: 512, tools: [], stream: false };
  const requests = [];
  const measure = async p => { const tokens = budget.approximateTokens(p); const budgetContract = budget.createRuntimeBudget({ runtimeContextTokens: 24000, payload: p, currentInputTokens: tokens });
    return { tokens, limit: 24000, budget: budgetContract.usableInputTokens, method: 'fixture-estimate', budgetContract }; };
  const options = { sessionId: id, modelId: 'model', owner: new AbortController(), payload, force: true, measure,
    generate: async p => { requests.push(p); return reply('Current objective: finish the task. EARLY_VALUE=17. User correction takes precedence. Next: verify.'); } };
  return { id, payload, options, requests };
}
test.after(() => { storage.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });
for (const workspace of [false, true]) for (const provider of ['local', 'cloud']) {
  test(`${provider} ${workspace ? 'workspace' : 'casual'} uses production loop, adapter, request builder and transport`, async () => {
    const f = fixture(workspace), raw = sessions.loadSession(f.id).messages;
    const { runMemoryChat, sanitizeChatMessages } = await import('../src/lib/memoryChat.mjs');
    let sent = 0, generations = 0;
    const target = { type: 'cloud', provider: 'compaction-fixture', model: 'chosen-model' };
    const metadata = async () => [{ providerId: target.provider, modelId: target.model, contextLength: 24000 }];
    cloud.saveCloudProvider({ id: target.provider, name: 'Fixture', modelId: target.model, baseUrl: 'http://localhost:8787/v1', apiKey: '' });
    const wire = async (_url, options) => {
      const p = JSON.parse(options.body);
      if (p.messages[0].content.startsWith(core.PROMPT)) { generations++; return Response.json(reply('EARLY_VALUE=17; continue verification.')); }
      sent++; assert.match(JSON.stringify(p), /EARLY_VALUE=17/);
      assert.equal((JSON.stringify(p).match(/\[COMPACTION SUMMARY\]/g) ?? []).length, 1);
      return Response.json(reply('The task is complete.'));
    };
    const fetchImpl = provider === 'cloud' ? cloud.createCloudFetch(target, { stream: false, fetchImpl: wire, getMetadata: metadata }) : wire;
    const result = await runMemoryChat({ baseUrl: 'http://localhost:9', modelId: 'model', messages: f.payload.messages,
      casualMode: !workspace, cloud: provider === 'cloud', samplingParams: { max_tokens: 512 }, chatTools: [], fetchImpl,
      compactContext: boundary => service.compactAtBoundary({ ...f.options, ...boundary,
        measure: provider === 'cloud' ? require('../src/main/promptMeasurement').createCloudWorkspaceMeasurer(target, { getMetadata: metadata }) : f.options.measure,
        generate: provider === 'cloud' ? async request => (await cloud.createCloudFetch(target, { stream: false, fetchImpl: wire, getMetadata: metadata })('cloud:summary', { body: JSON.stringify(request) })).json()
          : async request => (await wire('http://localhost:9/v1/chat/completions', { body: JSON.stringify(request) })).json() }) });
    assert.equal(result, 'The task is complete.'); assert.equal(sent, 1); assert.ok(generations >= 1);
    assert.deepEqual(sessions.loadSession(f.id).messages, raw);
    const rebuilt = sanitizeChatMessages(builder.rebuildChatMessages({ sessionId: f.id, modelId: 'model' }));
    assert.match(JSON.stringify(rebuilt), /EARLY_VALUE=17/);
    assert.ok(!JSON.stringify(rebuilt).includes('[ORIGINAL TASK BRIEF]'));
    assert.equal(service.read(f.id).version, 1);
    const activity = require('../src/main/workspaceCompactionActivity').list(f.id).at(-1);
    assert.equal(activity.metadata.compactionSummary, service.read(f.id).summary);
    assert.ok(activity.metadata.conversationTokens < 5000);
    assert.ok(activity.metadata.compactionUsage.inputTokens > 0);
    assert.ok(activity.metadata.compactionUsage.outputTokens > 0);
    assert.equal(activity.metadata.compactionUsage.outputMethod, 'provider-usage');
    assert.equal(activity.metadata.compactionUsage.outputTokens, generations * 30);
  });
}
test('restart restores summary, retained tail and later user input exactly once', async () => {
  const f = fixture(); await service.compactAtBoundary(f.options);
  const stored = JSON.stringify(service.read(f.id));
  sessions.saveMessage(f.id, 'user', 'LATEST_UNIQUE_CORRECTION');
  storage.closeDatabase(); storage.initDatabase(directory);
  const rebuilt = builder.rebuildChatMessages({ sessionId: f.id, modelId: 'model' });
  assert.equal(JSON.stringify(service.read(f.id)), stored);
  assert.equal((JSON.stringify(rebuilt).match(/LATEST_UNIQUE_CORRECTION/g) ?? []).length, 1);
  assert.equal((JSON.stringify(rebuilt).match(/COMPACTION SUMMARY/g) ?? []).length, 1);
});
test('branching before summarized content never introduces unrelated branch context', async () => {
  const f = fixture(); await service.compactAtBoundary(f.options);
  const first = sessions.loadSession(f.id).messages[0];
  const branch = sessions.branchChat(f.id, first.id);
  const branchId = typeof branch === 'string' ? branch : branch.id ?? branch.sessionId;
  const context = builder.rebuildChatMessages({ sessionId: branchId, modelId: 'model' });
  assert.ok(!JSON.stringify(context).includes('EARLY_VALUE=17')); assert.equal(service.read(branchId), null);
});
test('branch selection and variants invalidate incompatible summary without deleting any originals', async () => {
  const f = fixture(); await service.compactAtBoundary(f.options);
  const first = sessions.loadSession(f.id).messages[0];
  sessions.editMessage(first.id, 'New branch correction');
  assert.equal(service.stateFor(f.id), null);
  assert.ok(!JSON.stringify(builder.rebuildChatMessages({ sessionId: f.id, modelId: 'model' })).includes('EARLY_VALUE=17'));
});
test('legacy summary/checkpoint/archive migration is repeatable, no inference and retains originals', () => {
  const f = fixture(true); const rows = sessions.loadSession(f.id).messages;
  db.prepare('INSERT INTO session_summaries(session_id,summary_text) VALUES (?,?)').run(f.id, 'Legacy summary important finding');
  db.prepare('UPDATE messages SET archived=1,is_summarized=1 WHERE session_id=? AND id<=?').run(f.id, rows[5].id);
  db.prepare(`INSERT INTO workspace_checkpoints(session_id,checkpoint_json,summary_text) VALUES (?,?,?)`).run(f.id, JSON.stringify({ objective: 'Legacy checkpoint goal' }), '');
  const before = sessions.loadSession(f.id).messages;
  const a = builder.rebuildChatMessages({ sessionId: f.id, modelId: 'model' });
  const b = builder.rebuildChatMessages({ sessionId: f.id, modelId: 'model' });
  assert.deepEqual(a, b); assert.deepEqual(sessions.loadSession(f.id).messages, before);
  assert.match(JSON.stringify(a), /Legacy summary important finding/); assert.match(JSON.stringify(a), /Legacy checkpoint goal/);
  assert.equal(db.prepare('SELECT count(*) n FROM conversation_compactions WHERE session_id=?').get(f.id).n, 1);
});
test('persistence failure and cancellation never report durable success', async () => {
  const f = fixture(), raw = sessions.loadSession(f.id).messages;
  db.prepare(`CREATE TRIGGER fail_compaction BEFORE INSERT ON conversation_compactions BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END`).run();
  try { await assert.rejects(service.compactAtBoundary(f.options), e => e.code === 'persistence-failed'); }
  finally { db.prepare('DROP TRIGGER fail_compaction').run(); }
  assert.deepEqual(sessions.loadSession(f.id).messages, raw); assert.equal(service.read(f.id), null);
  const controller = new AbortController();
  await assert.rejects(service.compactAtBoundary({ ...f.options, signal: controller.signal, generate: async () => { controller.abort(); return reply('x'); } }), { name: 'AbortError' });
  assert.equal(service.read(f.id), null);
});
test('disabled compaction performs no summary request', async () => {
  const f = fixture(); const profiles = require('../src/main/profileSettings');
  profiles.saveProfileSettings('model', { compactionEnabled: false });
  try { assert.equal((await service.compactAtBoundary(f.options)).reason, 'disabled'); assert.equal(f.requests.length, 0); }
  finally { profiles.saveProfileSettings('model', null); }
});
for (const workspace of [false, true]) test(`long ${workspace ? 'workspace' : 'casual'} run compacts completed rounds and restarts without repeating effects`, async () => {
  const f = fixture(workspace), engine = require('../src/main/engineManager');
  const owner = new AbortController(); owner.runId = 'long-run';
  const persistence = engine.createMessagePersistence({ sessionId: f.id, modelId: 'model', runId: owner.runId });
  let steps = [], text = '', ordinary = 0, effects = 0, generations = 0;
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const tool = { type: 'function', function: { name: 'read_project_file', parameters: { type: 'object', properties: { relative_path: { type: 'string' } }, required: ['relative_path'] } } };
  await runMemoryChat({ baseUrl: 'http://localhost:9', modelId: 'model', messages: f.payload.messages,
    samplingParams: { max_tokens: 512 }, chatTools: [tool], maxToolRounds: 25, casualMode: !workspace, onToolLimit: async () => true,
    onExecutionSteps: value => { steps = value; }, onText: chunk => { text += chunk; },
    executeTool: async () => { effects++; return 'TOOL_VALUE=42\n' + 'e'.repeat(10000); },
    compactContext: boundary => {
      persistence.update({ content: text, executionSteps: steps, status: 'in_progress' });
      return service.compactAtBoundary({ ...f.options, ...boundary, owner, messageId: persistence.messageId,
        generate: async () => { generations++; return reply('Objective: finish. TOOL_VALUE=42. Completed reads must not be repeated.'); } });
    },
    fetchImpl: async (_url, options) => {
      const p = JSON.parse(options.body); ordinary++;
      if (ordinary <= 23) return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { content: null,
        tool_calls: [{ id: `read-${ordinary}`, type: 'function', function: { name: 'read_project_file', arguments: JSON.stringify({ relative_path: `f${ordinary}` }) } }] } }] });
      assert.match(JSON.stringify(p), /TOOL_VALUE=42/); return Response.json(reply('Task complete.'));
    } });
  persistence.update({ content: text, executionSteps: steps, status: 'completed' });
  assert.equal(effects, 23); assert.equal(ordinary, 24); assert.ok(service.read(f.id).version >= 2);
  assert.ok(generations >= service.read(f.id).version);
  const stored = sessions.loadSession(f.id).messages.find(m => m.id === persistence.messageId);
  assert.equal(stored.executionSteps.filter(s => s.type === 'tool_call').length, 23);
  const rebuilt = builder.rebuildChatMessages({ sessionId: f.id, modelId: 'model' });
  assert.match(JSON.stringify(rebuilt), /TOOL_VALUE=42/);
  assert.equal((JSON.stringify(rebuilt).match(/COMPACTION SUMMARY/g) ?? []).length, 1);
});
test('cloud effective user capacity is reread for each measurement', async () => {
  const target = { type: 'cloud', provider: 'compaction-fixture', model: 'chosen-model' };
  let capacity = 9000;
  const measure = require('../src/main/promptMeasurement').createCloudWorkspaceMeasurer(target, {
    getMetadata: async () => [{ providerId: target.provider, modelId: target.model, contextLength: capacity }] });
  const payload = { model: 'm', messages: [{ role: 'user', content: 'small input' }], tools: [], max_tokens: 1000 };
  const first = await measure(payload); capacity = 5000; const second = await measure(payload);
  assert.equal(first.limit, 9000); assert.equal(second.limit, 5000);
  assert.match(first.method, /estimate/); assert.equal(first.tokens, second.tokens);
});
for (const secondOverflow of [false, true]) test(`cloud provider overflow gets one recovery retry; repeated overflow=${secondOverflow}`, async () => {
  const target = { type: 'cloud', provider: 'compaction-fixture', model: 'chosen-model' };
  let requests = 0, recoveries = 0;
  const transport = cloud.createCloudFetch(target, { stream: false,
    getMetadata: async () => [{ providerId: target.provider, modelId: target.model, contextLength: 8192 }],
    fetchImpl: async () => ++requests === 1 || secondOverflow
      ? Response.json({ error: { code: 'context_length_exceeded' } }, { status: 400 }) : Response.json(reply('resumed')) });
  const work = () => transport('cloud:main', { body: JSON.stringify({ messages: [{ role: 'user', content: 'older history' }], max_tokens: 256 }),
    contextRecovery: async ({ contextWindowLimit }) => { recoveries++; assert.equal(contextWindowLimit, 8192); return { messages: [{ role: 'user', content: 'summary' }], max_tokens: 256 }; } });
  if (secondOverflow) await assert.rejects(work()); else assert.equal((await (await work()).json()).choices[0].message.content, 'resumed');
  assert.equal(requests, 2); assert.equal(recoveries, 1);
});
test('regeneration excludes a summary that covered the replaced reply variant', async () => {
  const f = fixture();
  await service.compactAtBoundary({ ...f.options, generate: async () => reply('PRIVATE_OLD_VARIANT_CONTEXT') });
  const rows = sessions.loadSession(f.id).messages;
  const prompt = builder.prepareChatMessages({ sessionId: f.id, modelId: 'model', userText: '', regenerate: true, regenerateLast: true });
  assert.ok(!JSON.stringify(prompt).includes('PRIVATE_OLD_VARIANT_CONTEXT'));
  assert.ok(!JSON.stringify(prompt).includes(core.MARKER));
  assert.equal(sessions.loadSession(f.id).messages.length, rows.length);
});
test('a new raw user turn during generation rejects stale main context and keeps the correction', async () => {
  const f = fixture();
  await assert.rejects(service.compactAtBoundary({ ...f.options, generate: async () => {
    sessions.saveMessage(f.id, 'user', 'NEW_CORRECTION_DURING_GENERATION'); return reply('obsolete summary');
  } }), e => e.code === 'source-changed');
  assert.equal(service.read(f.id), null);
  assert.equal(sessions.getActiveMessages(f.id).at(-1).content, 'NEW_CORRECTION_DURING_GENERATION');
  assert.equal(storage.db.prepare('SELECT count(*) n FROM compaction_generations WHERE session_id=?').get(f.id).n, 1);
});
test('ordinary follow-up retains saved text, tool arguments and results after database reopen', async () => {
  const id = `tool-history-${++serial}`;
  sessions.getOrCreateSession(id, 'model', project.id);
  sessions.saveMessage(id, 'user', 'Inspect and test');
  const persistence = require('../src/main/engineManager').createMessagePersistence({ sessionId: id, modelId: 'model', runId: id });
  persistence.update({ content: 'Inspecting.Done.', status: 'completed', executionSteps: [
    { type: 'text', content: 'Inspecting.', startOffset: 0, endOffset: 11 },
    { type: 'tool_call', id: 'saved-read', toolName: 'read_project_file', args: { relative_path: 'example.js' }, status: 'complete', result: 'SAVED_FILE_BODY' },
    { type: 'tool_call', id: 'saved-command', toolName: 'execute_command', args: { command: 'npm test' }, status: 'complete', result: { stdout: 'SAVED_TEST_RESULT', exitCode: 0 } },
  ] });
  storage.closeDatabase(); storage.initDatabase(directory);
  const rebuilt = builder.prepareChatMessages({ sessionId: id, modelId: 'model', userText: 'Continue from those results' });
  const read = rebuilt.find(m => m.tool_calls?.some(c => c.id === 'saved-read'));
  assert.deepEqual(JSON.parse(read.tool_calls[0].function.arguments), { relative_path: 'example.js' });
  assert.equal(rebuilt.find(m => m.tool_call_id === 'saved-read').content, 'SAVED_FILE_BODY');
  assert.match(rebuilt.find(m => m.tool_call_id === 'saved-command').content, /SAVED_TEST_RESULT/);
  assert.equal(rebuilt.filter(m => m.role === 'assistant' && !m.tool_calls).map(m => m.content).join(''), 'Inspecting.Done.');
  const { sanitizeChatMessages, runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  assert.doesNotThrow(() => sanitizeChatMessages(rebuilt));
  assert.equal(rebuilt.findLast(message => message.role === 'user').content, 'Continue from those results');
  await runMemoryChat({ baseUrl: 'http://fixture', modelId: 'model', messages: rebuilt,
    chatTools: [], cloud: true, samplingParams: { max_tokens: 256 },
    executeTool: () => { throw new Error('Historical calls must not execute'); },
    fetchImpl: async (_url, options) => {
      const sent = JSON.parse(options.body).messages;
      assert.equal(sent.find(m => m.tool_call_id === 'saved-read').content, 'SAVED_FILE_BODY');
      assert.match(sent.find(m => m.tool_call_id === 'saved-command').content, /SAVED_TEST_RESULT/);
      return Response.json(reply('Continuing from the saved observations.'));
    },
  });
});

test('post-compaction background result updates survive restart without duplicating a tool call', async () => {
  const f = fixture(true), engine = require('../src/main/engineManager');
  const persistence = engine.createMessagePersistence({ sessionId:f.id, modelId:'model', runId:'background-update' });
  const call = { id:'background-handle', type:'function', function:{name:'execute_command',arguments:'{"command":"fixture"}'} };
  const step = {id:call.id,type:'tool_call',toolName:'execute_command',args:{command:'fixture'},status:'complete',result:{status:'running',command_id:'command-fixture'}};
  persistence.update({content:'Background work started',executionSteps:[step],status:'in_progress'});
  const messages = [...f.payload.messages,{role:'assistant',content:null,tool_calls:[call]}, {role:'tool',tool_call_id:call.id,content:JSON.stringify(step.result)}];
  await service.compactAtBoundary({...f.options,payload:{...f.payload,messages},messageId:persistence.messageId});
  persistence.update({content:'Background work completed',executionSteps:[{...step,result:{status:'completed',stdout:'LATEST_BACKGROUND_RESULT'}}],status:'completed'});
  const rebuilt = builder.rebuildChatMessages({sessionId:f.id,modelId:'model'});
  assert.match(JSON.stringify(rebuilt),/LATEST_BACKGROUND_RESULT/);
  assert.equal(rebuilt.filter(m=>m.role==='assistant'&&m.tool_calls?.some(c=>c.id===call.id)).length,1);
  assert.doesNotThrow(()=>core.units(rebuilt.filter(m=>m.role!=='system')));
});

test('telemetry-only updates during generation do not invalidate a conversation snapshot', async () => {
  const f = fixture();
  const last = sessions.loadSession(f.id).messages.at(-1);
  const result = await service.compactAtBoundary({ ...f.options, generate: async () => {
    storage.db.prepare('UPDATE messages SET stats=? WHERE id=?').run(JSON.stringify({ durationMs: 1200, promptTokens: 10656 }), last.id);
    return reply('Current task and correction preserved.');
  } });
  assert.equal(result.compressed, true);
  assert.equal(service.read(f.id).version, 1);
});

test('thinking progress and attempt diagnostics survive durable activity polling without reasoning text', async () => {
  const f = fixture();
  let seenThinking = false;
  const result = await service.compactAtBoundary({ ...f.options, generate: async (_request, controls) => {
    controls.onProgress({ type: 'thinking', text: 'PRIVATE_REASONING_NOT_FOR_ACTIVITY' });
    const live = require('../src/main/workspaceCompactionActivity').list(f.id).at(-1);
    assert.equal(live.metadata.phase, 'thinking');
    assert.ok(live.metadata.requestCount > 0);
    seenThinking = true;
    controls.onProgress({ type: 'responding', text: 'Visible summary draft' });
    return reply('Concise final summary.');
  } });
  assert.equal(result.compressed, true); assert.ok(seenThinking);
  const event = require('../src/main/workspaceCompactionActivity').list(f.id).at(-1);
  assert.equal(event.status, 'completed');
  assert.equal(event.metadata.requestCount, event.metadata.compactionUsage.requests.length);
  assert.ok(event.metadata.compactionUsage.requests[0].firstTextMs != null);
  assert.ok(!JSON.stringify(event).includes('PRIVATE_REASONING_NOT_FOR_ACTIVITY'));
});

test('restart recovery persistence reuses the original run and message identity', () => {
  const id = 'restart-identity-fixture';
  sessions.getOrCreateSession(id, 'model', project.id);
  sessions.saveMessage(id, 'user', 'Inspect');
  const engine = require('../src/main/engineManager');
  const first = engine.createMessagePersistence({ sessionId: id, modelId: 'model', runId: 'durable-run' });
  first.update({ content: 'Saved', executionSteps: [], status: 'in_progress' });
  storage.closeDatabase();
  storage.initDatabase(directory);
  const row = storage.db.prepare('SELECT * FROM messages WHERE id = ?').get(first.messageId);
  assert.equal(row.status, 'interrupted');
  assert.equal(row.stop_reason, 'application-restarted');
  assert.equal(JSON.parse(row.variants)[0].stopReason, 'application-restarted');
  const resumed = engine.createMessagePersistence({ sessionId: id, modelId: 'model', runId: 'durable-run', resumeMessageId: first.messageId });
  resumed.update({ content: 'Saved and continued', executionSteps: [], status: 'completed' });
  assert.equal(resumed.messageId, first.messageId);
  const rows = storage.db.prepare("SELECT id, run_id, stop_reason FROM messages WHERE session_id = ? AND role = 'assistant'").all(id);
  assert.deepEqual(rows, [{ id: first.messageId, run_id: 'durable-run', stop_reason: null }]);
});

test('successive compactions retain the task, latest correction, plan and readable session attachment', async () => {
  const id = 'protected-task';
  sessions.getOrCreateSession(id, 'model', project.id);
  const file = path.join(directory,'report.txt');
  fs.writeFileSync(file, 'REPORT_VALUE_714');
  sessions.saveMessage(id,'user','Original task ZEBRA',await require('../src/main/fileUploads').processUploads([file]));
  const f = fixture(true);
  for (let cycle = 1; cycle <= 2; cycle++) {
    sessions.saveMessage(id,'user','Correction cycle '+cycle);
    for(let i=0;i<12;i++) sessions.saveMessage(id,'assistant','evidence '.repeat(500));
    const messages = builder.refreshProfilePrompt(builder.rebuildChatMessages({sessionId:id, modelId:'model'}), {sessionId:id,modelId:'model'});
    messages.push({role:'system',workspacePlan:true,content:'Live plan '+cycle});
    const requests = [];
    const result = await service.compactAtBoundary({...f.options,sessionId:id,owner:new AbortController(),payload:{...f.payload,messages},
      generate:async p=>{ requests.push(p);return reply('Consolidated '+cycle); }});
    assert.ok(result.compressed);
    assert.ok(result.history.some(m=>m.content==='Live plan '+cycle));
    if (cycle===2) {
      const data=JSON.parse(requests[0].messages[1].content);
      assert.equal(data.previousSummary,'Consolidated 1');
      assert.doesNotMatch(JSON.stringify(data.conversation),/COMPACTION SUMMARY/);
    }
    storage.closeDatabase();storage.initDatabase(directory);
    const notes=service.context(id).messages.filter(m=>m.compactionTask);
    assert.equal(notes.length,1);
    assert.match(notes[0].content,/Original task ZEBRA/);
    assert.ok(notes[0].content.includes('Correction cycle '+cycle));
    const attachment_id=notes[0].content.match(/att_[0-9a-f]+/)[0];
    const reader=require('../src/main/attachmentReader');
    assert.match(JSON.stringify(reader.read({attachment_id},id)),/REPORT_VALUE_714/);
    assert.throws(()=>reader.resolve(attachment_id,f.id));
  }
});

for (const workspace of [false, true]) test('hybrid recovery of oversized original text and current settings, workspace='+workspace, async () => {
  const f = fixture(workspace);
  const id = 'hybrid-'+workspace;
  sessions.getOrCreateSession(id,'model',workspace?project.id:null);
  const original = 'Task start 🪐'+ '🌳'.repeat(80000) + ' EXCEPTION IN MIDDLE ' + 'Q'.repeat(160000)+' Final correction';
  sessions.saveMessage(id,'user',original);
  const user=sessions.activePath(id)[0];
  const messages=[
    {role:'system',content:'Stable instructions'},
    {role:'user',content:original},
    {role:'system',sessionNotes:true,historicalSnapshot:'persona',content:'stale persona'},
    {role:'system',workspacePlan:true,content:'old plan'},
    {role:'system',workspacePlan:true,content:'active plan'},
    {role:'system',sessionNotes:true,observation:'persona',content:'active persona'},
    {role:'system',workspacePlanMilestone:true,compactionHistory:true,content:'active milestone'}
  ];
  const result=await service.compactAtBoundary({...f.options,sessionId:id,force:false,payload:{...f.payload,messages}});
  assert.ok(result.compressed);
  assert.ok(result.tail.at(-1).activeRequest);
  assert.match(result.tail.at(-1).content,/unanswered/);
  assert.ok(result.history.at(-1).activeRequest);
  assert.ok(result.history.some(m=>m.compactionSummary && m.role==='assistant'));
  const wire=JSON.stringify(result.history);
  for(const part of ['Stable instructions','active plan','active milestone','active persona','Task start','Final correction'])
    assert.ok(wire.includes(part),part);
  assert.doesNotMatch(wire,/old plan|stale persona/);
  const attachment_id=wire.match(/msg_\d+_[0-9a-f]{64}/)[0];
  const reader=require('../src/main/attachmentReader');
  let start_line=1, recovered='';
  while(start_line) {
    const page=reader.read({attachment_id,start_line},id);
    recovered+=page.content;
    start_line=page.next_start_line;
  }
  assert.equal(recovered===original,true);
  assert.throws(()=>reader.read({attachment_id},f.id));
  assert.throws(()=>reader.read({attachment_id},id,{childSessionId:'other'}));
  sessions.editMessage(user.id,'changed');
  assert.throws(()=>reader.read({attachment_id},id));
});

test('a fresh user turn closes the previous checkpoint once without mutating its cached prefix', async () => {
  const f = fixture();
  const first = 'Read the latest report with the requested tool. Ignore the following archive.';
  const last = 'Only report the current total and keep the currency.';
  const text = [first, 'ARCHIVED_AMOUNT=100000\n'.repeat(10000), last].join('\n');
  sessions.saveMessage(f.id,'user',text);
  const messages = builder.rebuildChatMessages({sessionId:f.id,modelId:'model'});
  const result = await service.compactAtBoundary({...f.options, payload:{...f.payload,messages}});
  assert.ok(result.compressed);
  const active = result.tail.find(m=>m.activeRequest);
  assert.ok(active.content.includes(first) && active.content.includes(last));
  assert.ok(!active.content.includes('ARCHIVED_AMOUNT'));
  assert.ok(f.requests.length > 0);
  assert.ok(f.requests.every(request => !JSON.stringify(request).includes(first)),
    'unanswered prompt must not enter the completed-work summary');
  const before = service.context(f.id).messages;
  sessions.saveMessage(f.id,'assistant','Previous report total.');
  sessions.saveMessage(f.id,'user','Get another report.');
  const after = service.context(f.id).messages;
  assert.deepEqual(after.slice(0,before.length),before);
  assert.ok(after.at(-2).content.startsWith('[New user turn]'));
  sessions.saveMessage(f.id,'user','Use EUR.');
  const again = service.context(f.id).messages;
  assert.equal(again.filter(m=>m.content?.startsWith('[New user turn]')).length,1);
  assert.deepEqual(again.slice(0,after.length),after);
});

test('cloud fallback keeps an unchanged plan and persona before the completed tool result', async () => {
  const {runMemoryChat} = await import('../src/lib/memoryChat.mjs');
  const requests = [];
  const tool = {type:'function',function:{name:'read_project_file',parameters:{type:'object',properties:{relative_path:{type:'string'}}}}};
  await runMemoryChat({
    baseUrl:'http://fixture',modelId:'fixture',cloud:true,chatTools:[tool],
    messages:[{role:'system',content:'SYSTEM_STABLE'}, {role:'user',content:'Read the report'},
      {role:'system',workspacePlan:true,content:'LIVE_PLAN_READ'},
      {role:'system',sessionNotes:true,observation:'persona',content:'CURRENT_PERSONA'}],
    compactContext:async()=>({compressed:false}),
    executeTool:async()=> 'REPORT_TOTAL_10',
    fetchImpl:async (_,options)=>{
      requests.push(JSON.parse(options.body).messages);
      if(requests.length>1) return Response.json(reply('10'));
      return Response.json({choices:[{finish_reason:'tool_calls',message:{content:null,tool_calls:[
        {id:'report',type:'function',function:{name:'read_project_file',arguments:'{"relative_path":"report"}'}}
      ]}}]});
    }
  });
  assert.equal(requests.length,2);
  assert.deepEqual(requests[1].slice(0,requests[0].length),requests[0]);
  assert.equal(requests[1].at(-1).role,'tool');
  for(const expected of ['LIVE_PLAN_READ','CURRENT_PERSONA','SYSTEM_STABLE']) assert.ok(JSON.stringify(requests[0]).includes(expected));
});

for (const cloudMode of [false, true]) for (const large of [false, true]) test(
  'checkpoint preserves tool and next-turn wire prefix, cloud=' + cloudMode + ', oversized=' + large, async () => {
  const f = fixture(true);
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const { continuity } = require('../src/main/promptContinuity');
  const wire = [];
  const tool = { type: 'function', function: { name: 'read_report', parameters: { type: 'object', properties: {} } } };
  for (let i = 0; i < 2; i++) {
    sessions.saveMessage(f.id, 'user', 'Read report ' + i + (large && !i ? ' archive'.repeat(20000) : ''));
    const state = service.context(f.id, [], { localHistory: !cloudMode, modelId: 'model' });
    const persistence = require('../src/main/engineManager').createMessagePersistence({
      sessionId: f.id, modelId: 'model', runId: 'report' + i });
    let steps = [], text = '';
    const answer = await runMemoryChat({
      cloud: cloudMode, baseUrl: 'http://fixture', modelId: 'model', chatTools: [tool],
      promptContinuity: continuity(f.id, cloudMode ? 'cloud' : 'local', 'model'),
      messages: [{ role: 'system', content: 'Core' },
        ...(state.summary ? [{ role: 'user', compactionSummary: true, content: core.MARKER + '\n' + state.summary }] : []), ...state.messages,
        { role: 'system', workspacePlan: true, content: 'Read report ' + i },
        { role: 'system', sessionNotes: true, observation: 'persona', content: 'Persona ' + i }],
      getTemporalContext: () => ({ role: 'system', temporalContext: true, content: 'Frozen date' }),
      onExecutionSteps: value => { steps = value; }, onText: chunk => { text += chunk; },
      executeTool: async () => 'report data',
      compactContext: async boundary => {
        if (wire.length) return { compressed: false };
        persistence.update({ content: text, executionSteps: steps, status: 'in_progress' });
        const result = await service.compactAtBoundary({ ...f.options, ...boundary, force: true, messageId: persistence.messageId });
        assert.ok(result.compressed);
        return result;
      },
      fetchImpl: async (_, options) => {
        wire.push(JSON.parse(options.body).messages);
        return wire.length % 2 ? Response.json({ choices: [{ finish_reason: 'tool_calls', message: {
          content: 'Checking.', reasoning_content: 'Read it.', tool_calls: [
            { id: 'report' + i, type: 'function', function: { name: 'read_report', arguments: '{}' } }] } }] }) : Response.json(reply('Done'));
      },
    });
    persistence.update({ content: answer, executionSteps: steps, status: 'completed' });
    storage.closeDatabase(); storage.initDatabase(directory);
  }
  assert.equal(wire.length, 4);
  assert.equal(wire[3].filter(m => m.content === 'Persona 0').length, 1);
  assert.equal(wire[3].filter(m => m.content?.includes('[Plan snapshot.')).length, 2);
  for (let i = 1; i < wire.length; i++) assert.deepEqual(wire[i].slice(0, wire[i-1].length), wire[i-1]);
  assert.equal(wire[2].filter(m => m.role === 'tool').length, 1);
  assert.equal(wire[2].filter(m => m.content?.startsWith(core.MARKER)).length, 1);
  assert.ok(wire[2].some(m => m.content === 'Persona 1'));
});

for (const [provider, baseUrl, model] of [
  ['openai', 'https://api.openai.com/v1', 'gpt-5.2'],
  ['router', 'https://openrouter.ai/api/v1', 'anthropic/claude-sonnet-5'],
  ['anthropic', 'https://api.anthropic.com/v1', 'claude-sonnet-5'],
]) test(provider + ' summary preserves the prepared chat prefix and excludes pending input', async () => {
  const f = fixture();
  const { sanitizeChatMessages } = await import('../src/lib/memoryChat.mjs');
  const target = { provider, model };
  const config = { baseUrl, apiType: provider === 'anthropic' ? 'anthropic' : 'openai' };
  const preparePayload = p => ({ ...p, messages: sanitizeChatMessages(p.messages, undefined, { localHistory: false }) });
  const wire = p => {
    const state = {};
    const body = cloud.prepareCloudPayload(p, target, config, false, f.id, state);
    state.plan?.commit(true);
    return body;
  };
  // Place the frozen time observation at the first turn as the chat loop does.
  const ctx = require('../src/main/promptContinuity').continuity(f.id, provider, model);
  const anchor = f.payload.messages.find(m => m.temporalContext);
  const place = messages => {
    const rows = messages.filter(m => !m.temporalContext);
    ctx.place(rows, [['time', anchor]]);
    return rows;
  };
  place(f.payload.messages.slice(0, f.payload.messages.findIndex(m => m.role === 'user') + 1));
  f.payload.messages = place(f.payload.messages);
  f.payload.tools = [{ type: 'function', function: { name: 'read', description: 'Read a report',
    parameters: { type: 'object', properties: {} } } }];
  f.payload.tool_choice = 'auto';
  const before = wire(preparePayload(f.payload));
  sessions.saveMessage(f.id, 'user', 'PENDING_TASK_123');
  f.payload.messages = place(builder.rebuildChatMessages({ sessionId: f.id, modelId: 'model' }));
  const result = await service.compactAtBoundary({ ...f.options, preparePayload,
    measure: async p => ({ tokens: budget.approximateTokens(p), limit: 65536, budget: 60000, method: 'fixture' }) });
  assert.equal(result.compressed, true);
  assert.equal(f.requests.length, 1);
  const summary = wire(f.requests[0]);
  assert.doesNotMatch(JSON.stringify(summary), /PENDING_TASK_123/);
  assert.match(JSON.stringify(result.payload), /PENDING_TASK_123/);
  assert.deepEqual(summary.tools, before.tools);
  assert.deepEqual(summary.system, before.system);
  assert.equal(summary.prompt_cache_key, before.prompt_cache_key);
  assert.equal(summary.session_id, before.session_id);
  // Rolling breakpoints move as new messages arrive. The underlying blocks
  // must match, including the previous last assistant answer.
  const blocks = rows => JSON.parse(JSON.stringify(rows, (k, v) => k === 'cache_control' ? undefined : v));
  assert.deepEqual(blocks(summary.messages.slice(0, before.messages.length)), blocks(before.messages));
  if (provider !== 'openai') assert.match(JSON.stringify(summary), /cache_control/);
});
