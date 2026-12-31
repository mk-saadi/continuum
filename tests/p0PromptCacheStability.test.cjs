'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'p0-cache-')), load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, BrowserWindow: { getAllWindows: () => [] } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db'); database.initDatabase(directory);
const builder = require('../src/main/promptBuilder'), activation = require('../src/main/nativeToolActivation');
const cloud = require('../src/main/cloudProviders'), cache = require('../src/lib/promptCaching.cjs');
const root = path.join(directory, 'workspace'); fs.mkdirSync(root);
const project = require('../src/main/projectManager').createProject({ name: 'Cache test', root_path: root });
const sessionId = 'p0-cache', modelId = 'cache-model';
require('../src/main/sessionManager').getOrCreateSession(sessionId, modelId, project.id);
activation.begin(sessionId, 'p0-run');
test.after(() => { activation.end(sessionId, 'p0-run'); database.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });
const context = () => builder.getToolContext([], true, sessionId, 'workspace_write', modelId);
test('Dynamic activation/reset change admission and schemas only between model requests', async () => {
  require('../src/main/toolProfiles').saveSelection(sessionId, 'dynamic');
  require('../src/main/toolProfiles').boundary(sessionId);
  const before = context(), prompt = builder.buildSessionSystemPrompt({ sessionId, modelId, stableOnly: true }).content;
  assert.ok(!before.wireTools.some(t => t.function.name === 'get_project_plans'));
  assert.ok(!before.tools.some(t => t.function.name === 'get_project_plans'));
  const permissions = require('../src/main/toolPermissions');
  const request = { name: 'get_project_plans', args: {}, sessionId, project, permissionMode: 'workspace_write' };
  await assert.rejects(permissions.guardTool(request), { code: 'NATIVE_TOOL_INACTIVE' });
  const bypass = await require('../src/main/tools/agentTools').executeAgentTool({ ...request, arguments: {}, permissionGranted: true });
  assert.equal(bypass.code, 'NATIVE_TOOL_INACTIVE');
  activation.manage({ action: 'activate', tool_names: ['get_project_plans', 'mcp_tools'] }, sessionId,
    builder.getToolContext([], true, sessionId, 'workspace_write', modelId, { fullCatalog: true }).tools, 'p0-run');
  assert.ok(context().wireTools.some(t => t.function.name === 'get_project_plans'));
  assert.equal(builder.buildSessionSystemPrompt({ sessionId, modelId, stableOnly: true }).content, prompt);
  await permissions.guardTool(request);
  activation.manage({ action: 'reset' }, sessionId, before.wireTools, 'p0-run');
  assert.deepEqual(context().wireTools, before.wireTools);
  await assert.rejects(permissions.guardTool(request), { code: 'NATIVE_TOOL_INACTIVE' });
  assert.equal(before.toolTokens, Math.ceil(JSON.stringify(before.wireTools).length / 4));
});
test('hour and repository guideline changes affect the tail, not the stable prefix', async () => {
  const base = require('../src/main/baseSystemPrompt'), { sanitizeChatMessages } = await import('../src/lib/memoryChat.mjs');
  const NativeDate = Date;
  const build = hour => {
    global.Date = class extends NativeDate { constructor(...args) { super(...(args.length ? args : [`2026-12-26T${hour}:00:00Z`])); } };
    try { return sanitizeChatMessages(base.prependBaseSystemPrompt([{ role: 'user', content: 'same question' }], false, false)); }
    finally { global.Date = NativeDate; }
  };
  const a = build('10'), b = build('11');
  assert.deepEqual(a.slice(0, -1), b.slice(0, -1)); assert.notEqual(a.at(-1).content, b.at(-1).content);
  assert.equal(a.at(-1).role, 'user'); assert.ok(require('../src/lib/systemMessages.cjs').isDynamicTailMessage(a.at(-1)));
  const stable = builder.buildSessionSystemPrompt({ sessionId, modelId, stableOnly: true }).content;
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'New local rule.');
  assert.equal(builder.buildSessionSystemPrompt({ sessionId, modelId, stableOnly: true }).content, stable);
  assert.match(builder.buildSessionDynamicNotes({ sessionId, modelId }), /New local rule/);
});
test('walking Anthropic seam survives a long append and resets on edits/model/retry', () => {
  const state = require('../src/main/promptCacheState');
  const body = { model: 'claude-sonnet-5', system: [{ type: 'text', text: 'rules '.repeat(1000) }], messages: [{ role: 'user', content: [{ type: 'text', text: 'question' }] }] };
  state.prepare('fixture', body).commit(true);
  const grown = structuredClone(body);
  for (let i = 0; i < 30; i++) grown.messages.push({ role: i % 2 ? 'user' : 'assistant', content: [{ type: 'text', text: `turn ${i}` }] });
  const planned = state.prepare('fixture', grown);
  assert.deepEqual(planned.seam, { messageIndex: 0, blockIndex: 0 });
  const cached = cache.applyAnthropicCaching(grown, { modelId: grown.model, historySeam: planned.seam });
  assert.ok(cached.messages[0].content[0].cache_control);
  assert.ok(cached.messages.at(-1).content[0].cache_control);
  assert.ok(JSON.stringify(cached).split('"cache_control"').length - 1 <= 4);
  const edited = structuredClone(grown); edited.messages[0].content[0].text = 'edited';
  assert.equal(state.prepare('fixture', edited).seam, null);
  assert.equal(state.prepare('fixture', { ...grown, model: 'different' }).seam, null);
  assert.equal(state.prepare('fixture', grown, true).seam, null);
  state.prepare('fixture', grown).commit(false);
  assert.equal(state.prepare('fixture', grown).seam, null);
});
test('OpenAI key is chat-owned through compaction and dynamic tails; custom endpoints stay portable', async () => {
  cloud.saveCloudProvider({ id: 'p0-openai', name: 'OpenAI', apiType: 'openai', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-5', apiKey: 'test' });
  const bodies = [];
  const fetch = cloud.createCloudFetch({ type: 'cloud', provider: 'p0-openai', model: 'gpt-5' }, { cacheIdentity: sessionId, stream: false,
    fetchImpl: async (_url, options) => { bodies.push(JSON.parse(options.body)); return Response.json({ choices: [{ message: { content: 'ok' } }] }); } });
  for (const content of ['first user message', 'replacement compacted summary']) await fetch('', { body: JSON.stringify({ messages: [{ role: 'system', content }, { role: 'user', content }] }) });
  assert.equal(bodies[0].prompt_cache_key, bodies[1].prompt_cache_key);
  assert.ok(!JSON.stringify(bodies).includes(sessionId));
});
test('schema slimming preserves all validation structure', () => {
  const { slim } = require('../src/main/slimToolSchemas');
  const strip = v => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).filter(([k, value]) => k !== 'description' || typeof value !== 'string').map(([k, value]) => [k, strip(value)])) : v;
  for (const tool of context().wireTools) {
    const raw = require('../src/main/tools/agentTools').agentTools.find(t => t.function.name === tool.function.name);
    if (raw) assert.deepEqual(strip(slim(raw)), strip(raw));
  }
});
test('local tool rounds keep the original time and full prior input prefix', async () => {
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const bodies = [], tool = { type: 'function', function: { name: 'read', description: 'read', parameters: { type: 'object' } } };
  const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
  const stream = chunks => new Response(chunks.map(v => `data: ${JSON.stringify(v)}\n\n`).join('') + 'data: [DONE]\n\n');
  await runMemoryChat({ baseUrl: 'http://localhost', modelId: 'fixture', chatTools: [tool],
    messages: [{ role: 'system', content: 'Rules' }, { role: 'user', content: 'Question' }, { role: 'system', temporalContext: true, content: 'old hour' }],
    getTemporalContext: () => ({ role: 'system', temporalContext: true, content: `hour ${bodies.length}` }),
    executeTool: async () => 'result',
    fetchImpl: async (_url, options) => { bodies.push(JSON.parse(options.body)); return bodies.length === 1
      ? stream([chunk({ tool_calls: [{ index: 0, id: 'r1', type: 'function', function: { name: 'read', arguments: '{}' } }] }), chunk({}, 'tool_calls')])
      : stream([chunk({ content: 'Done' }), chunk({}, 'stop')]); },
  });
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].messages, bodies[1].messages.slice(0, bodies[0].messages.length));
  assert.deepEqual(bodies[1].messages.filter(m => m.content?.startsWith('hour')), [{ role: 'user', content: 'hour 0' }]);
  assert.ok(bodies.every(body => body.cache_prompt === true));
});
test('OpenRouter Claude marks stable content before its changing tail within four slots', async () => {
  cloud.saveCloudProvider({ id: 'p0-router', name: 'Router', apiType: 'openai', baseUrl: 'https://openrouter.ai/api/v1', modelId: 'anthropic/claude-sonnet-5', apiKey: 'test' });
  const bodies = [];
  const send = cloud.createCloudFetch({ type: 'cloud', provider: 'p0-router', model: 'anthropic/claude-sonnet-5' }, { cacheIdentity: sessionId, stream: false,
    fetchImpl: async (_url, options) => { bodies.push(JSON.parse(options.body)); return Response.json({ choices: [{ message: { content: 'ok' } }] }); } });
  for (const tail of ['hour one', 'hour two']) await send('', { body: JSON.stringify({ messages: [
    { role: 'system', content: 'Stable instructions' }, { role: 'user', content: 'Question' }, { role: 'user', content: tail },
  ], _continuumDynamicTailMessageIndexes: [2] }) });
  assert.deepEqual(bodies[0].messages.slice(0, 2), bodies[1].messages.slice(0, 2));
  assert.ok(bodies[0].messages[0].content[0].cache_control);
  assert.ok(bodies[0].messages[1].content[0].cache_control);
  assert.equal(typeof bodies[0].messages[2].content, 'string');
  assert.equal(bodies[0].session_id, bodies[1].session_id);
  assert.ok(JSON.stringify(bodies[0]).split('"cache_control"').length - 1 <= 4);
});

