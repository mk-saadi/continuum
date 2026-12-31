'use strict';

// Proves that a scheduled-style headless turn goes through the real
// `engine:chat` pipeline and acquires/releases the same turn-level model lease
// as interactive chat.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-runner-ipc-'));
const originalLoad = Module._load;
const handlers = new Map();
let fetchMock;
Module._load = function (name, ...args) {
  if (name === 'electron') {
    return {
      app: { isReady: () => true, getPath: () => directory },
      Notification: { isSupported: () => false },
      nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
      ipcMain: {
        handle: (channel, handler) => handlers.set(channel, handler),
        removeHandler: (channel) => handlers.delete(channel),
      },
    };
  }
  if (name === './localEngineFetch') {
    return { localEngineFetch: (...params) => fetchMock(...params) };
  }
  return originalLoad.call(this, name, ...args);
};

const { initDatabase, closeDatabase } = require('../src/main/db');
const sessions = require('../src/main/sessionManager');
const { createEngineLifecycle } = require('../src/main/engineLifecycle');
const { runAgentTurn } = require('../src/main/agentTurnRunner');

function response(content) {
  return Response.json({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] });
}

let dispose;
let lifecycle;
test.before(() => {
  initDatabase(directory);
  sessions.getOrCreateSession('scheduled-session', 'model');
  const mcp = require('../src/main/mcpManager');
  mcp.init = mcp.reload = mcp.load = async () => {};
  mcp.getTools = () => [];
});
test.beforeEach(() => {
  lifecycle = createEngineLifecycle({ generation: 'g1', modelPath: 'model', pid: 42, activeRequests: () => 0, emit: () => {} });
  dispose = require('../src/main/ipcHandlers').registerIpcHandlers({
    isTrustedSender: () => true,
    getEngineConfig: () => ({ port: 12345, modelPath: 'model', activeModelConfig: { contextLength: 65536 } }),
    getEngineLifecycle: () => lifecycle,
    beginEngineRequest: () => () => {},
  });
});
test.afterEach(() => { dispose?.(); dispose = null; });
test.after(() => {
  closeDatabase();
  fs.rmSync(directory, { recursive: true, force: true });
});

function request(requestId) {
  return { requestId, modelId: 'model', sessionId: 'scheduled-session', permissionMode: 'read_only', messages: [{ role: 'user', content: 'Say hello.' }] };
}

test('a headless turn uses the agent pipeline and holds the lease during the request', async () => {
  let leaseHeldDuringRequest = null;
  const events = [];
  fetchMock = async () => {
    leaseHeldDuringRequest = lifecycle.hasActiveTurnLease;
    return response('hello from the scheduler');
  };
  const result = await runAgentTurn(request('scheduled-success'), { onEvent: event => events.push(event) });
  assert.equal(result.text, 'hello from the scheduler');
  assert.equal(leaseHeldDuringRequest, true);
  assert.equal(lifecycle.hasActiveTurnLease, false);
  assert.equal(events.some(event => event.channel === 'notify' && event.payload.type === 'message-created'), true);
});

test('a headless approval defers the command, continues independent reads, and saves an incomplete report', async () => {
  const workspace = path.join(directory, 'deferred-workspace');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'evidence.txt'), 'INDEPENDENT_EVIDENCE');
  const project = require('../src/main/projectManager').createProject({ name: 'Approval test', root_path: workspace });
  sessions.getOrCreateSession('deferred-headless', 'model', project.id);
  let turn = 0;
  const events = [];
  const toolReply = (id, name, args) => Response.json({ choices: [{ finish_reason: 'tool_calls', message: {
    role: 'assistant', content: '', tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
  } }] });
  fetchMock = async (_url, options) => {
    if (String(_url).endsWith('/props')) return Response.json({});
    if (String(_url).endsWith('/apply-template')) return Response.json({ prompt: 'fixture' });
    if (String(_url).endsWith('/tokenize')) return Response.json({ tokens: [1, 2, 3] });
    const payload = JSON.parse(options.body);
    if (turn++ === 0) return toolReply('deferred-command', 'execute_command', { command: 'touch must-not-exist.txt' });
    if (turn === 2) {
      assert.match(JSON.stringify(payload.messages), /APPROVAL_DEFERRED/);
      return toolReply('independent-read', 'read_project_file', { relative_path: 'evidence.txt' });
    }
    assert.match(JSON.stringify(payload.messages), /INDEPENDENT_EVIDENCE/);
    return response('Finished the independent analysis.');
  };
  const result = await runAgentTurn({ ...request('deferred-run'), sessionId: 'deferred-headless', permissionMode: 'ask_approval' },
    { onEvent: event => events.push(event) });
  assert.equal(turn, 3);
  assert.equal(fs.existsSync(path.join(workspace, 'must-not-exist.txt')), false);
  assert.match(result.text, /Finished the independent analysis/);
  assert.match(result.text, /Needs your decision/);
  assert.equal(result.incompleteTask.reason, 'approval_deferred');
  assert.equal(result.message.status, 'interrupted');
  const row = require('../src/main/db').db.prepare('SELECT content,status FROM messages WHERE id=?').get(result.message.id);
  assert.match(row.content, /Needs your decision/);
  assert.equal(row.status, 'interrupted');
  assert.equal(events.some(event => event.channel === 'engine:request-tool-approval' && !event.payload.resolved), false);
  assert.equal(lifecycle.hasActiveTurnLease, false);
});

