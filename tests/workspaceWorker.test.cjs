'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const handlers = new Map();
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-worker-'));
const root = path.join(directory, 'workspace'); fs.mkdirSync(root);
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, Notification: { isSupported: () => false },
    ipcMain: { handle: (name, handler) => handlers.set(name, handler), removeHandler: name => handlers.delete(name) } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db'); database.initDatabase(directory);
const project = require('../src/main/projectManager').createProject({ name: 'Worker fixture', root_path: root, custom_instructions: 'Preserve unrelated changes.' });
const runtime = require('../src/main/subagents');
const children = require('../src/main/subagents/sessionManager');
const workers = require('../src/main/subagents/workerContext');
const contexts = require('../src/main/lspExecutionContext');
const { executeChildTool } = require('../src/main/subagents/agentLoop');
const { executeSpawnSubagent } = require('../src/main/tools/subagent');
const engine = { provider: 'local', port: 9, modelId: 'worker-fixture', contextLength: 32768 };
let serial = 0;
function parent(mode = 'workspace_write') {
  const id = `worker-parent-${++serial}`;
  require('../src/main/sessionManager').getOrCreateSession(id, engine.modelId, project.id);
  return contexts.createContext(id, mode, `main-run-${serial}`);
}
function liveChild(mode = 'workspace_write', profile = 'workspace_worker', requestApproval = null) {
  const owner = parent(mode);
  const child = children.createSession({ parentSessionId: owner.sessionId });
  child.profile = profile;
  children.startSession(child);
  contexts.authorizeChild(child, owner);
  workers.bind(child, owner, requestApproval);
  return { owner, child };
}
const call = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const reply = (content, calls) => Response.json({ choices: [{ finish_reason: calls ? 'tool_calls' : 'stop', message: { role: 'assistant', content, ...(calls ? { tool_calls: calls } : {}) } }], usage: { prompt_tokens: 100, completion_tokens: 30 } });
const execute = (child, name, args, signal) => executeChildTool({ session: child, name, rawArguments: JSON.stringify(args), rootPath: root, signal, executionContext: contexts.childContext(child) });
test.after(() => { database.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });

test('worker preserves approval expiry as a failed tool result without executing the command', async () => {
  const { child } = liveChild('ask_approval', 'workspace_worker', async () => {
    throw Object.assign(new Error('Approval expired without a user decision.'), {
      code: 'APPROVAL_EXPIRED', approvalOutcome: 'expired', executionStarted: false,
    });
  });
  const output = await execute(child, 'execute_command', { command: 'touch approval-must-not-run.txt' });
  assert.ok(output.startsWith('Error: '));
  const details = JSON.parse(output.slice('Error: '.length));
  assert.equal(details.code, 'APPROVAL_EXPIRED');
  assert.equal(details.approvalOutcome, 'expired');
  assert.equal(details.executionStarted, false);
  assert.equal(fs.existsSync(path.join(root, 'approval-must-not-run.txt')), false);
});

test('a worker waiting for approval pauses its active deadline and exposes waiting state', async () => {
  const deadlines = require('../src/main/subagents/executionDeadline');
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const { child } = liveChild('ask_approval', 'workspace_worker', () => {
    entered(); return new Promise(resolve => { release = resolve; });
  });
  let now = 0, serial = 0;
  const callbacks = new Map();
  const deadline = deadlines.armExecutionDeadline(child, { maxRuntimeMs: 100 }, { clock: () => now,
    timers: { setTimeout: callback => { callbacks.set(++serial, callback); return serial; }, clearTimeout: id => callbacks.delete(id) } });
  try {
    const result = execute(child, 'execute_command', { command: 'touch waiting-must-not-run.txt' }, deadline.signal);
    await started;
    assert.equal(child.pendingApproval.state, 'awaiting_approval');
    assert.equal(callbacks.size, 0, 'execution deadline is disarmed during human waiting');
    now = 10000;
    assert.equal(deadline.remainingMs(), 100);
    release(false);
    assert.match(await result, /approval denied/);
    assert.equal(child.pendingApproval, null);
    assert.equal(callbacks.size, 1, 'remaining active time resumes after the decision');
    assert.equal(deadline.signal.aborted, false);
    assert.equal(fs.existsSync(path.join(root, 'waiting-must-not-run.txt')), false);
  } finally { deadline.clear(); deadlines.releaseExecutionDeadline(child.id); }
});

