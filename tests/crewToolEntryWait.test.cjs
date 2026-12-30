'use strict';
// Exercise the exported native tool, not just collaboration.wait: recovery
// locking lives outside the collaboration module. Only model replies are fake.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'crew-tool-entry-')),load=Module._load;
Module._load=function(name,...args){if(name==='electron')return {app:{isReady:()=>true,getPath:()=>directory},BrowserWindow:{getAllWindows:()=>[]},Notification:{isSupported:()=>false}};return load.call(this,name,...args);};
const storage=require('../src/main/db');storage.initDatabase(directory);
const crew=require('../src/main/crew'),collab=require('../src/main/crewCollaboration'),contexts=require('../src/main/lspExecutionContext'),copies=require('../src/main/crewWorkspace'),quality=require('../src/main/crewQuality'),recovery=require('../src/main/recoveryStore');
const {executeAgentTool}=require('../src/main/tools/agentTools');
const fixtures=new Map();let serial=0,port;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const until=async predicate=>{for(let n=0;n<400;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('Tool-entry regression timed out');};
const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const reply=(content,calls=[])=>({choices:[{finish_reason:calls.length?'tool_calls':'stop',message:{content,tool_calls:calls}}],usage:{prompt_tokens:100,completion_tokens:30}});
const handoff={summary:'Updated the scoped value.',files_changed:['src/value.txt'],evidence:['Wrote the requested value.'],open_questions:[]};
function send(res,value){if(!res.destroyed){res.setHeader('content-type','application/json');res.end(JSON.stringify(value));}}
const server=http.createServer((req,res)=>{
  let text='';req.on('data',chunk=>{text+=chunk;});req.on('end',()=>{
    if(req.url!=='/v1/chat/completions')return send(res,{default_generation_settings:{n_ctx:65536}});
    try{
      const body=JSON.parse(text),f=fixtures.get(body.model);assert.ok(f,'known fixture model');f.requests.push(body);
      const review=body.messages.some(message=>message.role==='user'&&String(message.content).includes('Independently review the merged main-workspace'));
      if(review)return send(res,++f.reviewCalls%2?reply('',[call('review-read','read_project_file',{relative_path:'src/value.txt'})]):reply(JSON.stringify(f.verdict??{verdict:'approved',findings:[],evidence:'Read the merged scoped value and compared it to the requested change.'})));
      const next=f.steps.shift();assert.ok(next,'unexpected extra worker generation');
      if(typeof next==='function')next(res,body);else send(res,next);
    }catch(error){res.statusCode=500;send(res,{error:error.message});}
  });
});
test.before(async()=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));port=server.address().port;});
async function stop(f){for(const controller of f.controllers)controller.abort(new Error('Fixture stopped.'));for(const release of f.releases)release();crew.end(f.id,f.runId);await until(()=>!collab.isSettling(f.id)&&!quality.busy(f.id));}
test.after(async()=>{
  for(const f of fixtures.values()){await stop(f);copies.removeCopies(copies.ownedCopies(f.id));}
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  storage.closeDatabase();Module._load=load;fs.rmSync(directory,{recursive:true,force:true});
});
function fixture(source='@crew Update the scoped value.'){
  const id='tool-entry-'+(++serial),root=path.join(directory,id);fs.mkdirSync(path.join(root,'src'),{recursive:true});fs.writeFileSync(path.join(root,'src/value.txt'),'original');
  const project=require('../src/main/projectManager').createProject({name:id,root_path:root});require('../src/main/sessionManager').getOrCreateSession(id,'fixture',project.id);
  const f={id,root,runId:'run',steps:[],requests:[],reviewCalls:0,controllers:[],releases:[],mode:'workspace_write',engine:{provider:'local',modelId:id,port,contextLength:65536,maxConcurrency:1}};
  fixtures.set(id,f);f.context=contexts.createContext(id,f.mode,'run');crew.begin(id,'run',source,f.mode);
  const plans=require('../src/main/workspacePlan');plans.updatePlan(id,{action:'create',steps:[{description:'Update and verify the value'}]});f.step=plans.getPlan(id).steps[0].id;
  f.plan=args=>executeAgentTool({name:'update_plan',arguments:args,sessionId:id,rootPath:root,permissionMode:f.mode,executionContext:f.context,engine:f.engine});
  f.tool=(operation,args={},signal)=>executeAgentTool({name:'manage_crew',arguments:{operation,...args},sessionId:id,rootPath:root,permissionMode:f.mode,executionContext:f.context,engine:f.engine,signal});
  f.inspect=()=>crew.inspect(id,{task_id:f.taskId}).tasks[0];
  f.hold=()=>{let release;f.steps.push(res=>{release=(value=reply(JSON.stringify(handoff)))=>send(res,value);});const resume=value=>release?.(value);f.releases.push(resume);return {started:()=>Boolean(release),release:resume};};
  return f;
}
async function setup(f,overrides={}){
  assert.equal((await f.tool('add_member',{name:'builder',profile:'workspace_worker'})).success,true);
  const added=await f.tool('add_task',{description:'Set src/value.txt to updated.',plan_step_id:f.step,write_scope:['src/value.txt'],auto_complete:true,budget:{maxToolCalls:20},acceptance_checks:[{kind:'file_exists',path:'src/value.txt'}],...overrides});
  assert.equal(added.success,true,added.error);f.taskId=added.created_task_id;
}
async function waiting(f,untilMode='action'){
  const controller=new AbortController();f.controllers.push(controller);let entered=false,settled=false;
  const original=collab.wait;collab.wait=(...args)=>{if(args[0]===f.id)entered=true;return original(...args);};
  const pending=f.tool('wait',{until:untilMode},controller.signal).then(result=>{settled=true;return result;});
  try{await until(()=>entered);}finally{collab.wait=original;}
  return {pending,controller,settled:()=>settled};
}
test('native Crew wait lets exclusive cleanup and scoped worker writes finish before the lead wakes',{timeout:15000},async()=>{
  const f=fixture('@crew Let recovery cleanup run while waiting.');await setup(f);let start;
  f.steps.push(res=>{start=()=>send(res,reply('',[call('write','write_project_file',{relative_path:'src/value.txt',content:'updated'})]));});f.releases.push(()=>start?.());
  const report=f.hold();let maintenance;
  try{
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);await until(()=>Boolean(start));
    const wait=await waiting(f);assert.equal(wait.settled(),false);
    let cleaned=false;maintenance=recovery.pruneRecovery({storageCapMB:512}).then(()=>{cleaned=true;});
    await until(()=>cleaned);assert.equal(wait.settled(),false,'cleanup must finish while the lead stays suspended');
    start();await until(()=>report.started());
    const copy=copies.record(f.taskId).root_path;assert.equal(fs.readFileSync(path.join(copy,'src/value.txt'),'utf8'),'updated');
    assert.equal(wait.settled(),false,'the worker can write and request its next generation during the wait');
    report.release();const ready=await wait.pending;assert.equal(ready.success,true);assert.ok(ready.actions.some(action=>action.kind==='integrate'));
    assert.equal((await f.tool('integrate',{task_id:f.taskId})).success,true);
    const finished=await waiting(f);await finished.pending;
    await until(()=>f.inspect().status==='completed');assert.equal(f.inspect().quality.review.verdict,'approved');
    assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'updated');
    assert.equal((await f.plan({action:'get'})).plan.coverage.verified,1);
  }finally{await stop(f);await maintenance;}
});

