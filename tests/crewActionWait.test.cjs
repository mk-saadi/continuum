'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'crew-action-wait-')),load=Module._load;
Module._load=function(name,...args){if(name==='electron')return{app:{isReady:()=>true,getPath:()=>directory},BrowserWindow:{getAllWindows:()=>[]}};return load.call(this,name,...args);};
const storage=require('../src/main/db');storage.initDatabase(directory);
const crew=require('../src/main/crew'),collab=require('../src/main/crewCollaboration'),contexts=require('../src/main/lspExecutionContext'),children=require('../src/main/subagents/sessionManager');
const plans=require('../src/main/workspacePlan');let serial=0;const fixtures=[];
const op=(id,operation,args={})=>crew.execute(id,{operation,...args});
const until=async fn=>{for(let i=0;i<500;i++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('Wait fixture timed out');};
function fixture({autoComplete=false}={}){
  const id='action-wait-'+(++serial),root=path.join(directory,id);fs.mkdirSync(root);fs.writeFileSync(path.join(root,'proof.txt'),'proof');
  const project=require('../src/main/projectManager').createProject({name:id,root_path:root});require('../src/main/sessionManager').getOrCreateSession(id,'fixture',project.id);
  const context=contexts.createContext(id,'workspace_write','run');crew.begin(id,'run','@crew Inspect the evidence.','workspace_write');
  plans.updatePlan(id,{action:'create',steps:[{description:'Inspect evidence'}]});op(id,'add_member',{name:'reader',profile:'research'});
  const taskId=op(id,'add_task',{description:'Inspect proof and return findings.',plan_step_id:plans.getPlan(id).steps[0].id,auto_complete:autoComplete,...(autoComplete?{acceptance_checks:[{kind:'file_exists',path:'proof.txt'}]}:{})}).created_task_id;
  let release;const gate=new Promise(resolve=>{release=resolve;});
  collab.configure(id,{engine:{provider:'local',modelId:'wait-fixture',port:9,contextLength:65536,maxConcurrency:1},rootPath:root,executionContext:context,fetchImpl:async()=>{await gate;return Response.json({choices:[{finish_reason:'stop',message:{content:'Inspected evidence; ready for lead verification.'}}],usage:{prompt_tokens:100,completion_tokens:20}});}});
  const f={id,taskId,release,child:()=>children.listChildren(id)[0]};fixtures.push(f);assert.equal(op(id,'dispatch',{task_id:taskId,name:'reader'}).success,true);return f;
}
test.after(async()=>{for(const f of fixtures){f.release();crew.end(f.id,'run');}await until(()=>fixtures.every(f=>!collab.isSettling(f.id)));storage.closeDatabase();Module._load=load;fs.rmSync(directory,{recursive:true,force:true});});

test('action wait ignores routine board events, wakes for a proposal and coalesces final completion',async()=>{
  const f=fixture();await until(()=>f.child()?.status==='running');let resolved=false;
  const waiting=collab.wait(f.id,new AbortController().signal).then(value=>{resolved=true;return value;});
  for(let n=0;n<4;n++)assert.equal(collab.childTool(f.child(),{operation:'append_board',entry:'Routine finding '+n}).success,true);
  await new Promise(resolve=>setTimeout(resolve,25));assert.equal(resolved,false,'routine events must not wake the main model');
  const proposal=collab.childTool(f.child(),{operation:'propose_task',description:'Follow-up inspection.'});assert.equal(proposal.success,true);
  const result=await waiting;assert.equal(result.wait_state.reason,'action');assert.equal(result.wait_state.blocking,true);assert.equal(result.actions[0].kind,'proposal');
  op(f.id,'reject_proposal',{proposal_id:proposal.proposal_id,evidence:'This fixture needs no follow-up.'});
  let eventResolved=false;const eventWait=collab.wait(f.id,undefined,{until:'event'}).then(result=>{eventResolved=true;return result;});
  collab.childTool(f.child(),{operation:'append_board',entry:'Explicit progress diagnostics.'});await eventWait;assert.equal(eventResolved,true);
  const completion=collab.wait(f.id);f.release();const completed=await completion;
  assert.ok(completed.actions.some(action=>action.kind==='complete'),'lead wakes for actual manual completion');
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Verified findings.'}).success,true);
  const idle=await collab.wait(f.id);assert.equal(idle.wait_state.pending_work,false);assert.equal(idle.wait_state.reason,'idle');
});

test('automatic checks and completion do not wake the lead for transient ready-to-complete states',async()=>{
  const f=fixture({autoComplete:true});await until(()=>f.child()?.status==='running');
  const waiting=collab.wait(f.id);f.release();const result=await waiting;
  assert.equal(result.wait_state.reason,'idle');assert.equal(result.wait_state.pending_work,false);
  assert.equal(crew.inspect(f.id,{task_id:f.taskId}).tasks[0].status,'completed');assert.deepEqual(result.actions,[]);
});

test('a suspended action wait cancels promptly and does not consume subsequent progress events',async()=>{
  const f=fixture();await until(()=>f.child()?.status==='running');const controller=new AbortController(),waiting=collab.wait(f.id,controller.signal);
  controller.abort(new Error('User stopped the wait.'));await assert.rejects(()=>waiting,/User stopped/);
  assert.equal(collab.childTool(f.child(),{operation:'append_board',entry:'Late progress remains available in Crew activity.'}).success,true);f.release();
});

test('a reusable member can finish more than twelve assignments without consuming mail wakeups',async()=>{
  const f=fixture({autoComplete:true});f.release();
  await until(()=>crew.inspect(f.id,{task_id:f.taskId}).tasks[0].status==='completed'&&!collab.isSettling(f.id));
  const childId=f.child().id;
  for(let n=1;n<13;n++){
    const created=op(f.id,'add_task',{description:'Inspect evidence assignment '+n,plan_step_id:plans.getPlan(f.id).steps[0].id,auto_complete:true,acceptance_checks:[{kind:'file_exists',path:'proof.txt'}]});
    assert.equal(created.success,true,created.error);
    assert.equal(op(f.id,'dispatch',{task_id:created.created_task_id,name:'reader'}).success,true);
    await until(()=>{const task=crew.inspect(f.id,{task_id:created.created_task_id}).tasks[0];return ['completed','blocked'].includes(task.status)&&!collab.isSettling(f.id);});
    const task=crew.inspect(f.id,{task_id:created.created_task_id}).tasks[0];
    assert.equal(task.status,'completed',task.evidence);
    assert.equal(task.child_session_id,childId,'reuse the member rather than replacing it');
  }
});

test('delivered lead mail wakes a suspended lead once and is not lost after twenty messages',async()=>{
  const f=fixture();await until(()=>f.child()?.status==='running');
  const waiting=collab.wait(f.id);
  const sent=[];
  for(let n=0;n<21;n++){
    const result=collab.childTool(f.child(),{operation:'message',recipient:'lead',message:'Decision needed '+n});
    assert.equal(result.success,true);sent.push(result.message_id);
  }
  const seen=[];
  for(let n=0;n<3;n++){
    const result=await (n===0?waiting:collab.wait(f.id));
    assert.equal(result.wait_state.reason,'action');
    seen.push(...result.actions.filter(action=>action.kind==='message').map(action=>action.message_id));
  }
  assert.deepEqual(seen,sent);
  const controller=new AbortController();let resolved=false;
  const quiet=collab.wait(f.id,controller.signal).then(()=>{resolved=true;});
  const rejected=assert.rejects(quiet,/No duplicate mail wake/);
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal(resolved,false);
  controller.abort(new Error('No duplicate mail wake'));await rejected;f.release();
});

test('the mail loop safeguard still blocks the thirteenth mail wakeup',async()=>{
  const f=fixture({autoComplete:true});f.release();
  await until(()=>crew.inspect(f.id,{task_id:f.taskId}).tasks[0].status==='completed'&&!collab.isSettling(f.id));
  for(let n=0;n<13;n++){
    const sent=op(f.id,'message',{recipient:'reader',message:'Follow-up '+n});assert.equal(sent.success,true);
    const read=()=>storage.db.prepare('SELECT status,result FROM crew_messages WHERE id=?').get(sent.message_id);
    await until(()=>read().status!=='queued'&&!collab.isSettling(f.id));
    assert.equal(read().status,n<12?'delivered':'blocked',read().result);
    if(n===12)assert.match(read().result,/wake limit/);
  }
  assert.equal(crew.inspect(f.id,{task_id:f.taskId}).tasks[0].status,'completed');
});

test('automatic dispatch wait stays quiet during progress and returns verified settlement',async()=>{
  const f=fixture({autoComplete:true});
  await until(()=>f.child()?.status==='running');
  const pending=collab.afterDispatch(f.id,{operation:'add_tasks',dispatch:true},
    {success:true,assignments:[{task_id:f.taskId}]});
  assert.ok(collab.waitingSessions().includes(f.id));
  collab.childTool(f.child(),{operation:'append_board',entry:'Routine work underway'});
  await new Promise(r=>setTimeout(r,30));
  assert.ok(collab.waitingSessions().includes(f.id));
  f.release();
  const result=await pending;
  assert.equal(result.automatic_wait,true);
  assert.equal(result.wait_state.reason,'idle');
  assert.equal(result.assignments[0].task_id,f.taskId);
  assert.equal(result.tasks[0].status,'completed');
  assert.ok(!collab.waitingSessions().includes(f.id));
});

test('automatic lead suspension never blocks the next unassigned task or swallows a failed call',async()=>{
  const f=fixture();
  await until(()=>f.child()?.status==='running');
  const next=op(f.id,'add_task',{description:'Separate inspection of another source',plan_step_id:plans.getPlan(f.id).steps[0].id});
  assert.ok(next.success);
  const result={success:true,queued_task_id:f.taskId};
  assert.equal(await collab.afterDispatch(f.id,{operation:'dispatch'},result),result);
  const failure={success:false,error:'not dispatched'};
  assert.equal(await collab.afterDispatch(f.id,{operation:'dispatch'},failure),failure);
  assert.ok(!collab.waitingSessions().includes(f.id));
  f.release();
});

test('new steering interrupts a suspended lead, even if queued just before wait registration',async()=>{
  const f=fixture();
  await until(()=>f.child()?.status==='running');
  const pending=collab.afterDispatch(f.id,{operation:'dispatch'},{success:true});
  assert.ok(collab.waitingSessions().includes(f.id));
  require('../src/main/runSteering').submitSteering({sessionId:f.id,runId:'run',content:'Change priority',idempotencyKey:'crew-steering-test'});
  collab.wakeForSteering(f.id,'run');
  assert.equal((await pending).wait_state.reason,'steering');
  assert.equal((await collab.wait(f.id)).wait_state.reason,'steering');
  assert.ok(!collab.waitingSessions().includes(f.id));
  f.release();
});
