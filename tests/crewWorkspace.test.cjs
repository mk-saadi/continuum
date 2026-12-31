'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'crew-workspace-tests-'));
const original=Module._load;
Module._load=function(name,...args){if(name==='electron')return {app:{isReady:()=>true,getPath:()=>directory},ipcMain:{handle(){},removeHandler(){}},Notification:{isSupported:()=>false}};return original.call(this,name,...args);};
const storage=require('../src/main/db');storage.initDatabase(directory);
const crew=require('../src/main/crew'),isolation=require('../src/main/crewWorkspace');
const contexts=require('../src/main/lspExecutionContext'),children=require('../src/main/subagents/sessionManager'),workers=require('../src/main/subagents/workerContext');
const plans=require('../src/main/workspacePlan'),{executeChildTool}=require('../src/main/subagents/agentLoop');
const copies=new Set(),owners=new Set();let serial=0;
const op=(id,operation,args={})=>crew.execute(id,{operation,...args});
function setup({scope=['src/**'],mode='workspace_write',profile='workspace_worker',root=null,project=null}={}){
  const id='isolated-'+(++serial);root??=path.join(directory,id);fs.mkdirSync(root,{recursive:true});
  if(!fs.existsSync(path.join(root,'src'))){fs.mkdirSync(path.join(root,'src'));fs.writeFileSync(path.join(root,'src/a.js'),'original dirty bytes\n');fs.writeFileSync(path.join(root,'untouched.txt'),'user notes\n');}
  project??=require('../src/main/projectManager').createProject({name:id,root_path:root});
  require('../src/main/sessionManager').getOrCreateSession(id,'fixture',project.id);
  const parent=contexts.createContext(id,mode,'run');crew.begin(id,'run','@crew Implement assigned files.',mode);owners.add(id);
  assert.equal(op(id,'add_member',{name:'builder',profile}).success,true);
  plans.updatePlan(id,{action:'create',steps:[{description:'Deliver safely'}]});
  const created=op(id,'add_task',{description:'Implement the scoped change',plan_step_id:plans.getPlan(id).steps[0].id,write_scope:scope});assert.equal(created.success,true,created.error);
  return {id,root,project,parent,taskId:created.created_task_id,profile};
}
async function launch(fixture){
  const {id,taskId,parent,profile}=fixture;
  const claim=op(id,'claim',{task_id:taskId,name:'builder'});assert.equal(claim.success,true,claim.error);
  if(profile==='workspace_worker'){const saved=await isolation.prepare(id,taskId);copies.add(path.dirname(saved.root_path));}
  const token=isolation.capability(id,taskId,{writable:profile==='workspace_worker'});
  const child=children.createSession({parentSessionId:id});child.profile=profile;children.startSession(child);contexts.authorizeChild(child,parent);
  workers.bind(child,parent,null,token);
  const reserved=crew.assignment(id,taskId,profile);crew.bindChild(id,taskId,child.id,reserved.reservation);require('../src/main/crewCollaboration').bind(child,id,'builder');
  return {...fixture,token,child,copy:token.root};
}
const execute=(f,name,args)=>executeChildTool({session:f.child,name,rawArguments:JSON.stringify(args),rootPath:f.copy,executionContext:contexts.childContext(f.child)});
function finish(f){children.completeSession(f.child,{result:'Implementation and focused checks finished.'});crew.recordResult(f.id,f.taskId,'Implementation and focused checks finished.');}
function shellAvailable(t){const result=require('node:child_process').spawnSync('/usr/bin/bwrap',['--unshare-user','--unshare-net','--ro-bind','/','/','true'],{encoding:'utf8'});if(result.status!==0){t.skip('bwrap user/network namespaces unavailable in this execution environment');return false;}return true;}
const stopFixtureMaintenance=require('../src/main/recoveryStore').startRecoveryMaintenance();
test.after(()=>{for(const id of owners)crew.end(id,'run');stopFixtureMaintenance();storage.closeDatabase();Module._load=original;for(const copy of copies)fs.rmSync(copy,{recursive:true,force:true});fs.rmSync(directory,{recursive:true,force:true});});