test('interrupted native wait resumes the same assignment and copy under fresh authority without refilling its budget',{timeout:15000},async()=>{
  const f=fixture();await setup(f);
  f.steps.push(reply('',[call('write-before-interrupt','write_project_file',{relative_path:'src/value.txt',content:'updated'})]));
  const held=f.hold();let releaseCleanup,maintenance;
  try{
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);await until(()=>held.started());
    const wait=await waiting(f),copy=copies.record(f.taskId).root_path;
    let cleaning=false;
    const holdCleanup=new Promise(resolve=>{releaseCleanup=resolve;});
    maintenance=require('../src/main/recoveryMaintenanceGate').exclusive(async()=>{cleaning=true;await holdCleanup;return recovery.pruneRecovery({storageCapMB:512});});
    await until(()=>cleaning);
    held.release(reply('',[call('queued-before-interrupt','write_project_file',{relative_path:'src/value.txt',content:'must not land after interruption'})]));
    await until(()=>f.inspect().budget.usage.tool_calls===2);
    const before=f.inspect();
    wait.controller.abort(new Error('Parent request interrupted.'));crew.end(f.id,f.runId);
    assert.equal((await wait.pending).success,false);releaseCleanup();await maintenance;await until(()=>!collab.isSettling(f.id));
    const stoppedTask=()=>storage.db.prepare('SELECT status,budget_usage FROM crew_tasks WHERE id=?').get(f.taskId);
    assert.equal(stoppedTask().status,'blocked');
    assert.equal(storage.db.prepare('SELECT status FROM crew_dispatches WHERE task_id=?').get(f.taskId).status,'interrupted');
    await recovery.pruneRecovery({storageCapMB:512});
    f.context=contexts.createContext(f.id,'read_only','revoked');
    assert.throws(()=>crew.begin(f.id,'revoked','@crew Resume interrupted work.','read_only'),error=>error.code==='CREW_READ_ONLY');
    assert.equal(stoppedTask().status,'blocked');assert.deepEqual(JSON.parse(stoppedTask().budget_usage),before.budget.usage);
    f.runId='resumed';f.context=contexts.createContext(f.id,f.mode,f.runId);crew.begin(f.id,f.runId,'@crew Resume interrupted work.',f.mode);
    f.steps.push(reply('',[call('read-after-resume','read_project_file',{relative_path:'src/value.txt'})]),reply(JSON.stringify(handoff)));
    assert.equal((await f.tool('resume',{task_id:f.taskId})).success,true);
    const resumed=await waiting(f),ready=await resumed.pending;assert.ok(ready.actions.some(action=>action.kind==='integrate'));
    const after=f.inspect();assert.equal(after.child_session_id,before.child_session_id);assert.equal(copies.record(f.taskId).root_path,copy);
    assert.deepEqual(after.write_scope,before.write_scope);assert.deepEqual(after.budget.limits,before.budget.limits);
    assert.ok(after.budget.usage.tool_calls>before.budget.usage.tool_calls);assert.ok(after.budget.usage.input_tokens>before.budget.usage.input_tokens);
    assert.equal(fs.readFileSync(path.join(copy,'src/value.txt'),'utf8'),'updated');assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'original');
    assert.equal((await f.tool('integrate',{task_id:f.taskId})).success,true);
    const done=await waiting(f);await done.pending;await until(()=>f.inspect().status==='completed');
    assert.equal(f.inspect().quality.review.verdict,'approved');
  }finally{releaseCleanup?.();await maintenance;await stop(f);}
});

test('native event-mode wait also allows cleanup and aborts without leaving a recovery reader',{timeout:10000},async()=>{
  const f=fixture();await setup(f);const held=f.hold();
  try{
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);await until(()=>held.started());
    const wait=await waiting(f,'event');let cleaned=false;
    const maintenance=recovery.pruneRecovery({storageCapMB:512}).then(()=>{cleaned=true;});
    try{await until(()=>cleaned);assert.equal(wait.settled(),false);}finally{wait.controller.abort(new Error('End diagnostic wait.'));await wait.pending;await maintenance;}
    await recovery.pruneRecovery({storageCapMB:512});
  }finally{await stop(f);}
});

test('native subagent delegation does not hold recovery access while awaiting a child',{timeout:10000},async()=>{
  const f=fixture();let start,done=false;
  f.steps.push(res=>{start=()=>send(res,reply('',[call('delegated-write','write_project_file',{relative_path:'src/value.txt',content:'delegated'})]));});f.releases.push(()=>start?.());
  f.steps.push(reply('Changed src/value.txt and finished.'));
  const controller=new AbortController();f.controllers.push(controller);
  const child=executeAgentTool({name:'spawn_sub_agent',arguments:{task:'Set src/value.txt to delegated.',profile:'workspace_worker',investigate:true},sessionId:f.id,rootPath:f.root,permissionMode:f.mode,executionContext:f.context,engine:f.engine,signal:controller.signal}).then(result=>{done=true;return result;});
  let maintenance;
  try{
    await until(()=>Boolean(start));let cleaned=false;
    maintenance=recovery.pruneRecovery({storageCapMB:512}).then(()=>{cleaned=true;});await until(()=>cleaned);assert.equal(done,false);
    start();await child;assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'delegated');
  }finally{controller.abort(new Error('Delegation fixture stopped.'));start?.();await child;await maintenance;await stop(f);}
});