for (const kind of ['push', 'delete']) test(`a deferred ${kind} remains visible without interrupting a normally completed run`, async () => {
  const config = require('../src/main/configManager');
  const recovery = require('../src/main/recoveryStore');
  const originalCapture = recovery.captureOperation;
  const workspace = path.join(directory, `deferred-${kind}-workspace`);
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'keep.txt'), 'KEEP_THE_ORIGINAL');
  const project = require('../src/main/projectManager').createProject({ name: `Deferred ${kind}`, root_path: workspace });
  const sessionId = `deferred-${kind}-chat`;
  sessions.getOrCreateSession(sessionId, 'model', project.id);
  require('../src/main/toolProfiles').saveSelection(sessionId, 'dynamic');
  const name = kind === 'push' ? 'git_sync' : 'delete_project_file';
  const args = kind === 'push' ? { action: 'push' } : { path: 'keep.txt' };
  const expectedCode = kind === 'push' ? /GIT_PUSH_DISABLED/ : /RECOVERY_CAPTURE_FAILED/;
  config.saveAppSettings({ allowAgentGitPush: kind !== 'push' });
  if (kind === 'delete') recovery.captureOperation = async options => {
    if (options.toolName === 'delete_project_file') throw Error('storage unavailable');
    return originalCapture(options);
  };
  const replyTool = (toolName, toolArgs) => Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '',
    tool_calls: [{ id: `tool-${turn}`, type: 'function', function: { name: toolName, arguments: JSON.stringify(toolArgs) } }],
  } }] });
  let turn = 0;
  fetchMock = async (url, options) => {
    if (String(url).endsWith('/props')) return Response.json({});
    if (String(url).endsWith('/apply-template')) return Response.json({ prompt: 'fixture' });
    if (String(url).endsWith('/tokenize')) return Response.json({ tokens: [1] });
    const payload = JSON.parse(options.body);
    turn++;
    if (turn === 1) return replyTool('manage_native_tools', { action: 'activate', tool_names: [name] });
    if (turn === 2) return replyTool(name, args);
    if (turn === 3) {
      assert.match(JSON.stringify(payload.messages), expectedCode);
      return replyTool('read_project_file', { relative_path: 'keep.txt' });
    }
    assert.match(JSON.stringify(payload.messages), /KEEP_THE_ORIGINAL/);
    return response('Completed independent analysis.');
  };
  try {
    const result = await runAgentTurn({ ...request(`deferred-${kind}`), sessionId, permissionMode: 'workspace_write' });
    assert.equal(turn, 4);
    assert.match(result.text, /Deferred actions/);
    assert.ok(!result.incompleteTask);
    assert.equal(result.message.status, 'completed');
    assert.equal(result.message.stopReason, null);
    const row = require('../src/main/db').db.prepare('SELECT content,status,stop_reason FROM messages WHERE id=?').get(result.message.id);
    assert.match(row.content, /Deferred actions/);
    assert.equal(row.status, 'completed');
    assert.equal(row.stop_reason, null);
    assert.equal(fs.readFileSync(path.join(workspace, 'keep.txt'), 'utf8'), 'KEEP_THE_ORIGINAL');
    assert.equal(require('../src/main/deferredRunActions').list(sessionId, result.runId).length, 0);
  } finally { recovery.captureOperation = originalCapture; config.saveAppSettings({ allowAgentGitPush: true }); }
});