test('local session time survives subsequent dates and profile rebuilds while changed notices replace old ones', async () => {
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const { buildTemporalAnchor, localSessionTime } = require('../src/main/baseSystemPrompt');
  const rows = [{ role: 'user', content: 'First', created_at: '2026-01-02 04:00:00' }];
  const stamp = localSessionTime(rows);
  assert.equal(stamp.toISOString(), '2026-01-02T04:00:00.000Z');
  const requests = [];
  const time = () => ({ role: 'system', temporalContext: true, content: buildTemporalAnchor(localSessionTime(rows)) });
  const boundary = messages => builder.refreshProfilePrompt(messages, { sessionId, modelId });
  const tool = { type: 'function', function: { name: 'read', parameters: { type: 'object' } } };
  async function run(count) {
    let calls = 0, clocks = 0;
    await runMemoryChat({
      baseUrl: 'http://localhost', modelId, messages: boundary(rows), onRequestBoundary: boundary, localModel: { architecture: 'museglimmer' },
      getTemporalContext: () => { clocks++; return time(); }, chatTools: [tool],
      getExecutionEnvironment: () => ({ role: 'system', workspaceExecutionEnvironment: true, content: calls < 2 ? 'ENV one' : 'ENV two' }),
      refreshMemoryContext: () => calls < 2 ? 'MEM unchanged' : null,
      getSessionPlanState: () => ({ role: 'system', workspacePlanState: true, content: 'PLAN unchanged' }),
      executeTool: async () => 'ok',
      fetchImpl: async (_, opts) => {
        const body = JSON.parse(opts.body);
        requests.push(body.messages);
        assert.equal(body.chat_template_kwargs.current_date, buildTemporalAnchor(stamp).match(/\((\d{4}-\d{2}-\d{2})\)/)[1]);
        assert.equal(body.messages.filter(m => m.content === buildTemporalAnchor(stamp)).length, 1);
        return Response.json({ choices: [++calls < count ? { finish_reason: 'tool_calls', message: {
          content: null, tool_calls: [{ id: 'read'+calls, type: 'function', function: { name: 'read', arguments: '{}' } }],
        } } : { finish_reason: 'stop', message: { content: 'Done.' } }] });
      },
    });
    assert.equal(clocks, 1);
  }
  await run(3);
  assert.deepEqual(requests[1].slice(0, requests[0].length), requests[0]);
  assert.doesNotMatch(JSON.stringify(requests[2]), /ENV one|MEM unchanged/);
  assert.equal(requests[2].at(-1).content, 'ENV two');
  rows.push({ role: 'assistant', content: 'Done.' }, { role: 'user', content: 'Later', created_at: '2026-03-04 05:00:00' });
  await run(1);
  const clockIndex = requests[0].findIndex(m => m.content === buildTemporalAnchor(stamp));
  assert.ok(clockIndex > 0);
  assert.deepEqual(requests[3].slice(0, clockIndex + 1), requests[0].slice(0, clockIndex + 1));
  assert.notEqual(buildTemporalAnchor(localSessionTime(rows.slice(-1))), buildTemporalAnchor(stamp));
});

