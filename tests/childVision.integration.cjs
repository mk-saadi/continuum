// ELECTRON_RUN_AS_NODE=1 .../electron tests/childVision.integration.cjs PORT
// Requires a vision-enabled llama-server on loopback. Never uses saved accounts.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'child-vision-')),load=Module._load;
Module._load=function(name,...args){
  if(name==='electron')return {app:{isReady:()=>true,getPath:()=>directory},BrowserWindow:{getAllWindows:()=>[]},ipcMain:{handle(){},removeHandler(){}}};
  return load.call(this,name,...args);
};
const database=require('../src/main/db');database.initDatabase(directory);
const port=Number(process.argv[2]);
assert.ok(Number.isInteger(port)&&port>0&&port<65536);
const base='http://127.0.0.1:'+port;
const sessions=require('../src/main/sessionManager'), contexts=require('../src/main/lspExecutionContext');
const store=require('../src/main/attachmentStore'), reader=require('../src/main/attachmentReader');
const crew=require('../src/main/crew'),collab=require('../src/main/crewCollaboration'),plans=require('../src/main/workspacePlan');
const children=require('../src/main/subagents/sessionManager');
const {executeSpawnSubagent}=require('../src/main/tools/subagent');
const sharp=require('sharp');
async function main(){
  const props=await (await fetch(base+'/props')).json();
  assert.equal(props.modalities.vision,true);
  const local={provider:'local',port,modelId:props.model_path,contextLength:props.default_generation_settings.n_ctx};
  const target={type:'cloud',provider:'test-loopback',model:'fixture'};
  const clouds=require('../src/main/cloudProviders');
  clouds.saveCloudProvider({id:target.provider,name:'Test loopback',baseUrl:'https://fixture.invalid/v1',apiKey:'fixture',modelId:'fixture'});
  clouds.getCloudModelMetadata=async()=>[{providerId:target.provider,modelId:target.model,contextLength:local.contextLength,capabilities:{image:true}}];
  const create=clouds.createCloudFetch;
  let sent;
  clouds.createCloudFetch=(t,options)=>create(t,{...options,getMetadata:clouds.getCloudModelMetadata,fetchImpl:async(_url,options)=>{
    sent=JSON.parse(options.body);
    return fetch(base+'/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json'},body:options.body,signal:options.signal});
  }});
  const cloud={provider:'cloud',modelId:target.model,chatTarget:target};
  const task='Read the six large printed digits in the attached image. Answer with just the six digits. This is a direct visual task. No tools are needed.';
  for (const [id,engine] of [['local',local],['cloud',cloud]]) {
    const root=path.join(directory,id);fs.mkdirSync(root);
    const project=require('../src/main/projectManager').createProject({name:id,root_path:root});
    sessions.getOrCreateSession(id,'fixture',project.id);
    const context=contexts.createContext(id,'workspace_write','run');
    const code=String(require('node:crypto').randomInt(100000,1000000));
    const bytes=await sharp(Buffer.from('<svg width="768" height="320"><rect width="100%" height="100%" fill="white"/><text x="384" y="218" font-family="DejaVu Sans" font-weight="bold" font-size="156" text-anchor="middle">'+code+'</text></svg>')).png().toBuffer();
    const file=path.join(directory,id+'.png');fs.writeFileSync(file,bytes);
    const files=await store.stage([{nativePath:file}],{sessionId:id});
    await store.withSnapshots(id,files,()=>require('../src/main/promptBuilder').prepareChatMessages({sessionId:id,modelId:'fixture',userText:'Inspect image',attachments:files}));
    const ref=reader.reference(sessions.loadSession(id).messages.at(-1).attachments[0]);
    let childId,result;
    if (id==='local') {
      result=await executeSpawnSubagent({task,image_refs:[ref],parentSessionId:id,executionContext:context,engine,rootPath:root,onSpawn:value=>{childId=value;}});
    } else {
      crew.begin(id,'run','@crew Inspect the supplied image.','workspace_write');
      plans.updatePlan(id,{action:'create',steps:[{description:'Inspect evidence'}]});
      const op=(operation,args)=>crew.execute(id,{operation,...args});
      assert.equal(op('add_member',{name:'reader',profile:'research'}).success,true);
      const task_id=op('add_task',{description:task,plan_step_id:plans.getPlan(id).steps[0].id}).created_task_id;
      collab.configure(id,{engine,rootPath:root,executionContext:context});
      const dispatch=op('dispatch',{task_id,name:'reader',image_refs:[ref]});
      assert.equal(dispatch.success,true,dispatch.error);
      for(let n=0;n<1200;n++){
        const row=crew.inspect(id,{task_id}).tasks[0];
        if(row.assignment_status==='settled'||row.status==='blocked'){
          childId=row.child_session_id;
          result=children.getSession(childId)?.result || row.evidence;
          break;
        }
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      crew.end(id,'run');
      assert.ok(sent,'No cloud request. Result: '+result);
      const parts=sent.messages.flatMap(m=>Array.isArray(m.content)?m.content:[]);
      assert.equal(parts.find(p=>p.type==='image_url')?.image_url.url,'data:image/png;base64,'+bytes.toString('base64'));
    }
    const child=children.getSession(childId);
    assert.doesNotMatch(JSON.stringify([child.context,child.rawContext]),/data:image\//);
    console.log(id,'expected',code,'answer',String(result).slice(0,250));
    assert.ok(String(result).includes(code),'Missing image code');
  }
}
main().catch(error=>{console.error(error.message.slice(0,500),error.stack?.split('\n').slice(-5));process.exitCode=1;}).finally(()=>{
  database.closeDatabase();Module._load=load;fs.rmSync(directory,{recursive:true,force:true});
});
