'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'crew-quality-tests-')),load=Module._load;
Module._load=function(name,...args){if(name==='electron')return{app:{isReady:()=>true,getPath:()=>directory},Notification:{isSupported:()=>false},ipcMain:{handle(){},removeHandler(){}}};return load.call(this,name,...args);};
const storage=require('../src/main/db');storage.initDatabase(directory);
const crew=require('../src/main/crew'),quality=require('../src/main/crewQuality'),isolation=require('../src/main/crewWorkspace'),collab=require('../src/main/crewCollaboration'),contexts=require('../src/main/lspExecutionContext');
const parents=new Set();let serial=0;
const op=(id,operation,args={})=>crew.execute(id,{operation,...args});
const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const response=(content,calls=[])=>Response.json({choices:[{finish_reason:calls.length?'tool_calls':'stop',message:{content,tool_calls:calls}}],usage:{prompt_tokens:100,completion_tokens:30}});
const transfer={summary:'Implemented the requested value.',files_changed:['src/value.txt'],evidence:['Read back the changed value.'],open_questions:[]};
const approved={verdict:'approved',findings:[],evidence:'Read the merged value file and compared the requested behavior and diff.'};
const until=async predicate=>{for(let n=0;n<500;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Crew quality condition timed out');};
function fixture({checks=[],limit=1,scopeBudget=null,reviewVerdicts=[approved],workerSteps=null,reviewWithoutTools=false,autoComplete=false,budget={},streaming=false,streamUsage=true}={}){
  const id='quality-'+(++serial),root=path.join(directory,id);fs.mkdirSync(path.join(root,'src'),{recursive:true});fs.writeFileSync(path.join(root,'src/value.txt'),'original');
  const project=require('../src/main/projectManager').createProject({name:id,root_path:root});require('../src/main/sessionManager').getOrCreateSession(id,'fixture',project.id);
  const parent=contexts.createContext(id,'full_access','run');crew.begin(id,'run','@crew Implement and verify the value.','full_access',scopeBudget);parents.add(id);
  const plans=require('../src/main/workspacePlan');plans.updatePlan(id,{action:'create',steps:[{description:'Implement and verify value'}]});
  assert.equal(op(id,'add_member',{name:'builder',profile:'workspace_worker'}).success,true);
  const taskId=op(id,'add_task',{description:'Set src/value.txt to the requested working value.',plan_step_id:plans.getPlan(id).steps[0].id,write_scope:['src/**'],acceptance_checks:checks,repair_limit:limit,auto_complete:autoComplete,budget}).created_task_id;
  assert.ok(taskId);
  const worker=workerSteps??[response('',[call('write','write_project_file',{relative_path:'src/value.txt',content:'working'})]),response(JSON.stringify(transfer))];
  const requests=[];let reviewCalls=0,reviewIndex=0;
  const options={engine:{provider:'local',modelId:'quality-fixture',port:9,contextLength:32768,maxConcurrency:1},rootPath:root,executionContext:parent,
    fetchImpl:async(_url,request)=>{
      const body=JSON.parse(request.body),isReview=body.messages.some(message=>message.role==='user'&&String(message.content).includes('Independently review the merged main-workspace'));
      requests.push({review:isReview,body});
      if(isReview){
        const render=value=>response(typeof value==='string'?value:JSON.stringify(value));
        if(body.messages.some(message=>typeof message.content==='string'&&message.content.startsWith('Format correction only.')))return render(reviewVerdicts[reviewIndex++]??approved);
        if(reviewWithoutTools)return render(reviewVerdicts[reviewIndex++]??approved);
        if(reviewCalls++%2===0)return response('',[call('inspect-'+reviewCalls,'read_project_file',{relative_path:'src/value.txt'})]);
        return render(reviewVerdicts[reviewIndex++]??approved);
      }
      assert.ok(worker.length,'Unexpected extra worker generation');return worker.shift();
    }};
  if(streaming){
    const fetch=options.fetchImpl;
    options.fetchImpl=async(url,request)=>{
      const body=JSON.parse(request.body),result=await (await fetch(url,request)).json();
      assert.equal(body.stream,true,'exercise the actual streaming provider path');
      const choice=result.choices[0],message=choice.message;
      const delta={...message,tool_calls:message.tool_calls?.map((call,index)=>({...call,index}))};
      const frames=[{choices:[{delta,finish_reason:choice.finish_reason}]}];
      // Model-server behavior: usage is sent only when explicitly requested.
      if(streamUsage&&body.stream_options?.include_usage===true)frames.push({choices:[],usage:result.usage});
      return new Response(frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
    };
  }
  collab.configure(id,options);
  const inspect=()=>crew.inspect(id,{task_id:taskId}).tasks[0];
  return {id,root,parent,taskId,requests,options,worker,inspect};
}
async function dispatch(f){const result=op(f.id,'dispatch',{task_id:f.taskId,name:'builder'});assert.equal(result.success,true,result.error);}
async function awaitIntegration(f){await until(()=>f.inspect().ready_to_integrate||f.inspect().quality.state==='blocked');assert.equal(f.inspect().ready_to_integrate,true,JSON.stringify(f.inspect().quality));}
async function integrate(f){const result=await op(f.id,'integrate',{task_id:f.taskId});assert.equal(result.success,true,JSON.stringify(result));}
async function settledQuality(f){await until(()=>['passed','blocked'].includes(f.inspect().quality.state)&&!quality.busy(f.id));return f.inspect().quality;}
const stopFixtureMaintenance=require('../src/main/recoveryStore').startRecoveryMaintenance();
test.after(async()=>{
  for(const id of parents)crew.end(id,'run');await until(()=>[...parents].every(id=>!quality.busy(id)));
  for(const id of parents)isolation.removeCopies(isolation.ownedCopies(id));
  stopFixtureMaintenance();storage.closeDatabase();Module._load=load;fs.rmSync(directory,{recursive:true,force:true});
});

test('acceptance schemas are bounded and cannot inject filesystem escapes or unlimited retries',()=>{
  for(const checks of [[{kind:'shell',command:'true'}],[{kind:'file_exists',path:'../secret'}],[{kind:'file_exists',path:'src/link',command:'false'}],[{kind:'command',command:'true',timeout_ms:999999}],Array(5).fill({kind:'file_exists',path:'x'})])assert.throws(()=>quality.normalizeChecks(checks));
  assert.throws(()=>quality.normalizeHandoff({summary:'',evidence:[]}));
  assert.throws(()=>quality.verdict('{"verdict":"approved","findings":["unfixed"],"evidence":"read files"}'));
  assert.deepEqual(quality.normalizeChecks([{kind:'command',command:'true'}]),[{kind:'command',command:'true',timeout_ms:60000}]);
  for(const cwd of ['','/tmp','../outside','src/../outside','src//test','src\\test','.git','src/node_modules','src/\0test'])assert.throws(()=>quality.normalizeChecks([{kind:'test',command:'node --test',cwd}]));
  assert.throws(()=>quality.normalizeChecks([{kind:'file_exists',path:'src/value.txt',cwd:'src'}]));
  assert.equal(quality.normalizeChecks([{kind:'test',command:'node --test test/add.test.cjs',cwd:'crew-update-test-2'}])[0].cwd,'crew-update-test-2');
});
test('review verdicts tolerate introductory prose and fences without guessing approval or accepting ambiguous JSON',()=>{
  const value={...approved,evidence:'Read source with escaped braces: {"value":"}"} and ran checks.'};
  for(const output of [JSON.stringify(value),'All checks pass independently.\n\n'+JSON.stringify(value),'All independent checks pass.\n\n```json\n'+JSON.stringify(value)+'\n```'])assert.deepEqual(quality.verdict(output),value);
  const changes={verdict:'changes_requested',findings:['Fix the incorrect result.'],evidence:'Read the merged implementation.'};
  assert.deepEqual(quality.verdict('Review complete.\n'+JSON.stringify(changes)),changes);
  for(const output of ['Everything is approved.',JSON.stringify(approved)+'\n'+JSON.stringify(changes),'Example: {}\n'+JSON.stringify(approved),JSON.stringify(approved)+'\nActually reject it.',JSON.stringify(approved).slice(0,-1),'x'.repeat(16385),JSON.stringify({...approved,findings:['Unresolved issue.']})])assert.throws(()=>quality.verdict(output),error=>error.code==='CREW_INVALID_REVIEW');
});
test('an inspected prose-prefixed approval passes without another reviewer request',async()=>{
  const f=fixture({reviewVerdicts:['All checks pass independently.\n\n'+JSON.stringify(approved)]});
  await dispatch(f);await awaitIntegration(f);await integrate(f);
  assert.equal((await settledQuality(f)).state,'passed');assert.equal(f.requests.length,4);
  assert.equal(f.inspect().quality.review.verdict,'approved');
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Current checks and independent review passed.'}).success,true);
});
test('opt-in automatic completion waits for integration and independent review, then starts queued dependents',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}],autoComplete:true});
  assert.equal(op(f.id,'add_member',{name:'reader'}).success,true);
  const step=f.inspect().plan_step_id;
  const dependent=op(f.id,'add_task',{description:'Read the completed prerequisite.',plan_step_id:step,dependencies:[f.taskId]}).created_task_id;
  f.worker.push(response('Read the integrated result.'));
  await dispatch(f);assert.equal(op(f.id,'dispatch',{task_id:dependent,name:'reader'}).success,true);await awaitIntegration(f);
  assert.equal(f.inspect().status,'running','private checks alone cannot complete an editing assignment');
  assert.equal(crew.inspect(f.id,{task_id:dependent}).tasks[0].status,'pending');assert.equal(f.requests.length,2);
  await integrate(f);
  await until(()=>f.inspect().status==='completed'&&crew.inspect(f.id,{task_id:dependent}).tasks[0].result!==null);
  assert.equal(f.inspect().quality.review.verdict,'approved');assert.match(f.inspect().evidence,/Automatically completed/);
  assert.equal(crew.inspect(f.id,{task_id:dependent}).tasks[0].status,'running','manual completion remains the default');
  assert.equal(require('../src/main/workspacePlan').getPlan(f.id).steps[0].status,'pending','the main agent still owns overall plan progress');
});
test('automatic completion cannot bypass failed checks or refill repair budgets',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/missing.txt'}],limit:0,autoComplete:true});
  await dispatch(f);const value=await settledQuality(f);
  assert.equal(value.state,'blocked');assert.equal(value.repair_attempt,0);assert.equal(f.inspect().status,'blocked');assert.equal(f.requests.length,2);
  assert.equal(isolation.record(f.taskId).state,'ready');
});
test('a wrong test cwd blocks without spending another repair; verify corrects the same retained assignment',async()=>{
  const checks=[{kind:'file_exists',path:'src/required.txt'},{kind:'test',command:'node --test test/value.test.cjs'}];
  const workerSteps=[response('',[call('initial-value','write_project_file',{relative_path:'src/value.txt',content:'working'})]),response(JSON.stringify(transfer)),response('',[call('repair-proof','write_project_file',{relative_path:'src/required.txt',content:'verified'})]),response(JSON.stringify(transfer))];
  const f=fixture({checks,workerSteps,limit:1});
  fs.mkdirSync(path.join(f.root,'src/test'));fs.writeFileSync(path.join(f.root,'src/test/value.test.cjs'),"const {test}=require('node:test');const assert=require('node:assert/strict');test('value is implemented',()=>assert.equal(require('node:fs').readFileSync(require('node:path').join(__dirname,'../value.txt'),'utf8'),'working'));\n");
  const loop=require('../src/main/subagents/agentLoop'),execute=loop.executeChildTool,commands=[];
  // Routing fixture: execute the fixed Node argv in the temporary copy. Shell
  // sandbox enforcement remains covered separately by the namespace test.
  loop.executeChildTool=async options=>{
    if(options.rawResult&&options.session.parentSessionId===f.id&&options.name==='run_tests'){
      const args=JSON.parse(options.rawArguments);commands.push(args);
      assert.equal(args.command,'node --test test/value.test.cjs');
      // A nested node --test otherwise inherits the parent test runner and skips the file.
      const env={...process.env};delete env.NODE_TEST_CONTEXT;
      const result=require('node:child_process').spawnSync(process.execPath,['--test','--test-reporter=tap','test/value.test.cjs'],{cwd:path.resolve(options.rootPath,args.cwd),encoding:'utf8',env});
      if(result.error)throw result.error;
      const testEvidence=require('../src/main/testVerification').inspectTap(result.stdout);
      return {exitCode:result.status,stdout:result.stdout,stderr:result.stderr,testEvidence,executionStarted:true,executionStatus:'completed',verificationStatus:result.status===0&&testEvidence.complete&&!testEvidence.failures?'passed':'failed'};
    }
    return execute(options);
  };
  try{
    await dispatch(f);const failed=await settledQuality(f),before=f.inspect(),copy=isolation.record(f.taskId).root_path;
    assert.equal(failed.state,'blocked');assert.match(failed.blocker,/configuration error/);assert.equal(failed.repair_attempt,1);assert.equal(f.requests.length,4);
    assert.equal(commands[0].cwd,'.');
    assert.equal(failed.checks.at(-1).category,'configuration');
    assert.equal(op(f.id,'verify',{task_id:f.taskId,acceptance_checks:[]}).code,'CREW_INVALID_CHECKS');
    assert.equal(op(f.id,'verify',{task_id:f.taskId,acceptance_checks:[checks[1]]}).code,'CREW_INVALID_CHECKS');
    const corrected=[checks[0],{...checks[1],cwd:'src'}];
    assert.equal(op(f.id,'verify',{task_id:f.taskId,acceptance_checks:corrected}).success,true);
    await awaitIntegration(f);
    assert.equal(f.inspect().child_session_id,before.child_session_id);assert.equal(isolation.record(f.taskId).root_path,copy);
    assert.equal(f.inspect().quality.repair_attempt,1);assert.equal(f.requests.length,4,'correcting checks does not rerun the worker');
    assert.equal(crew.inspect(f.id).members.length,1);assert.equal(crew.inspect(f.id).total_tasks,1);
    const records=JSON.parse(quality.row(f.taskId).records);assert.ok(records.some(record=>record.kind==='configuration'&&record.previous_checks[1].cwd===undefined));
    await integrate(f);assert.equal((await settledQuality(f)).state,'passed');
    assert.ok(commands.slice(1).every(args=>args.cwd==='src'));
    assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Corrected checks passed on the retained copy and integrated result; independent review approved.'}).success,true);
  }finally{loop.executeChildTool=execute;}
});
test('checks have no model calls, merged review is independent, and only the lead completes the plan',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}]});await dispatch(f);await awaitIntegration(f);
  assert.equal(f.requests.length,2,'file existence check used no model generation');
  const workerChild=f.inspect().child_session_id;
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'I say done'}).success,false);
  const child=require('../src/main/subagents/sessionManager').getSession(workerChild);
  assert.equal(collab.childTool(child,{operation:'review',task_id:f.taskId,verdict:'approved'}).success,false);
  await integrate(f);const value=await settledQuality(f);assert.equal(value.state,'passed',JSON.stringify(value));
  assert.notEqual(value.reviewer_child_session_id,workerChild);assert.equal(value.review.verdict,'approved');
  assert.deepEqual(value.checks.map(check=>check.stage),['private','merged']);
  assert.ok(f.requests.filter(item=>item.review)[0].body.messages.some(message=>String(message.content).includes('--- a/src/value.txt')),'reviewer receives the diff');
  assert.equal(value.handoff.summary,transfer.summary);assert.equal(f.requests.length,4);
  const reviewer=require('../src/main/subagents/sessionManager').getSession(value.reviewer_child_session_id);
  assert.equal(reviewer.continuationOptions.crewIsolationRequired,true);
  const persisted=require('../src/main/subagents/persistence').readPersistedContinuation(reviewer.id);
  assert.equal(persisted.continuation.options.crewIsolationRequired,true,'saved reviewer metadata retains a restriction, never a grant');
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Runtime checks and independent review passed.'}).success,true);
  assert.equal(require('../src/main/workspacePlan').getPlan(f.id).steps[0].status,'pending');
});
test('a failed check repairs the same member once, preserves scope and does not refill budgets',async()=>{
  const steps=[response('',[call('bad','write_project_file',{relative_path:'src/value.txt',content:'incomplete'})]),response(JSON.stringify(transfer)),response('',[call('fix','write_project_file',{relative_path:'src/required.txt',content:'present'})]),response(JSON.stringify({...transfer,summary:'Repaired the missing required file.'}))];
  const f=fixture({checks:[{kind:'file_exists',path:'src/required.txt'}],workerSteps:steps});await dispatch(f);await awaitIntegration(f);
  assert.equal(f.inspect().quality.repair_attempt,1);
  const member=crew.inspect(f.id).member_sessions[0];assert.equal(f.inspect().child_session_id,member.child_session_id);
  assert.ok(JSON.parse(quality.row(f.taskId).records).some(record=>record.status==='failed'&&record.attempt===0));
  assert.ok(f.requests.filter(item=>!item.review).at(-1).body.messages.some(message=>String(message.content).includes('Acceptance check failed: src/required.txt')));
  await integrate(f);assert.equal((await settledQuality(f)).state,'passed');
  const used=crew.inspect(f.id).run.tool_calls;assert.ok(used>=6,'repair and checks were charged to the existing shared pool');
});
test('finished reports submit handoffs before waiting, then checks repair the same member',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/required.txt'}],workerSteps:[]});
  const report=(id)=>call(id,'manage_crew',{operation:'report',task_id:f.taskId,status:'finished',note:transfer.summary,handoff:transfer});
  f.worker.push(response('',[call('write','write_project_file',{relative_path:'src/value.txt',content:'working'})]),
    response('',[report('submit'),call('wrong-wait','manage_crew',{operation:'wait_for_message'}),call('late-write','write_project_file',{relative_path:'src/value.txt',content:'must not run'})]),
    response('',[call('repair','write_project_file',{relative_path:'src/required.txt',content:'proof'})]),response('',[report('repaired')]));
  await dispatch(f);await awaitIntegration(f);
  assert.equal(f.requests.length,4);assert.equal(f.inspect().quality.repair_attempt,1);
  assert.equal(f.inspect().assignment_status,'settled');
  assert.equal(fs.readFileSync(path.join(isolation.record(f.taskId).root_path,'src/value.txt'),'utf8'),'working');
  assert.equal(crew.inspect(f.id).member_sessions[0].child_session_id,f.inspect().child_session_id);
  await integrate(f);assert.equal((await settledQuality(f)).state,'passed');
});
test('an interrupted active worker resumes the same child, scope, copy and remaining budget',async()=>{
  const f=fixture({workerSteps:[response('',[call('write-before-stop','write_project_file',{relative_path:'src/value.txt',content:'preserved'})])]});
  const original=f.options.fetchImpl;let held=false;
  f.options.fetchImpl=async(url,request)=>{
    if(f.requests.length===1&&!held){held=true;return new Promise((resolve,reject)=>{if(request.signal.aborted)reject(request.signal.reason);else request.signal.addEventListener('abort',()=>reject(request.signal.reason),{once:true});});}
    return original(url,request);
  };
  await dispatch(f);await until(()=>held);
  const before=f.inspect(),copy=isolation.record(f.taskId).root_path,used=crew.inspect(f.id).run.tool_calls;
  crew.end(f.id,'run');
  assert.equal(storage.db.prepare('SELECT status FROM crew_dispatches WHERE task_id=?').get(f.taskId).status,'interrupted');
  const parent=contexts.createContext(f.id,'full_access','run');
  crew.begin(f.id,'run','@crew Continue the interrupted test.','full_access');
  assert.ok(crew.inspect(f.id).run.tool_calls>=used);
  f.options.executionContext=parent;f.options.fetchImpl=original;
  f.worker.push(response('',[call('read-after-stop','read_project_file',{relative_path:'src/value.txt'})]),response(JSON.stringify(transfer)));
  collab.configure(f.id,f.options);
  assert.equal(op(f.id,'resume',{task_id:f.taskId}).state,'waiting_for_settlement');
  await awaitIntegration(f);
  assert.equal(op(f.id,'resume',{task_id:f.taskId}).already_active,true,'repeated resume requests do not fail or dispatch a second worker');
  assert.equal(f.inspect().child_session_id,before.child_session_id);
  assert.equal(isolation.record(f.taskId).root_path,copy);
  assert.equal(fs.readFileSync(path.join(copy,'src/value.txt'),'utf8'),'preserved');
  assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'original');
  const child=require('../src/main/subagents/sessionManager').getSession(before.child_session_id);
  const policy=child.rawContext.filter(item=>item.crewWorkspacePolicy).at(-1);
  assert.ok(policy.content.includes(copy));assert.ok(policy.content.includes('src/'));
  await integrate(f);assert.equal((await settledQuality(f)).state,'passed');
});
test('sleeping assignments resume explicitly across parent runs and never wake read-only on mail',async()=>{
  const f=fixture({workerSteps:[response('',[call('sleep','manage_crew',{operation:'wait_for_message'})])]});
  await dispatch(f);await until(()=>f.inspect().assignment_status==='sleeping');
  const first=f.inspect(),copy=isolation.record(f.taskId).root_path;
  crew.end(f.id,'run');crew.begin(f.id,'later','@crew Resume the saved work.','full_access');
  f.options.executionContext=contexts.createContext(f.id,'full_access','later');collab.configure(f.id,f.options);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.requests.length,1,'a new request does not silently resume old work');
  assert.deepEqual(f.inspect().recovery_call.arguments,{operation:'resume',task_id:f.taskId});
  assert.deepEqual(op(f.id,'verify',{task_id:f.taskId}).recovery_call.arguments,{operation:'resume',task_id:f.taskId},'failed recovery operations point to the valid resume path');
  op(f.id,'message',{recipient:'builder',message:'Continue your assignment.'});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(f.requests.length,1,'mail cannot drop the interrupted assignment context');
  f.worker.push(response('',[call('write-restored','write_project_file',{relative_path:'src/value.txt',content:'resumed'})]),response(JSON.stringify(transfer)));
  assert.equal(op(f.id,'resume',{task_id:f.taskId}).success,true);await awaitIntegration(f);
  assert.equal(f.inspect().child_session_id,first.child_session_id);assert.equal(isolation.record(f.taskId).root_path,copy);
  assert.equal(fs.readFileSync(path.join(copy,'src/value.txt'),'utf8'),'resumed');
  crew.end(f.id,'later');
});
test('orphaned saved assignments recover the same copy and child with fresh request authority',async()=>{
  const f=fixture({workerSteps:[response('',[call('sleep-before-restart','manage_crew',{operation:'wait_for_message'})])]});
  await dispatch(f);await until(()=>f.inspect().assignment_status==='sleeping');
  const childId=f.inspect().child_session_id,copy=isolation.record(f.taskId).root_path;
  crew.end(f.id,'run');
  // Simulate records left mid-flight by an abrupt process exit, with no live child.
  require('../src/main/subagents/sessionManager').deleteSession(childId);
  storage.db.prepare("UPDATE crew_dispatches SET status='running' WHERE task_id=?").run(f.taskId);
  storage.db.prepare("UPDATE crew_tasks SET status='running',evidence='' WHERE id=?").run(f.taskId);
  contexts.createContext(f.id,'read_only','run');
  assert.throws(()=>crew.begin(f.id,'run','@crew Continue saved work.','read_only'),/writable/);
  assert.equal(crew.enabled(f.id),false);
  f.options.executionContext=contexts.createContext(f.id,'workspace_write','run');
  crew.begin(f.id,'run','@crew Continue saved work.','workspace_write');
  f.worker.push(response('',[call('restored-write','write_project_file',{relative_path:'src/value.txt',content:'recovered saved copy'})]),response(JSON.stringify(transfer)));
  collab.configure(f.id,f.options);await awaitIntegration(f);
  assert.equal(f.inspect().child_session_id,childId);assert.equal(isolation.record(f.taskId).root_path,copy);
  assert.equal(fs.readFileSync(path.join(copy,'src/value.txt'),'utf8'),'recovered saved copy');
  assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'original');
});
test('explicit cancellation is not reclassified as parent interruption or automatically resumed',async()=>{
  const f=fixture({workerSteps:[response('',[call('sleep','manage_crew',{operation:'wait_for_message'})])]});
  await dispatch(f);await until(()=>f.inspect().assignment_status==='sleeping');
  assert.equal(op(f.id,'cancel',{task_id:f.taskId}).success,true);crew.end(f.id,'run');
  crew.begin(f.id,'run','@crew Inspect cancelled work.','full_access');collab.configure(f.id,f.options);
  await new Promise(resolve=>setImmediate(resolve));assert.equal(f.requests.length,1);
  assert.equal(op(f.id,'resume',{task_id:f.taskId}).code,'CREW_INVALID_STATE');
});
test('a settled successful assignment survives interruption caused by another active member',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}]});await dispatch(f);await awaitIntegration(f);
  const before=f.inspect(),calls=f.requests.length,copy=isolation.record(f.taskId).root_path;
  const sibling=crew.workerContext(f.id,'sibling-assignment',new AbortController());
  crew.end(f.id,'run');sibling.release();
  crew.begin(f.id,'run','@crew Continue integration and review.','full_access');
  f.options.executionContext=contexts.createContext(f.id,'full_access','run');collab.configure(f.id,f.options);
  await until(()=>f.inspect().ready_to_integrate);
  assert.equal(f.requests.length,calls,'completed worker work and checks were not rerun');
  assert.equal(f.inspect().child_session_id,before.child_session_id);assert.equal(isolation.record(f.taskId).root_path,copy);
  await integrate(f);assert.equal((await settledQuality(f)).state,'passed');
});
test('interruption during merged review starts a fresh review without rerunning the worker',async()=>{
  const f=fixture();let held=false;
  const original=f.options.fetchImpl;
  f.options.fetchImpl=async(url,request)=>{
    const body=JSON.parse(request.body);
    if(!held&&body.messages.some(message=>message.role==='user'&&String(message.content).includes('Independently review the merged main-workspace'))){
      held=true;return new Promise((resolve,reject)=>{request.signal.addEventListener('abort',()=>reject(request.signal.reason),{once:true});});
    }
    return original(url,request);
  };
  collab.configure(f.id,f.options);await dispatch(f);await awaitIntegration(f);await integrate(f);await until(()=>held);
  const before=f.inspect();crew.end(f.id,'run');
  crew.begin(f.id,'run','@crew Finish the interrupted review.','full_access');
  f.options.executionContext=contexts.createContext(f.id,'full_access','run');f.options.fetchImpl=original;collab.configure(f.id,f.options);
  await until(()=>f.inspect().quality.state==='passed');
  assert.equal(f.inspect().child_session_id,before.child_session_id);
  assert.notEqual(f.inspect().quality.reviewer_child_session_id,before.quality.reviewer_child_session_id);
  assert.equal(f.requests.filter(request=>!request.review).length,2);
  assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'working');
});
test('new assignments do not try to continue a cancelled member child',async()=>{
  const f=fixture({workerSteps:[response('',[call('old-write','write_project_file',{relative_path:'src/value.txt',content:'cancelled partial'})])]});
  const original=f.options.fetchImpl;let held=false;
  f.options.fetchImpl=async(url,request)=>{
    if(f.requests.length===1&&!held){held=true;return new Promise((resolve,reject)=>request.signal.addEventListener('abort',()=>reject(request.signal.reason),{once:true}));}
    return original(url,request);
  };
  await dispatch(f);await until(()=>held);const previous=f.inspect().child_session_id;
  assert.equal(op(f.id,'cancel',{task_id:f.taskId}).success,true);
  await until(()=>f.inspect().assignment_status==='settled');
  assert.equal(require('../src/main/subagents/sessionManager').getSession(previous).status,'cancelled');
  assert.equal((await op(f.id,'discard',{task_id:f.taskId})).success,true);
  f.options.fetchImpl=original;collab.configure(f.id,f.options);
  const next=op(f.id,'add_task',{description:'A new explicitly assigned implementation.',plan_step_id:f.inspect().plan_step_id,write_scope:['src/**']}).created_task_id;
  f.worker.push(response('',[call('new-write','write_project_file',{relative_path:'src/value.txt',content:'new assignment'})]),response(JSON.stringify(transfer)));
  assert.equal(op(f.id,'dispatch',{task_id:next,name:'builder'}).success,true);
  await until(()=>crew.inspect(f.id,{task_id:next}).tasks[0].ready_to_integrate);
  assert.notEqual(crew.inspect(f.id,{task_id:next}).tasks[0].child_session_id,previous);
});
test('review findings trigger a fresh isolated repair after integration; both review outcomes remain persisted',async()=>{
  const steps=[response('',[call('initial','write_project_file',{relative_path:'src/value.txt',content:'needs repair'})]),response(JSON.stringify(transfer)),response('',[call('repair','write_project_file',{relative_path:'src/value.txt',content:'fixed'})]),response(JSON.stringify(transfer))];
  const f=fixture({workerSteps:steps,reviewVerdicts:[{verdict:'changes_requested',findings:['The requested value needs correction.'],evidence:'Read src/value.txt and compared the requirement.'},approved]});
  await dispatch(f);await awaitIntegration(f);const firstCopy=isolation.record(f.taskId).root_path;await integrate(f);
  await until(()=>f.inspect().quality.repair_attempt===1&&f.inspect().ready_to_integrate);
  assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'needs repair');
  assert.notEqual(isolation.record(f.taskId).root_path,firstCopy);assert.equal(fs.readFileSync(path.join(isolation.record(f.taskId).root_path,'src/value.txt'),'utf8'),'fixed');
  await integrate(f);assert.equal((await settledQuality(f)).state,'passed');
  const reviews=JSON.parse(quality.row(f.taskId).records).filter(item=>item.kind==='review');assert.deepEqual(reviews.map(item=>item.status),['failed','passed']);
  assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'fixed');
});
test('repair limits block honestly and keep partial output without dispatching a reviewer',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/missing.txt'}],limit:0});await dispatch(f);const value=await settledQuality(f);
  assert.equal(value.state,'blocked');assert.match(value.blocker,/Repair limit reached/);assert.equal(value.repair_attempt,0);assert.equal(f.requests.length,2);
  assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'original');assert.equal(isolation.record(f.taskId).state,'ready');
});
test('repeated failures stop after the declared repair allowance without creating replacement members',async()=>{
  const workerSteps=[response('',[call('first-fail','write_project_file',{relative_path:'src/value.txt',content:'partial'})]),response(JSON.stringify(transfer)),response('',[call('second-fail','write_project_file',{relative_path:'src/value.txt',content:'still partial'})]),response(JSON.stringify(transfer))];
  const f=fixture({checks:[{kind:'file_exists',path:'src/missing.txt'}],limit:1,workerSteps});await dispatch(f);const value=await settledQuality(f);
  assert.equal(value.state,'blocked');assert.equal(value.repair_attempt,1);assert.equal(f.requests.length,4);assert.equal(crew.inspect(f.id).members.length,1);
  assert.equal(JSON.parse(quality.row(f.taskId).records).filter(item=>item.status==='failed').length,2);
});

