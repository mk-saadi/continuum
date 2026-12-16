const {app}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'continuum-side-tools-'));app.setPath('userData',path.join(directory,'profile'));
setTimeout(()=>app.exit(1),30000).unref();
app.whenReady().then(async()=>{
 const database=require('../src/main/db');database.initDatabase(path.join(directory,'database'));
 const root=path.join(directory,'workspace');fs.mkdirSync(root);fs.writeFileSync(path.join(root,'source.txt'),'Reference text');
 database.db.prepare('INSERT INTO projects(id,name,root_path) VALUES (?,?,?)').run('project','Fixture workspace',root);
 database.db.prepare('INSERT INTO sessions(id,title,project_id) VALUES (?,?,?)').run('main','Main fixture chat','project');
 const policy=require('../src/main/lspExecutionContext');policy.createContext('main','workspace_write');
 const providers=require('../src/main/subagents/providers'),original=providers.resolveProvider;let requestedTool=null,modelIds=[],lastPayload;
 providers.resolveProvider=()=>({chatCompletion:async({engine,payload})=>{
   modelIds.push(engine.modelId);lastPayload=payload;
   if(payload.messages.at(-1).role==='tool')return {ok:true,result:{choices:[{message:{role:'assistant',content:'Tool investigation completed'}}]}};
   return {ok:true,result:{choices:[{message:{role:'assistant',content:null,tool_calls:[{id:'call-'+Date.now(),type:'function',function:{name:requestedTool.name,arguments:JSON.stringify(requestedTool.args)}}]}}]}};
 }});
 const service=require('../src/main/workPanelSideChat').createSideChatService(require('../src/main/workPanelSideChatRuntime').createSideChatRuntime({getEngineConfig:()=>({port:12345,modelMetadata:{}})}));
 const tab=service.create({sessionId:'main',modelId:'model-a'}),owner={id:tab.id,sessionId:'main'};
 const until=async fn=>{const end=Date.now()+5000;while(Date.now()<end){if(fn())return;await new Promise(resolve=>setTimeout(resolve,15));}throw new Error('Timed out waiting for side approval');};
 try{
   assert.equal(tab.permissionMode,'ask_approval');assert.equal(tab.parent.title,'Main fixture chat');
   assert.equal(require('../src/main/rememberedToolRules').list('project',tab.id).length,0);
   assert.equal(policy.currentMode(tab.id),'ask_approval');assert.equal(policy.currentMode('main'),'workspace_write');
   requestedTool={name:'read_project_file',args:{relative_path:'source.txt'}};
   let answer=await service.send({...owner,text:'Inspect this file'});assert.ok(answer.activity.some(step=>step.result.includes('Reference text')));
   requestedTool={name:'write_project_file',args:{relative_path:'created.txt',content:'Approved edit'}};
   let pending=service.send({...owner,text:'Create this file'});await until(()=>service.read(owner).pendingApproval);
   assert.equal(fs.existsSync(path.join(root,'created.txt')),false,'Parent Workspace Write leaked into side chat');
   await assert.rejects(service.settings({...owner,permissionMode:'workspace_write'}),/Stop/,'Pending approval allowed a policy change');
   let approval=service.read(owner).pendingApproval;service.approve({...owner,approvalId:approval.id,allowed:false});
   answer=await pending;assert.equal(fs.existsSync(path.join(root,'created.txt')),false);assert.ok(answer.activity.some(step=>step.status==='error'));
   pending=service.send({...owner,text:'Create the file, with my approval'});await until(()=>service.read(owner).pendingApproval);
   approval=service.read(owner).pendingApproval;service.approve({...owner,approvalId:approval.id,allowed:true});await pending;
   assert.equal(fs.readFileSync(path.join(root,'created.txt'),'utf8'),'Approved edit');
   assert.equal(database.db.prepare('SELECT count(*) AS n FROM messages').get().n,0);
   assert.equal(database.db.prepare('SELECT count(*) AS n FROM sessions').get().n,1,'Side conversation leaked into saved chats');
   await service.settings({...owner,modelId:'model-b',permissionMode:'read_only'});
   requestedTool={name:'write_project_file',args:{relative_path:'blocked.txt',content:'Must not write'}};
   await service.send({...owner,text:'Try an edit in read-only mode'});assert.equal(fs.existsSync(path.join(root,'blocked.txt')),false);
   assert.equal(service.read(owner).pendingApproval,null);assert.equal(modelIds.at(-1),'model-b');assert.equal(policy.currentMode('main'),'workspace_write');
   await service.settings({...owner,permissionMode:'full_access'});
   requestedTool={name:'execute_command',args:{command:"printf SIDE_SHELL_OK"}};
   answer=await service.send({...owner,text:'Run the requested printf check'});
   assert.ok(answer.activity.some(step=>step.result?.includes('SIDE_SHELL_OK')),'Real side command did not execute');
   const electronDialog=require('electron').dialog,originalDialog=electronDialog.showOpenDialog;
   const attachment=path.join(directory,'temporary.txt');fs.writeFileSync(attachment,'Temporary attachment contents');
   electronDialog.showOpenDialog=async()=>({canceled:false,filePaths:[attachment]});
   try{await service.attach(owner);}finally{electronDialog.showOpenDialog=originalDialog;}
   assert.equal(service.read(owner).attachments[0].name,'temporary.txt');
   requestedTool={name:'read_project_file',args:{relative_path:'source.txt'}};
   await service.send({...owner,text:'Read this temporary attachment too'});
   assert.ok(lastPayload.messages.some(message=>typeof message.content==='string'&&message.content.includes('Temporary attachment contents')));
   assert.equal(database.db.prepare('SELECT count(*) AS n FROM message_attachments').get().n,0,'Temporary attachment persisted in chat database');
   await service.settings({...owner,allowMidRunQuestions:true});
   requestedTool={name:'ask_user',args:{question:'Which check?',options:['Focused','Full']}};
   const questionRun=service.send({...owner,text:'Ask me before choosing'});await until(()=>service.read(owner).pendingQuestion);
   const question=service.read(owner).pendingQuestion;service.answer({...owner,questionId:question.questionId,answer:'Focused'});await questionRun;
   assert.equal(service.read(owner).pendingQuestion,null);
   requestedTool={name:'spawn_sub_agent',args:{task:'Do not run'}};await service.send({...owner,text:'No delegation'});assert.ok(service.read(owner).messages.at(-1).executionSteps.some(step=>step.status==='error'));
   await service.settings({...owner,permissionMode:'ask_approval'});requestedTool={name:'write_project_file',args:{relative_path:'cancelled.txt',content:'Must not write'}};
   pending=service.send({...owner,text:'Cancel while waiting'});await until(()=>service.read(owner).pendingApproval);service.cancel(owner);await assert.rejects(pending);assert.equal(fs.existsSync(path.join(root,'cancelled.txt')),false);
   // Budget checkpoints are available independently of optional model questions.
   await service.settings({...owner,allowMidRunQuestions:false,permissionMode:'read_only'});
   for(const limitKind of ['turn','tool']){
     let requests=0,summaryRequests=0;
     providers.resolveProvider=()=>({chatCompletion:async({payload,allowTools})=>{
       if(!allowTools){summaryRequests++;assert.equal(payload.tools,undefined);assert.ok(payload.messages.some(m=>m.role==='tool'&&m.content.includes('Reference text')));return {ok:true,result:{choices:[{message:{role:'assistant',content:'Summary of inspected evidence'}}]}};}
       requests++;return {ok:true,result:{choices:[{message:{role:'assistant',content:null,tool_calls:Array.from({length:limitKind==='tool'?4:1},(_,index)=>({id:`budget-${requests}-${index}`,type:'function',function:{name:'read_project_file',arguments:JSON.stringify({relative_path:'source.txt'})}}))}}]}};
     }});
     const run=service.send({...owner,text:'Investigate until checkpoint'});
     await until(()=>service.read(owner).pendingQuestion?.kind==='budget');
     const checkpoint=service.read(owner).pendingQuestion;
     assert.match(checkpoint.detail,new RegExp(limitKind==='turn'?'model-turn':'tool-call'));
     const before=service.read(owner).activity.length;
     service.answer({...owner,questionId:checkpoint.questionId,answer:'Stop'});
     const finished=await run;assert.equal(summaryRequests,1);assert.equal(finished.activity.length,before);assert.equal(finished.messages.at(-1).content,'Summary of inspected evidence');
   }
   let rounds=0,continued=false;
   providers.resolveProvider=()=>({chatCompletion:async()=>{rounds++;return {ok:true,result:{choices:[{message:continued?{role:'assistant',content:'Continued successfully'}:{role:'assistant',tool_calls:[{id:'continue-'+rounds,type:'function',function:{name:'read_project_file',arguments:JSON.stringify({relative_path:'source.txt'})}}]}}]}};}});
   const continuedRun=service.send({...owner,text:'Work until continuation'});
   await until(()=>service.read(owner).pendingQuestion?.kind==='budget');
   continued=true;const checkpoint=service.read(owner).pendingQuestion;service.answer({...owner,questionId:checkpoint.questionId,answer:'Continue'});
   assert.equal((await continuedRun).messages.at(-1).content,'Continued successfully');assert.ok(rounds>32);
   console.log('Side-chat real native tools, ask-by-default approval/denial, independent model/mode, read-only gate, no delegation, cancellation and no transcript persistence PASS');
 }finally{service.shutdown();providers.resolveProvider=original;}
 app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