test('unrelated browser activity never reads active tab metadata into prompts', () => {
  const pane = require('../src/main/browserPane');
  const original = pane.getService;
  let reads = 0;
  try {
    pane.getService = () => ({ list() { reads++; return [{ active: true, title: 'unrelated-tab' }]; } });
    const notes = builder.sessionDynamicSections({ sessionId, modelId });
    assert.equal(reads, 0);
    assert.doesNotMatch(JSON.stringify(notes), /unrelated-tab/);
  } finally { pane.getService = original; }
});

test('adding project files keeps previous instructions and files anchored', () => {
  const projects = require('../src/main/projectManager');
  const { continuity } = require('../src/main/promptContinuity');
  const rows = [{ role: 'user', content: 'one' }];
  function rebuild() {
    const c = continuity(sessionId, 'local', 'project-files');
    const history = rows.slice();
    const notes = builder.sessionDynamicSections({ sessionId, modelId, continuity: c, separateMemories: true });
    c.place(history, notes.map(note => [note.observation ?? 'notes',
      typeof note === 'string' ? { role: 'system', sessionNotes: true, content: note } : note]));
    return history;
  }
  projects.addProjectFile(project.id, { file_path: '/spec.md', content: 'original spec' });
  const first = rebuild();
  rows.push({ role: 'assistant', content: 'ok' }, { role: 'user', content: 'two' });
  projects.addProjectFile(project.id, { file_path: '/other.md', content: 'new spec' });
  const next = rebuild();
  assert.deepEqual(next.slice(0, first.length), first);
  assert.match(next.at(-1).content, /new spec/);
});