test('scopes are explicit, bounded and conservatively intersected',()=>{
  assert.deepEqual(isolation.normalizeScopes(['src/**','src/','README.md']),['README.md','src/']);
  for(const value of ['.','/tmp/a','../a','src/../a','src/*.js','.git/config','node_modules/','a\\b','src//a'])assert.throws(()=>isolation.normalizeScopes([value]));
  assert.equal(isolation.overlaps(['src/'],['src/a.js']),true);
  assert.equal(isolation.overlaps(['src/a.js'],['src/b.js']),false);
  assert.equal(isolation.overlaps(['src/'],['src-two/']),false);
});
test('conflicting assignments across chats cannot dispatch; disjoint scopes can claim',()=>{
  const a=setup();assert.equal(op(a.id,'claim',{task_id:a.taskId,name:'builder'}).success,true);
  const b=setup({root:a.root,project:a.project});require('../src/main/crewCollaboration').configure(b.id,{});
  assert.equal(op(b.id,'dispatch',{task_id:b.taskId,name:'builder'}).code,'CREW_SCOPE_CONFLICT');
  const c=setup({root:a.root,project:a.project,scope:['other/**']});assert.equal(op(c.id,'claim',{task_id:c.taskId,name:'builder'}).success,true);
  op(a.id,'block',{task_id:a.taskId,evidence:'No child started.'});op(c.id,'block',{task_id:c.taskId,evidence:'No child started.'});
});
test('editing dispatch requires a scope; exact directory spelling is rejected',()=>{
  const empty=setup({scope:[]});require('../src/main/crewCollaboration').configure(empty.id,{});
  assert.equal(op(empty.id,'dispatch',{task_id:empty.taskId,name:'builder'}).code,'CREW_SCOPE_REQUIRED');
  const dir=setup({scope:['src']});assert.equal(op(dir.id,'claim',{task_id:dir.taskId,name:'builder'}).code,'CREW_INVALID_SCOPE');
});
test('generated directories are omitted by default and included only when explicitly scoped',async()=>{
  const base=setup({scope:['src/**','dist/**']});fs.mkdirSync(path.join(base.root,'dist'));fs.writeFileSync(path.join(base.root,'dist/app.js'),'previous build');
  const f=await launch(base);assert.equal(fs.readFileSync(path.join(f.copy,'dist/app.js'),'utf8'),'previous build');
  fs.writeFileSync(path.join(f.copy,'dist/app.js'),'new build');finish(f);
  assert.equal((await op(f.id,'integrate',{task_id:f.taskId})).success,true);
  assert.equal(fs.readFileSync(path.join(f.root,'dist/app.js'),'utf8'),'new build');
});

test('native writes use the private copy in Full Access and reject undeclared paths, aliases and MCP',async()=>{
  const f=await launch(setup({mode:'full_access',scope:['src/a.js','src/new.js']}));
  assert.notEqual(f.copy,f.root);assert.equal(fs.readFileSync(path.join(f.copy,'src/a.js'),'utf8'),'original dirty bytes\n');
  const wrote=await execute(f,'write_project_file',{relative_path:'src/a.js',content:'worker output\n'});assert.doesNotMatch(wrote,/^Error:/,wrote);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'original dirty bytes\n');
  assert.equal(fs.readFileSync(path.join(f.copy,'src/a.js'),'utf8'),'worker output\n');
  assert.match(await execute(f,'write_project_file',{relative_path:'untouched.txt',content:'bad'}),/scope/i);
  assert.match(await execute(f,'read_project_file',{relative_path:path.join(f.root,'src/a.js')}),/leaves the assignment/);
  fs.symlinkSync(path.join(f.root,'src/a.js'),path.join(f.copy,'src/new.js'));
  assert.match(await execute(f,'write_project_file',{relative_path:'src/new.js',content:'bad'}),/alias/i);
  fs.unlinkSync(path.join(f.copy,'src/new.js'));
  assert.match(await execute(f,'apply_patch',{patch:'--- a/untouched.txt\n+++ b/untouched.txt\n@@\n-user notes\n+bad\n'}),/scope/i);
  assert.match(await execute(f,'move_project_file',{source_path:'src/a.js',destination_path:'untouched.txt'}),/scope/i);
  assert.match(await execute(f,'manage_mcp_servers',{action:'enable',server_names:['x']}),/not available/);
  assert.match(await execute(f,'code_intelligence',{operation:'diagnostics'}),/unavailable|not available/);
  finish(f);
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Do not skip integration.'}).code,'CREW_INTEGRATION_REQUIRED');
  assert.equal(op(f.id,'release',{task_id:f.taskId}).code,'CREW_ISOLATED_CHANGES');
});
test('native edit, patch, move and deletion share the isolated root and enforce both move endpoints',async()=>{
  const f=await launch(setup());
  assert.doesNotMatch(await execute(f,'edit_project_files',{edits:[{relative_path:'src/a.js',old_str:'original dirty bytes',new_str:'edited'}]}),/^Error:/);
  assert.doesNotMatch(await execute(f,'apply_patch',{patch:'--- a/src/a.js\n+++ b/src/a.js\n@@\n-edited\n+patched\n'}),/^Error:/);
  assert.doesNotMatch(await execute(f,'move_project_file',{source_path:'src/a.js',destination_path:'src/renamed.js'}),/^Error:/);
  assert.doesNotMatch(await execute(f,'delete_project_file',{path:'src/renamed.js'}),/^Error:/);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'original dirty bytes\n');
  finish(f);const result=await op(f.id,'integrate',{task_id:f.taskId});assert.equal(result.success,true,JSON.stringify(result));
  assert.equal(fs.existsSync(path.join(f.root,'src/a.js')),false,'lead explicitly integrates the deletion');
});

