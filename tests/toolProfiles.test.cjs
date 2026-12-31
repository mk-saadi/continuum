'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-profiles-')), load = Module._load;
Module._load = function(name, ...args) { if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, BrowserWindow: { getAllWindows: () => [] } }; return load.call(this, name, ...args); };
const db = require('../src/main/db'); db.initDatabase(directory);
const profiles = require('../src/main/toolProfiles'), activation = require('../src/main/nativeToolActivation'), builder = require('../src/main/promptBuilder');
const project = require('../src/main/projectManager').createProject({ name: 'Profiles', root_path: directory });
const sessions = require('../src/main/sessionManager');
sessions.getOrCreateSession('casual-profile', 'fixture'); sessions.getOrCreateSession('workspace-profile', 'fixture', project.id);
const context = id => builder.getToolContext([], true, id, 'full_access', 'fixture');
const names = value => value.tools.map(t => t.function.name);
test.after(() => { activation.end('casual-profile', 'run'); activation.end('workspace-profile', 'run'); db.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });
test('Casual None has no schemas or tool/persona/memory guidance; Dynamic starts with discovery and memory saving', () => {
  profiles.saveSelection('casual-profile', 'none');
  assert.deepEqual(names(context('casual-profile')), []);
  const prompt = builder.rebuildChatMessages({ sessionId: 'casual-profile', modelId: 'fixture' });
  assert.equal(prompt[0].content, 'You are Continuum.');
  assert.equal(prompt.filter(m => !m.temporalContext).length, 1);
  assert.match(prompt.at(-1).content, /TEMPORAL CONTEXT/);
  profiles.saveSelection('casual-profile', 'dynamic');
  assert.deepEqual(names(context('casual-profile')), ['manage_native_tools', 'save_memory']);
  const dynamic = builder.buildSessionSystemPrompt({ sessionId: 'casual-profile', modelId: 'fixture', stableOnly: true }).content;
  assert.match(dynamic, /Tools exist/); assert.doesNotMatch(dynamic, /Workspace Worker|PROJECT INSTRUCTIONS|RELEVANT PERMANENT MEMORIES/);
});
test('Workspace Compact contains all agreed essentials, excludes discovery/MCP/history/patch; Dynamic extends it', () => {
  profiles.saveSelection('workspace-profile', 'compact');
  const compact = names(context('workspace-profile'));
  for (const name of ['git_read','git_index','git_checkout','git_commit','git_sync','git_stash','spawn_sub_agent','browser','read_web_page','update_plan','read_file_checkpoints','restore_file_checkpoint','ask_user']) assert.ok(compact.includes(name), name);
  for (const name of ['manage_native_tools','mcp_tools','web_search','read_history','apply_patch']) assert.ok(!compact.includes(name), name);
  profiles.saveSelection('workspace-profile', 'dynamic');
  const dynamic = names(context('workspace-profile'));
  assert.ok(compact.every(name => dynamic.includes(name))); assert.ok(dynamic.includes('manage_native_tools'));
});
test('profile changes and custom edits are frozen until request boundary and persist afterwards', () => {
  profiles.saveSelection('workspace-profile', 'compact'); activation.begin('workspace-profile', 'run');
  const initial = names(context('workspace-profile'));
  const pending = profiles.saveSelection('workspace-profile', 'full');
  assert.equal(pending.pending, true); assert.deepEqual(names(context('workspace-profile')), initial);
  profiles.boundary('workspace-profile'); assert.ok(names(context('workspace-profile')).includes('read_history'));
  assert.ok(!names(context('workspace-profile')).includes('manage_native_tools'));
  const p = profiles.saveCustom({ label: 'Files only', chatType: 'workspace', groups: ['files'], discovery: false });
  profiles.saveSelection('workspace-profile', p.id); profiles.boundary('workspace-profile');
  assert.ok(names(context('workspace-profile')).includes('read_project_file'));
  profiles.saveCustom({ ...p, groups: ['files','git_read'] });
  assert.ok(!names(context('workspace-profile')).includes('git_read'));
  profiles.boundary('workspace-profile'); assert.ok(names(context('workspace-profile')).includes('git_read'));
  activation.end('workspace-profile', 'run'); assert.equal(profiles.resolve('workspace-profile').id, p.id);
  profiles.remove(p.id); assert.equal(profiles.resolve('workspace-profile').id, 'compact');
});
test('activation expands only Dynamic; Full never needs activation and Casual never gains Workspace tools', () => {
  profiles.saveSelection('casual-profile', 'dynamic'); activation.begin('casual-profile', 'run');
  const full = builder.getToolContext([], true, 'casual-profile', 'full_access', 'fixture', { fullCatalog: true }).tools;
  const listed = activation.manage({ action: 'list' }, 'casual-profile', full, 'run');
  assert.ok(listed.profiles.some(p => p.id === 'full'));
  assert.equal(listed.groups.find(g => g.group === 'web').active, false);
  activation.manage({ action: 'activate', tool_names: ['read_project_file'] }, 'casual-profile', full, 'run');
  assert.ok(names(context('casual-profile')).includes('read_project_file'));
  assert.ok(!names(context('casual-profile')).includes('write_project_file'));
  profiles.saveSelection('casual-profile', 'full'); profiles.boundary('casual-profile');
  assert.ok(names(context('casual-profile')).includes('read_history')); assert.ok(!names(context('casual-profile')).includes('git_read'));
  activation.assertActive('read_history', 'casual-profile');
  profiles.saveSelection('casual-profile', 'none'); profiles.boundary('casual-profile');
  assert.throws(() => activation.assertActive('read_history', 'casual-profile'), /TOOL_PROFILE_RESTRICTED/);
  activation.end('casual-profile', 'run');
});
test('custom groups, scope, defaults and estimates stay separate from permission data', () => {
  const before = db.db.prepare('SELECT memory_settings FROM sessions WHERE id=?').get('workspace-profile').memory_settings;
  const p = profiles.saveCustom({ label: 'Project tools', chatType: 'workspace', projectId: project.id, groups: ['files','git_read'], discovery: true });
  profiles.saveDefault('workspace', p.id, project.id);
  assert.ok(!profiles.list('workspace', null).some(row => row.id === p.id));
  assert.throws(() => profiles.saveSelection('casual-profile', p.id), /unavailable/);
  assert.throws(() => profiles.saveCustom({ ...p, groups: ['invented'] }), /Invalid/);
  const estimates = require('../src/main/toolProfileCatalog').catalog('workspace', project.id);
  assert.ok(estimates.profiles.find(row => row.id === p.id).estimatedTokens > 0);
  const a = require('../src/main/toolProfileCatalog').preview({ chatType: 'workspace', groups: ['files','files'], discovery: false });
  const b = require('../src/main/toolProfileCatalog').preview({ chatType: 'workspace', groups: ['files'], discovery: false });
  assert.equal(a.estimatedTokens, b.estimatedTokens);
  assert.equal(db.db.prepare('SELECT memory_settings FROM sessions WHERE id=?').get('workspace-profile').memory_settings, before);
});
test('agent suggestions require explicit approval, ask once, wait for a request boundary, and never revert', async () => {
  profiles.saveSelection('workspace-profile', 'compact'); activation.begin('workspace-profile', 'run');
  const seen = new Set(); let asked = 0;
  const no = await profiles.suggest({ sessionId: 'workspace-profile', id: 'dynamic', reason: 'Need optional history tools', seen, confirm: async () => { asked++; return false; } });
  assert.equal(no.switched, false); assert.equal(profiles.resolve('workspace-profile').id, 'compact');
  await profiles.suggest({ sessionId: 'workspace-profile', id: 'dynamic', reason: 'Need optional history tools', seen, confirm: async () => { asked++; return true; } });
  assert.equal(asked, 1);
  const yes = await profiles.suggest({ sessionId: 'workspace-profile', id: 'dynamic', reason: 'Need history tools', confirm: async () => true });
  assert.equal(yes.switched, true); assert.equal(profiles.current('workspace-profile').id, 'compact');
  profiles.boundary('workspace-profile'); assert.equal(profiles.current('workspace-profile').id, 'dynamic');
  activation.end('workspace-profile', 'run'); assert.equal(profiles.resolve('workspace-profile').id, 'dynamic');
  const blocked = await profiles.suggest({ sessionId: 'workspace-profile', id: 'full', reason: 'Need tools', unattended: true, confirm: async () => { throw Error('Must not ask'); } });
  assert.equal(blocked.switched, false);
  const custom = profiles.saveCustom({ label: 'Reviewed', chatType: 'workspace', groups: ['files'], discovery: false });
  const changed = await profiles.suggest({ sessionId: 'workspace-profile', id: custom.id, reason: 'Need file tools', confirm: async () => { profiles.saveCustom({ ...custom, groups: ['commands'] }); return true; } });
  assert.equal(changed.switched, false); assert.equal(profiles.resolve('workspace-profile').id, 'dynamic');
});
test('Full MCP preparation respects Auto/Manual, disabled servers, per-chat choices and disabled tools', async () => {
  const { McpManager } = require('../src/main/mcpManager');
  const manager = new McpManager(); manager.init = async () => {}; let mode = 'auto';
  manager.getMcpMode = () => mode; manager.permissionFor = (_s, t) => ({ decision: t.name === 'blocked' ? 'block' : 'allow' });
  const server = (name, definition = {}, extra = {}) => ({ name, definition, tools: [{ name: 'read' }, { name: 'disabled' }, { name: 'blocked' }], disabledTools: new Set(['disabled']), uiEnabled: true, status: 'connected', ...extra });
  manager.servers = new Map([['ready', server('ready')], ['off', server('off', { disabled: true })], ['manual-off', server('manual-off', { uiEnabled: false })], ['chat-off', server('chat-off')]]);
  manager.sessionDisabled.set('scope', new Set(['chat-off']));
  const calls = []; manager.activateTools = async (...args) => calls.push(args);
  assert.deepEqual(await manager.prepareFullToolProfile('scope'), []);
  assert.deepEqual(calls.map(args => [args[0], args[1]]), [['ready', []], ['ready', ['read']]]);
  assert.ok(calls.every(args => args[3].protectDisabled && args[3].respectUserDisabled));
  calls.length = 0; mode = 'manual'; manager.servers.get('ready').status = 'disconnected';
  const failures = await manager.prepareFullToolProfile('scope'); assert.equal(calls.length, 0); assert.equal(failures[0].server, 'ready');
});