test('worker deletion requires recoverable bytes and reports failures to the owning main run', async () => {
  const recovery = require('../src/main/recoveryStore');
  const deferred = require('../src/main/deferredRunActions');
  const { child, owner } = liveChild();
  const file = path.join(root, 'worker-delete.txt');
  fs.writeFileSync(file, 'recover this worker deletion');
  deferred.begin(owner.sessionId, 'worker-recovery-test');
  const capture = recovery.captureOperation;
  recovery.captureOperation = async () => { throw Error('storage unavailable'); };
  try {
    const result = await execute(child, 'delete_project_file', { path: 'worker-delete.txt' });
    assert.match(result, /RECOVERY_CAPTURE_FAILED/);
    assert.equal(fs.existsSync(file), true);
    assert.equal(deferred.list(owner.sessionId, 'worker-recovery-test').length, 1);
  } finally { recovery.captureOperation = capture; }
  try {
    const result = JSON.parse(await execute(child, 'delete_project_file', { path: 'worker-delete.txt' }));
    assert.equal(result.success, true);
    assert.equal(fs.existsSync(file), false);
    assert.equal(deferred.list(owner.sessionId, 'worker-recovery-test').length, 0, 'resolved recovery failure is not reported as unfinished');
    await recovery.restoreCheckpoint(result.recoveryCheckpointId, { force: true, preRestore: false });
    assert.equal(fs.readFileSync(file, 'utf8'), 'recover this worker deletion');
  } finally { deferred.end(owner.sessionId, 'worker-recovery-test'); }
});

test('a spawned worker edits real files, runs a real failing test, and persists its profile/evidence', async () => {
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'Use focused checks and preserve fixture.txt.');
  fs.writeFileSync(path.join(root, 'fixture.txt'), 'unrelated work');
  const owner = parent('full_access');
  const payloads = [];
  const queue = [reply('', [call('edit', 'write_project_file', { relative_path: 'worker.txt', content: 'implemented' })]),
    reply('', [call('test', 'execute_command', { command: 'printf verification-failed; exit 7' })]), reply('Implemented worker.txt. Verification failed with exit 7.')];
  const run = runtime.runInvestigation;
  let childId;
  runtime.runInvestigation = options => run({ ...options, fetchImpl: async (_url, options) => {
    payloads.push(JSON.parse(options.body)); assert.ok(queue.length); return queue.shift();
  } });
  try {
    const result = await executeSpawnSubagent({ task: 'Implement the assigned file and run verification.', investigate: true,
      profile: 'workspace_worker', parentSessionId: owner.sessionId, rootPath: '/untrusted-root', executionContext: owner, engine, onSpawn: id => { childId = id; } });
    assert.match(result, /exit 7/);
    assert.equal(fs.readFileSync(path.join(root, 'worker.txt'), 'utf8'), 'implemented');
    assert.equal(fs.readFileSync(path.join(root, 'fixture.txt'), 'utf8'), 'unrelated work');
    assert.match(payloads[0].messages[0].content, /Use focused checks/);
    const names = payloads[0].tools.map(t => t.function.name);
    assert.ok(names.includes('edit_project_files') && names.includes('execute_command') && names.includes('read_child_history'));
    for (const name of ['spawn_sub_agent', 'update_plan', 'save_memory', 'manage_mcp_servers']) assert.ok(!names.includes(name));
    assert.equal(payloads[0].tools.find(t => t.function.name === 'execute_command').function.parameters.properties.background, undefined);
    const child = children.getSession(childId);
    assert.ok(child.rawContext.some(m => m.role === 'tool' && m.content.includes('verification-failed')));
    assert.equal(runtime.getChildTranscript(childId).profile, 'workspace_worker');
    assert.equal(require('../src/main/subagents/persistence').readPersistedTranscript(childId).profile, 'workspace_worker');
    const totals = child.budgetState.toolCalls;
    children.deleteSession(childId);
    assert.throws(() => runtime.recoverChild(childId, { parentSessionId: owner.sessionId, rootPath: directory, verifyOwner: true }), /workspace changed/);
    assert.equal(runtime.recoverChild(childId, { parentSessionId: owner.sessionId, verifyOwner: true }).recovered, true);
    const restored = children.getSession(childId);
    assert.equal(workers.profileOf(restored), 'workspace_worker');
    assert.equal(restored.budgetState.toolCalls, totals);
    assert.equal(restored.status, 'completed', 'recovery does not execute work');
    assert.throws(() => workers.authority({ ...restored }), /authorization is no longer valid/);
    const provider = require('../src/main/subagents/providers/localProvider');
    const completion = provider.chatCompletion;
    const followups = [reply('', [call('continued-edit', 'write_project_file', { relative_path: 'continued.txt', content: 'same child' })]), reply('Continued the same worker.')];
    provider.chatCompletion = options => completion({ ...options, fetchImpl: async () => { assert.ok(followups.length); return followups.shift(); } });
    try {
      const settled = new Promise((resolve, reject) => {
        const timer = setTimeout(() => { runtime.backgroundEvents.off('completed', done); reject(new Error('continuation did not settle')); }, 3000);
        const done = event => { if (event.childSessionId === childId) { clearTimeout(timer); runtime.backgroundEvents.off('completed', done); resolve(); } };
        runtime.backgroundEvents.on('completed', done);
      });
      runtime.sendMessage(childId, 'Write continued.txt as the next assigned step.', { parentSessionId: owner.sessionId });
      await settled;
      assert.equal(fs.readFileSync(path.join(root, 'continued.txt'), 'utf8'), 'same child');
      assert.equal(restored.budgetState.toolCalls, totals + 1, 'continuation preserves consumption');
    } finally { provider.chatCompletion = completion; }
    children.deleteSession(childId); contexts.forget(owner.sessionId);
    runtime.recoverChild(childId, { parentSessionId: owner.sessionId, verifyOwner: true });
    const cold = children.getSession(childId);
    assert.equal(workers.profileOf(cold), 'workspace_worker');
    assert.equal(contexts.currentMode(owner.sessionId), 'read_only', 'recovery cannot restore Full Access');
  } finally { runtime.runInvestigation = run; fs.unlinkSync(path.join(root, 'AGENTS.md')); }
});

