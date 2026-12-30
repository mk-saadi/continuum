import test from 'node:test';
import assert from 'node:assert/strict';
import policy from '../src/lib/toolFailurePolicy.cjs';
import {runMemoryChat} from '../src/lib/memoryChat.mjs';
const tool=name=>({type:'function',function:{name,parameters:{type:'object',properties:{}}}});
const call=(id,name,args={})=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const reply=(calls=[],content='Done.')=>Response.json({choices:[{finish_reason:calls.length?'tool_calls':'stop',message:{content:calls.length?'':content,tool_calls:calls}}]});
const refusal={success:false,code:'CREW_WORK_UNFINISHED',error:'Assignment review is still pending.',valid_statuses:['pending','completed'],changes_saved:false};
const base={baseUrl:'http://fixture',modelId:'fixture',chatTools:[tool('update_plan'),tool('write_project_file')],resolveTool:name=>({toolName:name,serverName:'native'})};
test('stop-on-failure recognizes direct instructions without taking rules from quoted examples',()=>{
  for(const text of ['Stop on a failed lead tool call.','Stop on any failed tool call.','If any call fails, stop immediately.','Stop the run if any tool call fails.','If a lead tool call fails, stop and report.','- Stop on any failed tool call.','2. If any call fails, stop immediately.','* Please stop if any tool call fails.'])assert.equal(policy.stopRequested(text),true,text);
  for(const text of ['Do not stop on a failed lead tool call.','Explain the phrase "Stop on a failed lead tool call."','```text\nStop on a failed lead tool call.\n```','> Stop on a failed lead tool call.'])assert.equal(policy.stopRequested(text),false,text);
});
test('a validation refusal stops the batch before a following write and needs no reporting model call',async()=>{
  let requests=0,executed=0,stats;const steps=[],outcomes=[];
  const text=await runMemoryChat({...base,messages:[{role:'system',content:'Rules.'},{role:'user',content:'@crew Stop on a failed lead tool call.'}],
    onExecutionSteps:current=>steps.splice(0,steps.length,...current),onStats:value=>{stats=value;},onTaskIncomplete:value=>outcomes.push(value),
    fetchImpl:async()=>{requests++;assert.equal(requests,1);return reply([call('refusal','update_plan',{action:'update'}),call('forbidden-write','write_project_file',{relative_path:'never.txt',content:'must not execute'})]);},
    executeTool:async()=>{executed++;return refusal;}});
  assert.equal(requests,1);assert.equal(executed,1);
  assert.equal(steps.find(step=>step.id==='refusal').status,'error');assert.equal(steps.find(step=>step.id==='forbidden-write').status,'rejected');
  assert.deepEqual(stats.toolOutcomes,{tool_calls:1,failed_calls:1,validation_refusals:1,not_executed:1});
  assert.equal(outcomes[0].stopReason,'user-stop-on-tool-failure');assert.match(text,/Stopped as requested/);assert.match(text,/1 failed call\(s\), including 1 validation refusal/);
});
test('normal recovery reports validation refusals as failures even when the guard correctly worked',async()=>{
  let requests=0,stats;const bodies=[];
  const text=await runMemoryChat({...base,messages:[{role:'system',content:'Rules.'},{role:'user',content:'@crew Test reporting; recover when appropriate.'}],onStats:value=>{stats=value;},
    fetchImpl:async(_url,options)=>{bodies.push(JSON.parse(options.body));return ++requests===1?reply([call('failed-plan','update_plan')]):reply([],'Finished with the recorded refusal.');},executeTool:async()=>refusal});
  assert.match(JSON.stringify(bodies[1].messages),/Validation refusals are failed tool calls/);
  assert.equal(stats.toolOutcomes.failed_calls,1);assert.equal(stats.toolOutcomes.validation_refusals,1);assert.match(text,/Recorded tool outcomes: 1 failed call/);
});
test('genuine user steering can enable immediate stop-on-failure mid-run',async()=>{
  let requests=0,executed=0,steered=false;
  await runMemoryChat({...base,messages:[{role:'system',content:'Rules.'},{role:'user',content:'@crew Work normally.'}],
    takeSteeringInstructions:()=>requests===1&&!steered?(steered=true,[{id:'steer',content:'Stop on a failed lead tool call.'}]):[],
    fetchImpl:async()=>{requests++;assert.ok(requests<=2);return requests===1?reply([call('success','write_project_file')]):reply([call('bad','update_plan'),call('skip','write_project_file')]);},
    executeTool:async({name})=>{executed++;return name==='update_plan'?refusal:{success:true};}});
  assert.equal(executed,2);assert.equal(requests,2);
});