test('integration preserves unrelated dirty work, records recovery and gates lead completion',async()=>{
  const f=await launch(setup());
  fs.writeFileSync(path.join(f.copy,'src/a.js'),'implemented\n');fs.writeFileSync(path.join(f.copy,'src/new.js'),'new file\n');
  fs.writeFileSync(path.join(f.root,'untouched.txt'),'new unrelated user edits\n');finish(f);
  const changed=await op(f.id,'changes',{task_id:f.taskId});assert.equal(changed.total,2);assert.ok(changed.files.some(file=>file.content_preview==='implemented\n'));
  const integrated=await op(f.id,'integrate',{task_id:f.taskId});assert.equal(integrated.success,true,JSON.stringify(integrated));assert.ok(integrated.recoveryCheckpointId);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'implemented\n');assert.equal(fs.readFileSync(path.join(f.root,'untouched.txt'),'utf8'),'new unrelated user edits\n');
  assert.equal(fs.existsSync(f.copy),false,'landed copies are removed to release disk');
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Reviewed merged output.'}).code,'CREW_REVIEW_REQUIRED','independent review is required after isolation/integration');
  assert.equal(plans.getPlan(f.id).steps[0].status,'pending','lead still owns the main plan');
});
test('changed main files reject the whole integration and preserve both copies',async()=>{
  const f=await launch(setup());fs.writeFileSync(path.join(f.copy,'src/a.js'),'worker version\n');fs.writeFileSync(path.join(f.copy,'src/new.js'),'new\n');
  fs.writeFileSync(path.join(f.root,'src/a.js'),'new user edit\n');finish(f);
  const result=await op(f.id,'integrate',{task_id:f.taskId});assert.equal(result.code,'CREW_INTEGRATION_CONFLICT',JSON.stringify(result));
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'new user edit\n');assert.equal(fs.existsSync(path.join(f.root,'src/new.js')),false);
  assert.equal(fs.readFileSync(path.join(f.copy,'src/a.js'),'utf8'),'worker version\n');
  const other=setup({root:f.root,project:f.project});assert.equal(op(other.id,'claim',{task_id:other.taskId,name:'builder'}).code,'CREW_SCOPE_CONFLICT','unintegrated copies retain scope ownership');
  assert.equal((await op(f.id,'discard',{task_id:f.taskId})).success,true);assert.equal(fs.existsSync(f.copy),false);
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Discarded is not implemented.'}).code,'CREW_INTEGRATION_REQUIRED');
  assert.equal(op(other.id,'claim',{task_id:other.taskId,name:'builder'}).success,true);
});
test('integration refuses unsafe output and never follows changed main symlinks',async()=>{
  const f=await launch(setup());fs.writeFileSync(path.join(f.copy,'src/a.js'),'worker\n');finish(f);
  fs.symlinkSync(path.join(f.root,'untouched.txt'),path.join(f.copy,'src/link'));
  assert.equal((await op(f.id,'integrate',{task_id:f.taskId})).code,'CREW_UNSAFE_OUTPUT');fs.unlinkSync(path.join(f.copy,'src/link'));
  fs.unlinkSync(path.join(f.root,'src/a.js'));fs.symlinkSync(path.join(f.root,'untouched.txt'),path.join(f.root,'src/a.js'));
  assert.equal((await op(f.id,'integrate',{task_id:f.taskId})).success,false);assert.equal(fs.readFileSync(path.join(f.root,'untouched.txt'),'utf8'),'user notes\n');
});
test('reviewers get no private copy or write scope; expired grants cannot restore isolation',async()=>{
  const f=await launch(setup({profile:'reviewer',scope:[]}));assert.equal(isolation.record(f.taskId),undefined);assert.equal(f.copy,f.root);
  assert.deepEqual(isolation.filesystem(f.token).writablePaths,[]);assert.equal(isolation.filesystem(f.token).writable,false);
  assert.match(await execute(f,'write_project_file',{relative_path:'src/a.js',content:'bad'}),/not available/);
  crew.end(f.id,'run');assert.throws(()=>isolation.validate(f.token),/expired/);
  workers.bind(f.child,f.parent);assert.throws(()=>workers.authority(f.child),/fresh assignment isolation/);
});
test('stopped or revoked requests cannot integrate, and application-private copies disappear on chat deletion',async()=>{
  const f=await launch(setup());fs.writeFileSync(path.join(f.copy,'src/a.js'),'pending output');finish(f);
  const abort=new AbortController();abort.abort();
  assert.equal((await crew.execute(f.id,{operation:'integrate',task_id:f.taskId},abort.signal)).success,false);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'original dirty bytes\n');
  contexts.createContext(f.id,'read_only','revoked');
  assert.equal((await op(f.id,'integrate',{task_id:f.taskId})).code,'CREW_READ_ONLY');
  crew.end(f.id,'run');
  require('../src/main/sessionManager').deleteSession(f.id);
  assert.equal(fs.existsSync(f.copy),false);
});
test('integration failure rolls back its own writes and retains the private outputs',async()=>{
  const f=await launch(setup());fs.writeFileSync(path.join(f.copy,'src/a.js'),'changed');fs.writeFileSync(path.join(f.copy,'src/new.js'),'new');finish(f);
  const rename=fs.renameSync;let count=0;
  fs.renameSync=(...args)=>{if(++count===2)throw Object.assign(new Error('Injected disk error'),{code:'EIO'});return rename(...args);};
  let result;try{result=await op(f.id,'integrate',{task_id:f.taskId});}finally{fs.renameSync=rename;}
  assert.equal(result.success,false);assert.ok(result.recoveryCheckpointId);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'original dirty bytes\n');assert.equal(fs.existsSync(path.join(f.root,'src/new.js')),false);
  assert.equal(fs.readFileSync(path.join(f.copy,'src/a.js'),'utf8'),'changed');
});
test('Ask for Approval integration policy reviews exact file effects and cannot bypass a denial',async()=>{
  const policy=require('../src/main/toolApprovalPolicy');
  assert.equal(policy.decideToolApproval({tool:'manage_crew',args:{operation:'integrate'},native:true,mode:'ask_approval',workspaceRoot:'/project'}).decision,'ask');
  assert.equal(policy.decideToolApproval({tool:'manage_crew',args:{operation:'integrate'},native:true,mode:'read_only',workspaceRoot:'/project'}).decision,'block');
  const f=await launch(setup());fs.writeFileSync(path.join(f.copy,'src/a.js'),'worker');finish(f);contexts.createContext(f.id,'ask_approval','review');
  let files;
  await assert.rejects(()=>require('../src/main/toolPermissions').guardTool({name:'manage_crew',args:{operation:'integrate',task_id:f.taskId},sessionId:f.id,project:f.project,permissionMode:'ask_approval',requestApproval:async payload=>{files=payload.reviewArgs.files;return false;}}));
  assert.deepEqual(files,[{path:'src/a.js',change:'modified'}]);assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'original dirty bytes\n');
});