test('read-only main permissions block worker edits and commands, including direct attempts', async () => {
  const { child } = liveChild('read_only');
  assert.match(await execute(child, 'write_project_file', { relative_path: 'denied.txt', content: 'no' }), /Read Only/);
  assert.match(await execute(child, 'execute_command', { command: 'printf forbidden' }), /Read Only/);
  assert.equal(fs.existsSync(path.join(root, 'denied.txt')), false);
});

test('workspace edits retain containment; Full Access and live revocation match the main agent', async () => {
  const { child, owner } = liveChild();
  assert.match(await execute(child, 'write_project_file', { relative_path: '../escaped.txt', content: 'no' }), /escapes/);
  assert.equal(fs.existsSync(path.join(directory, 'escaped.txt')), false);
  await contexts.setMode(owner.sessionId, 'full_access');
  assert.match(await execute(child, 'execute_command', { command: 'printf inherited-host-authority' }), /inherited-host-authority/);
  await contexts.setMode(owner.sessionId, 'read_only');
  assert.match(await execute(child, 'write_project_file', { relative_path: 'revoked.txt', content: 'no' }), /Read Only/);
  assert.equal(fs.existsSync(path.join(root, 'revoked.txt')), false);
});

test('supervised commands use approval; a downgrade invalidates a pending child approval', async () => {
  let prompts = 0, approve;
  const { child, owner } = liveChild('ask_approval', 'workspace_worker', payload => {
    prompts++; assert.equal(payload.childSessionId, child.id);
    return new Promise(resolve => { approve = resolve; });
  });
  const result = execute(child, 'execute_command', { command: 'printf should-not-run > pending.txt' });
  const until = Date.now() + 2000;
  while (!approve && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(approve, 'approval was requested');
  await contexts.setMode(owner.sessionId, 'read_only'); approve(true);
  assert.match(await result, /Permission changed|Permission revoked/);
  assert.equal(prompts, 1); assert.equal(fs.existsSync(path.join(root, 'pending.txt')), false);
});

test('reviewers can verify but cannot call native edits; research stays read-only', async () => {
  const { child } = liveChild('full_access', 'reviewer');
  assert.match(await execute(child, 'write_project_file', { relative_path: 'reviewer-edit.txt', content: 'no' }), /not available/);
  assert.match(await execute(child, 'run_tests', { command: 'printf reviewer-verified' }), /reviewer-verified/);
  const research = liveChild('full_access', 'research').child;
  assert.match(await execute(research, 'execute_command', { command: 'printf forbidden' }), /not available/);
});

test('a worker cannot detach commands, spawn agents, or mint authority from serialized identity', async () => {
  const { child, owner } = liveChild('full_access');
  assert.match(await execute(child, 'execute_command', { command: 'printf forbidden', background: true }), /background process options/);
  assert.match(await execute(child, 'spawn_sub_agent', { task: 'nested', investigate: true }), /not available/);
  const forged = children.createSession({ parentSessionId: owner.sessionId }); forged.profile = 'workspace_worker'; children.startSession(forged);
  assert.throws(() => workers.bind(forged, { sessionId: owner.sessionId, permissionMode: 'full_access' }), /authorized parent/);
  assert.match(await execute(forged, 'write_project_file', { relative_path: 'forged.txt', content: 'no' }), /authorization is no longer valid/);
  await assert.rejects(executeSpawnSubagent({ task: 'work', investigate: true, profile: 'workspace_worker', engine }), /authorized parent/);
});

test('child command cancellation stops its process tree while a sibling can still execute', async () => {
  const { child } = liveChild('full_access');
  const sibling = liveChild('full_access').child;
  const controller = new AbortController();
  const pending = execute(child, 'execute_command', { command: 'printf started > cancel-started.txt; sleep 20; printf escaped > cancel-late.txt' }, controller.signal);
  // Attach rejection handling before aborting; cancellation must not become an
  // unhandled rejection while the sibling finishes its command.
  const cancelled = assert.rejects(pending, error => error.name === 'AbortError');
  const until = Date.now() + 3000;
  while (!fs.existsSync(path.join(root, 'cancel-started.txt')) && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 10));
  try {
    assert.ok(fs.existsSync(path.join(root, 'cancel-started.txt')), 'real command reached execution');
    assert.match(await execute(sibling, 'execute_command', { command: 'printf sibling-alive' }), /sibling-alive/);
  } finally { controller.abort(); }
  await cancelled;
  assert.equal(fs.existsSync(path.join(root, 'cancel-late.txt')), false);
});