function registerEngine(f){
  require('../src/main/subagents/modelSelection').setEngineConfigProvider(id=>id===f.id?{port:f.engine.port,modelPath:f.id,runtimeIdentity:f.engine.runtimeIdentity,activeModelConfig:{contextLength:65536,parallel:1}}:null);
  require('../src/main/localEngineFetch').setLocalRequestOwner(url=>Number(new URL(url).port)===f.engine.port?{generation:f.engine.runtimeIdentity,beginRequest:()=>()=>{},record:(event,detail)=>f.engineEvents.push({event,...detail})}:null);
}
function clearEngine(){require('../src/main/subagents/modelSelection').setEngineConfigProvider(null);require('../src/main/localEngineFetch').setLocalRequestOwner(()=>null);}
test('native resume rehydrates the saved child after a real HTTP engine stop/start and refreshes its generation',{timeout:15000},async()=>{
  const f=fixture('@crew Pause after a private write, then resume after an engine restart.');f.engine.runtimeIdentity='engine-before-restart';f.engineEvents=[];registerEngine(f);await setup(f);
  f.steps.push(reply('',[call('restart-write','write_project_file',{relative_path:'src/value.txt',content:'updated'})]));const held=f.hold();
  try{
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);await until(()=>held.started());
    const wait=await waiting(f),before=f.inspect(),copy=copies.record(f.taskId).root_path;
    wait.controller.abort(new Error('App interrupted before engine restart.'));crew.end(f.id,f.runId);await wait.pending;await until(()=>!collab.isSettling(f.id));
    const sm=require('../src/main/subagents/sessionManager'),oldChild=sm.getSession(before.child_session_id);
    assert.equal(JSON.parse(storage.db.prepare('SELECT continuation_json FROM subagent_runs WHERE child_session_id=?').get(oldChild.id).continuation_json).options.engine.runtimeIdentity,'engine-before-restart');
    sm.deleteSession(oldChild.id);require('../src/main/subagents/executionStore').deleteExecutionsForSession(oldChild.id);
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));port=server.address().port;
    f.engine={...f.engine,port,runtimeIdentity:'engine-after-restart'};
    await assert.rejects(require('../src/main/localEngineFetch').localEngineFetch(`http://127.0.0.1:${port}/v1/chat/completions`,{method:'POST',body:JSON.stringify({model:f.id,messages:[],max_tokens:256}),engineRuntimeIdentity:'engine-before-restart'}),error=>error.code==='LOCAL_ENGINE_UNAVAILABLE');
    const refused=f.engineEvents.length;
    f.runId='after-engine-restart';f.context=contexts.createContext(f.id,f.mode,f.runId);crew.begin(f.id,f.runId,'@crew Resume saved work after the engine restart.',f.mode);
    require('../src/main/subagents/modelSelection').setEngineConfigProvider(()=>({modelPath:'a-different-model',port,runtimeIdentity:'other-model'}));
    const requestsBefore=f.requests.length;
    assert.equal((await f.tool('resume',{task_id:f.taskId})).success,true);const unavailable=await waiting(f);await unavailable.pending;await until(()=>f.inspect().status==='blocked'&&!collab.memberBusy(f.id,'builder'));
    assert.match(f.inspect().quality.blocker,/same model|saved worker model/);assert.equal(f.requests.length,requestsBefore,'do not send a saved child to a different model');
    assert.equal(copies.record(f.taskId).root_path,copy);assert.equal(f.inspect().child_session_id,before.child_session_id);
    registerEngine(f);
    f.steps.push(reply('',[call('restart-read','read_project_file',{relative_path:'src/value.txt'})]),reply(JSON.stringify(handoff)));
    assert.equal((await f.tool('resume',{task_id:f.taskId})).success,true);
    const ready=await waiting(f);assert.ok((await ready.pending).actions.some(action=>action.kind==='integrate'));
    const restored=sm.getSession(oldChild.id);assert.notEqual(restored,oldChild);assert.equal(restored.model,oldChild.model);
    assert.equal(restored.continuationOptions.engine.runtimeIdentity,'engine-after-restart');assert.equal(restored.continuationOptions.engine.port,port);
    assert.equal(f.engineEvents.length,refused,'resumed work must not reuse a stale engine generation');
    assert.equal(f.inspect().child_session_id,before.child_session_id);assert.equal(copies.record(f.taskId).root_path,copy);
    assert.deepEqual(f.inspect().budget.limits,before.budget.limits);assert.ok(f.inspect().budget.usage.tool_calls>before.budget.usage.tool_calls);
    assert.equal(fs.readFileSync(path.join(copy,'src/value.txt'),'utf8'),'updated');
    assert.equal((await f.tool('integrate',{task_id:f.taskId})).success,true);const done=await waiting(f);await done.pending;await until(()=>f.inspect().status==='completed');
    const plan=(await f.plan({action:'get'})).plan;assert.equal(plan.coverage.verified,1);assert.ok(plan.requirements[0].checks.every(check=>check.passed));
  }finally{clearEngine();await stop(f);}
});