test('real Crew worker loop reuses its context while each assignment gets a fresh isolated snapshot',async()=>{
  const f=setup({mode:'full_access'}),collab=require('../src/main/crewCollaboration');
  const calls=[],requests=[];
  const reply=(content,toolCalls=[])=>Response.json({choices:[{finish_reason:toolCalls.length?'tool_calls':'stop',message:{content,tool_calls:toolCalls}}],usage:{prompt_tokens:100,completion_tokens:30}});
  const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  collab.configure(f.id,{engine:{provider:'local',modelId:'isolation-loop',port:9,contextLength:32768,maxConcurrency:1},rootPath:f.root,executionContext:f.parent,
    fetchImpl:async(_url,options)=>{requests.push(JSON.parse(options.body));assert.ok(calls.length,'unexpected generation');return calls.shift();}});
  const until=async predicate=>{for(let n=0;n<300;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Crew worker did not settle');};
  const firstStep=plans.getPlan(f.id).steps[0].id;
  let taskId=f.taskId,childId,priorCopy;
  for(const version of ['first implementation','second implementation']){
    calls.push(reply('',[call('write-'+version,'write_project_file',{relative_path:'src/a.js',content:version})]),reply('Scoped implementation finished.'+(version==='first implementation'?' archived detail '.repeat(500)+'OLD_ASSIGNMENT_END':'')),reply('',[call('review-read-'+version,'read_project_file',{relative_path:'src/a.js'})]),reply(JSON.stringify({verdict:'approved',findings:[],evidence:'Read the merged src/a.js implementation and compared the diff.'})));
    assert.equal(op(f.id,'dispatch',{task_id:taskId,name:'builder',...(childId ? {} : {browser:'isolated'})}).success,true);
    await until(()=>{const task=crew.inspect(f.id,{task_id:taskId}).tasks[0];if(task.status==='blocked')throw Error(JSON.stringify(task));return task.ready_to_integrate;});
    const task=crew.inspect(f.id,{task_id:taskId}).tasks[0],saved=isolation.record(taskId);copies.add(path.dirname(saved.root_path));
    assert.equal(task.ready_to_complete,false);assert.equal(task.completion_blocker,'awaiting_integration');
    assert.notEqual(saved.root_path,f.root);if(priorCopy)assert.notEqual(saved.root_path,priorCopy);
    assert.notEqual(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),version);
    assert.equal(fs.readFileSync(path.join(saved.root_path,'src/a.js'),'utf8'),version);
    if(childId)assert.equal(task.child_session_id,childId,'member transcript is reused');
    childId=task.child_session_id;priorCopy=saved.root_path;
    const result=await op(f.id,'integrate',{task_id:taskId});assert.equal(result.success,true,JSON.stringify(result));
    await until(()=>crew.inspect(f.id,{task_id:taskId}).tasks[0].quality?.state==='passed');
    assert.equal(op(f.id,'complete',{task_id:taskId,evidence:'Reviewed merged result.'}).success,true);
    if(version==='first implementation')taskId=op(f.id,'add_task',{description:'Follow-up change',plan_step_id:firstStep,write_scope:['src/**']}).created_task_id;
  }
  assert.equal(requests.length,8);
  assert.ok(requests[0].tools.some(tool=>tool.function.name==='browser'));
  assert.ok(!requests[4].tools.some(tool=>tool.function.name==='browser'),'a reused member does not inherit browser access');
  assert.equal(requests[4].messages.some(message=>message.role==='tool'||message.tool_calls?.length),false,'new assignment starts from the compact handoff rather than old tool rounds');
  assert.ok(!JSON.stringify(requests[4].messages).includes('OLD_ASSIGNMENT_END'));
  assert.ok(JSON.stringify(require('../src/main/subagents/sessionManager').getSession(childId).rawContext).includes('OLD_ASSIGNMENT_END'),'full prior evidence stays in raw child history');
  assert.ok(require('../src/main/subagents/sessionManager').getSession(childId).compactionState.events.some(event=>event.reason==='assignment_boundary'));
  assert.ok(!requests[0].tools.some(tool=>['code_intelligence','git_read'].includes(tool.function.name)));
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'second implementation');
  const crewId=crew.inspect(f.id).crew_id;crew.end(f.id,'run');
  await until(()=>!collab.isSettling(f.id));
  const recovery=require('../src/main/crewRecovery'),preview=await recovery.restore(crewId,'run');
  assert.equal((await recovery.restore(crewId,'run',{preview:false,checkpointId:preview.checkpoint_id})).success,true);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'original dirty bytes\n','whole-run rollback uses earliest before-image across multiple integrations');
});