test('workspace command authorization is the existing main-agent sandbox grant', async () => {
  const { child, owner } = liveChild('workspace_write');
  const tools = require('../src/main/tools/agentTools');
  const executeAgentTool = tools.executeAgentTool;
  let received;
  tools.executeAgentTool = async options => { received = options; return { stdout: 'dispatch observed', exitCode: 0 }; };
  try {
    const output = await execute(child, 'execute_command', { command: 'printf sandboxed' });
    assert.match(output, /dispatch observed/);
    assert.equal(received.sessionId, owner.sessionId);
    assert.equal(received.permissionMode, 'workspace_write');
    assert.equal(received.rootPath, root);
    assert.equal(received.approval.executionProfile, 'bwrap_workspace');
    assert.equal(received.approval.commandUncontained, false);
    // Consume the real native grant: no child-specific approval or sandbox.
    require('../src/main/nativeExecutionPolicy').consume(received.approval, {
      name: 'execute_command', args: JSON.parse(received.arguments), sessionId: owner.sessionId,
      project, mode: 'workspace_write', policyRevision: contexts.revision(owner.sessionId),
      executionProfile: received.approval.executionProfile, commandUncontained: false, approved: received.approval.approved,
    });
  } finally { tools.executeAgentTool = executeAgentTool; }
});

