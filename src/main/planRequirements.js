'use strict';
// A small, source-backed checklist on the existing plan. No model calls and no
// second task graph. Workflow checks use observations written by trusted code.
const {db}=require('./db');
const fs=require('node:fs'),path=require('node:path');
const fail=(message,code='PLAN_REQUIREMENTS_UNVERIFIED')=>{throw Object.assign(new Error(message),{code});};
function record(sessionId,kind,taskId=null,detail={}){
  // Missing observations fail verification closed, but must never prevent job cleanup
  // or turn an already committed write into a retryable failure.
  try {
    if(!sessionId||!db.prepare('SELECT 1 FROM sessions WHERE id=?').get(sessionId))return;
    db.prepare('INSERT INTO workspace_plan_events(session_id,kind,task_id,detail) VALUES(?,?,?,?)').run(sessionId,kind,taskId,JSON.stringify(detail));
  } catch { console.warn('[plan] Could not persist workflow observation; requirement remains unverified.'); }
}
function checks(text,root){
  const result=[],add=(kind,extra={})=>result.push({kind,...extra});
  const positive=text.replace(/\b(?:do not|don't|never|without)\s+(?:explicitly\s+)?(?:resume|propose|review)\b/gi,'');
  if(/\b(?:worker|member)\b.{0,60}\bpropos|\bproposal[- ](?:driven|based)\b/i.test(positive))add('proposal');
  if(/\bbefore\b.{0,80}\b(?:dependenc|prerequisite)|\bwait\b.{0,35}\bdependenc|(?:dispatch|queu).{0,80}(?:while|before).{0,80}(?:parent|prerequisite|dependenc)|dependenc.{0,25}(?:enforced|respected)/i.test(positive))add('dependency_wait');
  if(/\bresum(?:e|ing|ed)\b/i.test(positive))add('resume',{private_write:/private|saved.{0,15}write/i.test(text)});
  if(/\bengine\b.{0,30}\brestart|\brestart\b.{0,30}\bengine/i.test(positive))add('engine_restart');
  if(/independent(?:ly)?\s+(?:merged\s+)?review|independent reviewer/i.test(positive))add('review');
  if(/acceptance checks?/i.test(positive))add('acceptance');
  if(/auto[-_ ]complet/i.test(positive))add('auto_complete');
  if(/message\s*\/\s*reply|message.{0,30}(?:reply|exchange)|round[- ]trip/i.test(positive))add('message_round_trip');
  if(/recovery cleanup.{0,45}(?:progress|free|run)|(?:progress|free).{0,40}recovery cleanup/i.test(positive))add('cleanup_while_waiting');
  const count=/\b(\d{1,3})\s+(?:tiny\s+|small\s+|sequential\s+|read-only\s+|research\s+)*assignments\b/i.exec(text);
  if(count&&/research|read-only/i.test(text))add('research_count',{count:Number(count[1]),one_member:/\b(?:one|same)\b.{0,25}\bmember|\breuse\b/i.test(text),sequential:/\bsequential/i.test(text)});
  const command=/\b(?:run|execute)\s+`?(node(?:\s+--test)?\s+[\w./-]+\.(?:cjs|mjs|js))\b/i.exec(text);
  if(command)add('command',{command:command[1]});
  const folder=/\bnew\s+`?([\w./-]+\/)`?\s*(?:folder|directory)?/i.exec(text);
  if(folder&&root){const target=path.resolve(root,folder[1]);if(target.startsWith(path.resolve(root)+path.sep))add('fresh_workspace',{path:folder[1],existed:fs.existsSync(target)});}
  return result;
}
function capture(sessionId,source){
  const root=require('./toolPermissions').sessionProject(sessionId)?.root_path;
  const parts=String(source??'').replace(/^\s*@crew\s*/i,'').split(/\n\s*\n|(?<=[.!?])\s+(?=[A-Z])|(?<=;)\s+/).map(value=>value.trim()).filter(Boolean);
  const chunks=parts.length>50?[...parts.slice(0,49),parts.slice(49).join('\n')]:parts;
  return {source:String(source??''),after:db.prepare('SELECT coalesce(max(id),0) n FROM workspace_plan_events WHERE session_id=?').get(sessionId).n,
    items:chunks.map((text,index)=>({id:'r'+(index+1),text,step_ids:[],checks:checks(text,root)}))};
}
function initial(sessionId,steps){
  const active=require('./crew').enabled(sessionId)?require('./crew').collaborationContext(sessionId).run:null;
  const latest=db.prepare("SELECT content FROM messages WHERE session_id=? AND role='user' ORDER BY id DESC LIMIT 1").get(sessionId)?.content??'';
  const state=structuredClone(active?.requirementDraft??capture(sessionId,latest));
  if(state.items.length===1)state.items[0].step_ids=steps.map(step=>step.id);
  return state;
}
function load(sessionId){return JSON.parse(db.prepare('SELECT requirement_state FROM workspace_plans WHERE session_id=?').get(sessionId)?.requirement_state??'{}');}
function save(sessionId,state){db.prepare('UPDATE workspace_plans SET requirement_state=? WHERE session_id=?').run(JSON.stringify(state),sessionId);}
function apply(sessionId,updates,steps){
  if(updates===undefined)return;
  if(!Array.isArray(updates)||updates.length>50)fail('requirements must be a bounded list of requirement ID updates.','INVALID_REQUIREMENTS');
  const state=load(sessionId),ids=new Set(steps.map(step=>step.id)),seen=new Set();
  for(const update of updates){
    if(!update||Object.keys(update).some(key=>!['id','step_ids','status','note'].includes(key))||seen.has(update.id))fail('Use each requirement ID once; source text and machine checks cannot be replaced.','INVALID_REQUIREMENTS');
    seen.add(update.id);const item=state.items?.find(item=>item.id===update.id);if(!item)fail('Unknown requirement ID. Read the saved plan.','INVALID_REQUIREMENTS');
    if(update.step_ids!==undefined){if(!Array.isArray(update.step_ids)||!update.step_ids.length||update.step_ids.length>50||new Set(update.step_ids).size!==update.step_ids.length||update.step_ids.some(id=>!Number.isSafeInteger(id)||!ids.has(id)))fail('Map requirements to existing step IDs in this chat.','INVALID_REQUIREMENTS');item.step_ids=update.step_ids;}
    if(update.status!==undefined){
      if(!['pending','blocked','skipped'].includes(update.status))fail('Requirement outcomes are derived from evidence. Use pending, blocked or skipped; never assert passed.','INVALID_REQUIREMENTS');
      if(update.status!=='pending'&&(typeof update.note!=='string'||!update.note.trim()))fail('Blocked or skipped requirements need a reason.','INVALID_REQUIREMENTS');
      item.override=update.status==='pending'?null:update.status;
    }
    if(update.note!==undefined){if(typeof update.note!=='string'||update.note.length>600)fail('Requirement notes have a 600-character limit.','INVALID_REQUIREMENTS');item.note=update.note;}
  }
  save(sessionId,state);
}
function evaluate(sessionId,steps){
  const state=load(sessionId);if(!state.items?.length)return {items:[],total:0,complete:true,verified:0,reported:0,skipped:0,unmet:[]};
  const stepMap=new Map(steps.map(step=>[step.id,step]));
  const tasks=db.prepare('SELECT t.*,m.profile,q.state quality,q.checks,q.records,q.review FROM crew_tasks t JOIN crews c ON c.id=t.crew_id LEFT JOIN crew_members m ON m.crew_id=t.crew_id AND m.name=t.owner LEFT JOIN crew_quality q ON q.task_id=t.id WHERE c.session_id=?').all(sessionId)
    .filter(task=>stepMap.has(task.plan_step_id)||steps.some(step=>step.crew_task_ids?.includes(task.id)));
  const taskIds=new Set(tasks.map(task=>task.id));
  const events=db.prepare('SELECT id,kind,task_id,detail FROM workspace_plan_events WHERE session_id=? AND id>? ORDER BY id').all(sessionId,state.after??0).map(event=>({...event,data:JSON.parse(event.detail)}));
  const ev=(kind)=>events.filter(event=>event.kind===kind&&(!event.task_id||taskIds.has(event.task_id)));
  const editsScope=task=>task.write_scope!=='[]'||JSON.parse(task.checks??'[]').length>0;
  const verifiedTasks=new Map();
  const done=task=>{
    if(!verifiedTasks.has(task.id)){let passed=task.status==='completed'&&task.quality==='passed';
      if(passed&&editsScope(task))try{const q=require('./crewQuality');passed=Boolean(q.row(task.id)?.fingerprint&&q.row(task.id).fingerprint===q.fingerprint(sessionId,task.id));}catch{passed=false;}
      verifiedTasks.set(task.id,passed);}
    return verifiedTasks.get(task.id);
  };
  const edits=tasks.filter(task=>task.write_scope!=='[]');
  const observation=check=>{
    let pass=false,detail='Not exercised.';
    if(check.kind==='proposal'){const rows=db.prepare("SELECT p.task_id FROM crew_task_proposals p JOIN crews c ON c.id=p.crew_id WHERE c.session_id=? AND p.author<>'lead' AND p.status='approved'").all(sessionId);pass=rows.some(row=>taskIds.has(row.task_id));}
    if(check.kind==='dependency_wait')pass=ev('dependent_started').some(start=>ev('dependency_wait').some(wait=>wait.task_id===start.task_id&&wait.id<start.id)&&tasks.some(task=>task.id===start.task_id&&done(task)));
    if(check.kind==='resume'||check.kind==='engine_restart')pass=ev('resume_finished').some(event=>tasks.some(task=>task.id===event.task_id&&done(task))&&event.data.same_child&&event.data.same_copy&&event.data.same_limits&&event.data.usage_retained&&(!check.private_write||event.data.private_write)&&(check.kind!=='engine_restart'||event.data.engine_changed));
    if(check.kind==='review')pass=edits.length>0&&edits.every(task=>done(task)&&JSON.parse(task.review??'null')?.verdict==='approved');
    if(check.kind==='acceptance')pass=edits.length>0&&edits.every(task=>done(task)&&JSON.parse(task.checks??'[]').length>0&&JSON.parse(task.records??'[]').some(record=>record.stage==='merged'&&record.status==='passed'));
    if(check.kind==='auto_complete')pass=edits.length>0&&edits.every(task=>done(task)&&ev('auto_completed').some(event=>event.task_id===task.id));
    if(check.kind==='cleanup_while_waiting')pass=ev('cleanup_while_waiting').length>0;
    if(check.kind==='message_round_trip')pass=ev('lead_reply_delivered').some(event=>ev('member_message').some(message=>message.data.message_id===event.data.in_reply_to&&message.id<event.id));
    if(check.kind==='command')pass=ev('command').some(event=>event.data.scope==='main'&&event.data.exit_code===0&&event.data.command.trim()===check.command.trim());
    if(check.kind==='fresh_workspace'){
      const root=require('./toolPermissions').sessionProject(sessionId)?.root_path;pass=!check.existed&&Boolean(root&&fs.existsSync(path.join(root,check.path)));
      detail=check.existed?`${check.path} already existed at request start; clean creation was not tested.`:pass?'Created from an absent path.':'Requested path has not been created.';
    }
    if(check.kind==='research_count'){
      const read=tasks.filter(task=>task.profile==='research');const completed=read.filter(done);
      pass=read.length===check.count&&completed.length===check.count&&(!check.one_member||new Set(read.map(task=>task.child_session_id)).size===1);
      if(pass&&check.sequential){let active=0;for(const event of events.filter(event=>read.some(task=>task.id===event.task_id)&&['assignment_started','assignment_settled'].includes(event.kind))){active+=event.kind==='assignment_started'?1:-1;if(active>1)pass=false;}}
      detail=`Requested ${check.count}; created ${read.length}, completed ${completed.length}, child sessions ${new Set(completed.map(task=>task.child_session_id)).size}.`;
    }
    return {kind:check.kind,passed:pass,detail:pass&&detail==='Not exercised.'?'Runtime evidence recorded.':detail};
  };
  const items=state.items.map(item=>{
    const mapped=item.step_ids.length>0&&item.step_ids.every(id=>stepMap.has(id));
    const proof=item.checks.map(observation),verified=proof.length>0&&proof.every(check=>check.passed);
    const stepsDone=mapped&&item.step_ids.every(id=>stepMap.get(id).status==='completed');
    const status=item.override??(!mapped?'unmapped':proof.length?verified?'verified':'not_exercised':stepsDone?'reported':'pending');
    return {id:item.id,text:item.text,step_ids:item.step_ids,status,note:item.note,checks:proof};
  });
  return {items,total:items.length,verified:items.filter(item=>item.status==='verified').length,reported:items.filter(item=>item.status==='reported').length,skipped:items.filter(item=>item.status==='skipped').length,
    complete:items.every(item=>['verified','reported'].includes(item.status)),unmet:items.filter(item=>!['verified','reported'].includes(item.status)).map(item=>({id:item.id,status:item.status,text:item.text.slice(0,160)}))};
}
function assertMapped(sessionId){
  const state=load(sessionId);
  const run=require('./crew').enabled(sessionId)?require('./crew').collaborationContext(sessionId).run:null;
  const request=run?.requirementDraft?.source;
  if(state.source&&request&&request!==state.source&&!run.resumedPlan&&!/^\s*@crew\s+(?:continue|resume|recover|finish|proceed|retry)\b/i.test(request))fail('This plan belongs to a different request. Use an authorized plan transition so the new request requirements are retained and mapped before dispatch.','PLAN_REQUIREMENTS_REQUEST_CHANGED');
  const ids=new Set(db.prepare('SELECT id FROM workspace_plan_steps WHERE session_id=?').all(sessionId).map(step=>step.id));const missing=state.items?.filter(item=>!item.step_ids.length||item.step_ids.some(id=>!ids.has(id)))??[];
  if(missing.length)fail('Map every requested requirement to plan steps before dispatch: '+missing.map(item=>item.id).join(', '),'PLAN_REQUIREMENTS_UNMAPPED');
  if(state.items?.some(item=>item.checks.some(check=>check.kind==='fresh_workspace'&&check.existed)))fail('The requested new folder existed at request start. Preserve it; agree on a fresh target rather than claiming clean creation or deleting existing files.','PLAN_WORKSPACE_NOT_FRESH');
}
function assertCompletion(sessionId,steps,completedIds){
  const coverage=evaluate(sessionId,steps);
  const blocked=coverage.items.filter(item=>item.step_ids.some(id=>completedIds.has(id))&&(item.status==='skipped'||item.status==='blocked'||item.checks.length&&!['verified'].includes(item.status)));
  if(blocked.length||steps.length&&steps.every(step=>step.status==='completed')&&!coverage.complete)fail('Requested work is not verified: '+(blocked.length?blocked:coverage.unmet).map(item=>`${item.id} (${item.status})`).join(', ')+'. Skipped or unexercised requirements are not passed.');
}
function command(sessionId,args,result,root,privateRoot){
  if(result?.exitCode!==0||typeof args.command!=='string'||require('./testVerification').verificationConcern(result,args.command))return;
  record(sessionId,'command',null,{command:args.command,cwd:args.cwd??'.',exit_code:0,scope:!privateRoot||path.resolve(privateRoot)===path.resolve(root??privateRoot)?'main':'private'});
}
module.exports={capture,initial,save,load,apply,evaluate,assertMapped,assertCompletion,record,command};
