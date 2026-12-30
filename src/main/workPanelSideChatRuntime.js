'use strict';
const {randomUUID}=require('node:crypto');
const MAX_TURNS=32,MAX_TOOL_CALLS=64;
const TOOL_NAMES=new Set(['read_project_file','list_directory','search_project_content','web_search','read_web_page','git_read','execute_command','run_tests','write_project_file','edit_project_files','move_project_file','delete_project_file']);
function createSideChatRuntime({getEngineConfig,beginEngineRequest}) {
  const contexts=require('./sideChatToolContext'),permissions=require('./toolPermissions');
  const targetFor=modelId=>require('./cloudProviders').validateChatProvider(modelId.startsWith('cloud:')?{type:'cloud',provider:modelId.split(':')[1],model:modelId.split(':').slice(2).join(':')}:{type:'local'});
  const resolve=chat=>{const target=targetFor(chat.modelId),config=getEngineConfig?.(chat.modelId);const engine=require('./subagents/modelSelection').buildChatEngine({cloud:target.type==='cloud',target,config,modelId:chat.modelId});return {target,config,engine};};
  const reasoning=async chat=>{const {target,config,engine}=resolve(chat);return require('./reasoningRuntime').resolveChatReasoning({modelId:chat.modelId,target,localModel:config?.modelMetadata,contextSize:engine?.contextLength,settingsOverride:chat.reasoning});};
  return {
    snapshot:sessionId=>require('./sessionManager').getActiveMessages(sessionId),
    describeParent(sessionId){require('./sessionDeletion').assertAvailable(sessionId);const row=require('./db').db.prepare('SELECT title,project_id FROM sessions WHERE id=?').get(sessionId);return {title:row?.title||'New chat',project:permissions.sessionProject(sessionId)};},
    opened(chat){contexts.register(chat.id,chat.sessionId);require('./lspExecutionContext').createContext(chat.id,'ask_approval');},
    async configure(chat){const policy=require('./lspExecutionContext');if(policy.currentMode(chat.id)!==chat.permissionMode)await policy.setMode(chat.id,chat.permissionMode);},
    closed(chat){contexts.forget(chat.id);},
    reasoning:async chat=>require('./reasoningRuntime').describeResolution(await reasoning(chat)),
    async pickFiles(chat){
      const {canceled,filePaths}=await require('electron').dialog.showOpenDialog({title:'Attach files to temporary side chat',properties:['openFile','multiSelections']});
      if(canceled)return [];if(filePaths.length>10)throw new Error('Attach up to 10 files.');
      const fs=require('node:fs/promises'),path=require('node:path'),types=require('./fileUploads').MIME_TYPES;let total=0;
      const files=[];
      for(const file of filePaths){const mime=types[path.extname(file).toLowerCase()];if(!mime||/^(audio|video)\//.test(mime))throw new Error('Side chat supports text, PDF, spreadsheets and images. Audio/video attachments are not supported here yet.');const handle=await fs.open(file,'r');let bytes;
        try{const stat=await handle.stat();if(!stat.isFile()||stat.size>20*1024*1024||(total+=stat.size)>50*1024*1024)throw new Error('File limit: 20 MB each, 50 MB total.');bytes=await handle.readFile();if(bytes.length>20*1024*1024)throw new Error('File grew beyond the attachment limit.');}finally{await handle.close();}
        const entry={id:randomUUID(),name:path.basename(file),mime};
        if(mime.startsWith('image/')) {
          entry.dataUrl=`data:${mime};base64,${bytes.toString('base64')}`;
          entry.thumbnail=await require('./chatThumbnail').chatThumbnail(bytes);
        }
        else {entry.text=(await require('./attachmentDocuments').extractDocumentBytes(bytes,mime))??new TextDecoder('utf-8',{fatal:true}).decode(bytes);if(entry.text.length>60000)entry.text=entry.text.slice(0,60000)+'\n[Attachment text trimmed.]';}
        files.push(entry);
      }
      if(chat.attachments.reduce((sum,file)=>sum+(file.dataUrl?.length||file.text?.length||0),0)+files.reduce((sum,file)=>sum+(file.dataUrl?.length||file.text?.length||0),0)>70*1024*1024)throw new Error('Too much attachment content.');
      return files;
    },
    async complete({chat,modelId,messages,signal,requestApproval,askQuestion,requestBudget,onActivity,onProgress}) {
      const {target,config,engine}=resolve(chat),providers=require('./subagents/providers');
      if(!providers.isEngineReady(engine))throw providers.engineNotReadyError(engine,'using side chat');
      const project=permissions.sessionProject(chat.id),root=project?.root_path;
      if(permissions.projectRoot(project)!==permissions.projectRoot(chat.parent.project))throw new Error('Workspace changed. Open a new side chat.');
      const validate=()=>{signal.throwIfAborted();require('./sessionDeletion').assertAvailable(chat.sessionId);if(contexts.parent(chat.id)!==chat.sessionId)throw new Error('Side chat is closed.');if(permissions.projectRoot(permissions.sessionProject(chat.id))!==permissions.projectRoot(project))throw new Error('Workspace changed. Open a new side chat.');};
      const tools=require('./tools/agentTools').agentTools.filter(tool=>TOOL_NAMES.has(tool.function.name)&&permissions.isToolVisible(tool.function.name,{permissionMode:chat.permissionMode,project,native:true}));
      if(chat.allowMidRunQuestions)tools.push({type:'function',function:{name:'ask_user',description:'Ask the user a necessary clarifying question in this side chat. Never answer it yourself.',parameters:{type:'object',properties:{question:{type:'string',maxLength:2000},options:{type:'array',maxItems:6,items:{type:'string',maxLength:240}}},required:['question'],additionalProperties:false}}});
      if(messages.some(message=>Array.isArray(message.content)&&message.content.some(part=>part.type==='image_url'))){
        const policy=await require('./attachmentAccess').getAttachmentPolicy({modelId,activeChatProvider:target},()=>config);
        if(policy.enabled?.image!==true)throw new Error('The selected side-chat model does not support image attachments. Choose a vision model or remove the image.');
      }
      const reasoningFields=require('./reasoningRuntime').requestFieldsForEngine(engine,await reasoning(chat));
      const release=target.type==='cloud'?null:beginEngineRequest?.(modelId);
      let toolCount=0,turn=0,turnLimit=MAX_TURNS,toolLimit=MAX_TOOL_CALLS;
      const extend=async reason=>{const decision=await requestBudget({reason,turns:turn,toolCalls:toolCount});validate();if(decision!=='continue')return false;turnLimit=turn+MAX_TURNS;toolLimit=toolCount+MAX_TOOL_CALLS;return true;};
      const finish=async()=>{
        validate();onProgress?.({type:'reset'});
        const response=await providers.resolveProvider(engine).chatCompletion({engine,signal,cacheIdentity:chat.id,allowTools:false,onProgress,payload:{model:engine.modelId,messages:[...messages,{role:'user',content:'Stop using tools now. Write your final response to my original request using only the evidence already gathered. State what you learned, what remains incomplete, and any uncertainty. Do not request or invoke more tools.'}],max_tokens:2048,...reasoningFields}});
        const message=response.result?.choices?.[0]?.message;
        if(!response.ok||!message?.content?.trim()||message.tool_calls?.length||message.streamInterrupted||message.toolMarkupIncomplete)throw new Error('Could not finish the summary. Saved tool progress is available.');
        return {content:message.content,thinking:message.reasoning_content||message.reasoning||null};
      };
      try {
        while(true){
          if(turn>=turnLimit&&!await extend('turn'))return await finish();
          turn++;
          validate();
          onProgress?.({type:'reset'});
          const response=await providers.resolveProvider(engine).chatCompletion({engine,signal,cacheIdentity:chat.id,allowTools:true,onProgress,payload:{model:engine.modelId,messages,tools,max_tokens:2048,...reasoningFields}});
          if(!response.ok)throw new Error(`Side chat failed (HTTP ${response.status}).`);
          const message=response.result?.choices?.[0]?.message;
          if(!message)throw new Error('The model returned no side-chat answer.');
          if(message.streamInterrupted||message.toolMarkupIncomplete)throw new Error('The side-chat response was incomplete. No incomplete tool request was executed.');
          if(!message.tool_calls?.length){if(typeof message.content!=='string'||!message.content.trim())throw new Error('The model returned no side-chat answer.');return {content:message.content,thinking:message.reasoning_content||message.reasoning||null};}
          if(!Array.isArray(message.tool_calls))throw new Error('Invalid tool request.');
          messages.push({role:'assistant',content:message.content??null,tool_calls:message.tool_calls});
          for(const [callIndex,call] of message.tool_calls.entries()){validate();
            if(toolCount>=toolLimit&&!await extend('tool')){
              // Resolve every outstanding request without executing it before final synthesis.
              for(const pending of message.tool_calls.slice(callIndex))messages.push({role:'tool',tool_call_id:pending.id,content:'Not executed: user chose Stop at the work limit. Finish from existing evidence.'});
              return await finish();
            }
            toolCount++;
            const step={type:'tool_call',id:randomUUID(),toolName:call.function?.name,args:{},status:'running'};onActivity(step);let result;
            try {
              const schema=tools.find(tool=>tool.function.name===call.function?.name);
              if(!schema)throw new Error('Tool is not available to side chat.');
              const args=JSON.parse(call.function.arguments);step.args=args;require('./toolSchemaValidation').validate(schema.function.parameters,args);
              if(['execute_command','run_tests'].includes(call.function.name)&&['background','survive_run_completion','wait_for_completion','background_lifetime_ms'].some(key=>Object.hasOwn(args,key)))throw new Error('Side-chat commands must run in the foreground.');
              if(call.function.name==='ask_user'){
                const answer=await askQuestion(args);signal.throwIfAborted();result={answer};step.status='complete';
              } else {
              const resolved=require('./consolidatedTools').resolve(call.function.name,args);
              if(!TOOL_NAMES.has(call.function.name))throw new Error('Tool is unavailable.');
              const approval=await permissions.guardTool({name:resolved.name,args:resolved.args,sessionId:chat.id,project,permissionMode:chat.permissionMode,signal,requestApproval});validate();
              // Side-chat Ask for Approval is deliberately explicit for edits and
              // commands, even when the parent policy permits contained writes.
              if(chat.permissionMode==='ask_approval'&&permissions.capabilityOf(resolved.name)!==permissions.CAPABILITIES.READ&&approval.approved!==true){
                const allowed=await requestApproval({name:resolved.name,args:resolved.args});validate();if(!allowed)throw new Error('Side-chat tool approval denied.');
              }
              result=await require('./tools/agentTools').executeAgentTool({id:call.id,name:call.function.name,arguments:args,sessionId:chat.id,signal,engine,permissionMode:chat.permissionMode,permissionGranted:true,approval,rootPath:root,validateToolAuthorization:validate});
              step.status=result?.success===false?'error':'complete';
              }
            } catch(error){signal.throwIfAborted();result={success:false,error:error.message};step.status='error';}
            const serialized=require('../lib/secretRedaction.cjs').redactSecrets(JSON.stringify(result)??String(result));step.result=serialized.slice(0,16000);messages.push({role:'tool',tool_call_id:call.id,content:serialized.slice(0,24000)});
          }
        }

      } finally{release?.();}
    }
  };
}
module.exports={createSideChatRuntime,TOOL_NAMES};
