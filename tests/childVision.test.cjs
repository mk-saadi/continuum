'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vision-fixture-')),load=Module._load;
Module._load=function(name,...args){
  if(name==='electron')return {app:{isReady:()=>true,getPath:()=>directory},BrowserWindow:{getAllWindows:()=>[]},ipcMain:{handle(){},removeHandler(){}}};
  return load.call(this,name,...args);
};
const db=require('../src/main/db');db.initDatabase(directory);
const store=require('../src/main/attachmentStore'),reader=require('../src/main/attachmentReader');
const runtime=require('../src/main/subagents'),sessions=require('../src/main/sessionManager');
const children=require('../src/main/subagents/sessionManager'),contexts=require('../src/main/lspExecutionContext');
const vision=require('../src/main/subagents/vision'),pane=require('../src/main/browserPane');
const {executeAgentTool}=require('../src/main/tools/agentTools');
const {executeSpawnSubagent}=require('../src/main/tools/subagent');
const root=path.join(directory,'project');fs.mkdirSync(root);
const project=require('../src/main/projectManager').createProject({name:'Vision fixture',root_path:root});
const sessionId='parent';sessions.getOrCreateSession(sessionId,'text',project.id);
const owner=contexts.createContext(sessionId,'workspace_write','run');
const capabilities=require('../src/main/modelCapabilities');
const local={provider:'local',port:6661,modelId:'child',contextLength:65536};
const text={...local,port:6662,modelId:'text'};
const original=capabilities.queryCapabilities;
capabilities.queryCapabilities=async port=>({image:port===local.port});
const url=bytes=>'data:image/png;base64,'+bytes.toString('base64');
const image=bytes=>({type:'image_url',image_url:{url:url(bytes)}});
const received=body=>body.messages.flatMap(m=>Array.isArray(m.content)?m.content.filter(p=>p.type==='image_url').map(p=>p.image_url.url):[]);
const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const response=(content,calls)=>Response.json({choices:[{finish_reason:calls?'tool_calls':'stop',message:{content,tool_calls:calls}}],usage:{prompt_tokens:100,completion_tokens:20}});
let bytes,other,ref;
test.before(async()=>{
  const sharp=require('sharp');
  const png=background=>sharp({create:{width:32,height:32,channels:3,background}}).png().toBuffer();
  bytes=await png('red');other=await png('blue');
  fs.writeFileSync(path.join(root,'project.png'),other);
  const file=path.join(directory,'source.png');fs.writeFileSync(file,bytes);
  const files=await store.stage([{nativePath:file}],{sessionId});
  await store.withSnapshots(sessionId,files,()=>require('../src/main/promptBuilder').prepareChatMessages({sessionId,modelId:'text',userText:'Review image',attachments:files}));
  ref=reader.reference(sessions.loadSession(sessionId).messages.at(-1).attachments[0]);
});
test.after(()=>{capabilities.queryCapabilities=original;db.closeDatabase();Module._load=load;fs.rmSync(directory,{recursive:true,force:true});});
async function spawn(engine,args,calls){
  const requests=[],run=runtime.runInvestigation;
  let childId;
  runtime.runInvestigation=options=>run({...options,fetchImpl:async (endpoint,options)=>{
    if(!endpoint.endsWith('/chat/completions'))return Response.json({});
    requests.push(JSON.parse(options.body));
    return requests.length===1 && calls ? response('',calls) : response('Inspection complete.');
  }});
  try {
    const result=await executeSpawnSubagent({engine,parentSessionId:sessionId,executionContext:owner,rootPath:root,task:'Inspect images.',onSpawn:id=>childId=id,...args});
    assert.match(result,/Inspection complete/);
    const child=children.getSession(childId);
    assert.doesNotMatch(JSON.stringify([child.context,child.rawContext]),/data:image\//);
    return requests;
  }finally{runtime.runInvestigation=run;}
}
test('forward user attachments and gathered files in order without leaking into text-only assignments',async()=>{
  const read=engine=>executeAgentTool({name:'read_project_file',arguments:{relative_path:'project.png'},sessionId,permissionMode:'workspace_write',executionContext:owner,engine});
  const parent=await read(text);
  assert.ok(parent.image_ref,JSON.stringify(parent));
  assert.equal(parent.image_url,undefined);
  const args={image_refs:[parent.image_ref,ref]};
  assert.deepEqual(received((await spawn(local,args))[0]),[url(other),url(bytes)]);
  const fallback=(await spawn(text,args))[0];
  assert.deepEqual(received(fallback),[]);
  assert.match(JSON.stringify(fallback),/No pixels/);
  const full=await read(local);
  const formatted=(await import('../src/lib/toolResultFormatter.mjs')).formatToolResult(full,'read_project_file',{nativeTool:'read_project_file'});
  assert.ok(JSON.stringify(formatted.content).includes(full.image_ref));
  assert.throws(()=>vision.validate([parent.image_ref],'another-chat'));
  assert.throws(()=>vision.validate([ref],'another-chat'));
  assert.throws(()=>vision.validate(['file:///tmp/private'],sessionId));
});
test('attachment and workspace reads pair all tool receipts before the image turn',async()=>{
  const calls=[call('one','read_project_file',{attachment_id:ref}),call('two','read_project_file',{relative_path:'project.png'})];
  const requests=await spawn(local,{investigate:true},calls);
  const body=requests[1];
  assert.deepEqual(received(body),[url(bytes),url(other)]);
  assert.deepEqual(body.messages.slice(-3).map(m=>m.role),['tool','tool','user']);
  await require('../src/main/imageAttachments').prepareMediaMessages(body.messages,{local:true});
  assert.ok(require('../src/main/contextBudget').approximateTokens(body)>8192);
  const fallback=await spawn(text,{investigate:true},calls);
  assert.deepEqual(received(fallback[1]),[]);
});
test('a text-only parent can capture for delegation, vision child can inspect a fresh screenshot',async()=>{
  const service=pane.getService;
  pane.getService=()=>({agent:async()=>({success:true,screenshot_id:'shot',coordinate_clickable:true,text:'observation',image:image(other)})});
  try {
    const receipt=await executeAgentTool({name:'browser',arguments:{operation:'screenshot',purpose:'delegate',tab_id:'parent-tab'},sessionId,executionContext:owner,permissionMode:'workspace_write',engine:text});
    assert.ok(receipt.image_ref);assert.equal(receipt.image,undefined);
    assert.deepEqual(received((await spawn(local,{image_refs:[receipt.image_ref]}))[0]),[url(other)]);
    const calls=[call('s','browser',{operation:'screenshot',tab_id:'child-tab'})];
    const body=(await spawn(local,{browser:'isolated'},calls))[1];
    assert.deepEqual(received(body),[url(other)]);
    assert.equal(JSON.parse(body.messages.at(-2).content).screenshot_id,'shot');
    const fallback=(await spawn(text,{browser:'isolated'},calls))[1];
    assert.deepEqual(received(fallback),[]);
    assert.doesNotMatch(JSON.stringify(fallback.messages.at(-1)),/screenshot_id/);
    vision.forget(sessionId);assert.throws(()=>vision.validate([receipt.image_ref],sessionId));
  } finally {pane.getService=service;}
});
test('Anthropic child receives structured user and gathered images on its own capability policy',async()=>{
  const clouds=require('../src/main/cloudProviders');
  const target={type:'cloud',provider:'anthropic-vision',model:'vision-test'};
  clouds.saveCloudProvider({id:target.provider,modelId:target.model,name:'Anthropic fixture',apiType:'anthropic',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture'});
  const meta=clouds.getCloudModelMetadata,create=clouds.createCloudFetch;
  let wire;
  clouds.getCloudModelMetadata=async()=>[{providerId:target.provider,modelId:target.model,contextLength:65536,capabilities:{image:true}}];
  clouds.createCloudFetch=(t,options)=>create(t,{...options,getMetadata:clouds.getCloudModelMetadata,fetchImpl:async (endpoint,request)=>{
    wire=JSON.parse(request.body);
    return Response.json({stop_reason:'end_turn',content:[{type:'text',text:'Inspection complete.'}],usage:{input_tokens:120,output_tokens:30}});
  }});
  try {
    const part={type:'image',mimeType:'image/png',data:other.toString('base64')};
    const captured=await vision.mcpImages(sessionId,{content:[part]},text);
    assert.ok(!JSON.stringify(captured).includes(part.data));
    const id=captured.content[0].text.match(/img_[a-f0-9-]{36}/)[0];
    const generated=vision.generated(sessionId,bytes,'.png');
    await spawn({provider:'cloud',modelId:target.model,chatTarget:target},{image_refs:[ref,id,generated]});
    const blocks=wire.messages.flatMap(m=>m.content).filter(p=>p.type==='image');
    assert.deepEqual(blocks.map(b=>b.source.data),[bytes,other,bytes].map(b=>b.toString('base64')));
    assert.ok(blocks.every(b=>b.source.type==='base64' && b.source.media_type==='image/png'));
    const estimate=require('../src/main/contextBudget').approximateTokens;
    const expanded=structuredClone(wire);
    expanded.messages.flatMap(m=>m.content).find(p=>p.type==='image').source.data='A'.repeat(1000000);
    assert.equal(estimate(wire),estimate(expanded));
    assert.ok(estimate(wire)>3*4096);
  } finally {clouds.createCloudFetch=create;clouds.getCloudModelMetadata=meta;}
});