test('Git selection diagnostics survive IPC and block unchanged retries while independent work continues', async () => {
  const workspace=path.join(directory,'nested-git-diagnostics');
  fs.mkdirSync(path.join(workspace,'app','.git'),{recursive:true});
  fs.writeFileSync(path.join(workspace,'app','.git','HEAD'),'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(workspace,'evidence.txt'),'INDEPENDENT_EVIDENCE');
  const project=require('../src/main/projectManager').createProject({name:'Nested diagnostics',root_path:workspace});
  const sessionId='nested-git-diagnostics';
  sessions.getOrCreateSession(sessionId,'model',project.id);
  require('../src/main/toolProfiles').saveSelection(sessionId, 'dynamic');
  let turn=0;
  const tool=(name,args)=>Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:'',tool_calls:[{
    id:`nested-${turn}`,type:'function',function:{name,arguments:JSON.stringify(args)},
  }]}}]});
  fetchMock=async(url,options)=>{
    if(String(url).endsWith('/props'))return Response.json({});
    if(String(url).endsWith('/apply-template'))return Response.json({prompt:'fixture'});
    if(String(url).endsWith('/tokenize'))return Response.json({tokens:[1]});
    const payload=JSON.parse(options.body);turn++;
    if(turn===1)return tool('manage_native_tools',{action:'activate',groups:['git_read','git_write']});
    if(turn===2)return tool('git_read',{operation:'status'});
    if(turn===3){
      const diagnostic=JSON.parse(payload.messages.filter(m=>m.role==='tool').at(-1).content);
      assert.equal(diagnostic.code,'NOT_A_GIT_REPOSITORY');
      assert.deepEqual(diagnostic.repository_candidates,['app']);
      assert.equal(diagnostic.recovery_call.arguments.repo_path,'app');
      assert.match(diagnostic.suggested_action,/Do not retry/);
      return tool('git_index',{operation:'stage',paths:['app/evidence.txt']});
    }
    if(turn===4){
      assert.match(payload.messages.filter(m=>m.role==='tool').at(-1).content,/VALIDATION RETRY BLOCKED/);
      return tool('read_project_file',{relative_path:'evidence.txt'});
    }
    assert.match(JSON.stringify(payload.messages),/INDEPENDENT_EVIDENCE/);
    return response('Repository selection needs correction; independent inspection completed.');
  };
  const result=await runAgentTurn({...request('nested-diagnostics'),sessionId,permissionMode:'workspace_write'});
  assert.equal(turn,5);
  assert.equal(result.message.status,'completed');
  const failure=result.executionSteps.find(s=>s.toolName==='git_read');
  assert.equal(failure.result.code,'NOT_A_GIT_REPOSITORY');
  assert.deepEqual(failure.result.repository_candidates,['app']);
});

test('cancelling a headless turn releases its lease and does not strand the model', async () => {
  let fetchStarted;
  const fetchStartedPromise = new Promise(resolve => { fetchStarted = resolve; });
  fetchMock = (url, options = {}) => {
    fetchStarted();
    return new Promise((resolve, reject) => {
      const signal = options.signal;
      const fail = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      if (!signal) return;
      if (signal.aborted) return fail();
      signal.addEventListener('abort', fail, { once: true });
    });
  };
  const controller = new AbortController();
  const running = runAgentTurn(request('scheduled-cancel'), { signal: controller.signal });
  await fetchStartedPromise;
  assert.equal(lifecycle.hasActiveTurnLease, true);
  controller.abort();
  await assert.rejects(running);
  assert.equal(lifecycle.hasActiveTurnLease, false);
});

test('a failed headless turn releases its lease', async () => {
  fetchMock = async () => { throw new Error('scheduled model exploded'); };
  await assert.rejects(runAgentTurn(request('scheduled-failure')), /scheduled model exploded/);
  assert.equal(lifecycle.hasActiveTurnLease, false);
});