test('real command sandbox enforces scopes, protects the main copy, mounts dependencies read-only, and has no Full Access escape',async t=>{
  if(!shellAvailable(t))return;
  const base=setup({mode:'full_access'});fs.mkdirSync(path.join(base.root,'node_modules/fixture'),{recursive:true});fs.writeFileSync(path.join(base.root,'node_modules/fixture/index.js'),'module.exports=42;\n');
  const f=await launch(base);
  const url='https://crew.example/assets/'+require('node:crypto').randomUUID()+'/nested/thumbnail.webp';
  const large=JSON.parse(await execute(f,'execute_command',{command:`node -e 'for(let i=0;i<3000;i++)console.log(i,123456)'; echo '${url}?signature=syntheticSensitiveValue'`}));
  const ref=large.stdout.match(/media:\/\/signed\/[a-f0-9-]+\.webp/)?.[0];
  assert.ok(ref);
  assert.ok(!large.stdout.includes(url));
  const tail=await execute(f,'get_command_status',{command_id:large.output_id,tail_lines:1});
  assert.ok(tail.includes(ref));
  assert.doesNotMatch(tail,/syntheticSensitiveValue/);
  assert.ok(large.output_id);
  assert.match(await execute(f,'get_command_status',{command_id:large.output_id,start_line:1501,end_line:1501}),/1500 123456/);
  const command=`node -e 'const fs=require("fs"); console.log(require("fixture")); fs.writeFileSync("src/a.js","from shell"); for(const p of ["untouched.txt",${JSON.stringify(path.join(f.root,'src/a.js'))},"node_modules/fixture/index.js"]){try{fs.writeFileSync(p,"bad");throw Error("ESCAPED "+p)}catch(e){if(e.message.startsWith("ESCAPED"))throw e;console.log("blocked",p)}}'`;
  const output=await execute(f,'execute_command',{command});assert.doesNotMatch(output,/^Error:/,output);assert.match(output,/42/);assert.match(output,/blocked/);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'original dirty bytes\n');assert.equal(fs.readFileSync(path.join(f.copy,'src/a.js'),'utf8'),'from shell');
  assert.equal(fs.readFileSync(path.join(f.root,'node_modules/fixture/index.js'),'utf8'),'module.exports=42;\n');
  const reviewer=await launch(setup({profile:'reviewer',scope:[],mode:'full_access'}));
  const denied=await execute(reviewer,'execute_command',{command:'printf bad > src/a.js'});assert.match(denied,/read-only|Read-only/i,denied);
  assert.equal(fs.readFileSync(path.join(reviewer.root,'src/a.js'),'utf8'),'original dirty bytes\n');
});

