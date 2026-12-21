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
      if(review)return send(res,++f.reviewCalls%2?reply('',[call('review-read','read_project_file',{relative_path:'src/value.txt'})]):reply(JSON.stringify({verdict:'approved',findings:[],evidence:'Read the merged scoped value and compared it to the requested change.'})));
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
function fixture(){
  const id='tool-entry-'+(++serial),root=path.join(directory,id);fs.mkdirSync(path.join(root,'src'),{recursive:true});fs.writeFileSync(path.join(root,'src/value.txt'),'original');
  const project=require('../src/main/projectManager').createProject({name:id,root_path:root});require('../src/main/sessionManager').getOrCreateSession(id,'fixture',project.id);
  const f={id,root,runId:'run',steps:[],requests:[],reviewCalls:0,controllers:[],releases:[],mode:'workspace_write',engine:{provider:'local',modelId:id,port,contextLength:65536,maxConcurrency:1}};
  fixtures.set(id,f);f.context=contexts.createContext(id,f.mode,'run');crew.begin(id,'run','@crew Update the scoped value.',f.mode);
  const plans=require('../src/main/workspacePlan');plans.updatePlan(id,{action:'create',steps:[{description:'Update and verify the value'}]});f.step=plans.getPlan(id).steps[0].id;
  f.tool=(operation,args={},signal)=>executeAgentTool({name:'manage_crew',arguments:{operation,...args},sessionId:id,rootPath:root,permissionMode:f.mode,executionContext:f.context,engine:f.engine,signal});
  f.inspect=()=>crew.inspect(id,{task_id:f.taskId}).tasks[0];
  f.hold=()=>{let release;f.steps.push(res=>{release=(value=reply(JSON.stringify(handoff)))=>send(res,value);});const resume=value=>release?.(value);f.releases.push(resume);return {started:()=>Boolean(release),release:resume};};
  return f;
}
async function setup(f){
  assert.equal((await f.tool('add_member',{name:'builder',profile:'workspace_worker'})).success,true);
  const added=await f.tool('add_task',{description:'Set src/value.txt to updated.',plan_step_id:f.step,write_scope:['src/value.txt'],auto_complete:true,budget:{maxToolCalls:20},acceptance_checks:[{kind:'file_exists',path:'src/value.txt'}]});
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
  const f=fixture();await setup(f);let start;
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
