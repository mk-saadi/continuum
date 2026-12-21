'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const {normalizeCrewCall,attach}=require('../src/lib/glmToolArguments.cjs');
const {definition}=require('../src/main/tools/crewTools');
const tools=[definition],call=args=>({id:'wire-call',type:'function',function:{name:'manage_crew',arguments:JSON.stringify(args)}});
const broken={operation:'add_member',name:'marge</arg_value><arg_key>role</arg_key>tiny-js-worker'};
test('the exact saved GLM delimiter suffix recovers separate Crew name, role and persona fields',()=>{
  for(const args of [broken,{operation:'add_member',name:'homer</arg_value><arg_key>persona_id</arg_key>d76ddcc4-513d-4ec0-8d3a-3002ae9991b4</arg_value><arg_key>role</arg_key>tiny-js-worker'}]){
    const result=normalizeCrewCall(call(args),tools),fixed=JSON.parse(result.function.arguments);
    assert.equal(fixed.operation,'add_member');assert.equal(fixed.role,'tiny-js-worker');assert.ok(['marge','homer'].includes(fixed.name));
    assert.equal(result.argumentNormalization.format,'glm-arg-tags');assert.equal(JSON.stringify(result).includes('argumentNormalization'),false);
  }
});
test('schema-typed GLM fields recover booleans, budgets and descriptions without coercion',()=>{
  const input=call({operation:'add_task',plan_step_id:1,task_id:'task-a</arg_value><arg_key>auto_complete</arg_key>true</arg_value><arg_key>budget</arg_key>{"maxOutputTokens":6000}</arg_value><arg_key>description</arg_key>"Implement sum."'});
  const result=JSON.parse(normalizeCrewCall(input,tools).function.arguments);
  assert.equal(result.auto_complete,true);assert.deepEqual(result.budget,{maxOutputTokens:6000});assert.equal(result.description,'Implement sum.');
});
test('ambiguous, conflicting, unknown or ill-typed fields remain untouched for normal rejection',()=>{
  for(const args of [
    {...broken,role:'existing'},
    {operation:'add_member',name:'marge</arg_value><arg_key>name</arg_key>homer'},
    {operation:'add_member',name:'marge</arg_value><arg_key>unknown</arg_key>value'},
    {operation:'add_member',name:'marge</arg_value><arg_key>auto_complete</arg_key>not-a-boolean'},
    {operation:'add_member',name:'marge</arg_value><arg_key>__proto__</arg_key>{}'},
    {operation:'add_member',name:'marge</arg_value><arg_key>role</arg_key><arg_value>tiny-js-worker</arg_key>'},
    {operation:'message',recipient:'lead',message:'Literal </arg_value><arg_key>role</arg_key>example'},
  ]){const input=call(args);assert.equal(normalizeCrewCall(input,tools),input);}
  const ordinary=call({operation:'add_member',name:'marge',role:'tiny-js-worker'});assert.equal(normalizeCrewCall(ordinary,tools),ordinary);
  const response=new Response('');assert.equal(attach(response,'other-model',tools).normalizeToolCalls,undefined);
});

let stored=[];const load=Module._load;
Module._load=function(name,...args){if(name==='./db')return{db:{prepare:()=>({get:()=>({value_json:JSON.stringify(stored)}),run:value=>{stored=JSON.parse(value);}})}};return load.call(this,name,...args);};
const cloud=require('../src/main/cloudProviders');test.after(()=>{Module._load=load;});
cloud.saveCloudProvider({id:'glm-protocol-fixture',name:'GLM fixture',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture-only',modelId:'z-ai/glm-5.3-flash'});
const target={type:'cloud',provider:'glm-protocol-fixture',model:'z-ai/glm-5.3-flash'};
function streamResult(args){
  const raw=JSON.stringify(args),frames=[];
  // Split JSON strings and protocol markers across arbitrary SSE boundaries.
  for(let start=0;start<raw.length;start+=3)frames.push({choices:[{delta:{tool_calls:[{index:0,...(start===0?{id:'wire-call',type:'function'}:{}),function:{...(start===0?{name:'manage_crew'}:{}),arguments:raw.slice(start,start+3)}}]}}]});
  frames.push({choices:[{delta:{},finish_reason:'tool_calls'}]},{choices:[],usage:{prompt_tokens:100,completion_tokens:30}});
  return new Response(frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
}
for(const streaming of [false,true])test('cloud adapter to main-agent dispatch repairs the saved arguments ('+(streaming?'SSE':'JSON')+')',async()=>{
  const {runMemoryChat}=await import('../src/lib/memoryChat.mjs');let requests=0;const dispatched=[],bodies=[];
  const fetch=cloud.createCloudFetch(target,{stream:streaming,fetchImpl:async(_url,options)=>{
    bodies.push(JSON.parse(options.body));requests++;
    if(requests===1)return streaming?streamResult(broken):Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[call(broken)]}}]});
    assert.equal(requests,2,'no failed-call retries should be necessary');
    return Response.json({choices:[{finish_reason:'stop',message:{content:'Registered.'}}]});
  }});
  const result=await runMemoryChat({baseUrl:'http://fixture',modelId:target.model,messages:[{role:'system',content:'Use native tools.'},{role:'user',content:'Register a member.'}],chatTools:tools,fetchImpl:fetch,
    resolveTool:name=>({toolName:name,serverName:'native'}),executeTool:async tool=>{dispatched.push(JSON.parse(tool.arguments));return{success:true};}});
  assert.equal(result,'Registered.');assert.deepEqual(dispatched,[{operation:'add_member',name:'marge',role:'tiny-js-worker'}]);
  assert.equal(JSON.parse(bodies[1].messages.find(message=>message.tool_calls)?.tool_calls[0].function.arguments).name,'marge','repaired arguments persist in follow-up history');
});
test('cloud Crew member SSE consumer uses the same normalization and retains usage',async()=>{
  const {readCompletion}=require('../src/main/subagents/providers/streamCompletion');
  const fetch=cloud.createCloudFetch(target,{fetchImpl:async()=>streamResult(broken)});
  const response=await fetch('unused',{body:JSON.stringify({messages:[{role:'user',content:'Register.'}],tools})});
  const result=await readCompletion(response,()=>{});
  assert.equal(JSON.parse(result.choices[0].message.tool_calls[0].function.arguments).name,'marge');assert.equal(result.usage.completion_tokens,30);
});