test('standalone worker approvals use the owning chat and reject another sender response', async () => {
  const mcp = require('../src/main/mcpManager');
  const originals = Object.fromEntries(['init', 'reload', 'load', 'getTools'].map(key => [key, mcp[key]]));
  mcp.init = async () => {}; mcp.reload = async () => {}; mcp.load = async () => {}; mcp.getTools = () => [];
  const owner = parent('ask_approval');
  const sender = new EventEmitter(); sender.isDestroyed = () => false;
  const other = new EventEmitter(); other.isDestroyed = () => false; other.send = () => {};
  let approval, responseTask, autoRevoke = false;
  sender.send = (channel, payload) => {
    if (channel !== 'engine:request-tool-approval' || payload.resolved) return;
    approval = payload;
    responseTask = (async () => {
      const snapshot = await handlers.get('engine:list-tool-approvals')({ sender }, { sessionId: owner.sessionId });
      assert.equal(snapshot.pending.length, 1);
      assert.equal(snapshot.pending[0].worker.role, 'workspace_worker');
      assert.equal(snapshot.pending[0].worker.id, payload.args.delegated_worker);
      await handlers.get('engine:tool-approval-shown')({ sender }, { approvalId: payload.approvalId });
      if (autoRevoke) {
        await handlers.get('engine:set-permission-mode')({ sender }, { sessionId: owner.sessionId, permissionMode: 'read_only' });
        return;
      }
      await assert.rejects(handlers.get('engine:tool-approval-response')({ sender: other }, { ...payload, action: 'allow' }), /no longer pending/);
      await handlers.get('engine:tool-approval-response')({ sender }, { ...payload, action: 'deny' });
    })();
  };
  const dispose = require('../src/main/ipcHandlers').registerIpcHandlers({ isTrustedSender: () => true,
    getEngineConfig: () => ({ port: 9, modelPath: engine.modelId, activeModelConfig: { contextLength: 32768 } }), beginEngineRequest: () => () => {} });
  const run = runtime.runInvestigation;
  const queue = [reply('', [call('approval-command', 'execute_command', { command: 'printf should-not-run > ipc-denied.txt' })]), reply('The command was denied; no verification was performed.')];
  runtime.runInvestigation = options => run({ ...options, fetchImpl: async () => { assert.ok(queue.length); return queue.shift(); } });
  try {
    const result = await handlers.get('agent:execute-tool')({ sender }, { name: 'spawn_sub_agent',
      arguments: { task: 'Verify the fixture.', investigate: true, profile: 'workspace_worker' },
      sessionId: owner.sessionId, permissionMode: 'ask_approval' });
    await responseTask;
    assert.match(result, /denied/);
    assert.equal(approval.sessionId, owner.sessionId);
    assert.ok(approval.args.delegated_worker);
    assert.equal(fs.existsSync(path.join(root, 'ipc-denied.txt')), false);
    const transcript = runtime.getChildTranscript(approval.args.delegated_worker);
    assert.ok(transcript.turns.some(turn => turn.text.text.includes('approval denied')));
    await assert.rejects(handlers.get('subagent:continue')({ sender: other }, { childSessionId: transcript.childSessionId, parentSessionId: owner.sessionId }), /does not own/);
    autoRevoke = true;
    queue.push(reply('', [call('revoked-command', 'execute_command', { command: 'printf should-not-run > ipc-revoked.txt' })]), reply('Permission changed; verification was not performed.'));
    const revoked = await handlers.get('agent:execute-tool')({ sender }, { name: 'spawn_sub_agent',
      arguments: { task: 'Verify the fixture again.', investigate: true, profile: 'workspace_worker' },
      sessionId: owner.sessionId, permissionMode: 'ask_approval' });
    await responseTask;
    assert.match(revoked, /Permission changed/);
    assert.equal(fs.existsSync(path.join(root, 'ipc-revoked.txt')), false);
  } finally {
    runtime.runInvestigation = run; dispose(); Object.assign(mcp, originals);
  }
});

test('parent and command-capable children recover middle output without rerunning', async () => {
  for (const profile of ['workspace_worker','reviewer']) {
    const {child, owner} = liveChild('full_access',profile);
    const url = 'https://worker.example/media/'+require('node:crypto').randomUUID()+'/previews/medium/landscape.avif';
    const command = `i=0; while [ $i -lt 2500 ]; do echo row-$i-padding; i=$((i+1)); done; echo diagnostic >&2; echo '${url}?token=syntheticSensitiveValue'`;
    const result = JSON.parse(await execute(child,'execute_command',{command}));
    assert.ok(result.output_id,JSON.stringify(result).slice(0,250));
    const ref = result.stdout.match(/media:\/\/signed\/[a-f0-9-]+\.webp/)?.[0];
    assert.ok(ref);
    assert.ok(!result.stdout.includes(url));
    const tail = await execute(child,'get_command_status',{command_id:result.output_id,tail_lines:1});
    assert.ok(tail.includes(ref));
    assert.doesNotMatch(tail,/syntheticSensitiveValue/);
    const args = {command_id:result.output_id,query:'row-1250-'};
    assert.match(await execute(child,'get_command_status',args),/row-1250-padding/);
    const main = (name,arguments_)=>require('./helpers/approvedNativeCommand.cjs')({
      sessionId:owner.sessionId,permissionMode:'full_access',name,arguments:arguments_});
    assert.match((await main('get_command_status',args)).content,/row-1250-padding/);
    const parentRun = await main('execute_command',{command});
    assert.ok(parentRun.output_id);
    const listed = await main('get_command_status',{command});
    assert.ok(listed.outputs.some(row=>row.output_id===parentRun.output_id));
    assert.deepEqual((await main('get_command_status',{command:'different'})).outputs,[]);
    assert.equal((await main('get_command_status',{command_id:parentRun.output_id,stream:'stderr'})).content,'diagnostic\n');
    assert.doesNotMatch(await execute(child,'get_command_status',{...args,command_id:parentRun.output_id}),/row-1250-padding/);
  }
});