test('a verbal reviewer approval without observed inspection never counts as completion',async()=>{
  const f=fixture({reviewWithoutTools:true,reviewVerdicts:['All checks pass independently.\n\n'+JSON.stringify(approved)]});await dispatch(f);await awaitIntegration(f);await integrate(f);
  const value=await settledQuality(f);assert.equal(value.state,'blocked');assert.match(value.blocker,/no observed workspace inspection/);
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Model said approved.'}).code,'CREW_REVIEW_REQUIRED');
});
test('changed files invalidate stored verification and require a fresh review',async()=>{
  const f=fixture();await dispatch(f);await awaitIntegration(f);await integrate(f);assert.equal((await settledQuality(f)).state,'passed');
  fs.writeFileSync(path.join(f.root,'src/value.txt'),'new user change');
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Old evidence'}).code,'CREW_EVIDENCE_STALE');
  assert.equal(f.inspect().quality.state,'stale');assert.equal(op(f.id,'verify',{task_id:f.taskId}).success,true);
  assert.equal((await settledQuality(f)).state,'passed');assert.equal(f.requests.filter(item=>item.review).length,4,'fresh review performed instead of reusing stale approval');
});
test('exhausted shared budgets block checks without granting a repair refill',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}],scopeBudget:{id:'quality-shared',toolCalls:0,maxToolCalls:1}});await dispatch(f);
  const value=await settledQuality(f);assert.equal(value.state,'blocked');assert.match(value.blocker,/aggregate_tool_limit/);assert.equal(value.repair_attempt,0);assert.equal(f.requests.length,2);
});
test('cancelling a review aborts its own child and late results cannot approve cancelled work',async()=>{
  const f=fixture();const fetch=f.options.fetchImpl;let reviewStarted=false;
  f.options.fetchImpl=async(url,options)=>{
    if(JSON.parse(options.body).messages.some(message=>String(message.content).includes('Independently review the merged main-workspace'))){reviewStarted=true;return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true}));}
    return fetch(url,options);
  };
  collab.configure(f.id,f.options);await dispatch(f);await awaitIntegration(f);await integrate(f);await until(()=>reviewStarted);
  assert.equal(op(f.id,'cancel',{task_id:f.taskId}).success,true);await until(()=>!quality.busy(f.id));
  assert.notEqual(f.inspect().quality.state,'passed');assert.equal(f.inspect().status,'blocked');
  assert.equal(op(f.id,'verify',{task_id:f.taskId}).success,false);
});
test('pending checks never replay automatically in a different parent run',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}]});
  assert.equal(op(f.id,'claim',{task_id:f.taskId,name:'builder'}).success,true);
  await isolation.prepare(f.id,f.taskId);
  crew.recordResult(f.id,f.taskId,'Historical result awaiting checks.');
  crew.end(f.id,'run');
  crew.begin(f.id,'later','@crew Inspect saved records only.','full_access');
  contexts.createContext(f.id,'full_access','later');collab.configure(f.id,f.options);collab.changed(f.id);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.requests.length,0);assert.equal(quality.row(f.taskId).state,'pending_private');assert.equal(quality.busy(f.id),false);
  crew.end(f.id,'later');
});