test('native engine failure preserves the real error and resumes explicitly without a model reporting retry',{timeout:15000},async()=>{
  const f=fixture();f.engine.runtimeIdentity='running-engine';f.engineEvents=[];registerEngine(f);await setup(f);
  f.steps.push(res=>{send(res,reply('',[call('before-engine-fault','write_project_file',{relative_path:'src/value.txt',content:'updated'})]));f.engine={...f.engine,runtimeIdentity:'restarted-engine'};});
  try{
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);
    const failed=await waiting(f);await failed.pending;await until(()=>f.inspect().status==='blocked'&&!collab.memberBusy(f.id,'builder'));
    const before=f.inspect();assert.match(before.quality.blocker,/LOCAL_ENGINE_UNAVAILABLE/);assert.match(before.quality.blocker,/local engine is unavailable or changed/);
    const saved=storage.db.prepare('SELECT stop_reason,accounting_json,output_text FROM subagent_runs WHERE child_session_id=?').get(before.child_session_id);
    assert.equal(saved.stop_reason,'engine_unavailable');assert.match(JSON.parse(saved.accounting_json).diagnostic,/LOCAL_ENGINE_UNAVAILABLE/);assert.match(saved.output_text,/LOCAL_ENGINE_UNAVAILABLE/);
    assert.equal(f.requests.length,1,'no extra model request should be made to explain a transport failure');assert.equal(before.recovery_call.arguments.operation,'resume');
    f.steps.push(reply('',[call('after-engine-fault','read_project_file',{relative_path:'src/value.txt'})]),reply(JSON.stringify(handoff)));
    assert.equal((await f.tool('resume',{task_id:f.taskId})).success,true);const ready=await waiting(f);assert.ok((await ready.pending).actions.some(action=>action.kind==='integrate'));
    assert.equal(f.inspect().child_session_id,before.child_session_id);assert.ok(f.inspect().budget.usage.tool_calls>before.budget.usage.tool_calls);
    assert.equal((await f.tool('integrate',{task_id:f.taskId})).success,true);const done=await waiting(f);await done.pending;await until(()=>f.inspect().status==='completed');
  }finally{clearEngine();await stop(f);}
});

test('native proposal approval cannot omit or drop prerequisites and queued work waits for both verified parents',{timeout:15000},async()=>{
  const f=fixture('@crew Have a worker propose a dependent assignment before prerequisites complete.');await setup(f);
  try{
    for(const name of ['parent-reader','dependent-reader'])assert.equal((await f.tool('add_member',{name,profile:'research'})).success,true);
    const parent=await f.tool('add_task',{description:'Inspect prerequisite B.',plan_step_id:f.step,auto_complete:true,acceptance_checks:[{kind:'file_exists',path:'src/value.txt'}]});assert.equal(parent.success,true);
    const parents=[f.taskId,parent.created_task_id];
    f.steps.push(reply('',[call('dep-write','write_project_file',{relative_path:'src/value.txt',content:'updated'})]),reply('',[call('dep-proposal','manage_crew',{operation:'propose_task',description:'Inspect the delivered values after both parents.',dependencies:parents,plan_step_id:f.step})]),reply(JSON.stringify(handoff)));
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);await until(()=>f.inspect().ready_to_integrate);
    const proposal=storage.db.prepare("SELECT p.id FROM crew_task_proposals p JOIN crews c ON c.id=p.crew_id WHERE c.session_id=? AND p.author='builder'").get(f.id);
    const empty=await f.tool('propose_task',{description:'An independent optional follow-up.'});assert.equal(empty.success,true);
    assert.equal((await f.tool('approve_proposal',{proposal_id:empty.proposal_id,plan_step_id:f.step})).code,'CREW_DEPENDENCIES_REQUIRED');
    assert.equal((await f.tool('reject_proposal',{proposal_id:empty.proposal_id,evidence:'Not needed.'})).success,true);
    assert.equal((await f.tool('approve_proposal',{proposal_id:proposal.id,plan_step_id:f.step,dependencies:[f.taskId]})).code,'CREW_INVALID_DEPENDENCIES');
    const approved=await f.tool('approve_proposal',{proposal_id:proposal.id,plan_step_id:f.step,auto_complete:true,acceptance_checks:[{kind:'file_exists',path:'src/value.txt'}]});assert.equal(approved.success,true);
    const dependent=()=>crew.inspect(f.id,{task_id:approved.created_task_id}).tasks[0];assert.deepEqual(dependent().dependencies,parents);
    assert.equal((await f.tool('dispatch',{task_id:approved.created_task_id,name:'dependent-reader'})).success,true);
    assert.equal((await f.tool('claim',{task_id:approved.created_task_id,name:'dependent-reader'})).code,'CREW_DEPENDENCY_PENDING');
    assert.equal((await f.tool('integrate',{task_id:approved.created_task_id})).code,'CREW_DEPENDENCY_PENDING');
    assert.equal(dependent().child_session_id,null);
    assert.equal((await f.tool('integrate',{task_id:f.taskId})).success,true);await until(()=>f.inspect().status==='completed');
    assert.equal(dependent().status,'pending');assert.equal(dependent().child_session_id,null,'one verified parent is insufficient');
    f.steps.push(reply('Prerequisite B inspected.'),reply('Both prerequisites inspected.'));
    assert.equal((await f.tool('dispatch',{task_id:parent.created_task_id,name:'parent-reader'})).success,true);
    const done=await waiting(f);await done.pending;await until(()=>dependent().status==='completed');
    assert.equal(crew.inspect(f.id,{task_id:parent.created_task_id}).tasks[0].status,'completed');
    assert.equal((await f.plan({action:'get'})).plan.coverage.verified,1,'real proposal and dependency wait are both evidenced');
  }finally{await stop(f);}
});

