const {test}=require('node:test');const assert=require('node:assert/strict');
const {createSideChatService}=require('../src/main/workPanelSideChat');
test('snapshot stays fixed; side conversation is isolated, owned, temporary and handoff-free',async()=>{
  const main=[{role:'user',content:'Original main context'}];let requests=[];
  const make=()=>createSideChatService({snapshot:()=>main,complete:async request=>{requests.push(request);return 'Separate answer';}});
  const service=make(),tab=service.create({sessionId:'a',modelId:'model'}),owner={id:tab.id,sessionId:'a'};
  main.push({role:'assistant',content:'Later main context'});
  const result=await service.send({...owner,text:'Side question'});
  assert.equal(main.length,2);assert.equal(result.messages.length,2);
  assert.ok(requests[0].messages[0].content.includes('Original main context'));
  assert.ok(!requests[0].messages[0].content.includes('Later main context'));
  assert.equal(requests[0].messages.at(-1).content,'Side question');
  assert.throws(()=>service.read({...owner,sessionId:'b'}),/another chat/);
  service.draft({...owner,text:'Draft stays only in this session'});
  assert.equal(service.read(owner).draft,'Draft stays only in this session');
  assert.deepEqual(make().list({sessionId:'a'}),[]);
  service.close(owner);assert.deepEqual(service.list({sessionId:'a'}),[]);
});
test('cancel restores the question as a draft; parent deletion clears side chats',async()=>{
 const service=createSideChatService({snapshot:()=>[],complete:({signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('Stopped'))))});
 const tab=service.create({sessionId:'a',modelId:'model'}),owner={id:tab.id,sessionId:'a'};
 const pending=service.send({...owner,text:'Question'});service.cancel(owner);
 await assert.rejects(pending,/Stopped/);assert.equal(service.read(owner).draft,'Question');assert.deepEqual(service.read(owner).messages,[]);
 service.forgetSession('a');assert.deepEqual(service.list({sessionId:'a'}),[]);
});

test('side settings are temporary, independent, validated and transactional',async()=>{
 const service=createSideChatService({snapshot:()=>[],describeParent:()=>({title:'Parent chat',project:{root_path:'/fixture'}}),complete:async()=> 'Answer'});
 const first=service.create({sessionId:'parent',modelId:'main-model'}),second=service.create({sessionId:'parent',modelId:'main-model'}),owner={id:first.id,sessionId:'parent'};
 assert.equal(first.permissionMode,'ask_approval');assert.equal(first.parent.title,'Parent chat');
 await service.settings({...owner,modelId:'side-model',permissionMode:'read_only',reasoning:{thinking_budget:1024},allowMidRunQuestions:true});
 assert.equal(service.read(owner).modelId,'side-model');assert.equal(service.read(owner).reasoning.thinkingBudget,1024);
 assert.equal(service.read({id:second.id,sessionId:'parent'}).modelId,'main-model');
 await assert.rejects(service.settings({...owner,modelId:'must-not-change',permissionMode:'invalid'}));
 assert.equal(service.read(owner).modelId,'side-model');service.shutdown();assert.deepEqual(service.list({sessionId:'parent'}),[]);
});

test('interrupted streamed/tool progress is retained without replaying its question',async()=>{
 const service=createSideChatService({snapshot:()=>[],complete:async({onProgress,onActivity})=>{onProgress({type:'responding',text:'Partial answer'});onActivity({type:'tool_call',toolName:'read_project_file',status:'complete',result:'read evidence'});throw new Error('Interrupted stream');}});
 const tab=service.create({sessionId:'a',modelId:'model'}),owner={id:tab.id,sessionId:'a'};
 await assert.rejects(service.send({...owner,text:'Question'}),/Interrupted stream/);
 const result=service.read(owner);assert.equal(result.messages.length,2);assert.equal(result.messages[1].status,'interrupted');assert.ok(result.messages[1].content.includes('Partial answer'));assert.equal(result.messages[1].interruptionReason,'Interrupted stream');assert.ok(!result.messages[1].content.includes('Response interrupted'));assert.equal(result.draft,'');assert.equal(result.live,null);service.shutdown();
});

test('live reply survives tool planning and exposes tool results before completion',async()=>{
 let progress,activity,finish;
 const service=createSideChatService({snapshot:()=>[],complete:request=>{progress=request.onProgress;activity=request.onActivity;return new Promise(resolve=>{finish=resolve;});}});
 const tab=service.create({sessionId:'a',modelId:'model'}),owner={id:tab.id,sessionId:'a'};
 const pending=service.send({...owner,text:'Inspect'});
 assert.equal(service.read(owner).live.role,'assistant');
 progress({type:'thinking',text:'Inspecting evidence'});progress({type:'tool-planning'});
 assert.equal(service.read(owner).live.thinking,'Inspecting evidence');
 const step={id:'tool',type:'tool_call',toolName:'read_project_file',status:'running'};activity(step);
 assert.equal(service.read(owner).live.executionSteps[0].status,'running');
 step.status='complete';step.result='Evidence';progress({type:'reset'});
 const live=service.read(owner).live;
 assert.equal(live.executionSteps[0].status,'complete');assert.equal(live.executionSteps[1].type,'thought');
 finish('Done');await pending;service.shutdown();
});

test('side rich text recovers valid unfenced blocks without changing fenced examples or invalid JSON',()=>{
 const {normalizeSideChatRichText:normalize}=require('../src/lib/sideChatRichText.cjs');
 const json=JSON.stringify({question:'Choose',options:[{label:'One'},{label:'Two'}]});
 assert.equal(normalize('json:choices: '+json),'```json:choices\n'+json+'\n```');
 const fenced='```json:choices\n'+json+'\n```';assert.equal(normalize(fenced),fenced);
 assert.equal(normalize('json:choices: {broken}'),'json:choices: {broken}');
 assert.equal(normalize('Example json:choices: '+json),'Example json:choices: '+json);
});

test('side chat returns only thumbnails until the owner opens an image',async()=>{
  const image={id:'photo',name:'image.png',mime:'image/png',dataUrl:'data:image/png;base64,original',thumbnail:'small'};
  const service=createSideChatService({snapshot:()=>[],pickFiles:async()=>[image],complete:async request=>{
    assert.equal(request.messages.at(-1).content[1].image_url.url,image.dataUrl);
    return 'Done';
  }});
  const {id}=service.create({sessionId:'a',modelId:'model'});
  const owner={id,sessionId:'a',fileId:image.id};
  const draft=await service.attach(owner);
  assert.equal(draft.attachments[0].thumbnail,'small');
  assert.equal(service.preview(owner),image.dataUrl);
  assert.throws(()=>service.preview({...owner,sessionId:'b'}),/another chat/);
  const sent=await service.send({...owner,text:'Inspect'});
  assert.equal(sent.messages[0].files[0].thumbnail,'small');
  assert.ok(!JSON.stringify([draft,sent]).includes(image.dataUrl));
  assert.equal(service.preview(owner),image.dataUrl);
});