test('explicit Crew runs advertise coordination in essential profiles only during the run',()=>{
  const crew=require('../src/main/crew');
  const id='workspace-profile';
  for(const profile of ['compact','dynamic']){
    profiles.saveSelection(id,profile);
    assert.ok(!names(context(id)).includes('manage_crew'));
    activation.begin(id,'crew-'+profile);
    assert.throws(()=>activation.assertActive('manage_crew',id),/TOOL_PROFILE_RESTRICTED/);
    crew.begin(id,'crew-'+profile,'@crew Check code','full_access');
    try {
      assert.ok(names(context(id)).includes('manage_crew'));
      assert.doesNotThrow(()=>activation.assertActive('manage_crew',id));
    }
    finally {crew.end(id,'crew-'+profile);}
    assert.throws(()=>activation.assertActive('manage_crew',id),/TOOL_PROFILE_RESTRICTED/);
    activation.end(id,'crew-'+profile);
    assert.ok(!names(context(id)).includes('manage_crew'));
  }
});

test('Dynamic exact selections and profile survive subsequent runs in the same chat', () => {
  const id = 'durable-profile';
  sessions.getOrCreateSession(id, 'fixture', project.id);
  profiles.saveSelection(id, 'dynamic');
  activation.begin(id, 'one');
  const full = builder.getToolContext([], true, id, 'full_access', 'fixture', { fullCatalog: true }).tools;
  activation.manage({ action: 'activate', tool_names: ['get_project_plans'] }, id, full, 'one');
  const expected = names(context(id));
  assert.ok(expected.includes('get_project_plans'));
  activation.end(id, 'one');
  activation.forgetSession(id);
  activation.begin(id, 'two');
  assert.equal(profiles.current(id).id, 'dynamic');
  assert.deepEqual(names(context(id)), expected);
  assert.throws(() => activation.manage({ action: 'reset' }, id, full, 'one'), /owning/);
  activation.end(id, 'two');
});