for (const isCloud of [false,true]) test('memory selection appends after history and respects revocation, cloud='+isCloud, async () => {
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const { continuity } = require('../src/main/promptContinuity');
  const sessions = require('../src/main/sessionManager');
  const id = 'memory-placement-'+isCloud, model = 'placement-'+isCloud;
  sessions.getOrCreateSession(id,model,project.id);
  const insert = database.db.prepare('INSERT INTO permanent_memories(category,content,scope,always_inject) VALUES (?,?,?,?)');
  const first = insert.run('rule','Saffron markerAlpha',model,0).lastInsertRowid;
  insert.run('rule','Indigo markerBeta',model,0);
  insert.run('rule','Permanent markerCore',model,1);
  const bodies=[];
  const send=async userText=>{
    const row=sessions.saveMessage(id,'user',userText);
    const branch=require('../src/main/engineManager').buildBranchContext(row.id,model).messages;
    const rebuilt=builder.rebuildChatMessages({sessionId:id,modelId:model,userText,localHistory:!isCloud});
    for(const history of [branch,rebuilt]){
      const question=history.findLastIndex(m=>m.role==='user');
      assert.ok(question>=0);
      assert.doesNotMatch(JSON.stringify(history.slice(0,question+1)),/markerAlpha|markerBeta|markerCore/);
      assert.ok(history.slice(question+1).some(m=>m.sessionNotes && m.content.includes('markerCore')));
    }
    const reply=await runMemoryChat({
      cloud:isCloud,baseUrl:'http://fixture',modelId:model,messages:rebuilt,
      promptContinuity:continuity(id,isCloud?'cloud':'local',model),
      onRequestBoundary:rows=>builder.refreshProfilePrompt(rows,{sessionId:id,modelId:model,chronological:true}),
      refreshMemoryContext:(_,c)=>builder.sessionDynamicSections({sessionId:id,modelId:model,userText,separateMemories:true,continuity:c}),
      fetchImpl:async (_,options)=>{
        bodies.push(JSON.parse(options.body).messages);
        return Response.json({choices:[{finish_reason:'stop',message:{content:'Done'}}]});
      },
    });
    sessions.saveMessage(id,'assistant',reply);
  };
  const initial=builder.buildSessionSystemPrompt({sessionId:id,modelId:model,userText:'Saffron'});
  assert.doesNotMatch(initial.content,/markerAlpha|markerCore/);
  assert.doesNotMatch(builder.buildSystemPrompt({modelId:model,userText:'Saffron'}).content,/markerAlpha|markerCore/);
  await send('Saffron');
  insert.run('preference','New markerSaved',model,1);
  await send('Indigo');
  const [before,after]=bodies;
  assert.deepEqual(after.slice(0,before.length),before);
  const index=(rows,token)=>rows.findIndex(m=>m.content?.includes(token));
  assert.ok(index(before,'markerAlpha')>index(before,'Saffron'));
  assert.ok(index(before,'markerCore')>index(before,'Saffron'));
  assert.equal(index(before,'markerBeta'),-1);
  for(const token of ['markerBeta','markerSaved']) assert.ok(index(after,token)>index(after,'Indigo'));
  for(const token of ['markerAlpha','markerBeta','markerCore','markerSaved'])
    assert.equal(after.filter(m=>m.content?.includes(token)).length,1);
  database.db.prepare('UPDATE permanent_memories SET is_active=0 WHERE id=?').run(first);
  await send('Saffron');
  assert.equal(index(bodies[2],'markerAlpha'),-1);
  assert.equal(bodies[2][0].content,before[0].content);
});