test('recovered Reviewer children cannot regain host permissions after their workflow reference changes',async()=>{
  const f=fixture();await dispatch(f);await awaitIntegration(f);await integrate(f);const done=await settledQuality(f);
  const children=require('../src/main/subagents/sessionManager'),continuations=require('../src/main/subagents/continuationManager');
  const oldId=done.reviewer_child_session_id;
  children.deleteSession(oldId);
  storage.db.prepare('UPDATE crew_quality SET reviewer_child_id=NULL WHERE task_id=?').run(f.taskId);
  continuations.recoverChild(oldId,{parentSessionId:f.id,rootPath:f.root,verifyOwner:true});
  const recovered=children.getSession(oldId);children.prepareContinuation(recovered);children.resumeSession(recovered);
  assert.equal(recovered.continuationOptions.crewIsolationRequired,true);
  assert.throws(()=>require('../src/main/subagents/workerContext').authority(recovered),/fresh assignment isolation/);
  assert.equal(op(f.id,'complete',{task_id:f.taskId,evidence:'Old review'}).code,'CREW_EVIDENCE_STALE');
  children.completeSession(recovered,{result:'Restriction verified.'});
});

test('command checks run in the existing sandbox and inconclusive test probes do not pass',async t=>{
  const available=require('node:child_process').spawnSync('/usr/bin/bwrap',['--unshare-user','--unshare-net','--ro-bind','/','/','true'],{encoding:'utf8'});if(available.status!==0){t.skip('bwrap namespaces unavailable');return;}
  const f=fixture({checks:[{kind:'command',command:'node -e "if(require(\'fs\').readFileSync(\'src/value.txt\',\'utf8\')!==\'working\')process.exit(1)"'}]});
  await dispatch(f);await awaitIntegration(f);await integrate(f);assert.equal((await settledQuality(f)).state,'passed');
  assert.ok(f.inspect().quality.checks.every(item=>item.exit_code===0));
  const probe=fixture({checks:[{kind:'test',command:'node -e "console.log(\'probe only\')"'}],limit:2});await dispatch(probe);
  const value=await settledQuality(probe);assert.equal(value.state,'blocked');assert.match(value.blocker,/could not verify/);assert.equal(value.repair_attempt,0);
  const nested=fixture({checks:[{kind:'test',command:'node --test test/value.test.cjs'}]});
  fs.mkdirSync(path.join(nested.root,'src/test'));fs.writeFileSync(path.join(nested.root,'src/test/value.test.cjs'),"const {test}=require('node:test');const assert=require('node:assert/strict');test('nested value',()=>assert.equal(require('node:fs').readFileSync(require('node:path').join(__dirname,'../value.txt'),'utf8'),'working'));\n");
  await dispatch(nested);const blocked=await settledQuality(nested);
  assert.match(blocked.blocker,/configuration error/);assert.equal(blocked.repair_attempt,0);assert.equal(nested.requests.length,2,'bad check configuration must not dispatch a repair');
  assert.equal(op(nested.id,'verify',{task_id:nested.taskId,acceptance_checks:[{kind:'test',command:'node --test test/value.test.cjs',cwd:'src'}]}).success,true);
  await awaitIntegration(nested);await integrate(nested);assert.equal((await settledQuality(nested)).state,'passed');
  assert.equal(nested.inspect().quality.repair_attempt,0);assert.equal(nested.requests.length,4);
  const successful=nested.inspect().quality.checks;
  assert.ok(successful.length>=2&&successful.every(check=>check.cwd==='src'&&check.status==='passed'));
  assert.ok(JSON.parse(quality.row(nested.taskId).records).some(check=>check.category==='configuration'&&check.status==='blocked'),'the original bad configuration remains in the audit history');
});


