'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'custom-permissions-'));
const load = Module._load;
Module._load = function(name,...args) {
  if (name==='electron') return {app:{isReady:()=>true,getPath:()=>root},BrowserWindow:{getAllWindows:()=>[]}};
  return load.call(this,name,...args);
};
const db = require('../src/main/db');
db.initDatabase(root);
const modes = require('../src/main/customPermissions'), p = require('../src/main/toolPermissions');
const tasks = require('../src/main/scheduledTasks');
const project = require('../src/main/projectManager').createProject({name:'Test',root_path:root});
const context = require('../src/main/lspExecutionContext');
const defaults = {native:'inherit',external:'deny'};
const save = (label,perTool,base='read_only') => modes.save({label,base,defaults,perTool});
test.after(()=>{db.closeDatabase();Module._load=load;fs.rmSync(root,{recursive:true,force:true});});
test('Read Only plus staging resolves consolidated operations without opening other writes',async()=>{
  fs.mkdirSync(path.join(root,'.git'));
  fs.writeFileSync(path.join(root,'.git','HEAD'),'ref: refs/heads/main\n');
  const {id} = save('Stage',{git_index:'allow'});
  const options={permissionMode:id,project};
  assert.equal(p.toolAvailability('git_index',options).decision,'allow');
  assert.equal(p.toolAvailability('git_commit',options).decision,'block');
  assert.equal(p.toolAvailability('write_project_file',options).decision,'block');
  assert.equal((await p.guardTool({...options,name:'git_index',args:{operation:'stage',paths:['a']}})).mode,id);
  await assert.rejects(p.guardTool({...options,name:'write_project_file',args:{relative_path:'a'}}));
});
test('Ask requires a fresh decision and deny overrides Full Access',async()=>{
  const {id} = save('Review',{read_project_file:'ask',execute_command:'deny'},'full_access');
  let calls=0;
  const options={name:'read_project_file',permissionMode:id,project,args:{relative_path:'a'},requestApproval:async({policy})=>{
    assert.equal(policy.rememberable,false); calls++; return true;
  }};
  await p.guardTool(options);await p.guardTool(options);assert.equal(calls,2);
  await assert.rejects(p.guardTool({...options,requestApproval:undefined}),{code:'APPROVAL_UNAVAILABLE'});
  await assert.rejects(p.guardTool({...options,name:'execute_command',args:{command:'pwd'}}),{code:'PERMISSION_DENIED'});
  await assert.rejects(p.guardTool({...options,native:false,serverName:'test'}),{code:'PERMISSION_DENIED'});
});
test('workspace shell stays contained and deletion requires confirmation',async()=>{
  const {id}=save('Workspace review',{execute_command:'allow',delete_project_file:'ask'},'workspace_write');
  assert.equal(modes.shell(id,root),'workspace_write');
  fs.writeFileSync(path.join(root,'keep.txt'),'test');
  await assert.rejects(p.guardTool({name:'delete_project_file',args:{path:'keep.txt'},permissionMode:id,project,requestApproval:async()=>false}),{code:'APPROVAL_DENIED'});
  assert.equal(fs.readFileSync(path.join(root,'keep.txt'),'utf8'),'test');
});
test('task validation, immutable presets and deleted mode fallback',async()=>{
  const entry=save('Scheduled',{});
  const input={name:'Review',prompt:'check',schedule:{type:'interval',intervalMinutes:60},timezone:'UTC',model:{kind:'local',modelPath:'/tmp/example.gguf'},permissionMode:entry.id};
  const task=tasks.createTaskRecord(input);
  assert.equal(task.permissionMode,entry.id);
  assert.throws(()=>modes.save({...entry,id:'full_access'}));
  assert.throws(()=>modes.save({...entry,perTool:{bogus:'allow'}}));
  assert.throws(()=>modes.save({...entry,perTool:{git_index:'bogus'}}));
  modes.remove(entry.id);
  assert.equal(p.effectiveMode(entry.id,project),'read_only');
  assert.equal(tasks.getTaskRecord(task.id).permissionMode,'read_only');
  assert.throws(()=>tasks.createTaskRecord(input),/Permission mode/);
});
test('editing a rule during approval revokes the pending grant',async()=>{
  const entry=save('Revocation',{list_directory:'ask'});
  const sessionId='permission-test';
  require('../src/main/sessionManager').getOrCreateSession(sessionId,'model',project.id);
  context.createContext(sessionId,entry.id);
  await assert.rejects(p.guardTool({sessionId,project,name:'list_directory',args:{},requestApproval:async()=>{
    modes.save({...entry,perTool:{list_directory:'deny'}});return true;
  }}),{code:'PERMISSION_REVOKED'});
});
test('MCP overrides are bound to one server and cannot match native names',async()=>{
  const manager=require('../src/main/mcpManager');
  manager.servers.set('example',{tools:[{name:'list_directory'}]});
  try {
    const key=JSON.stringify(['example','list_directory']);
    const mode=save('One integration',{[key]:'ask'});
    const options={permissionMode:mode.id,project,native:false,serverName:'example'};
    assert.equal(p.toolAvailability('list_directory',options).decision,'ask');
    assert.equal(p.toolAvailability('list_directory',{...options,serverName:'other'}).decision,'block');
    assert.equal(p.toolAvailability('list_directory',{...options,native:true}).decision,'allow');
    await assert.rejects(p.guardTool({...options,name:'list_directory',args:{},requestApproval:async()=>false}),{code:'APPROVAL_DENIED'});
  } finally {manager.servers.delete('example');}
});
test('explicit Ask reaches the queue and defers for unattended runs',async()=>{
  const {id}=save('Human only',{list_directory:'ask'});
  const controller=new AbortController();
  const sender={unattendedApprovals:true,isDestroyed:()=>false,send(){}};
  const queue=require('../src/main/toolApprovalQueue');
  queue.beginRun(sender,'scheduled');
  await assert.rejects(p.guardTool({permissionMode:id,name:'list_directory',project,args:{},
    requestApproval:payload=>p.requestToolApproval({...payload,sender,controller,sessionId:'scheduled',requestId:'test'})
  }),{code:'APPROVAL_DEFERRED'});
  assert.equal(queue.deferredForRun(sender,'scheduled').length,1);
});
test('explicit Ask overrides saved approvals and category rules apply to new tools',async()=>{
  const rules=require('../src/main/rememberedToolRules');
  const prior=rules.list;
  const identity=require('../src/main/toolApprovalPolicy').chatApprovalDetails({tool:'list_directory',native:true});
  rules.list=()=>[{scope:'chat',rule_key:identity.chatRememberKey}];
  try {
    const mode=modes.save({label:'Only directories',base:'workspace_write',defaults:{native:'deny',external:'deny'},perTool:{list_directory:'ask'}});
    await assert.rejects(p.guardTool({name:'list_directory',args:{},project,permissionMode:mode.id,requestApproval:async()=>false}),{code:'APPROVAL_DENIED'});
    assert.equal(p.toolAvailability('execute_command',{project,permissionMode:mode.id}).decision,'block');
  } finally {rules.list=prior;}
});
