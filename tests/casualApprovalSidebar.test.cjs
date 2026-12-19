'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-contract-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, ipcMain: { handle() {}, removeHandler() {} } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db'); database.initDatabase();
const { agentTools, executeAgentTool } = require('../src/main/tools/agentTools');
const { validate } = require('../src/main/toolSchemaValidation');
const schema = agentTools.find(t => t.function.name === 'read_project_file').function.parameters;
const sessions = require('../src/main/sessionManager');
const root = path.join(directory, 'workspace'); fs.mkdirSync(root);
fs.writeFileSync(path.join(root, 'sample.txt'), 'one\ntwo\nthree\n');
const project = require('../src/main/projectManager').createProject({ name: 'Reader contract', root_path: root });
sessions.getOrCreateSession('owner', 'fixture', project.id);
sessions.getOrCreateSession('other', 'fixture', project.id);
const dispatch = async (args, sessionId = 'owner') => {
  validate(schema, args);
  return executeAgentTool({ name: 'read_project_file', arguments: args, sessionId, permissionMode: 'read_only' });
};
test.after(() => { database.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });

test('sidebar can revoke this-chat approval without removing persistent approval', () => {
  sessions.getOrCreateSession('casual-a','fixture');
  sessions.getOrCreateSession('casual-b','fixture');
  const rules = require('../src/main/rememberedToolRules');
  const policy = require('../src/main/toolApprovalPolicy').decideToolApproval({tool:'execute_command',args:{command:'echo test'},mode:'ask_approval',native:true});
  assert.equal(policy.rememberable,true);
  for (const choice of ['chat','project']) rules.save({projectId:null,sessionId:'casual-a',tool:'execute_command',policy,choice});
  const rows = rules.list(null,'casual-a');
  assert.equal(rows.length,2);
  const local = rows.find(row => row.scope === 'chat');
  const persistent = rows.find(row => row.scope === 'persistent');
  assert.equal(rules.list(null,'casual-b').length,1);
  rules.remove(null,local.id,'casual-a');
  assert.deepEqual(rules.list(null,'casual-a').map(row=>row.id),[persistent.id]);
  rules.remove(null,persistent.id,'casual-a');
  assert.equal(rules.list(null,'casual-b').length,0);
});