test('one persisted assignment ledger includes worker, private and merged checks, and independent review',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}],budget:{maxToolCalls:20,maxTurns:10,maxInputTokens:100000,maxOutputTokens:8192}});
  await dispatch(f);await awaitIntegration(f);await integrate(f);await settledQuality(f);
  assert.equal(f.inspect().quality.state,'passed');
  const usage=f.inspect().budget.usage;
  assert.equal(usage.turns,4);assert.equal(usage.input_tokens,400);assert.equal(usage.output_tokens,120);
  assert.equal(usage.tool_calls,4,'worker write, private check, merged check and reviewer read share the ledger');
  assert.equal(usage.reserved_output,0);assert.equal(usage.estimated_input,0);
});


test('local SSE usage settles reservations across worker, checks and merged reviewer without raising a 6000-token cap',async()=>{
  const f=fixture({streaming:true,checks:[{kind:'file_exists',path:'src/value.txt'}],autoComplete:true,budget:{maxToolCalls:16,maxTurns:10,maxInputTokens:80000,maxOutputTokens:6000}});
  await dispatch(f);await awaitIntegration(f);await integrate(f);await settledQuality(f);
  await until(()=>f.inspect().status==='completed');
  const task=f.inspect();assert.equal(task.quality.state,'passed');assert.equal(task.budget.limits.maxOutputTokens,6000);
  assert.equal(task.budget.usage.turns,4);assert.equal(task.budget.usage.output_tokens,120);
  assert.equal(task.budget.usage.reserved_output,0);assert.equal(task.budget.usage.estimated_input,0);
  assert.equal(task.budget.usage.tool_calls,4);
  assert.equal(op(f.id,'read_checkpoints').checkpoints.length,1);
});