test('restart recovery enters the real IPC pipeline and preserves the saved run and tool evidence', async () => {
  const id = 'restart-ipc-session';
  sessions.getOrCreateSession(id, 'model');
  sessions.saveMessage(id, 'user', 'Continue inspection');
  const storage = require('../src/main/db');
  const engine = require('../src/main/engineManager');
  const saved = engine.createMessagePersistence({ sessionId: id, modelId: 'model', runId: 'restart-ipc-run' });
  const steps = [
    { id: 'saved-thought', type: 'thought', content: 'Saved thought', durationMs: 10 },
    { id: 'saved-read', type: 'tool_call', toolName: 'read_project_file', args: { relative_path: 'fixture.js' },
      status: 'complete', result: 'SAVED_FILE_EVIDENCE' },
  ];
  saved.update({ content: 'Saved progress. ', executionSteps: steps, status: 'interrupted', stopReason: 'application-closed' });
  let requests = 0;
  fetchMock = async (_url, options) => {
    if (!String(_url).endsWith('/v1/chat/completions')) return Response.json({});
    requests++;
    assert.match(options.body, /SAVED_FILE_EVIDENCE/);
    return response('Finished after reopening.');
  };
  const result = await runAgentTurn({ ...request('restart-ipc'), sessionId: id, resumeMessageId: saved.messageId });
  assert.equal(result.runId, 'restart-ipc-run');
  assert.equal(result.message.id, saved.messageId);
  assert.equal(result.text, 'Saved progress. Finished after reopening.');
  assert.equal(requests, 1);
  const row = storage.db.prepare('SELECT * FROM messages WHERE id=?').get(saved.messageId);
  assert.equal(row.status, 'completed');
  assert.match(row.execution_steps, /Saved thought/);
  assert.match(row.execution_steps, /SAVED_FILE_EVIDENCE/);
  assert.equal(storage.db.prepare("SELECT count(*) n FROM messages WHERE session_id=? AND role='assistant'").get(id).n, 1);
  assert.equal(JSON.parse(row.stats).interruptionHistory[0].reason,'application-closed');
});

test('each resumed IPC failure retains its diagnostic after subsequent completion',async()=>{
  const id='stop-history-ipc';sessions.getOrCreateSession(id,'model');sessions.saveMessage(id,'user','Say hello.');
  const storage=require('../src/main/db');
  const fail=async message=>{
    fetchMock=async(url)=>{if(!String(url).endsWith('/v1/chat/completions'))return Response.json({});throw new Error(message);};
    const row=storage.db.prepare("SELECT id FROM messages WHERE session_id=? AND role='assistant' ORDER BY id DESC LIMIT 1").get(id);
    await assert.rejects(()=>runAgentTurn({...request('failure-'+message),sessionId:id,...(row?{resumeMessageId:row.id}:{})}),new RegExp(message));
  };
  await fail('First fixture transport failure');await fail('Second fixture transport failure');
  let row=storage.db.prepare("SELECT * FROM messages WHERE session_id=? AND role='assistant'").get(id);
  assert.equal(row.status,'interrupted');
  const history=JSON.parse(row.stats).interruptionHistory;
  assert.equal(history.length,2);assert.match(history[0].detail,/First fixture transport failure/);assert.match(history[1].detail,/Second fixture transport failure/);
  fetchMock=async()=>response('Recovered.');
  await runAgentTurn({...request('history-complete'),sessionId:id,resumeMessageId:row.id});
  row=storage.db.prepare('SELECT * FROM messages WHERE id=?').get(row.id);
  assert.equal(row.status,'completed');assert.equal(row.stop_reason,null);
  assert.deepEqual(JSON.parse(row.stats).interruptionHistory,history);
  assert.deepEqual(JSON.parse(row.variants)[0].stats.interruptionHistory,history);
});