test('native plan completion cannot substitute copied files for failed review or drop aggregate assignment requirements',{timeout:15000},async()=>{
  const f=fixture();await setup(f,{repair_limit:0});
  const plan=args=>executeAgentTool({name:'update_plan',arguments:args,sessionId:f.id,permissionMode:f.mode,executionContext:f.context,engine:f.engine});
  f.verdict={verdict:'changes_requested',findings:['The scoped value must be updated.'],evidence:'Read the merged file and found the wrong value.'};
  f.steps.push(reply('',[call('unreviewed-write','write_project_file',{relative_path:'src/value.txt',content:'wrong'})]),reply(JSON.stringify(handoff)));
  try{
    const added=await plan({action:'update',steps:[{description:'Integrate and independently review all delivered edits.'}]});assert.equal(added.success,true);const aggregate=added.changed_steps[0].id;
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);await until(()=>f.inspect().ready_to_integrate);
    assert.equal((await f.tool('integrate',{task_id:f.taskId})).success,true);const review=await waiting(f);await review.pending;await until(()=>f.inspect().status==='blocked'&&!quality.busy(f.id));
    const copied=await executeAgentTool({name:'write_project_file',arguments:{relative_path:'src/value.txt',content:'updated'},sessionId:f.id,permissionMode:f.mode,executionContext:f.context,engine:f.engine});assert.equal(copied.success,true);
    assert.equal((await plan({action:'update',steps:[{id:aggregate,status:'completed',note:'The files exist now.'}]})).code,'CREW_PLAN_SCOPE_REQUIRED');
    assert.equal((await plan({action:'update',steps:[{id:aggregate,crew_task_ids:['foreign-task']}]})).code,'INVALID_CREW_TASKS');
    assert.equal((await plan({action:'update',steps:[{id:aggregate,crew_task_ids:[f.taskId]}]})).success,true);
    const independent=await plan({action:'update',steps:[{description:'Record an independent completed check.',status:'completed',crew_task_ids:[]}]});assert.equal(independent.success,true);
    assert.equal((await plan({action:'update',steps:[{id:independent.changed_steps[0].id,note:'Independent evidence remains recorded.'}]})).success,true,'an explicitly independent step must remain independent across updates');
    assert.equal((await plan({action:'update',steps:[{id:aggregate,status:'completed'}]})).code,'CREW_WORK_UNFINISHED');
    assert.equal((await plan({action:'update',steps:[{id:aggregate,crew_task_ids:[],status:'completed'}]})).code,'CREW_WORK_UNFINISHED');
    assert.equal((await plan({action:'get'})).plan.steps.find(step=>step.id===aggregate).status,'pending');assert.equal(f.inspect().status,'blocked');
    f.verdict=null;assert.equal((await f.tool('verify',{task_id:f.taskId})).success,true);const verified=await waiting(f);await verified.pending;await until(()=>f.inspect().status==='completed');
    const completed=await plan({action:'update',steps:[{id:aggregate,status:'completed'}]});assert.equal(completed.success,true);assert.deepEqual(completed.changed_steps[0].crew_task_ids,[f.taskId]);
    fs.writeFileSync(path.join(f.root,'src/value.txt'),'changed after approval');
    assert.equal((await plan({action:'update',steps:[{id:aggregate,status:'completed'}]})).code,'CREW_EVIDENCE_STALE','post-review edits must invalidate completion evidence');
  }finally{await stop(f);}
});

test('native first-request engine failure with no findings can resume the same child and baseline copy',{timeout:15000},async()=>{
  const f=fixture();f.engine.runtimeIdentity='stale-first-request';f.engineEvents=[];registerEngine(f);await setup(f);
  require('../src/main/localEngineFetch').setLocalRequestOwner(()=>({generation:'loaded-current-instance',beginRequest:()=>()=>{},record:()=>{}}));
  try{
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);const failed=await waiting(f);await failed.pending;
    await until(()=>f.inspect().status==='blocked'&&!collab.memberBusy(f.id,'builder'));
    const before=f.inspect(),copy=copies.record(f.taskId).root_path;
    assert.equal(f.requests.length,0);assert.equal(storage.db.prepare('SELECT status,stop_reason FROM subagent_runs WHERE child_session_id=?').get(before.child_session_id).stop_reason,'engine_unavailable');
    assert.match(before.quality.blocker,/LOCAL_ENGINE_UNAVAILABLE/);assert.equal(fs.readFileSync(path.join(copy,'src/value.txt'),'utf8'),'original');
    f.engine={...f.engine,runtimeIdentity:'loaded-current-instance'};registerEngine(f);
    f.steps.push(reply('',[call('first-request-recovery-write','write_project_file',{relative_path:'src/value.txt',content:'updated'})]),reply(JSON.stringify(handoff)));
    assert.equal((await f.tool('resume',{task_id:f.taskId})).success,true);const ready=await waiting(f);assert.ok((await ready.pending).actions.some(action=>action.kind==='integrate'));
    assert.equal(f.inspect().child_session_id,before.child_session_id);assert.equal(copies.record(f.taskId).root_path,copy);assert.ok(f.inspect().budget.usage.turns>before.budget.usage.turns);
    assert.equal((await f.tool('integrate',{task_id:f.taskId})).success,true);const done=await waiting(f);await done.pending;await until(()=>f.inspect().status==='completed');
  }finally{clearEngine();await stop(f);}
});

test('native missing check input outside worker scope blocks configuration without consuming a repair',{timeout:15000},async()=>{
  const f=fixture();await setup(f,{acceptance_checks:[{kind:'command',command:'node --check src/missing.cjs'}]});
  f.steps.push(reply('',[call('config-write','write_project_file',{relative_path:'src/value.txt',content:'updated'})]),reply(JSON.stringify(handoff)));
  try{
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);const failed=await waiting(f);await failed.pending;
    await until(()=>f.inspect().status==='blocked'&&!quality.busy(f.id));assert.equal(f.inspect().quality.repair_attempt,0);assert.match(f.inspect().quality.blocker,/configuration error/);
    assert.equal(f.requests.length,2);const child=f.inspect().child_session_id,copy=copies.record(f.taskId).root_path;
    assert.equal((await f.tool('verify',{task_id:f.taskId,acceptance_checks:[{kind:'command',command:'test -s src/value.txt'}]})).success,true);
    const ready=await waiting(f);assert.ok((await ready.pending).actions.some(action=>action.kind==='integrate'));assert.equal(f.inspect().child_session_id,child);assert.equal(copies.record(f.taskId).root_path,copy);assert.equal(f.inspect().quality.repair_attempt,0);
    assert.equal((await f.tool('integrate',{task_id:f.taskId})).success,true);const done=await waiting(f);await done.pending;await until(()=>f.inspect().status==='completed');
  }finally{await stop(f);}
});