test('existing chats deliver the current persona on every request, including minimal profiles', async () => {
  const agents = require('../src/main/agentManager');
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const one = agents.createAgent({ name: 'North', system_prompt: 'Respond using north-marker.', characteristics: { warmth: 'more' } });
  const two = agents.createAgent({ name: 'South', system_prompt: 'Respond using south-marker.' });
  const empty = agents.createAgent({ name: 'East' });
  for (const workspace of [false, true]) {
    for (const profile of [workspace ? 'compact' : 'none', 'dynamic', 'full']) {
      const sessionId = 'switch-' + workspace + profile, modelId = 'fixture';
      sessions.getOrCreateSession(sessionId, modelId, workspace ? project.id : null);
      profiles.saveSelection(sessionId, profile);
      const opts = { sessionId, modelId };
      const history = [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'Earlier reply' },
        { role: 'user', content: 'Who are you?' }];
      agents.applyAgent(sessionId, one.id, modelId);
      const initial = builder.refreshProfilePrompt(history, opts);
      for (const agent of [one, two, empty, null]) {
        agents.applyAgent(sessionId, agent?.id ?? null, modelId);
        let sent;
        await runMemoryChat({ modelId, messages: initial, baseUrl: 'http://fixture.invalid',
          onRequestBoundary: rows => builder.refreshProfilePrompt(rows, opts),
          fetchImpl: async (_, req) => {
            sent = JSON.parse(req.body).messages;
            return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Done' } }] });
          } });
        const system = sent[0].content;
        assert.equal(system.includes('north-marker'), agent === one, sessionId);
        assert.equal(system.includes('Be warm, considerate'), agent === one, sessionId);
        assert.equal(system.includes('south-marker'), agent === two, sessionId);
        for (const candidate of [one,two,empty])
          assert.equal(system.includes('ACTIVE AGENT: ' + candidate.name), candidate === agent, sessionId);
        assert.ok(sent.some(m => m.content === 'Earlier reply'));
      }
    }
  }
});