test('stop-on-failure persists validation refusals as failed calls and an interrupted outcome',async()=>{
  const root=path.join(directory,'stop-failure-workspace');fs.mkdirSync(root,{recursive:true});
  const project=require('../src/main/projectManager').createProject({name:'Stop failure fixture',root_path:root});
  const id='stop-failure-ipc';sessions.getOrCreateSession(id,'model',project.id);
  require('../src/main/toolProfiles').saveSelection(id, 'full');
  let requests=0;
  fetchMock=async(_url,options)=>{
    const body=JSON.parse(options.body);
    if(!String(_url).endsWith('/v1/chat/completions'))return Response.json({tokens:[]});
    requests++;assert.equal(requests,1,'a failed call must not request a model-authored re-interpretation');
    return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'bad-member',type:'function',function:{name:'manage_crew',arguments:'{"operation":"add_member","name":""}'}}]}}],usage:{prompt_tokens:100,completion_tokens:20}});
  };
  const result=await runAgentTurn({...request('stop-failure-request'),sessionId:id,permissionMode:'workspace_write',messages:[{role:'user',content:'@crew Stop on a failed lead tool call.'}]});
  assert.equal(result.message.status,'interrupted');assert.equal(result.message.stopReason??result.message.stop_reason,'user-stop-on-tool-failure');
  assert.equal(result.stats.toolOutcomes.failed_calls,1);assert.equal(result.stats.toolOutcomes.validation_refusals,1);assert.match(result.text,/Stopped as requested/);
  const row=require('../src/main/db').db.prepare("SELECT status,stop_reason,stats FROM messages WHERE session_id=? AND role='assistant' ORDER BY id DESC LIMIT 1").get(id);
  assert.equal(row.status,'interrupted');assert.equal(row.stop_reason,'user-stop-on-tool-failure');assert.equal(JSON.parse(row.stats).toolOutcomes.failed_calls,1);
});

test('memory guidance follows outgoing schemas and direct saves persist with the correct scope', async () => {
  const profiles = require('../src/main/toolProfiles');
  const settings = require('../src/main/profileSettings');
  const { db } = require('../src/main/db');
  const root = fs.mkdtempSync(path.join(directory, 'memory-'));
  const project = require('../src/main/projectManager').createProject({ name: 'Memory', root_path: root });
  for (const [kind, profile, gate] of [
    ['casual', 'dynamic'], ['casual', 'full'], ['workspace', 'compact'],
    ['workspace', 'dynamic'], ['workspace', 'full'], ['casual', 'none', 'none'],
    ['casual', 'dynamic', 'disabled'], ['workspace', 'compact', 'disabled'],
    ['casual', 'dynamic', 'read_only'], ['workspace', 'full', 'read_only'],
    ['casual', 'full', 'global-off'],
  ]) {
    const sessionId = [kind, profile, gate || 'enabled'].join('-');
    const casual = kind === 'casual';
    sessions.getOrCreateSession(sessionId, 'model', casual ? null : project.id);
    profiles.saveSelection(sessionId, profile);
    if (gate === 'global-off') settings.saveProfileSettings(null, { memoryEnabled: false });
    settings.saveSessionMemorySettings(sessionId, 'model', { compactionEnabled: false, memoryEnabled: gate !== 'disabled' });
    const fact = casual ? { category: 'preference', content: 'Prefers concise replies' }
      : { category: 'rule', content: 'Always use pnpm in this project' };
    const requests = [];
    fetchMock = async (url, options) => {
      if (String(url).endsWith('/props')) return Response.json({});
      if (String(url).endsWith('/apply-template')) return Response.json({ prompt: 'fixture' });
      if (String(url).endsWith('/tokenize')) return Response.json({ tokens: [1, 2, 3] });
      requests.push(JSON.parse(options.body));
      if (gate || requests.length > 1) return response('Understood.');
      return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '',
        tool_calls: [{ id: 'save-' + sessionId, type: 'function', function: { name: 'save_memory', arguments: JSON.stringify(fact) } }],
      } }] });
    };
    await runAgentTurn({ ...request('run-' + sessionId), sessionId,
      permissionMode: gate === 'read_only' ? gate : 'ask_approval',
      messages: [{ role: 'user', content: casual ? 'I prefer concise replies.' : fact.content }] });
    const first = requests[0];
    assert.equal((first.tools || []).some(t => t.function.name === 'save_memory'), !gate, sessionId);
    const prompt = first.messages.map(m => m.content).join('\n');
    assert.equal(prompt.includes('Call save_memory directly'), !gate, sessionId);
    if (gate) {
      assert.doesNotMatch(prompt, /save_memory/, sessionId);
      continue;
    }
    assert.match(prompt, /Try pnpm today/);
    assert.match(prompt, /Respect opt-outs/);
    assert.equal(requests.length, 2, sessionId);
    assert.match(JSON.stringify(requests[1].messages), /Memory saved/);
    assert.deepEqual(db.prepare('SELECT scope FROM permanent_memories WHERE category=? AND content=?').all(fact.category, fact.content),
      [{ scope: casual ? 'global' : project.id }]);
  }
});