test('native creation and dispatch replay reuse one assignment, preserve budgets, and expose compact pending IDs',{timeout:15000},async()=>{
  const f=fixture();await setup(f);const original=storage.db.prepare('SELECT * FROM crew_tasks WHERE id=?').get(f.taskId);
  try{
    const replay=await f.tool('add_task',{assignment_key:'first',description:'Set src/value.txt to updated.',plan_step_id:f.step,write_scope:['src/value.txt'],auto_complete:true,budget:{maxToolCalls:20},acceptance_checks:[{kind:'file_exists',path:'src/value.txt'}]});
    assert.equal(replay.success,true);assert.equal(replay.created_task_id,f.taskId);assert.equal(replay.reused_task_id,f.taskId);
    assert.equal(replay.tasks,undefined);assert.equal(replay.next_tasks[0].id,f.taskId);
    const conflict=await f.tool('add_task',{description:'Set src/value.txt to updated.',plan_step_id:f.step,write_scope:['src/value.txt'],auto_complete:true,budget:{maxToolCalls:21},acceptance_checks:[{kind:'file_exists',path:'src/value.txt'}]});
    assert.equal(conflict.code,'CREW_ASSIGNMENT_CONFLICT');assert.equal(conflict.existing_task_id,f.taskId);
    f.steps.push(reply('',[call('one-write','write_project_file',{relative_path:'src/value.txt',content:'updated'})]),reply(JSON.stringify(handoff)));
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,true);
    const again=await f.tool('dispatch',{task_id:f.taskId,name:'builder'});assert.equal(again.already_dispatched,true);
    const ready=await waiting(f);await ready.pending;
    assert.equal((await f.tool('integrate',{task_id:f.taskId})).success,true);const done=await waiting(f);await done.pending;await until(()=>f.inspect().status==='completed');
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).already_completed,true);
    const repeated=await f.tool('add_task',{description:'Set src/value.txt to updated.',plan_step_id:f.step,write_scope:['src/value.txt'],auto_complete:true,budget:{maxToolCalls:20},acceptance_checks:[{kind:'file_exists',path:'src/value.txt'}]});
    assert.equal(repeated.created_task_id,f.taskId);assert.equal(repeated.task.status,'completed');
    const rows=storage.db.prepare('SELECT t.* FROM crew_tasks t JOIN crews c ON c.id=t.crew_id WHERE c.session_id=?').all(f.id);assert.equal(rows.length,1);assert.equal(rows[0].budget,original.budget);assert.equal(f.requests.length,4,'one worker and one reviewer turn pair; replay starts neither');
    const pending=await f.tool('inspect',{task_status:'pending'});assert.equal(pending.total_tasks,0);assert.deepEqual(pending.tasks,[]);
  }finally{await stop(f);}
});

test('native atomic batch runs 13 distinct assignments on one retained member while the lead waits once',{timeout:20000},async()=>{
  const f=fixture('@crew Run 13 sequential read-only research assignments on the same member.');
  try{
    assert.equal((await f.tool('add_member',{name:'scout',profile:'research'})).success,true);
    const assignments=Array.from({length:13},(_,i)=>({assignment_key:'check-'+i,name:'scout',description:`Inspect src/value.txt for distinct condition ${i}.`,plan_step_id:f.step,auto_complete:true,acceptance_checks:[{kind:'file_exists',path:'src/value.txt'}]}));
    for(let i=0;i<13;i++)f.steps.push(reply(`Condition ${i} inspected.`));
    const created=await f.tool('add_tasks',{assignments,dispatch:true});assert.equal(created.success,true,created.error);assert.equal(created.assignments.length,13);assert.equal(created.tasks,undefined);
    const wait=await waiting(f);const outcome=await wait.pending;assert.equal(outcome.reason??outcome.wait_state.reason,'idle');assert.deepEqual(outcome.actions,[]);
    const rows=storage.db.prepare('SELECT t.* FROM crew_tasks t JOIN crews c ON c.id=t.crew_id WHERE c.session_id=?').all(f.id);
    assert.equal(rows.length,13);assert.ok(rows.every(task=>task.status==='completed'));assert.equal(new Set(rows.map(task=>task.child_session_id)).size,1);assert.equal(f.requests.length,13);
    assert.ok(rows.every(task=>JSON.stringify(JSON.parse(task.budget))==='{}'),'no token budgets imposed');
    const before=rows.map(task=>task.budget_usage),requests=f.requests.length;
    const replay=await f.tool('add_tasks',{assignments,dispatch:true});assert.equal(replay.success,true);assert.ok(replay.assignments.every(item=>item.reused));assert.deepEqual(replay.assignments.map(item=>item.task_id),created.assignments.map(item=>item.task_id));
    await tick();assert.equal(f.requests.length,requests);assert.deepEqual(storage.db.prepare('SELECT t.budget_usage FROM crew_tasks t JOIN crews c ON c.id=t.crew_id WHERE c.session_id=?').all(f.id).map(task=>task.budget_usage),before);
    const finish=await f.plan({action:'update',steps:[{id:f.step,status:'completed'}]});assert.equal(finish.success,true,finish.error);assert.equal(finish.coverage.complete,true);assert.equal(finish.coverage.verified,1);
  }finally{await stop(f);}
});

test('native batch rejects an invalid tail atomically and duplicate detection preserves distinct paths and criteria',async()=>{
  const f=fixture();await f.tool('add_member',{name:'scout',profile:'research'});
  const item={assignment_key:'good',name:'scout',description:'Inspect src/value.txt for the expected value.',plan_step_id:f.step};
  try{
    const invalid=await f.tool('add_tasks',{dispatch:true,assignments:[item,{...item,assignment_key:'bad',plan_step_id:9999999}]});assert.equal(invalid.success,false);
    assert.equal(crew.inspect(f.id).total_tasks,0);await tick();assert.equal(f.requests.length,0);
    const first=await f.tool('add_task',item);assert.equal(first.success,true);
    const near=await f.tool('add_task',{...item,assignment_key:'near',description:'Please inspect src/value.txt for the expected value.'});assert.equal(near.code,'CREW_DUPLICATE_ASSIGNMENT');assert.equal(near.existing_task_id,first.created_task_id);
    for(const [key,description] of [['case-path','Inspect src/Value.txt for the expected value.'],['other-path','Inspect other/value.txt for the expected value.'],['numeric','Inspect src/value.txt for the expected value 2.'],['negative','Inspect src/value.txt without the expected value.']])assert.equal((await f.tool('add_task',{...item,assignment_key:key,description})).success,true,description);
    const conflict=await f.tool('add_task',{...item,description:'Read a different file.'});assert.equal(conflict.code,'CREW_ASSIGNMENT_CONFLICT');
    assert.equal((await f.tool('dispatch',{task_id:'invented',name:'scout'})).code,'CREW_TASK_NOT_FOUND');
  }finally{await stop(f);}
});

