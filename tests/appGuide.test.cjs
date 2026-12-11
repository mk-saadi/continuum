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

const guide = require('../src/main/appGuide');
const originalCwd = process.cwd();
process.chdir(root);
test.after(() => process.chdir(originalCwd));
test('guide reads work in Casual and unrelated Workspace chats without injecting the guide', async () => {
  sessions.getOrCreateSession('casual', 'fixture');
  require('../src/main/nativeToolActivation').begin('casual','guide-test');
  for (const sessionId of ['owner', 'casual']) {
    const prompt = require('../src/main/promptBuilder').buildSessionSystemPrompt({sessionId, modelId:'fixture', delegationAvailable:false}).content;
    assert.ok(prompt.includes(guide.instruction()));
    assert.ok(!prompt.includes('## How do I add OpenRouter?'));
    const tools = require('../src/main/promptBuilder').getToolContext([], false, sessionId, 'read_only', 'fixture').tools;
    assert.ok(tools.some(tool => tool.function.name === 'read_project_file'));
    for (const relative of ['APP_GUIDE.md', 'app-guide/cloud-providers.md']) {
      const result = await dispatch({relative_path:path.join(guide.root, relative)}, sessionId);
      assert.equal(result.success, true, JSON.stringify(result));
      assert.ok(result.content.includes(relative === 'APP_GUIDE.md' ? 'Find the right topic' : '+ Add Text Provider'));
      assert.match(result.content_hash, /^sha256:[a-f0-9]{64}$/);
    }
    const blocked = await dispatch({relative_path:path.join(guide.root, 'package.json')}, sessionId);
    assert.equal(blocked.success, false);
  }
});
test('guide exception rejects symlinks, traversal and arbitrary neighbors', async () => {
  const appRoot = path.join(directory, 'app'); fs.mkdirSync(path.join(appRoot,'app-guide'), {recursive:true});
  const outside = path.join(directory,'secret.md'); fs.writeFileSync(outside,'secret');
  fs.symlinkSync(outside,path.join(appRoot,'APP_GUIDE.md'));
  await assert.rejects(guide.readRoot(path.join(appRoot,'APP_GUIDE.md'),appRoot), /symlinks/);
  fs.unlinkSync(path.join(appRoot,'APP_GUIDE.md')); fs.writeFileSync(path.join(appRoot,'APP_GUIDE.md'),'index');
  await assert.rejects(guide.readRoot(appRoot + '/app-guide/../APP_GUIDE.md',appRoot), /traversal/);
  assert.equal(await guide.readRoot(path.join(appRoot,'secret.md'),appRoot),null);
  assert.equal(await guide.readRoot('APP_GUIDE.md',appRoot),null);
});
test('packaging includes every guide and resolves the index from the app module location', () => {
  const patterns = require('../package.json').build.files;
  assert.ok(patterns.includes('APP_GUIDE.md') && patterns.includes('app-guide/*.md'));
  const unpack = require('../package.json').build.asarUnpack;
  assert.ok(unpack.includes('APP_GUIDE.md') && unpack.includes('app-guide/*.md'));
  const appRoot = path.resolve(__dirname, '..');
  assert.equal(guide.root, appRoot.endsWith('.asar') ? `${appRoot}.unpacked` : appRoot);
  for (const relative of guide.files) assert.ok(fs.statSync(path.join(guide.root, relative)).isFile());
});
test('Casual reader is immediately exposed and a known tool activates without listing', () => {
  const activation = require('../src/main/nativeToolActivation');
  const prompts = require('../src/main/promptBuilder');
  sessions.getOrCreateSession('direct-tools','fixture');
  activation.begin('direct-tools','direct-run');
  const initial = prompts.getToolContext([],true,'direct-tools','ask_approval','fixture').tools;
  assert.ok(initial.some(t=>t.function.name==='read_project_file'));
  assert.ok(!initial.some(t=>t.function.name==='execute_command'));
  const available = prompts.getToolContext([],true,'direct-tools','ask_approval','fixture',{fullCatalog:true}).tools;
  activation.manage({action:'activate',tool_names:['execute_command']},'direct-tools',available,'direct-run');
  const next = prompts.getToolContext([],true,'direct-tools','ask_approval','fixture').tools;
  assert.ok(next.some(t=>t.function.name==='execute_command'));
  assert.deepEqual(activation.snapshot('direct-tools').activatedToolNames,['execute_command']);
  activation.end('direct-tools','direct-run');
});

test('Casual file mutations route to shell while Workspace keeps its file tools', () => {
  const prompts = require('../src/main/promptBuilder');
  const casual = prompts.buildSessionSystemPrompt({sessionId:'direct-tools',modelId:'fixture'}).content;
  const workspace = prompts.buildSessionSystemPrompt({sessionId:'owner',modelId:'fixture'}).content;
  assert.ok(casual.includes('never activate or call workspace-only write/edit/delete/move/copy/create-file tools'));
  assert.ok(casual.includes('tool_names:["execute_command"]'));
  assert.ok(casual.includes('Read Only blocks it'));
  assert.ok(!workspace.includes('never activate or call workspace-only write/edit/delete/move/copy/create-file tools'));
});

test('native activation survives later runs and restart without leaking to another chat', () => {
  let activation = require('../src/main/nativeToolActivation');
  const prompts = require('../src/main/promptBuilder');
  activation.begin('direct-tools','later');
  assert.ok(prompts.getToolContext([],true,'direct-tools','ask_approval','fixture').tools.some(t=>t.function.name==='execute_command'));
  activation.end('direct-tools','later');
  delete require.cache[require.resolve('../src/main/nativeToolActivation')];
  activation = require('../src/main/nativeToolActivation');
  activation.begin('direct-tools','restart');
  assert.ok(prompts.getToolContext([],true,'direct-tools','ask_approval','fixture').tools.some(t=>t.function.name==='execute_command'));
  assert.ok(!prompts.getToolContext([],true,'direct-tools','read_only','fixture').tools.some(t=>t.function.name==='execute_command'));
  activation.begin('casual','separate');
  assert.ok(!prompts.getToolContext([],true,'casual','ask_approval','fixture').tools.some(t=>t.function.name==='execute_command'));
});
test('MCP selections restore in the same chat and disabled tools are removed from saved selections', () => {
  const {McpManager} = require('../src/main/mcpManager');
  sessions.getOrCreateSession('mcp-retained','fixture');
  const first = new McpManager({getMcpMode:()=> 'auto',lazyByDefault:true});
  first.beginRun('mcp-retained','one');
  first.sessionTools.set('mcp-retained',new Map([['search',new Set(['web_search'])]]));
  first.persistSelections('mcp-retained');
  first.endRun('mcp-retained','one');
  const second = new McpManager({getMcpMode:()=> 'auto',lazyByDefault:true});
  second.beginRun('mcp-retained','two');
  assert.ok(second.sessionTools.get('mcp-retained').get('search').has('web_search'));
  second.beginRun('casual','other');
  assert.equal(second.sessionTools.get('casual').size,0);
  second.revokeSelections('search',['web_search']);
  const third = new McpManager({getMcpMode:()=> 'auto',lazyByDefault:true});
  third.beginRun('mcp-retained','three');
  assert.equal(third.sessionTools.get('mcp-retained').get('search').size,0);
});