test('assignment budgets persist reservations, share tool usage, settle actual tokens and reject overruns',()=>{
  const f=setup(),ledger=require('../src/main/crewBudgets');
  storage.db.prepare('UPDATE crew_tasks SET budget=? WHERE id=?').run(JSON.stringify({maxToolCalls:2,maxTurns:3,maxInputTokens:1000,maxOutputTokens:600}),f.taskId);
  const state={},second={};ledger.bind(state,{parentSessionId:f.id,crewAssignmentId:f.taskId});ledger.bind(second,{parentSessionId:f.id,crewAssignmentId:f.taskId});
  assert.equal(ledger.tool(state),null);assert.equal(ledger.tool(second),null);assert.equal(ledger.tool(state),'assignment_tool_limit');
  const reservation=ledger.reserve(state,100,400);ledger.settle(reservation,80,20);
  assert.equal(ledger.row(f.taskId).usage.input_tokens,80);assert.equal(ledger.row(f.taskId).usage.output_tokens,20);
  const unknown=ledger.reserve(second,100,500);assert.equal(unknown.output,500);
  const rebound={};ledger.bind(rebound,{parentSessionId:f.id,crewAssignmentId:f.taskId});
  assert.throws(()=>ledger.reserve(rebound,100,500),/assignment_output_budget/);
  assert.equal(ledger.row(f.taskId).usage.reserved_output,500,'unknown usage remains charged after rebinding');
  ledger.settle(unknown,100,501);assert.equal(ledger.exhaustion(rebound),'assignment_provider_budget_violation');
  assert.throws(()=>ledger.normalize({maxTurns:0}));assert.throws(()=>ledger.normalize({unknown:1}));
});

test('Crew rollback restores dirty before-images, preserves unrelated edits and invalidates linked progress',async()=>{
  const f=await launch(setup());fs.writeFileSync(path.join(f.copy,'src/a.js'),'replacement implementation\n');fs.writeFileSync(path.join(f.copy,'src/new.js'),'new module\n');finish(f);
  const integrated=await op(f.id,'integrate',{task_id:f.taskId});assert.equal(integrated.success,true,JSON.stringify(integrated));
  fs.writeFileSync(path.join(f.root,'untouched.txt'),'later user notes\n');
  const recovery=require('../src/main/crewRecovery'),crewId=crew.inspect(f.id).crew_id;
  await assert.rejects(()=>recovery.restore(crewId,'run'),/Stop the owning run/);
  crew.end(f.id,'run');
  const preview=await recovery.restore(crewId,'run');assert.equal(preview.preview.complete,true,JSON.stringify(preview));assert.equal(preview.preview.safety.verdict,'safe',JSON.stringify(preview));
  const result=await recovery.restore(crewId,'run',{preview:false,checkpointId:preview.checkpoint_id});assert.equal(result.success,true,JSON.stringify(result));
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'original dirty bytes\n');assert.equal(fs.existsSync(path.join(f.root,'src/new.js')),false);
  assert.equal(fs.readFileSync(path.join(f.root,'untouched.txt'),'utf8'),'later user notes\n');
  assert.equal(storage.db.prepare('SELECT status FROM crew_tasks WHERE id=?').get(f.taskId).status,'blocked');assert.equal(plans.getPlan(f.id).steps[0].status,'blocked');
  await assert.rejects(()=>recovery.restore(crewId,'run'),/already rolled back/);
});