test('native original requirement coverage rejects omission, skipped completion, fabricated passes and removed mappings',async()=>{
  const f=fixture('@crew Inspect the value.\n\nPause after a private write, then resume after an engine restart.\n\nSend a message/reply exchange.');
  try{
    await setup(f);
    let plan=(await f.plan({action:'get'})).plan;assert.equal(plan.requirements.length,3);assert.equal(plan.coverage.complete,false);
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).code,'PLAN_REQUIREMENTS_UNMAPPED');assert.equal(f.requests.length,0);
    const mappings=plan.requirements.map(item=>({id:item.id,step_ids:[f.step]}));assert.equal((await f.plan({action:'update',requirements:mappings})).success,true);
    assert.equal((await f.plan({action:'update',requirements:[{id:'r2',status:'passed'}]})).success,false);
    assert.equal((await f.plan({action:'update',requirements:[{id:'r2',text:'Pretend resume passed.'}]})).success,false);
    assert.equal((await f.plan({action:'update',requirements:[{id:'r2',status:'skipped',note:'Not tested.'}]})).success,true);
    const skip=await f.plan({action:'update',steps:[{id:f.step,status:'completed'}]});assert.equal(skip.success,false);
    plan=(await f.plan({action:'get'})).plan;assert.equal(plan.requirements[1].status,'skipped');assert.equal(plan.coverage.complete,false);assert.notEqual(plan.steps[0].status,'completed');
    assert.equal((await f.plan({action:'update',requirements:[{id:'r2',status:'pending'}],remove_step_ids:[f.step],steps:[{description:'Reduced work'}]})).success,true);
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).success,false,'removing mapped steps cannot evade coverage');
    assert.equal(require('../src/main/workspacePlan').planState(f.id).fully_completed,false);
    const saved=require('../src/main/planRequirements').load(f.id);assert.match(saved.source,/engine restart/);assert.match(saved.items[2].text,/message\/reply/);
  }finally{await stop(f);}
});

test('native fresh-folder requirement refuses a reused target without deleting existing files',async()=>{
  const f=fixture();crew.end(f.id,f.runId);await until(()=>!collab.isSettling(f.id));
  crew.begin(f.id,f.runId='fresh-check','@crew Work in a new src/ folder.',f.mode);f.context=contexts.createContext(f.id,f.mode,f.runId);
  // A new authorized plan records the path observation from request start.
  const old=require('../src/main/workspacePlan').getPlan(f.id);
  const transitioned=await f.plan({action:'update',transition:'supersede',expected_revision:old.revision,objective:'Test fresh directory',steps:[{description:'Create the fresh directory'}]});assert.equal(transitioned.success,true);f.step=transitioned.changed_steps[0].id;
  try{await setup(f);assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).code,'PLAN_WORKSPACE_NOT_FRESH');assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'original');assert.equal(f.requests.length,0);}finally{await stop(f);}
});

test('native message coverage requires an actual delivered round trip, not one-way mail',{timeout:15000},async()=>{
  const f=fixture('@crew Send a message/reply exchange.');
  try{
    await f.tool('add_member',{name:'scout',profile:'research'});
    const added=await f.tool('add_task',{description:'Read src/value.txt and send one question to the lead.',plan_step_id:f.step,auto_complete:true,acceptance_checks:[{kind:'file_exists',path:'src/value.txt'}]});f.taskId=added.created_task_id;
    f.steps.push(reply('',[call('ask-lead','manage_crew',{operation:'message',recipient:'lead',message:'Read the value; should I retain it?'})]),reply('Value inspected.'));
    assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'scout'})).success,true);const ask=await waiting(f);await ask.pending;
    await until(()=>f.inspect().status==='completed');
    assert.equal((await f.plan({action:'get'})).plan.coverage.verified,0,'one-way mail is not an exchange');
    const message=storage.db.prepare("SELECT m.id FROM crew_messages m JOIN crews c ON c.id=m.crew_id WHERE c.session_id=? AND m.recipient='lead'").get(f.id);
    assert.equal((await f.tool('message',{recipient:'scout',message:'Retain it.',reply_to:999999})).success,false);
    const held=f.hold();assert.equal((await f.tool('message',{recipient:'scout',message:'Retain it.',reply_to:message.id})).success,true);await until(()=>held.started());
    assert.equal((await f.plan({action:'get'})).plan.coverage.verified,0,'queued/inflight delivery is not proof');
    held.release(reply('Reply received; original value retained.'));await until(()=>!collab.memberBusy(f.id,'scout'));
    assert.equal((await f.plan({action:'get'})).plan.coverage.verified,1);assert.equal((await f.plan({action:'update',steps:[{id:f.step,status:'completed'}]})).success,true);
  }finally{await stop(f);}
});

test('native skipped acceptance tests block completion through both test and command check kinds',{timeout:15000},async()=>{
  for(const kind of ['test','command']){
    const f=fixture();fs.writeFileSync(path.join(f.root,'skip.test.cjs'),"require('node:test').skip('not exercised',()=>{});");
    try{
      await f.tool('add_member',{name:'scout',profile:'research'});
      const created=await f.tool('add_task',{description:'Inspect the value and run the required suite.',plan_step_id:f.step,auto_complete:true,repair_limit:0,acceptance_checks:[{kind,command:'node --test skip.test.cjs'}]});f.taskId=created.created_task_id;
      f.steps.push(reply('Inspection finished.'));assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'scout'})).success,true);
      const wait=await waiting(f);await wait.pending;await until(()=>f.inspect().status==='blocked');
      assert.notEqual(f.inspect().quality.state,'passed');assert.equal(f.inspect().quality.checks.at(-1).status,'blocked');
      assert.equal((await f.tool('complete',{task_id:f.taskId,evidence:'Exit zero.'})).success,false);assert.equal((await f.plan({action:'update',steps:[{id:f.step,status:'completed'}]})).success,false);
    }finally{await stop(f);}
  }
});