test('a local SSE stream without usage retains unknown reservations and blocks instead of refilling',async()=>{
  const f=fixture({streaming:true,streamUsage:false,budget:{maxOutputTokens:512}});
  await dispatch(f);await until(()=>f.inspect().quality.state==='blocked'&&!quality.busy(f.id));
  const task=f.inspect();assert.equal(task.budget.usage.turns,1);assert.equal(task.budget.usage.reserved_output,512);
  assert.equal(task.budget.limits.maxOutputTokens,512);assert.equal(task.ready_to_complete,false);
  const integrated=await op(f.id,'integrate',{task_id:f.taskId});
  assert.equal(integrated.code,'CREW_ASSIGNMENT_INCOMPLETE');assert.match(integrated.next_action,/Do not discard/);
  const verified=op(f.id,'verify',{task_id:f.taskId});
  assert.equal(verified.code,'CREW_ASSIGNMENT_INCOMPLETE');assert.match(verified.next_action,/budget usage\/coverage/);
});

for(const capped of [false,true])test('full Crew flow keeps reviews valid, enforces dependencies and preserves checkpoint identity ('+(capped?'explicit caps':'optional token caps')+')',async()=>{
  const budget=capped?{maxToolCalls:16,maxTurns:10,maxInputTokens:80000,maxOutputTokens:16000}:{};
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}],autoComplete:true,budget});
  storage.db.prepare('UPDATE crew_tasks SET write_scope=?,description=? WHERE id=?').run('["src/value.txt"]','SUM-TASK: implement the sum export in src/value.txt.',f.taskId);
  op(f.id,'add_member',{name:'docs',profile:'workspace_worker'});
  const step=require('../src/main/workspacePlan').getPlan(f.id).steps[0].id;
  const b=op(f.id,'add_task',{description:'DOC-TASK: document the sum export in src/docs.md.',plan_step_id:step,write_scope:['src/docs.md'],acceptance_checks:[{kind:'file_exists',path:'src/docs.md'}],auto_complete:true,budget}).created_task_id;
  const counts=new Map(),reviews=new Map();let reviewStarted=false,releaseReview;
  const gate=new Promise(resolve=>{releaseReview=resolve;});
  f.options.fetchImpl=async(_url,request)=>{
    const body=JSON.parse(request.body),text=body.messages.filter(m=>m.role==='user').map(m=>m.content).join('\n');
    const review=text.includes('Independently review the merged main-workspace');
    const assignmentText=review?text.split('Assignment: ').at(-1).split('\n')[0]:[...text.matchAll(/Crew assignment [^:]+: ([^\n]*)/g)].at(-1)?.[1]??text;
    const key=['SUM-TASK','DOC-TASK','TEST-TASK'].find(key=>assignmentText.includes(key));
    assert.ok(key,'fixture request must identify its current assignment');
    const target=key==='SUM-TASK'?'src/value.txt':key==='DOC-TASK'?'src/docs.md':'src/test.cjs';
    if(review){
      const n=(reviews.get(key)??0)+1;reviews.set(key,n);
      if(key==='SUM-TASK'&&n===1){reviewStarted=true;await gate;}
      if(n===1)return response('',[call('read-'+key,'read_project_file',{relative_path:target})]);
      return response(JSON.stringify({verdict:'approved',findings:[],evidence:'Read the merged assigned file and checked the stated criteria.'}));
    }
    const n=(counts.get(key)??0)+1;counts.set(key,n);
    if(n===1){
      const content=key==='SUM-TASK'?'module.exports={sum:(a,b)=>a+b};\n':key==='DOC-TASK'?'Exports { sum }. Run node src/test.cjs.\n':"const assert=require('node:assert/strict');const {sum}=require('./value.txt');assert.equal(sum(2,3),5);assert.equal(sum(-2,-3),-5);assert.equal(sum(0,0),0);console.log('All tests passed');\n";
      const calls=[call('write-'+key,'write_project_file',{relative_path:target,content}),call('board-'+key,'manage_crew',{operation:'append_board',entry:key+' implemented its exact file.'})];
      if(key==='SUM-TASK')calls.push(call('proposal-C','manage_crew',{operation:'propose_task',description:'TEST-TASK: create src/test.cjs for positive, negative and zero sum inputs.',write_scope:['src/test.cjs'],acceptance_checks:[{kind:'file_exists',path:'src/test.cjs'}]}));
      return response('',calls);
    }
    return response(JSON.stringify({summary:key+' finished',files_changed:[target],evidence:['Read back the scoped file'],open_questions:[]}));
  };
  collab.configure(f.id,f.options);
  if(!capped)assert.equal(op(f.id,'preview_dispatch').remaining_ceilings.input_tokens,null);
  try{
    assert.equal(op(f.id,'dispatch',{task_id:f.taskId,name:'builder'}).success,true);
    assert.equal(op(f.id,'dispatch',{task_id:b,name:'docs'}).success,true);
    await until(()=>f.inspect().ready_to_integrate&&crew.inspect(f.id,{task_id:b}).tasks[0].ready_to_integrate);
    const proposals=op(f.id,'read_proposals').proposals;assert.equal(proposals.length,1);
    const approved=op(f.id,'approve_proposal',{proposal_id:proposals[0].id,plan_step_id:step,dependencies:[f.taskId,b],auto_complete:true,budget});
    assert.equal(approved.success,true,JSON.stringify(approved));const c=approved.created_task_id;
    assert.deepEqual(crew.inspect(f.id,{task_id:c}).tasks[0].dependencies,[f.taskId,b]);
    assert.equal(op(f.id,'dispatch',{task_id:c,name:'builder'}).success,true);
    assert.equal(counts.has('TEST-TASK'),false,'dependent worker has not started');
    await integrate(f);await until(()=>reviewStarted);
    assert.equal((await op(f.id,'integrate',{task_id:b})).success,true,'B integrates while A reviewer is running');
    const store=require('../src/main/recoveryStore');
    const dummy=await store.captureOperation({root:f.root,chatSessionId:f.id,toolName:'retention-fixture',paths:['src/docs.md']});
    await store.deleteCheckpoints([dummy.checkpointId]);
    const waitingForNextDecision=collab.wait(f.id);
    releaseReview();
    const nextDecision=await waitingForNextDecision;
    assert.deepEqual(nextDecision.actions.map(action=>[action.kind,action.task_id]),[['integrate',c]],'one lead wait spans reviews, automatic completion and dependent worker execution');
    await until(()=>f.inspect().status==='completed'&&crew.inspect(f.id,{task_id:b}).tasks[0].status==='completed');
    assert.equal(reviews.get('SUM-TASK'),2,'A needed exactly one independent review, not a restart');
    await until(()=>{const task=crew.inspect(f.id,{task_id:c}).tasks[0];return task.ready_to_integrate||task.status==='blocked';});
    assert.equal(crew.inspect(f.id,{task_id:c}).tasks[0].ready_to_integrate,true,JSON.stringify(crew.inspect(f.id,{task_id:c}).tasks[0]));
    const integrated=await op(f.id,'integrate',{task_id:c});assert.equal(integrated.success,true,JSON.stringify(integrated));
    assert.ok(integrated.recoveryCheckpointId>dummy.checkpointId,'deleted high-water ID is never reused');
    const finalDecision=await collab.wait(f.id);
    assert.equal(finalDecision.wait_state.reason,'idle');assert.equal(finalDecision.wait_state.pending_work,false);
    await until(()=>crew.inspect(f.id,{task_id:c}).tasks[0].status==='completed');
    const output=require('node:child_process').execFileSync(process.execPath,['src/test.cjs'],{cwd:f.root,encoding:'utf8'});assert.match(output,/All tests passed/);
    assert.ok(crew.inspect(f.id).tasks.every(task=>task.status==='completed'&&task.quality.state==='passed'));
    assert.equal(op(f.id,'read_checkpoints').checkpoints[0].integrations,3);
    const mainPlan=require('../src/main/workspacePlan');
    assert.equal(mainPlan.getPlan(f.id).steps[0].status,'pending','Crew completion does not replace lead reconciliation');
    assert.equal(mainPlan.updatePlan(f.id,{action:'update',steps:[{id:step,status:'completed',note:'Integrated, independently reviewed and final Node verification passed.'}]}).success,true);
    fs.writeFileSync(path.join(f.root,'unrelated.txt'),'new unrelated user notes');
    assert.doesNotThrow(()=>quality.assertComplete(f.id,f.taskId),'unrelated files do not invalidate approval');
    fs.writeFileSync(path.join(f.root,'src/value.txt'),'module.exports={sum:()=>0};');
    assert.throws(()=>quality.assertComplete(f.id,c),/Workspace changed after verification/,'changed declared dependency invalidates its dependent review');
    assert.equal(mainPlan.getPlan(f.id).steps[0].status,'blocked','stale linked verification overrides a previously completed delivery claim');
  }finally{releaseReview();}
});

