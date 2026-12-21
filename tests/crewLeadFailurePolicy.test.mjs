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