test('persona switches append to actual local and cloud payloads without changing activated tools', async () => {
  const agents = require('../src/main/agentManager');
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const { continuity } = require('../src/main/promptContinuity');
  const cloud = require('../src/main/cloudProviders');
  const first = agents.createAgent({ name: 'Pine', system_prompt: 'pine-directive' });
  const second = agents.createAgent({ name: 'Oak', system_prompt: 'oak-directive' });
  for (const [provider, apiType, baseUrl, modelId] of [
    ['local', null, '', 'fixture'],
    ['official', 'openai', 'https://api.openai.com/v1', 'gpt-4o'],
    ['direct', 'anthropic', 'https://api.anthropic.com/v1', 'claude-sonnet-5'],
    ['router', 'openai', 'https://openrouter.ai/api/v1', 'anthropic/claude-sonnet-5'],
  ]) {
    const sessionId = 'persona-wire-' + provider;
    sessions.getOrCreateSession(sessionId, modelId, project.id);
    profiles.saveSelection(sessionId, 'dynamic');
    if (apiType) cloud.saveCloudProvider({ id: provider, name: provider, baseUrl, apiType, modelId, apiKey: 'fixture' });
    const transcript = [], bodies = [];
    const transport = async (_, options) => {
      bodies.push(JSON.parse(options.body));
      return Response.json(apiType === 'anthropic'
        ? { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 42, output_tokens: 1 } }
        : { choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] });
    };
    let previous, tools;
    for (const [index, agent] of [first, second, second, null, first].entries()) {
      agents.applyAgent(sessionId, agent?.id ?? null, modelId);
      const runId = 'r' + index;
      activation.begin(sessionId, runId);
      if (!index) activation.manage({ action: 'activate', tool_names: ['get_project_plans'] }, sessionId,
        builder.getToolContext([], true, sessionId, 'full_access', modelId, { fullCatalog: true }).tools, runId);
      const boundary = rows => builder.refreshProfilePrompt(rows, { sessionId, modelId, chronological: true });
      transcript.push({ role: 'user', content: 'Question ' + index });
      const answer = await runMemoryChat({
        cloud: !!apiType, baseUrl: 'http://fixture.invalid', modelId, messages: boundary(transcript),
        onRequestBoundary: boundary, promptContinuity: continuity(sessionId, provider, modelId),
        refreshMemoryContext: (_, c) => builder.sessionDynamicSections({ sessionId, modelId, continuity: c, separateMemories: true }),
        getChatTools: () => context(sessionId).wireTools,
        fetchImpl: apiType ? cloud.createCloudFetch({ type: 'cloud', provider, model: modelId },
          { stream: false, cacheIdentity: sessionId, fetchImpl: transport }) : transport,
      });
      const body = bodies.at(-1);
      const clean = obj => JSON.parse(JSON.stringify(obj, (k, v) => k === 'cache_control' ? undefined : v));
      const request = clean([body.system ?? null, ...body.messages]);
      assert.doesNotMatch(JSON.stringify(body.system ?? body.messages[0]), /pine-directive|oak-directive/);
      assert.match(JSON.stringify(body.tools), /get_project_plans/);
      if (previous) {
        assert.deepEqual(request.slice(0, previous.length), previous, provider);
        assert.deepEqual(clean(body.tools), tools);
      }
      previous = request;
      tools = clean(body.tools);
      const serialized = JSON.stringify(request);
      assert.equal(serialized.split('[Persona selection]').length - 1, [1,2,2,3,4][index]);
      assert.match(serialized.split('[Persona selection]').at(-1), agent === first ? /pine-directive/ : agent === second ? /oak-directive/ : /Default assistant/);
      transcript.push({ role: 'assistant', content: answer });
      activation.end(sessionId, runId);
      activation.forgetSession(sessionId);
    }
  }
});