test('a memory saved mid-run is appended after its tool result without changing the prefix', async () => {
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const id='memory-tool-tail', model='memory-save-model';
  require('../src/main/sessionManager').getOrCreateSession(id,model,project.id);
  const bodies=[];
  const args={category:'preference',content:'Use saffron for illustrations'};
  await runMemoryChat({
    baseUrl:'http://fixture', modelId:model, messages:[{role:'system',content:'Stable'},{role:'user',content:'Remember my saffron preference'}],
    promptContinuity:require('../src/main/promptContinuity').continuity(id,'local',model),
    refreshMemoryContext:(history,c)=>builder.sessionDynamicSections({sessionId:id,modelId:model,separateMemories:true,continuity:c,
      userText:require('../src/main/memoryRetrieval').activityQuery('saffron',history)}),
    chatTools:builder.getToolContext([],true,id,'full_access',model).tools,
    executeTool:call=>require('../src/main/memoryToolExecutor').executeMemoryTool({...call,sessionId:id,modelId:model}),
    fetchImpl:async(_,options)=>{
      bodies.push(JSON.parse(options.body).messages);
      return Response.json({choices:[bodies.length===1?{finish_reason:'tool_calls',message:{tool_calls:[
        {type:'function',id:'save',function:{name:'save_memory',arguments:JSON.stringify(args)}}]}}:
        {finish_reason:'stop',message:{content:'Done'}}]});
    },
  });
  const [before,after]=bodies;
  assert.deepEqual(after.slice(0,before.length),before);
  const result=after.findIndex(m=>m.tool_call_id==='save');
  assert.ok(result>=before.length);
  assert.ok(after.findIndex(m=>m.content?.includes('[PREFERENCE] '+args.content))>result);
});