test('native plan reads do not display a stale completion claim as complete and a new request cannot reuse the old checklist',async()=>{
  const f=fixture('@crew Resume the saved work.');
  try{
    storage.db.prepare("UPDATE workspace_plan_steps SET status='completed' WHERE session_id=?").run(f.id);
    const state=(await f.plan({action:'get'})).plan;assert.equal(state.steps[0].status,'blocked');assert.equal(state.steps[0].completion_blocker,'unverified_requirement');assert.equal(state.coverage.complete,false);
    const plans=require('../src/main/workspacePlan');assert.equal(plans.planState(f.id).fully_completed,false);
    crew.end(f.id,f.runId);await until(()=>!collab.isSettling(f.id));f.runId='another-test';f.context=contexts.createContext(f.id,f.mode,f.runId);crew.begin(f.id,f.runId,'@crew Perform a different full flow test.',f.mode);
    await setup(f);assert.equal((await f.tool('dispatch',{task_id:f.taskId,name:'builder'})).code,'PLAN_REQUIREMENTS_REQUEST_CHANGED');assert.equal(f.requests.length,0);
  }finally{await stop(f);}
});

test('Crew shows mapping instructions before dispatch and preserves evidence on a later ordinary turn',async()=>{
  const f=fixture('@crew PHASE 1 — Read\n\nInspect the file. This is a baseline.\n\nPHASE 2 — Recovery\n\nResume the saved work.');
  try{
    const plan=(await f.plan({action:'get'})).plan;
    assert.equal(plan.requirements.length,2);
    assert.match(plan.requirements[0].text,/This is a baseline/);
    assert.match(plan.coverage.next_action,/r1, r2.*step_ids/);
    const complete=()=>f.plan({action:'update',steps:[{id:f.step,status:'completed'}]});
    const failed=await complete();
    assert.equal(failed.code,'PLAN_REQUIREMENTS_UNVERIFIED');
    assert.match(failed.next_action,/step_ids/);
    const update={action:'update',requirements:plan.requirements.map(({id})=>({id,step_ids:[f.step]}))};
    const {invalidShape}=require('../src/lib/toolValidation.cjs');
    assert.equal(invalidShape('update_plan',update),null);
    assert.equal(invalidShape('update_plan',{action:'update',requirements:[]}), 'EMPTY_UPDATE');
    const mapped=await f.plan(update);
    assert.match(mapped.next_action,/r2 resume/);
    crew.end(f.id,f.runId);
    await until(()=>!collab.isSettling(f.id));
    const api=require('../src/main/workspacePlan');
    assert.equal(api.updatePlan(f.id,{action:'update',steps:[{id:f.step,status:'completed'}]}).code,'PLAN_REQUIREMENTS_UNVERIFIED');
    const requirements=require('../src/main/planRequirements');
    const legacy=requirements.load(f.id);
    delete legacy.scope;
    requirements.save(f.id,legacy);
    assert.equal(api.getPlan(f.id).requirements[1].status,'not_exercised');
    assert.equal(api.planState(f.id).fully_completed,false);
  }finally{await stop(f);}
});

test('Crew conversation continuation is distinct from assignment recovery',async()=>{
  const f=fixture('@crew If compaction occurs, resume the plan from the last dataset.');
  try{
    const plan=(await f.plan({action:'get'})).plan;
    assert.deepEqual(plan.requirements[0].checks,[]);
    assert.deepEqual(plan.requirements[0].step_ids,[f.step]);
    const requirements=require('../src/main/planRequirements');
    const checks=text=>requirements.capture(f.id,text,{crew:true}).items.flatMap(item=>item.checks.map(check=>check.kind));
    assert.deepEqual(checks('Edit my resume.'),[]);
    assert.deepEqual(checks('Resume exporting the CSV.'),[]);
    assert.deepEqual(checks('Resume the interrupted assignment after compaction.'),['resume']);
    assert.deepEqual(checks('Resume after an engine restart.'),['resume','engine_restart']);
  }finally{await stop(f);}
});

test('Crew continuation cannot bypass verification via an ordinary plan',async()=>{
  const f=fixture('@crew Continue the task with an independent reviewer.');
  try{
    const requirements=require('../src/main/planRequirements');
    requirements.save(f.id,requirements.capture(f.id,'Ordinary workspace task.'));
    await setup(f);
    const refused=await f.tool('dispatch',{task_id:f.taskId,name:'builder'});
    assert.equal(refused.code,'PLAN_REQUIREMENTS_REQUEST_CHANGED');
    assert.equal(f.requests.length,0);
  }finally{await stop(f);}
});

test('legacy saved plans migrate without losing steps or declaring independent verification scope',async()=>{
  for(const f of fixtures.values())await stop(f);
  const before=storage.db.prepare('SELECT count(*) n FROM workspace_plan_steps').get().n;
  storage.closeDatabase();
  const legacy=new (require('better-sqlite3'))(path.join(directory,'memory_palace.db'));
  try{legacy.exec('ALTER TABLE workspace_plan_steps DROP COLUMN crew_task_ids');}finally{legacy.close();}
  storage.initDatabase(directory);
  assert.equal(storage.db.prepare('SELECT count(*) n FROM workspace_plan_steps').get().n,before);
  assert.equal(storage.db.prepare("SELECT count(*) n FROM workspace_plan_steps WHERE crew_task_ids<>'null'").get().n,0,'legacy scope is unknown, not an explicit independent-work declaration');
  const f=[...fixtures.values()][0];
  const plan=await executeAgentTool({name:'update_plan',arguments:{action:'get'},sessionId:f.id,permissionMode:f.mode,executionContext:f.context,engine:f.engine});
  assert.equal(plan.success,true);assert.ok(plan.plan.steps.length>0);
});