test('scheduled local Dynamic search and page activation append schemas and preserve every prior request', async () => {
  const sessionId = 'scheduled-cache', modelId = 'fixture', runId = 'search';
  sessions.getOrCreateSession(sessionId, modelId);
  profiles.saveSelection(sessionId, 'dynamic');
  activation.begin(sessionId, runId);
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const { continuity } = require('../src/main/promptContinuity');
  const bodies = [], executed = [], advertised = [];
  const resolve = toolName => ({serverName:'native',toolName});
  const manifests = require('../src/main/advertisedTools').createManifestStore({
    sessionId,runId,epoch:()=>profiles.current(sessionId),resolve,
  });
  const transcript = [{role:'user',content:'Research this question.'}];
  const call = (name,args) => ({type:'function',function:{ name, arguments:JSON.stringify(args) }});
  const activate = name => call('manage_native_tools',{action:'activate',tool_names:[name]});
  const invoke = (name,args) => call('call_activated_tool',{name, arguments:args});
  const rounds = [[activate('web_search')], [invoke('web_search',{query:'fixture'})],
    [activate('read_web_page')], [invoke('read_web_page',{operation:'read',url:'https://example.org'})], [], []];
  let steps;
  const send = () => runMemoryChat({
    baseUrl:'http://fixture.invalid',modelId,messages:[{role:'system',content:'Core'},...transcript],
    promptContinuity:continuity(sessionId,'local',modelId),
    onRequestBoundary: rows => builder.refreshProfilePrompt(rows,{sessionId,modelId,chronological:true}),
    refreshMemoryContext: (_, c) => builder.sessionDynamicSections({sessionId,modelId,continuity:c,separateMemories:true}),
    getChatTools: () => context(sessionId).wireTools,
    onAdvertisedTools: tools => {
      advertised.push(tools.map(t=>t.function.name));
      return manifests.record(tools,context(sessionId).tools);
    },
    onExecutionSteps: value => { steps=value; },
    executeTool: async (request, state) => {
      assert.ok(state.tools.some(t=>t.function.name===request.name));
      const args=JSON.parse(request.arguments);
      const schema=context(sessionId).tools.find(t=>t.function.name===request.name).function.parameters;
      const manifest=manifests.accept(state.advertisedManifest,request.name,schema,resolve(request.name));
      manifests.validateArguments(manifest,request.name,args);
      executed.push(request.name);
      if (request.name==='manage_native_tools') return activation.manage(args,sessionId,
        builder.getToolContext([],true,sessionId,'full_access',modelId,{fullCatalog:true}).tools,runId);
      return args;
    },
    fetchImpl: async (_,options) => {
      bodies.push(JSON.parse(options.body));
      const calls=rounds.shift().map((c,i)=>({...c,id:'id'+bodies.length+'-'+i}));
      return Response.json({choices:[{finish_reason:calls.length?'tool_calls':'stop',
        message:calls.length?{tool_calls:calls}:{content:'Done'}}]});
    },
  });
  try {
    const answer=await send();
    transcript.push(...require('../src/main/toolHistory').assistantHistory({content:answer,executionSteps:steps},{local:true}),
      {role:'user',content:'Continue.'});
    await send();
    assert.deepEqual(executed,['manage_native_tools','web_search','manage_native_tools','read_web_page']);
    assert.equal(bodies.length,6);
    for (const [i,body] of bodies.entries()) {
      assert.deepEqual(body.tools,bodies[0].tools);
      assert.ok(body.tools.some(t=>t.function.name==='call_activated_tool'));
      if (i) assert.deepEqual(body.messages.slice(0,bodies[i-1].messages.length),bodies[i-1].messages);
      assert.ok(!advertised[i].includes('call_activated_tool'));
      for (const [name,start] of [['web_search',1],['read_web_page',3]]) {
        assert.equal(advertised[i].includes(name),i>=start);
        const notes=body.messages.filter(m=>m.content?.startsWith('[Activated tool]') && m.content.includes('"name":"'+name+'"'));
        assert.equal(notes.length,Number(i>=start));
      }
    }
  } finally { activation.end(sessionId,runId); }
});
