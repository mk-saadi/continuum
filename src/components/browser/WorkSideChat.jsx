import { usePermissionCatalog } from '../usePermissionCatalog.js';
import React,{useEffect,useState,useRef,useMemo,useCallback,useLayoutEffect} from 'react';
import {useStreamBuffer} from '../main-app/useStreamBuffer.js';
import ChatInputBar from '../ChatInputBar.jsx';
import ChatMessage,{ProgressText} from '../ChatMessage.jsx';
import ModelSelectorModal from '../main-app/ModelSelectorModal.jsx';
import PendingInteractions from '../chat/PendingInteractions.jsx';
import MediaLightbox from '../chat/MediaLightbox.jsx';
import {RichResponseContext} from '../chat/RichResponseContext.jsx';
import {LuArrowDown,LuMessageCirclePlus,LuShieldCheck,LuCheck,LuArrowUpRight,LuTerminal,LuCopy} from 'react-icons/lu';
import {headerModelName} from '../../lib/headerModelName.mjs';
import {assistantLabel} from '../../lib/messageIdentity.mjs';
import {availablePermissionModes} from '../../lib/permissionModes.mjs';

const secondary='ui-secondary-button material-control sk-button px-3 py-2 text-xs cursor-pointer disabled:opacity-40';
function modelLabel(id,models=[]) {
  const known=models.find(model=>model.id===id||model.path===id);
  const label=headerModelName(known?.name||id||'Assistant');
  return label.match(/^.*?\b\d+(?:\.\d+)?[BM]\b/i)?.[0]||label.replace(/\s+(?:NVFP\d+|Small|GGUF|Basalt)(?:\s.*)?$/i,'');
}
// Keep the current thought in the same activity list as completed steps.
function activityMessage(message) {
  const thinking=message.thinking||message.thinkingText;
  if(!thinking||!message.executionSteps?.length)return message;
  const steps=[...message.executionSteps];
  if(!steps.some(step=>step.type==='thought'&&step.content===thinking))steps.push({id:message.id+'-current-thought',type:'thought',content:thinking});
  return {...message,executionSteps:steps,thinking:null,thinkingText:null};
}
function MessageHeading({message,models}) {
  const assistant=message.role==='assistant',label=assistant?assistantLabel({...message,modelName:modelLabel(message.model_name||message.modelName||message.modelId||message.model_id,models)}):'You';
  const date=message.created_at||message.createdAt||message.timestamp;
  const time=date?new Date(date):null;
  return <header className="work-side-message-heading"><>{assistant&&<div className="work-side-avatar is-agent" aria-hidden="true">{Array.from(label.trim())[0]?.toLocaleUpperCase()||'A'}</div>}</><strong>{label}</strong>{time&&!Number.isNaN(time.getTime())&&<time dateTime={time.toISOString()}>{time.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time>}</header>;
}
function ApprovalCard({approval,onDecision,onError}) {
  const [busy,setBusy]=useState(false);
  const args=approval.args||{},command=typeof args.command==='string'?args.command:null;
  const decide=async allowed=>{setBusy(true);try{await onDecision(allowed);}catch(error){onError(error.message);setBusy(false);}};
  return <div role="alertdialog" aria-label="Side chat tool approval" className="work-side-approval ui-card material-panel sk-panel">
    <div className="work-side-approval-heading"><span className="work-side-approval-icon"><LuShieldCheck aria-hidden="true"/></span><div><strong>Side chat requests permission</strong><code>{approval.name}</code><p>{command?'Run a shell command': 'Allow this action'}{args.execution_scope?` · ${args.execution_scope}`:''}</p></div></div>
    {command&&<div className="work-side-command material-well sk-well"><LuTerminal aria-hidden="true"/><pre>{command}</pre><button type="button" className="work-side-copy" aria-label="Copy command" onClick={()=>navigator.clipboard.writeText(command).catch(error=>onError(error.message))}><LuCopy/></button></div>}
    <details className="work-side-approval-details"><summary>{command?'View action details':'Review action'}</summary><pre>{JSON.stringify(args,null,2)}</pre></details>
    <div className="work-side-approval-actions"><button className="material-primary sk-button sk-primary work-side-allow" disabled={busy} onClick={()=>decide(true)}><LuCheck aria-hidden="true"/>Allow once</button><button className={secondary} disabled={busy} onClick={()=>decide(false)}>Deny</button></div>
  </div>;
}
export default function WorkSideChat({tab,onUpdate,modelControls}) {
  usePermissionCatalog();
  const [chat,setChat]=useState(tab),[text,setText]=useState(''),[error,setError]=useState(''),[handoff,setHandoff]=useState(null),[status,setStatus]=useState(''),[choosingModel,setChoosingModel]=useState(false),[settingsBusy,setSettingsBusy]=useState(false),[choices,setChoices]=useState({}),[preview,setPreview]=useState(null);
  const streamBuffer=useStreamBuffer(),liveText=useRef('');
  useLayoutEffect(()=>{const next=chat.live?.content||'';if(!next.startsWith(liveText.current)){streamBuffer.start();liveText.current='';}streamBuffer.push(next.slice(liveText.current.length));streamBuffer.flush();liveText.current=next;},[chat.live?.content,streamBuffer]);
  const messagesRef=useRef(null),contentRef=useRef(null),isUserScrolledUp=useRef(false),previousBusy=useRef(false);
  const [showScrollToBottom,setShowScrollToBottom]=useState(false);
  const visible=useCallback(()=>!!messagesRef.current?.getClientRects().length&&!document.hidden,[]);
  const onStreamFrame=useCallback(()=>{const node=messagesRef.current;if(visible()&&!isUserScrolledUp.current&&node)node.scrollTo({top:node.scrollHeight,behavior:'auto'});},[visible]);
  const handleScroll=useCallback(event=>{if(event.target!==event.currentTarget||!visible())return;const node=event.currentTarget,distance=node.scrollHeight-node.scrollTop-node.clientHeight;isUserScrolledUp.current=distance>50;setShowScrollToBottom(distance>300);},[visible]);
  const jumpToLatest=useCallback(()=>{isUserScrolledUp.current=false;setShowScrollToBottom(false);onStreamFrame();},[onStreamFrame]);
  useLayoutEffect(()=>{isUserScrolledUp.current=false;setShowScrollToBottom(false);},[tab.id]);
  useLayoutEffect(()=>{const wasBusy=previousBusy.current;previousBusy.current=!!chat.busy;if(wasBusy&&!chat.busy&&visible()){const node=messagesRef.current,distance=node.scrollHeight-node.scrollTop-node.clientHeight;isUserScrolledUp.current=distance>=window.innerHeight;if(!isUserScrolledUp.current&&distance>1)node.scrollTo({top:node.scrollHeight,behavior:'auto'});setShowScrollToBottom(isUserScrolledUp.current&&distance>300);}},[chat.busy,visible]);
  useLayoutEffect(()=>{onStreamFrame();},[chat.messages,chat.live,onStreamFrame]);
  useEffect(()=>{const observer=new ResizeObserver(onStreamFrame);if(contentRef.current)observer.observe(contentRef.current);if(messagesRef.current)observer.observe(messagesRef.current);return()=>observer.disconnect();},[onStreamFrame]);
  const draftRevision=useRef(0),textRef=useRef(''),composer=useRef(null),alive=useRef(true);
  const owner=useMemo(()=>({id:tab.id,sessionId:tab.sessionId}),[tab.id,tab.sessionId]);
  const previewItems=useMemo(()=>preview?[{title:preview.name,load:()=>window.workSideChat.preview({...owner,fileId:preview.id})}]:[],[owner,preview]);
  const apply=useCallback(value=>{if(!alive.current)return;setChat(value);onUpdate(value);},[onUpdate]);
  useEffect(()=>{alive.current=true;let reading=false;const refresh=async()=>{if(reading)return;reading=true;const revision=draftRevision.current;try{const value=await window.workSideChat.read(owner);if(alive.current){apply(value);if(revision===draftRevision.current){textRef.current=value.draft||'';setText(textRef.current);}}}catch(error){if(alive.current)setError(error.message);}finally{reading=false;}};refresh();const timer=setInterval(refresh,700);return()=>{alive.current=false;clearInterval(timer);};},[owner,apply]);
  const change=useCallback(value=>{draftRevision.current++;textRef.current=value;setText(value);window.workSideChat.draft({...owner,text:value}).catch(error=>{if(alive.current)setError(error.message);});},[owner]);
  const settings=useCallback(async values=>{setSettingsBusy(true);setError('');try{const value=await window.workSideChat.settings({...owner,...values});apply(value);return value;}catch(error){setError(error.message);throw error;}finally{if(alive.current)setSettingsBusy(false);}},[owner,apply]);
  const settingsApi=useMemo(()=>({getReasoningCapabilities:()=>window.workSideChat.capabilities(owner),saveSamplingParams:(_session,_model,reasoning)=>settings({reasoning})}),[owner,settings]);
  const choiceText=Object.values(choices).filter(item=>item.labels.length).map(item=>`${item.question}\nSelected: ${item.labels.join('; ')}`).join('\n\n');
  const send=async value=>{if((!value.trim()&&!chat.attachments?.length&&!choiceText)||chat.busy||settingsBusy)return;setError('');draftRevision.current++;setChat(current=>({...current,busy:true}));try{const response=await window.workSideChat.send({...owner,text:[value,choiceText].filter(Boolean).join('\n\n')});apply(response);textRef.current=response.draft||'';setText(textRef.current);setChoices({});}catch(error){if(!alive.current)return;const value=await window.workSideChat.read(owner);setError(value.messages?.at(-1)?.status==='interrupted'?'':error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,''));apply(value);textRef.current=value.draft||'';setText(textRef.current);setChoices({});}};
  const attach=async()=>{try{apply(await window.workSideChat.attach(owner));}catch(error){setError(error.message);}};
  const provider=chat.modelId?.startsWith('cloud:')?{type:'cloud',provider:chat.modelId.split(':')[1],model:chat.modelId.split(':').slice(2).join(':')}:{type:'local'};
  const engines=modelControls?.engines||[],engine=engines.find(item=>item.modelPath===chat.modelId);
  const controls={...(modelControls||{}),modelId:chat.modelId,engineRunning:!!engine?.isLoaded,contextStatus:engine?.status||'',loadProgress:engine?.loadProgress||0,
    onSelectModel:id=>{void settings({modelId:id}).catch(()=>{});},onOpenModelSelector:()=>setChoosingModel(true)};
  const draftState={input:text,updateDraft:change,clearSubmitted:(submitted,sessionId)=>{if(sessionId===tab.id&&textRef.current===submitted)change('');}};
  return <section className="work-side-chat" data-work-side-chat>
    <div className={`work-side-messages${!chat.messages?.length?' is-empty':''}`} aria-live="polite" ref={messagesRef} onScroll={handleScroll}><div className="work-side-transcript" ref={contentRef}>
      {!chat.messages?.length&&<div className="work-side-empty"><LuMessageCirclePlus aria-hidden="true"/><h2>Side chat</h2><p>Side chats are temporary and disappear when you close the tab or quit the app.</p></div>}
      {chat.messages?.map((message,index)=><article key={message.id||index} className={`work-side-message is-${message.role}`}>
        <MessageHeading message={{...message,modelId:message.modelId||chat.modelId}} models={modelControls?.models}/>
        <div className="work-side-message-body">{message.role==='assistant'?<RichResponseContext.Provider value={{workspace:!!chat.parent?.project?.root_path,messageId:message.id,selections:choices,disabled:chat.busy,onChange:(key,value)=>setChoices(previous=>({...previous,[key]:value}))}}><ChatMessage message={activityMessage({...message,model_id:message.modelId||chat.modelId})} sessionId={tab.sessionId} showHeader={false} mode="casual" /></RichResponseContext.Provider>:<div className="work-side-user-message ui-card material-panel sk-panel"><ProgressText text={message.content} sessionId={tab.sessionId}/>{message.files?.map(file=><span className="work-side-file" key={file.id}>{file.image&&<button type="button" aria-label={`View image ${file.name}`} onClick={()=>setPreview(file)}>{file.thumbnail?<img loading="lazy" decoding="async" src={file.thumbnail} alt={file.name}/>:"View image"}</button>}<span>{file.name}</span></span>)}</div>}
        {message.role==='assistant'&&!['interrupted','error','failed','cancelled'].includes(message.status)&&!!message.content?.trim()&&<button className="work-side-handoff-trigger" onClick={()=>{setStatus('');setHandoff(`Side chat handoff\n\nQuestion: ${chat.messages[index-1]?.content||''}\n\n${message.content}`);}}><LuArrowUpRight aria-hidden="true"/>Prepare handoff</button>}</div>
      </article>)}
      {chat.busy&&chat.live&&<article className="work-side-message is-assistant"><MessageHeading message={{...chat.live,role:'assistant',modelId:chat.modelId}} models={modelControls?.models}/><div className="work-side-message-body"><RichResponseContext.Provider value={{workspace:!!chat.parent?.project?.root_path,messageId:chat.live.id,selections:choices,disabled:chat.busy,onChange:(key,value)=>setChoices(previous=>({...previous,[key]:value}))}}><ChatMessage message={activityMessage(chat.live)} streamBuffer={streamBuffer} onStreamFrame={onStreamFrame} sessionId={tab.sessionId} showHeader={false} mode="casual"/></RichResponseContext.Provider></div></article>}
    </div></div>
    {showScrollToBottom&&<div className="work-side-scroll-bottom"><button type="button" aria-label="Scroll to bottom" onClick={jumpToLatest} className="material-orb sk-icon-button material-fill sk-fill"><LuArrowDown aria-hidden="true"/></button></div>}
    {error&&<p role="alert">{error}</p>}
    {handoff!==null&&<div className="work-side-handoff ui-card material-panel sk-panel"><label>Review handoff<textarea aria-label="Handoff text" value={handoff} onChange={event=>setHandoff(event.target.value)}/></label><button className={secondary} disabled={!handoff.trim()} onClick={()=>{window.dispatchEvent(new CustomEvent('continuum:side-chat-handoff',{detail:{sessionId:tab.sessionId,text:handoff}}));setHandoff(null);setStatus('Added to the main draft. Review and send it there.');}}>Add to main draft</button><button className={secondary} onClick={()=>setHandoff(null)}>Cancel</button></div>}
    {status&&<p role="status">{status}</p>}
    {chat.pendingApproval&&<ApprovalCard key={chat.pendingApproval.id} approval={chat.pendingApproval} onError={setError} onDecision={allowed=>window.workSideChat.approve({...owner,approvalId:chat.pendingApproval.id,allowed})}/>}
    <PendingInteractions pendingQuestions={chat.pendingQuestion?{[chat.pendingQuestion.questionId]:chat.pendingQuestion}:{}} onAnswerQuestion={(request,answer)=>window.workSideChat.answer({...owner,questionId:request.questionId,answer})}/>
    <div className="modern-composer material-chat-composer sk-composer relative flex w-full flex-col gap-2 px-3.5 py-2.5" aria-label="Side chat composer">
      {!!chat.attachments?.length&&<div className="work-side-files">{chat.attachments.map(file=><span className="work-side-file" key={file.id}>{file.image&&<button type="button" aria-label={`View image ${file.name}`} onClick={()=>setPreview(file)}>{file.thumbnail?<img loading="lazy" decoding="async" src={file.thumbnail} alt={file.name}/>:"View image"}</button>}<span>{file.name}</span><button className={secondary} disabled={chat.busy} aria-label={`Remove ${file.name}`} onClick={()=>window.workSideChat.removeAttachment({...owner,fileId:file.id}).then(apply).catch(error=>setError(error.message))}>×</button></span>)}</div>}
      {choiceText&&<div className="text-xs text-[var(--text-muted)]">Selected answers will be included with your next message. <button className={secondary} onClick={()=>setChoices({})}>Clear selection</button></div>}
      <ChatInputBar ref={composer} modernComposer sessionId={tab.id} settingsSessionId={tab.id} messageLabel="Side chat message" draftState={draftState} settingsApi={settingsApi} modelControls={controls} modelId={chat.modelId} activeChatProvider={provider} permissionMode={chat.permissionMode||'ask_approval'} permissionModes={availablePermissionModes(chat.parent?.project)} onPermissionModeChange={mode=>{void settings({permissionMode:mode}).catch(()=>{});}} loading={settingsBusy} streaming={chat.busy} canSubmit={!!chat.modelId} hasAttachments={!!chat.attachments?.length} hasQuote={!!choiceText} onSubmit={send} onStop={()=>window.workSideChat.cancel(owner)} onAttach={attach} attachmentTooltip="Attach temporary text, PDF, spreadsheet or image files" allowMidRunQuestions={chat.allowMidRunQuestions} onMidRunQuestionsChange={value=>{void settings({allowMidRunQuestions:value}).catch(()=>{});}}/>
    </div>
    {preview&&<MediaLightbox items={previewItems} index={0} onIndexChange={()=>{}} onClose={()=>setPreview(null)}/>}
    {choosingModel&&<ModelSelectorModal models={modelControls?.models||[]} engines={engines} cloudProviders={modelControls?.cloudProviders||[]} activeChatProvider={provider} selectedModel={chat.modelId} engineRunning={!!engine?.isLoaded} onSelectModel={id=>{void settings({modelId:id}).catch(()=>{});}} onSelectProvider={value=>{if(value.type==='cloud')void settings({modelId:`cloud:${value.provider}:${value.model}`}).catch(()=>{});}} onLoaded={result=>{if(result.modelPath)void settings({modelId:result.modelPath}).catch(()=>{});}} onUnloadModel={modelControls?.onUnloadModel} scanning={modelControls?.scanning} onScan={modelControls?.onScan} onClose={()=>setChoosingModel(false)}/>}
  </section>;
}