test('Crew rollback refuses later user edits without restoring any other files',async()=>{
  const f=await launch(setup());fs.writeFileSync(path.join(f.copy,'src/a.js'),'replacement implementation\n');fs.writeFileSync(path.join(f.copy,'src/new.js'),'new module\n');finish(f);
  assert.equal((await op(f.id,'integrate',{task_id:f.taskId})).success,true);crew.end(f.id,'run');
  fs.writeFileSync(path.join(f.root,'src/a.js'),'later user implementation\n');
  const recovery=require('../src/main/crewRecovery'),id=storage.db.prepare('SELECT id FROM crews WHERE session_id=?').get(f.id).id,preview=await recovery.restore(id,'run');
  await assert.rejects(()=>recovery.restore(id,'run',{preview:false,checkpointId:preview.checkpoint_id}),/Rollback is blocked/);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'later user implementation\n');assert.equal(fs.readFileSync(path.join(f.root,'src/new.js'),'utf8'),'new module\n');
  const released=await recovery.release(id,'run');assert.ok(released.released>=1);
});

test('downstream scheduling and dispatch previews are read-only and retain tighter shared caps',()=>{
  const f=setup(),step=plans.getPlan(f.id).steps[0].id;
  const dependent=op(f.id,'add_task',{description:'Dependent work',plan_step_id:step,dependencies:[f.taskId],budget:{maxToolCalls:5,maxTurns:2}});
  assert.equal(dependent.success,true);
  const state=crew.inspect(f.id),scores=require('../src/main/crewScheduling').scores(state.crew_id);
  assert.ok(scores.get(f.taskId)>scores.get(dependent.created_task_id));
  const preview=op(f.id,'preview_dispatch');assert.equal(preview.success,true);assert.equal(preview.unfinished_assignments,2);
  assert.equal(crew.inspect(f.id).tasks.filter(task=>task.child_session_id).length,0);
  crew.end(f.id,'run');
  crew.begin(f.id,'run','@crew Resume without renewing the shared cap.','workspace_write',{toolCalls:0,maxToolCalls:9999});
  assert.equal(crew.inspect(f.id).run.max_tool_calls,state.run.max_tool_calls);
});

test('rollback rechecks read-only mode and never accepts another run identifier',async()=>{
  const f=await launch(setup());fs.writeFileSync(path.join(f.copy,'src/a.js'),'replacement implementation\n');finish(f);
  assert.equal((await op(f.id,'integrate',{task_id:f.taskId})).success,true);
  const recovery=require('../src/main/crewRecovery'),id=crew.inspect(f.id).crew_id;crew.end(f.id,'run');
  await assert.rejects(()=>recovery.restore(id,'foreign-run'),/No integrated-file checkpoint/);
  contexts.createContext(f.id,'read_only','readonly');
  await assert.rejects(()=>recovery.restore(id,'run'),/Read Only/);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'replacement implementation\n');
});

test('checkpoint IDs remain monotonic after deleting all history and seed from legacy Crew references',async()=>{
  const f=setup(),store=require('../src/main/recoveryStore');
  const capture=()=>store.captureOperation({root:f.root,chatSessionId:f.id,toolName:'identity-fixture',paths:['src/a.js']});
  const first=await capture();
  const rows=storage.db.prepare('SELECT id FROM recovery_checkpoints').all();await store.deleteCheckpoints(rows.map(row=>row.id));
  const second=await capture();assert.ok(second.checkpointId>first.checkpointId,'empty tables must not reset checkpoint identity');
  // Old databases can contain journals referencing IDs already pruned away.
  storage.db.prepare('DELETE FROM recovery_checkpoint_sequence').run();
  const crewId=crew.inspect(f.id).crew_id,legacy=second.checkpointId+1000;
  storage.db.prepare("INSERT INTO crew_restore_points(crew_id,run_id,checkpoint_id,signature) VALUES(?,?,?,'legacy')").run(crewId,'historic',legacy);
  const third=await capture();assert.ok(third.checkpointId>legacy);
  const concurrent=await Promise.all([capture(),capture(),capture()]);assert.equal(new Set(concurrent.map(row=>row.checkpointId)).size,3);
});