test('a completed prose review gets one format-only continuation with no tool replay or budget refill',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}],reviewVerdicts:['Inspected the file; the merged implementation matches the request.',approved],budget:{maxToolCalls:16,maxTurns:10,maxInputTokens:80000,maxOutputTokens:16000}});
  await dispatch(f);await awaitIntegration(f);await integrate(f);const value=await settledQuality(f);
  assert.equal(value.state,'passed',JSON.stringify(value));
  const reviews=f.requests.filter(item=>item.review);assert.equal(reviews.length,3,'inspection, prose verdict, one format correction');
  assert.equal(reviews[2].body.tools.length,0);assert.equal(reviews[2].body.tool_choice,'none');
  assert.equal(f.inspect().budget.usage.tool_calls,4,'format-only continuation must not rerun inspection/checks');
  assert.equal(f.inspect().budget.usage.turns,5);assert.equal(f.inspect().budget.limits.maxToolCalls,16);
  assert.ok(reviews[2].body.messages.some(message=>typeof message.content==='string'&&message.content.includes('Format correction only.')));
});

test('format-only reviewer correction cannot execute tools or loop when the provider ignores tool_choice none',async()=>{
  const f=fixture({reviewVerdicts:['The file looks good; reviewed it.'],budget:{maxToolCalls:16,maxTurns:10,maxInputTokens:80000,maxOutputTokens:16000}});
  const original=f.options.fetchImpl;let corrections=0;
  f.options.fetchImpl=async(url,request)=>{
    const body=JSON.parse(request.body);
    if(body.messages.some(message=>typeof message.content==='string'&&message.content.startsWith('Format correction only.'))){
      corrections++;return response('',[call('forbidden-format-read','read_project_file',{relative_path:'src/value.txt'})]);
    }
    return original(url,request);
  };collab.configure(f.id,f.options);
  await dispatch(f);await awaitIntegration(f);await integrate(f);const value=await settledQuality(f);
  assert.equal(value.state,'blocked');assert.equal(corrections,1,'exactly one correction generation, no retry');
  const child=require('../src/main/subagents/sessionManager').getSession(value.reviewer_child_session_id);
  assert.equal(child.crewReviewObservations.length,1,'only the original inspection executed');
  assert.equal(f.inspect().budget.usage.tool_calls,2,'worker write and original reviewer read only');
});