test('all prompted native and external tools support chat grants without widening other chats or servers', async () => {
  const rules = require('../src/main/rememberedToolRules');
  const {decideToolApproval:decide} = require('../src/main/toolApprovalPolicy');
  const permissions = require('../src/main/toolPermissions');
  for (const id of ['allow-a','allow-b']) sessions.getOrCreateSession(id,'fixture');
  for (const input of [
    {tool:'execute_command',args:{command:'echo test'},native:true},
    {tool:'send_email',args:{to:'fixture'},native:false,serverName:'mail'},
    {tool:'browser_click',args:{element:'fixture'},native:false,serverName:'browser'},
  ]) {
    const facts = {...input,mode:'ask_approval'};
    const policy = decide(facts);
    assert.equal(policy.decision,'ask');
    assert.equal(policy.rememberable,true);
    const controller = new AbortController();
    const sender = {isDestroyed:()=>false,send(channel,event) {
      if (event.resolved) return;
      assert.equal(event.rememberable,true);
      controller.toolApprovals.get(event.approvalId)('chat');
    }};
    await permissions.requestToolApproval({controller,sender,sessionId:'allow-a',requestId:'test',name:input.tool,args:input.args,policy});
    const remembered = rules.list(null,'allow-a');
    assert.equal(decide({...facts,args:{...input.args,changed:true},remembered}).decision,'allow');
    assert.equal(decide({...facts,remembered:rules.list(null,'allow-b')}).decision,'ask');
    if (!input.native) assert.equal(decide({...facts,serverName:'another',remembered}).decision,'ask');
    assert.notEqual(decide({...facts,mode:'read_only',remembered}).decision,'allow');
    const rule = remembered.find(row=>row.rule_key===policy.chatRememberKey);
    rules.remove(null,rule.id,'allow-a');
    assert.equal(decide({...facts,remembered:rules.list(null,'allow-a')}).decision,'ask');
  }
});
test('real guard reuses an external-tool chat approval for later arguments', async () => {
  const permissions = require('../src/main/toolPermissions');
  sessions.getOrCreateSession('guard-casual','fixture');
  require('../src/main/lspExecutionContext').forTool('guard-casual','ask_approval');
  let prompts = 0;
  const requestApproval = payload => {
    prompts++;
    const controller = new AbortController();
    const sender = {isDestroyed:()=>false,send(channel,event) {
      if (!event.resolved) controller.toolApprovals.get(event.approvalId)('chat');
    }};
    return permissions.requestToolApproval({...payload,controller,sender,sessionId:'guard-casual',requestId:'fixture'});
  };
  const options = {name:'send_email',native:false,serverName:'mail',sessionId:'guard-casual',permissionMode:'ask_approval',requestApproval};
  await permissions.guardTool({...options,args:{to:'first'}});
  const next = await permissions.guardTool({...options,args:{to:'second'}});
  assert.equal(prompts,1);
  assert.equal(next.savedRule.scope,'chat');
});
test('external web search passes the real guard without prompting even in Read Only', async () => {
  const permissions = require('../src/main/toolPermissions');
  for (const mode of ['read_only','ask_approval']) {
    const sessionId = 'search-' + mode;
    sessions.getOrCreateSession(sessionId,'fixture');
    require('../src/main/lspExecutionContext').forTool(sessionId,mode);
    let prompted = false;
    await permissions.guardTool({name:'web_search',native:false,serverName:'search',args:{query:'fixture'},
      sessionId,permissionMode:mode,requestApproval:()=>{prompted=true;return false;}});
    assert.equal(prompted,false);
  }
});
test('chat approvals survive database reopen and module reload, remain isolated, and delete with chat', () => {
  let rules = require('../src/main/rememberedToolRules');
  const {decideToolApproval:decide} = require('../src/main/toolApprovalPolicy');
  for (const [sessionId, projectId] of [['restart-casual',null],['restart-workspace',project.id]]) {
    sessions.getOrCreateSession(sessionId,'fixture',projectId);
    const policy = decide({tool:'execute_command',native:true,args:{command:'echo fixture'},mode:'ask_approval',workspaceRoot:projectId ? root : null});
    rules.save({projectId,sessionId,tool:'execute_command',policy,choice:'chat'});
  }
  rules.forget('restart-casual');
  database.closeDatabase(); database.initDatabase();
  delete require.cache[require.resolve('../src/main/rememberedToolRules')];
  rules = require('../src/main/rememberedToolRules');
  for (const [sessionId, projectId] of [['restart-casual',null],['restart-workspace',project.id]]) {
    const rows = rules.list(projectId,sessionId);
    const saved = rows.find(row=>row.tool==='execute_command');
    assert.ok(saved);
    assert.equal(decide({tool:'execute_command',native:true,args:{command:'echo another'},mode:'ask_approval',remembered:rows}).decision,'allow');
    assert.equal(decide({tool:'execute_command',native:true,mode:'read_only',remembered:rows}).decision,'block');
    rules.remove(projectId,saved.id,sessionId);
    assert.equal(rules.list(projectId,sessionId).some(row=>row.id===saved.id),false);
  }
  assert.equal(rules.list(null,'casual-b').length,0);
  const policy = decide({tool:'execute_command',mode:'ask_approval'});
  rules.save({sessionId:'restart-casual',tool:'execute_command',policy,choice:'chat'});
  database.db.prepare('DELETE FROM sessions WHERE id = ?').run('restart-casual');
  assert.equal(database.db.prepare('SELECT count(*) AS n FROM chat_tool_rules WHERE session_id = ?').get('restart-casual').n,0);
});

test('Casual Chat reads absolute local paths with contiguous pagination in every mode', async () => {
  sessions.getOrCreateSession('absolute-reader', 'fixture');
  const file = path.join(directory, 'outside.txt');
  fs.writeFileSync(file, Array.from({length: 750}, (_, i) => `line ${i + 1}`).join('\n'));
  for (const permissionMode of ['read_only', 'ask_approval', 'workspace_write', 'full_access']) {
    const read = args => executeAgentTool({name: 'read_project_file', arguments: args, sessionId: 'absolute-reader', permissionMode});
    const first = await read({relative_path: file});
    assert.equal(first.actual_end_line, 600);
    assert.equal(first.next_start_line, 601);
    const next = await read({relative_path: file, start_line: first.next_start_line});
    assert.equal(next.actual_start_line, 601);
    assert.equal(next.actual_end_line, 750);
    assert.match(next.content, /^line 601/);
    assert.equal((await read({relative_path: path.join(directory, 'missing.txt')})).success, false);
  }
});