test('Crew rollback fails closed when a legacy checkpoint number belongs to different history',async()=>{
  const f=await launch(setup());fs.writeFileSync(path.join(f.copy,'src/a.js'),'replacement\n');finish(f);
  const integrated=await op(f.id,'integrate',{task_id:f.taskId});assert.equal(integrated.success,true);const id=crew.inspect(f.id).crew_id;crew.end(f.id,'run');
  // Simulate the old rowid-reuse corruption without touching workspace bytes.
  storage.db.prepare("UPDATE recovery_checkpoints SET tool_name='other-operation' WHERE id=?").run(integrated.recoveryCheckpointId);
  await assert.rejects(()=>require('../src/main/crewRecovery').restore(id,'run'),/no longer matches its journal/);
  assert.equal(fs.readFileSync(path.join(f.root,'src/a.js'),'utf8'),'replacement\n');
});

test('assignment-boundary compaction rolls back its projection when durable persistence fails',async()=>{
  const f=await launch(setup());finish(f);
  const context=[{role:'system',content:'Worker capability instructions.'},{role:'user',content:'Prior assignment.'},{role:'assistant',content:'Observed previous work.'}];
  f.child.context=context;const raw=f.child.rawContext,meta=f.child.compactionState;
  const persistence=require('../src/main/subagents/persistence'),original=persistence.persistChildRun;
  persistence.persistChildRun=()=>false;
  try{
    assert.throws(()=>require('../src/main/crewContext').compact(f.child,{crewId:crew.inspect(f.id).crew_id,name:'builder',taskId:'next-assignment'}),/persist/);
    assert.equal(f.child.context,context);assert.equal(f.child.rawContext,raw);assert.equal(f.child.compactionState,meta);
  }finally{persistence.persistChildRun=original;}
});

test('unlimited settings reject invented assignment caps and preserve full result detail', () => {
  const settings = require('../src/main/subagents/budgetSettings');
  const before = settings.getBudgetSettings();
  try {
    const f = setup();
    settings.saveBudgetSettings({ mode:'custom', maxTurns:'unbounded', maxToolCalls:'unbounded',
      maxOutputTokens:'unbounded', maxInputTokens:'unbounded' });
    const limits = require('../src/main/crewBudgets').assignmentLimits;
    assert.deepEqual(limits({maxTurns:5,maxToolCalls:10,maxOutputTokens:6000},'Check 5 files with 10 tool calls and 6k output tokens'),{maxToolCalls:10,maxOutputTokens:6000});
    const added = op(f.id,'add_task',{description:'Inspect evidence',plan_step_id:plans.getPlan(f.id).steps[0].id,
      budget:{maxTurns:5,maxToolCalls:10,maxInputTokens:80000,maxOutputTokens:6000}});
    assert.equal(added.success,true,added.error);
    const task_id = added.created_task_id;
    const report = 'a'.repeat(6500) + ' final evidence';
    crew.recordResult(f.id,task_id,report);
    const detail = crew.inspect(f.id,{task_id}).tasks[0];
    assert.deepEqual(detail.budget.limits,{});
    assert.equal(detail.result,report);
    assert.equal(crew.inspect(f.id).tasks.find(t=>t.id===task_id).truncated,true);
  } finally { settings.saveBudgetSettings(before); }
});

test('a 6000 token assignment retains room after one unmetered request', () => {
  const f=setup(),ledger=require('../src/main/crewBudgets'),state={};
  storage.db.prepare('UPDATE crew_tasks SET budget=? WHERE id=?').run(JSON.stringify({maxOutputTokens:6000}),f.taskId);
  ledger.bind(state,{parentSessionId:f.id,crewAssignmentId:f.taskId});
  const first=ledger.reserve(state,100,262144);
  ledger.settle(first,100,null,42);
  assert.equal(ledger.row(f.taskId).usage.reserved_output,first.output);
  assert.equal(ledger.exhaustion(state),null);
  assert.ok(ledger.reserve(state,100,262144).output <= 6000-first.output);
});

test('Crew pause holds lead mutations and steering invalidates a stale operation without dispatch',async()=>{
  const f=setup(), controls=require('../src/main/subagents/liveControl');
  const target={crewId:crew.inspect(f.id).crew_id,executionId:'run',parentSessionId:f.id};
  controls.command({...target,action:'pause'});
  const claim=op(f.id,'claim',{task_id:f.taskId,name:'builder'});
  assert.equal(crew.inspect(f.id,{task_id:f.taskId}).tasks[0].status,'pending');
  controls.command({...target,action:'steer',text:'Only review the findings.'});
  controls.command({...target,action:'resume'});
  assert.equal((await claim).not_executed,true);
  assert.equal(crew.inspect(f.id,{task_id:f.taskId}).tasks[0].status,'pending');
});