test('reviewed input files outside the write scope remain protected without treating every sibling as an input',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}]});
  storage.db.prepare('UPDATE crew_tasks SET write_scope=? WHERE id=?').run('["src/value.txt"]',f.taskId);
  fs.writeFileSync(path.join(f.root,'interface.json'),'{"export":"working"}\n');
  const original=f.options.fetchImpl;let inspected=false;
  f.options.fetchImpl=async(url,request)=>{
    const body=JSON.parse(request.body),review=body.messages.some(message=>message.role==='user'&&String(message.content).includes('Independently review the merged main-workspace'));
    if(review&&!inspected){inspected=true;return response('',[call('read-external-input','read_project_file',{relative_path:'interface.json'})]);}
    return original(url,request);
  };collab.configure(f.id,f.options);
  await dispatch(f);await awaitIntegration(f);await integrate(f);assert.equal((await settledQuality(f)).state,'passed');
  fs.writeFileSync(path.join(f.root,'unrelated.md'),'unrelated notes');assert.doesNotThrow(()=>quality.assertComplete(f.id,f.taskId));
  fs.writeFileSync(path.join(f.root,'interface.json'),'{"export":"changed"}\n');
  assert.throws(()=>quality.assertComplete(f.id,f.taskId),/inspected review input changed/);
});