test('runtime requirement audit contradicts an unsupported all-passed answer without another generation',async()=>{
  let requests=0;const outcomes=[];
  const coverage={total:3,verified:1,reported:0,skipped:1,complete:false,unmet:[{id:'r2',status:'skipped'},{id:'r3',status:'not_exercised'}]};
  const text=await runMemoryChat({...base,projectId:'workspace',messages:[{role:'system',content:'Rules.'},{role:'user',content:'@crew Test everything.'}],
    getTaskState:()=>({planCoverage:coverage}),onTaskIncomplete:value=>outcomes.push(value),
    fetchImpl:async()=>{requests++;return reply([],'Everything passed and is complete.');}});
  assert.equal(requests,1);assert.match(text,/Plan verification pending/);assert.doesNotMatch(text,/r2 \(skipped\)/);assert.equal(outcomes.at(-1).stopReason,'plan-requirements-unverified');
});
test('requirement audit preserves the user stop-on-failure reason',async()=>{
  const outcomes=[];
  const text=await runMemoryChat({...base,projectId:'workspace',messages:[{role:'system',content:'Rules.'},{role:'user',content:'@crew Stop on any failed tool call.'}],
    getTaskState:()=>({planCoverage:{total:1,verified:0,reported:0,complete:false,unmet:[{id:'r1',status:'not_exercised'}]}}),onTaskIncomplete:value=>outcomes.push(value),
    fetchImpl:async()=>reply([call('failure','update_plan')]),executeTool:async()=>refusal});
  assert.equal(outcomes.length,1);assert.equal(outcomes[0].stopReason,'user-stop-on-tool-failure');assert.match(text,/Plan verification pending/);assert.match(text,/1 failed call/);
});

test('new duplicate and requirement validation guards remain failed calls in runtime facts',()=>{
  const codes=['CREW_DUPLICATE_ASSIGNMENT','CREW_ASSIGNMENT_CONFLICT','PLAN_REQUIREMENTS_UNMAPPED','PLAN_REQUIREMENTS_REQUEST_CHANGED','PLAN_REQUIREMENTS_UNVERIFIED','PLAN_WORKSPACE_NOT_FRESH'];
  const counts=policy.facts(codes.map(code=>({type:'tool_call',status:'error',toolName:'manage_crew',result:{success:false,code,error:'Refused invalid transition.'}})));
  assert.equal(counts.failed_calls,codes.length);assert.equal(counts.validation_refusals,codes.length);
});

test('two dispatches launch in one turn with no model request during the final wait',async()=>{
  const started=[];
  let requests=0, release, parked;
  const suspended=new Promise(resolve=>{parked=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  const run=runMemoryChat({...base,chatTools:[tool('manage_crew')],
    messages:[{role:'system',content:'Rules.'},{role:'user',content:'@crew Delegate both reviews.'}],
    fetchImpl:async()=>++requests===1?reply(['a','b'].map(id=>call(id,'manage_crew',{operation:'dispatch',task_id:id}))):reply([],'Done.'),
    executeTool:async(call,request)=>{
      started.push([call.id,request.crewBatchEnd]);
      if(request.crewBatchEnd){parked();await gate;}
      return {success:true};
    }});
  await suspended;
  try {
    assert.deepEqual(started,[['a',false],['b',true]]);
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(requests,1);
  } finally { release(); }
  await run;
  assert.equal(requests,2);
});

test('verified plans leave the answer and completion outcome alone',async()=>{
  const streamed=[],outcomes=[];
  const text=await runMemoryChat({...base,projectId:'workspace',messages:[{role:'system',content:'Rules.'},{role:'user',content:'@crew Verify the change.'}],
    getTaskState:()=>({planCoverage:{total:2,verified:1,reported:1,complete:true,unmet:[]}}),
    onTaskIncomplete:value=>outcomes.push(value),onText:value=>streamed.push(value),
    fetchImpl:async()=>reply([],'Both checks passed.')});
  assert.equal(text,'Both checks passed.');
  assert.equal(streamed.join(''),text);
  assert.deepEqual(outcomes,[]);
});