test('one-shot file and read-only research subagents receive the same protected image reference',async()=>{
  const owner = parent('full_access');
  const link = 'https://'+require('node:crypto').randomUUID()+'.example/photo.jpg?sig=not-for-the-provider';
  fs.writeFileSync(path.join(root,'signed-fixture.txt'),link);
  let payload;
  await require('../src/main/subAgentRunner').runSubAgent({
    task_description:'Report the image reference',target_files:['signed-fixture.txt'],rootPath:root,
    engine,parentSessionId:owner.sessionId,fetchImpl:async (_url,options)=>{
      payload=JSON.parse(options.body);
      return reply('The source contains an image reference.');
    }});
  const wire=JSON.stringify(payload);
  const ref=wire.match(/media:\/\/signed\/[a-f0-9-]+\.webp/)?.[0];
  assert.ok(ref);
  assert.doesNotMatch(wire,/not-for-the-provider/);
  const child=children.createSession({parentSessionId:owner.sessionId});
  child.profile='research';
  children.startSession(child);
  contexts.authorizeChild(child,owner);
  const result=await execute(child,'read_project_file',{relative_path:'signed-fixture.txt'});
  assert.ok(result.includes(ref));
  assert.doesNotMatch(result,/not-for-the-provider/);
});

test('browser grants follow the assignment, role and live permission revision', async () => {
  const access = require('../src/main/subagents/browserAccess');
  const pane = require('../src/main/browserPane'), original = pane.getService;
  const seen = [];
  pane.getService = () => ({agent:async (args,{scope,validate})=>{
    validate(); seen.push(scope.profile);
    if (args.operation === 'screenshot') return {success:true,image:{type:'image_url',image_url:{url:'data:image/png;base64,PRIVATE_BYTES'}},text:'fixture observation'};
    return {success:true,tabs:[]};
  }});
  try {
    for (const profile of ['research','reviewer','workspace_worker']) {
      const {owner,child} = liveChild('full_access',profile);
      assert.match(await execute(child,'browser',{operation:'tabs'}), /not available/);
      access.bind(child,owner,access.configuration({browser:'isolated'},profile),'QA','read');
      const result = await execute(child,'browser',{operation:'tabs'});
      assert.equal(seen.at(-1),profile,result);
      const shot = await execute(child,'browser',{operation:'screenshot',tab_id:'fixture'});
      assert.match(shot,/fixture observation/);
      assert.doesNotMatch(shot,/PRIVATE_BYTES/);
      await contexts.setMode(owner.sessionId,'read_only');
      assert.equal(access.enabled(child),false);
      access.release(child);
    }
    assert.throws(()=>access.configuration({browser:'shared'},'research'));
    assert.throws(()=>access.configuration({browser:'isolated'},'reviewer',{tools:[]}));
    assert.throws(()=>access.configuration({browser:'isolated',browser_test_origin:'https://example.org'},'reviewer'));
  } finally { pane.getService = original; }
});

test('spawn advertises the scoped browser and delivers observations to research', async () => {
  const pane = require('../src/main/browserPane'), original = pane.getService;
  const owner = parent('full_access'), run = runtime.runInvestigation;
  let count = 0, finished = false;
  pane.getService = () => ({agent:async (args,{scope,validate})=>{
    validate(); scope.finish = ()=>{finished=true;};
    return {success:true,text:'delegated page evidence'};
  }});
  runtime.runInvestigation = options => run({...options,fetchImpl:async (_url,request)=>{
    const payload = JSON.parse(request.body);
    const browser = payload.tools.find(tool=>tool.function.name==='browser');
    assert.ok(browser);
    assert.ok(!browser.function.parameters.properties.operation.enum.includes('handoff'));
    if (!count++) return reply('',[call('read','browser',{operation:'open',url:'https://example.org'})]);
    assert.match(JSON.stringify(payload.messages),/delegated page evidence/);
    return reply('Found the delegated page.');
  }});
  try {
    const result = await executeSpawnSubagent({task:'Inspect the requested page.',browser:'isolated',parentSessionId:owner.sessionId,executionContext:owner,engine,rootPath:root});
    assert.match(result,/Found the delegated page/);
    assert.ok(finished);
  } finally { runtime.runInvestigation = run; pane.getService = original; }
});