test('stopping during verdict format correction preserves the blocker and cannot approve a late answer',async()=>{
  const f=fixture({reviewVerdicts:['Inspected the implementation; it matches.']});
  const original=f.options.fetchImpl;let started=false,release;
  const gate=new Promise(resolve=>{release=resolve;});
  f.options.fetchImpl=async(url,request)=>{
    const body=JSON.parse(request.body);
    if(body.messages.some(message=>typeof message.content==='string'&&message.content.startsWith('Format correction only.'))){started=true;await gate;return response(JSON.stringify(approved));}
    return original(url,request);
  };collab.configure(f.id,f.options);
  try{
    await dispatch(f);await awaitIntegration(f);await integrate(f);await until(()=>started);
    const id=crew.inspect(f.id).crew_id;crew.cancelDisplay(id);
    await until(()=>!quality.busy(f.id));release();
    await new Promise(resolve=>setTimeout(resolve,30));
    const saved=quality.row(f.taskId);assert.notEqual(saved.state,'passed');assert.equal(saved.review,null);
    const child=require('../src/main/subagents/sessionManager').getSession(saved.reviewer_child_id);assert.notEqual(child.status,'completed');assert.equal(child.crewVerdictFormatting,undefined);
  }finally{release();}
});

test('RAM recovery preserves a private write, rejects a duplicate and completes checks and review',async()=>{
  const write=id=>response('',[call(id,'write_project_file',{relative_path:'src/value.txt',content:'working'})]);
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}],autoComplete:true,workerSteps:[
    write('first'),
    new Response('RAM critical (940 MiB free < 1024 MiB hard floor): request stopped',{status:503}),
    write('again'),
    response(JSON.stringify(transfer)),
  ]});
  await dispatch(f);
  await awaitIntegration(f);
  assert.deepEqual(f.requests[1].body.messages,f.requests[2].body.messages);
  assert.equal(f.inspect().budget.usage.tool_calls,2,'one write and one private verification');
  assert.match(JSON.stringify(f.requests[3].body.messages),/already completed/);
  await integrate(f);
  await until(()=>f.inspect().status==='completed');
  assert.equal(f.inspect().quality.review.verdict,'approved');
  assert.equal(fs.readFileSync(path.join(f.root,'src/value.txt'),'utf8'),'working');
});

test('Crew pause and steering keep the same worker, committed write, tool definitions and model prefix',async()=>{
  const f=fixture({checks:[{kind:'file_exists',path:'src/value.txt'}]});
  const control=require('../src/main/subagents/liveControl');
  const target={parentSessionId:f.id,crewId:crew.inspect(f.id).crew_id,executionId:'run'};
  const original=f.options.fetchImpl;
  let paused=false;
  f.options.fetchImpl=async(...args)=>{
    const result=await original(...args);
    if(f.requests.length===2){
      control.command({...target,action:'pause'});
      paused=true;
    }
    return result;
  };
  collab.configure(f.id,f.options);
  f.worker.push(response(JSON.stringify(transfer)));
  await dispatch(f);
  await until(()=>paused);
  const id=f.inspect().child_session_id;
  const child=require('../src/main/subagents/sessionManager').getSession(id);
  await until(()=>control.snapshot(child).atBoundary);
  control.command({...target,action:'steer',text:'Report the existing result. No more writes.'});
  assert.equal(f.requests.length,2);
  control.command({...target,action:'resume'});
  await awaitIntegration(f);
  assert.equal(f.inspect().child_session_id,id);
  const previous=f.requests[1].body,next=f.requests[2].body;
  assert.deepEqual(next.messages.slice(0,previous.messages.length),previous.messages);
  assert.deepEqual(next.tools,previous.tools);
  assert.match(next.messages.at(-1).content,/No more writes/);
  assert.equal(f.inspect().budget.usage.tool_calls,2);
  assert.equal(control.snapshot(child).messages[0].status,'Acknowledged');
});
