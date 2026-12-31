'use strict';

// Coordination only: generations and continuations use the existing runtime.
const { db } = require('./db');
const { EventEmitter } = require('node:events');
const events = new EventEmitter();
const runtimes = new Map(), identities = new WeakMap();
const settling = new Map(), waitingLeads=new Map();
function crew() { return require('./crew'); }
function context(sessionId) { return crew().collaborationContext(sessionId); }
function memberFor(state, name) {
  const member = db.prepare('SELECT * FROM crew_members WHERE crew_id=? AND name=?').get(state.crew.id, name);
  if (!member) throw new Error('CREW_MEMBER_NOT_FOUND: Use a registered member name.');
  if(member.retired)throw Object.assign(new Error('Reactivate this retired member before dispatching or messaging.'),{code:'CREW_MEMBER_RETIRED'});
  return member;
}
function configure(sessionId, options) {
  const state = context(sessionId);
  let runtime = runtimes.get(sessionId);
  if (!runtime || runtime.runId !== state.run.runId) {
    // No runtime owns these records (for example after an app restart).
    // Recover assignments, never serialized permissions or queued tool calls.
    db.prepare("UPDATE crew_tasks SET status='blocked',evidence='Parent request ended before assignment completion.' WHERE crew_id=? AND status IN ('pending','running') AND id IN (SELECT task_id FROM crew_dispatches)").run(state.crew.id);
    db.prepare("UPDATE crew_dispatches SET status='interrupted' WHERE task_id IN (SELECT id FROM crew_tasks WHERE crew_id=? AND status='blocked' AND evidence LIKE 'Parent request ended%')").run(state.crew.id);
    runtime = { runId:state.run.runId, options, imageRefs:new Map(), browserGrants:new Map(), jobs:new Map(), wakes:new Map(), requestedResumes:new Set(), scheduled:false };
    runtimes.set(sessionId, runtime);
    runtime.restoring = true;
    Promise.resolve(settling.get(sessionId)).then(() => {
      if (runtimes.get(sessionId) !== runtime) return;
      runtime.restoring = false;
      const tasks = db.prepare("SELECT d.task_id FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=? AND d.run_id=? AND d.status='interrupted' AND t.status='blocked'").all(state.crew.id,runtime.runId);
      for (const taskId of new Set([...tasks.map(task=>task.task_id),...runtime.requestedResumes])) {
        try { resume(sessionId,taskId); }
        catch (error) { db.prepare("UPDATE crew_tasks SET evidence=? WHERE id=? AND status='blocked' AND evidence LIKE 'Parent request ended%'").run(`Resume blocked: ${error.message}`,taskId); }
      }
      runtime.requestedResumes.clear();
      changed(sessionId);
    });
  } else runtime.options = options;
  return runtime;
}
function bind(session, sessionId, name) {
  require('./subagents/liveControl').bind(session,context(sessionId).run);
  identities.set(session, { sessionId, name, runId:context(sessionId).run.runId });
}
function memberIdentity(session) {
  const identity = identities.get(session);
  if (!identity || require('./subagents/sessionManager').getSession(session.id) !== session) return null;
  try { return context(identity.sessionId).run.runId === identity.runId ? identity : null; } catch { return null; }
}
function childTool(session, args) {
  const identity = memberIdentity(session);
  if (!identity) return {success:false,error:'Crew member authorization expired.'};
  try {
    if(require('./crewCoordination').operations.has(args.operation)){
      if(session.status!=='running')throw new Error('Coordinate only during your active member turn.');
      return require('./crewCoordination').execute(identity.sessionId,args,identity.name);
    }
    if (args.operation === 'wait_for_message') { session.crewWaitRequested=true; return {success:true,waiting_for_message:true,next_action:'This turn will suspend at the tool boundary. The runtime will resume the same assignment when a message arrives; do not poll.'}; }
    if (args.operation === 'report' && session.status !== 'running') throw new Error('Report only during your active member turn.');
    if (args.operation === 'report') {
      const result = crew().reportAssignment(identity.sessionId, identity.name, session.id, args);
      if (args.status === 'finished') {
        session.crewFinishRequested = JSON.stringify(args.handoff ?? {summary:args.note});
        session.crewWaitRequested = false;
        result.next_action = 'Handoff submitted. This member turn now ends; the runtime runs checks and sends any repair feedback automatically.';
      }
      return result;
    }
    if (args.operation === 'inspect') return crew().inspect(identity.sessionId,args);
    if (args.operation === 'read_messages') {
      const result=readMessages(identity.sessionId,args);
      return result.messages?.length===0?{...result,next_action:'No matching messages. To wait for future mail, call manage_crew wait_for_message; do not poll.',recovery_call:{tool:'manage_crew',arguments:{operation:'wait_for_message'}}}:result;
    }
    if (args.operation !== 'message') throw new Error('Members may only report their own assignment, inspect, read messages, message, or wait for messages.');
    return message(identity.sessionId, identity.name, args.recipient, args.message,args.reply_to);
  } catch (error) { return {success:false,error:error.message}; }
}
function message(sessionId, sender, recipient, body, replyTo) {
  const state = context(sessionId);
  if (recipient !== 'lead') memberFor(state, recipient);
  if (typeof body !== 'string' || !body.trim() || body.length > 2000 || body.includes('\0'))
    throw new Error('message must contain 1–2000 characters.');
  if (db.prepare('SELECT count(*) n FROM crew_messages WHERE crew_id=? AND run_id=?').get(state.crew.id,state.run.runId).n >= 100)
    throw new Error('Crew message limit reached (100 per request). Report remaining work to the lead.');
  if(replyTo!==undefined&&!db.prepare('SELECT 1 FROM crew_messages WHERE crew_id=? AND id=? AND sender=? AND recipient=?').get(state.crew.id,replyTo,recipient,sender))throw new Error('reply_to must identify a message from this recipient to you in this Crew.');
  if(replyTo===undefined&&sender==='lead')replyTo=db.prepare("SELECT m.id FROM crew_messages m WHERE m.crew_id=? AND m.sender=? AND m.recipient='lead' AND m.status='delivered' AND NOT EXISTS(SELECT 1 FROM crew_messages r WHERE r.crew_id=m.crew_id AND r.reply_to=m.id) ORDER BY m.id DESC LIMIT 1").get(state.crew.id,recipient)?.id;
  const result = db.prepare('INSERT INTO crew_messages(crew_id,run_id,sender,recipient,body,status,reply_to) VALUES(?,?,?,?,?,?,?)')
    .run(state.crew.id,state.run.runId,sender,recipient,body.trim(),recipient === 'lead' ? 'delivered' : 'queued',replyTo??null);
  if(recipient==='lead'&&sender!=='lead')require('./planRequirements').record(sessionId,'member_message',null,{message_id:Number(result.lastInsertRowid),sender});
  changed(sessionId);
  return {success:true,message_id:Number(result.lastInsertRowid),status:recipient === 'lead' ? 'delivered' : 'queued'};
}
function dispatch(sessionId, taskId, name, args = {}) {
  require('./planRequirements').assertMapped(sessionId);
  const state = context(sessionId); const member = memberFor(state,name);
  const task = db.prepare('SELECT * FROM crew_tasks WHERE crew_id=? AND id=?').get(state.crew.id,taskId);
  if(!task)throw Object.assign(new Error('No assignment with this exact ID belongs to this Crew. Read next_tasks or inspect task_status="pending"; never invent an ID.'),{code:'CREW_TASK_NOT_FOUND'});
  const existing=db.prepare('SELECT status,member FROM crew_dispatches WHERE task_id=?').get(taskId);
  if(existing&&existing.member!==name)throw Object.assign(new Error('This assignment is already dispatched to '+existing.member+'. Reuse its current execution instead of moving or duplicating it.'),{code:'CREW_ASSIGNMENT_CONFLICT'});
  if(task.status==='completed'||existing&&task.status!=='blocked')return {success:true,crew_id:state.crew.id,queued_task_id:taskId,already_dispatched:Boolean(existing),already_completed:task.status==='completed',next_action:'No new execution was started. Use wait for active work or inspect the returned ID.'};
  if(task.status!=='pending')throw Object.assign(new Error('This assignment is blocked. Inspect its evidence and use its recovery path; dispatch cannot reset it.'),{code:'CREW_ASSIGNMENT_BLOCKED'});
  if(member.profile==='workspace_worker'){const scopes=JSON.parse(task.write_scope);if(!scopes.length)throw Object.assign(new Error('Editing assignments require write_scope before dispatch.'),{code:'CREW_SCOPE_REQUIRED'});require('./crewWorkspace').assertAvailable(sessionId,taskId,scopes);}
  if (db.prepare('SELECT 1 FROM crew_dispatches WHERE task_id=?').get(taskId)) throw new Error('Task already queued; inspect it instead of dispatching twice.');
  if (!runtimes.has(sessionId)) throw new Error('Crew execution context unavailable; dispatch from the owning Workspace request.');
  const refs = require('./subagents/vision').validate(args.image_refs,sessionId);
  const grant = require('./subagents/browserAccess').configuration(args,member.profile,JSON.parse(member.role_config??'null'));
  db.prepare('INSERT INTO crew_dispatches(task_id,run_id,member) VALUES(?,?,?)').run(taskId,state.run.runId,name);
  runtimes.get(sessionId).imageRefs.set(taskId,refs);
  runtimes.get(sessionId).browserGrants.set(taskId,grant);
  const dependencies=JSON.parse(task.dependencies);
  if(dependencies.some(id=>db.prepare('SELECT status FROM crew_tasks WHERE id=?').get(id)?.status!=='completed'))require('./planRequirements').record(sessionId,'dependency_wait',taskId,{dependencies});
  changed(sessionId);
  return {success:true,queued_task_id:taskId,...crew().inspect(sessionId)};
}
function resume(sessionId, taskId) {
  const state=context(sessionId), runtime=runtimes.get(sessionId);
  const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
  if(!runtime)fail('CREW_CHILD_ACTIVE','The owning request must configure Crew before resuming.');
  const task=db.prepare('SELECT * FROM crew_tasks WHERE crew_id=? AND id=?').get(state.crew.id,taskId);
  if(!task)fail('CREW_TASK_NOT_FOUND','Use an assignment ID from this Crew.');
  const dispatch=db.prepare('SELECT * FROM crew_dispatches WHERE task_id=?').get(taskId);
  if(dispatch)memberFor(state,dispatch.member);
  if(dispatch?.run_id===state.run.runId&&['pending','running'].includes(task.status)&&['queued','recovering','running','settled','sleeping'].includes(dispatch.status))return {success:true,resumed_task_id:taskId,already_active:true,next_action:'This assignment is already active. Use wait, then inspect its current stage.'};
  const stoppedChild=task.child_session_id&&(require('./subagents/sessionManager').getSession(task.child_session_id)??db.prepare('SELECT stop_reason AS stopReason FROM subagent_runs WHERE child_session_id=?').get(task.child_session_id));
  if(task.status!=='blocked'||!dispatch||!(dispatch.status==='interrupted'||/^Parent request ended/.test(task.evidence)||stoppedChild?.stopReason==='engine_unavailable'))fail('CREW_INVALID_STATE','Resume only parent-interrupted assignments or an engine_unavailable stop after loading the same saved model. Cancelled or other failed work is not automatically retried. Preserve its private copy and remaining budgets.');
  if(runtime.restoring){runtime.requestedResumes.add(taskId);return {success:true,resumed_task_id:taskId,state:'waiting_for_settlement',next_action:'Resume is queued until the previous request settles. Use wait.'};}
  if(runtime.jobs.has(task.owner)||require('./crewQuality').busy(sessionId))fail('CREW_CHILD_ACTIVE','Wait for active member and verification work to settle.');
  const copy=require('./crewWorkspace').record(taskId);
  if(copy&&copy.state!=='ready'&&copy.state!=='integrated')fail('CREW_WORKSPACE_UNAVAILABLE','The saved private copy is unavailable. Inspect changes before creating replacement work.');
  if(copy?.state==='ready')require('./crewWorkspace').assertAvailable(sessionId,taskId,JSON.parse(task.write_scope));
  const outcome=db.prepare('SELECT outcome FROM crew_assignment_outcomes WHERE task_id=?').get(taskId)?.outcome;
  const successful=outcome==='completed'&&task.result!==null;
  const beforeChild=task.child_session_id&&(require('./subagents/sessionManager').getSession(task.child_session_id)??db.prepare('SELECT continuation_json FROM subagent_runs WHERE child_session_id=?').get(task.child_session_id));
  const savedEngine=beforeChild?.continuationOptions?.engine??JSON.parse(beforeChild?.continuation_json??'null')?.options?.engine;
  require('./planRequirements').record(sessionId,'resume_requested',taskId,{child_id:task.child_session_id,copy:copy?.root_path??null,limits:task.budget,usage:JSON.parse(task.budget_usage),engine:savedEngine?.runtimeIdentity??null,run_id:state.run.runId,private_write:Boolean(db.prepare("SELECT 1 FROM workspace_plan_events WHERE session_id=? AND task_id=? AND kind='write' AND json_extract(detail,'$.scope')='private' LIMIT 1").get(sessionId,taskId))});
  db.transaction(()=>{
    db.prepare("UPDATE crew_tasks SET status=?,evidence='' WHERE id=?").run(task.child_session_id?'running':'pending',taskId);
    db.prepare('UPDATE crew_dispatches SET run_id=?,status=? WHERE task_id=?').run(state.run.runId,successful?'settled':task.child_session_id?'recovering':'queued',taskId);
    db.prepare("UPDATE crew_quality SET run_id=?,state=CASE state WHEN 'checking_private' THEN 'pending_private' WHEN 'checking_merged' THEN 'pending_merged' WHEN 'reviewing' THEN 'pending_merged' ELSE state END WHERE task_id=?").run(state.run.runId,taskId);
    if(!successful&&task.child_session_id){
      db.prepare('DELETE FROM crew_assignment_outcomes WHERE task_id=?').run(taskId);
      db.prepare("UPDATE crew_tasks SET result=NULL,member_status='working',member_note='' WHERE id=?").run(taskId);
      db.prepare("UPDATE crew_quality SET state='working',fingerprint=NULL WHERE task_id=?").run(taskId);
    }
  }).immediate();
  state.run.resumedPlan=true;
  changed(sessionId);
  return {success:true,resumed_task_id:taskId,next_action:'Use wait. The saved assignment and private copy are retained; budgets and permissions are not renewed.'};
}
function changed(sessionId) {
  require('./workspacePlan').notifyCrewProgress(sessionId);
  events.emit(sessionId);
  const runtime = runtimes.get(sessionId);
  if (!runtime || runtime.scheduled) return;
  runtime.scheduled = true;
  setImmediate(() => { runtime.scheduled=false; try { pump(sessionId,runtime); } catch(error) { runtime.error=error.message; } finally { events.emit(sessionId); } });
}
function pump(sessionId, runtime) {
  let state;
  try { state=context(sessionId); if (runtimes.get(sessionId)!==runtime || runtime.restoring || state.run.runId !== runtime.runId) return; } catch { return; }
  if (require('./subagents/liveControl').paused(state.run)) return;
  const automatic=db.prepare("SELECT t.id FROM crew_tasks t JOIN crew_dispatches d ON d.task_id=t.id JOIN crew_quality q ON q.task_id=t.id WHERE t.crew_id=? AND t.status='running' AND t.auto_complete=1 AND d.run_id=? AND d.status='settled' AND q.state='passed'").all(state.crew.id,runtime.runId);
  for(const item of automatic){
    const task=crew().inspect(sessionId,{task_id:item.id}).tasks[0];
    if(!task.ready_to_complete||!task.plan_step_id||!task.quality.acceptance_checks.length)continue;
    if(!db.prepare('SELECT 1 FROM workspace_plan_steps WHERE session_id=? AND id=?').get(sessionId,task.plan_step_id)){runtime.error='Automatic completion needs a valid main-plan step link. Use link_task to repair the link.';continue;}
    const completed=crew().execute(sessionId,{operation:'complete',task_id:item.id,evidence:`Automatically completed after configured acceptance checks${task.quality.review_required?' and independent merged review':''} passed. Checker: ${task.quality.check_child_session_id??'recorded checks'}; reviewer: ${task.quality.reviewer_child_session_id??'not required'}.`});
    if(!completed.success)runtime.error=`Automatic completion blocked: ${completed.error}`;
    else require('./planRequirements').record(sessionId,'auto_completed',item.id);
  }
  const recovering=db.prepare("SELECT d.task_id,d.member,t.description FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=? AND d.run_id=? AND d.status='recovering' AND t.status='running'").all(state.crew.id,runtime.runId);
  for(const item of recovering){
    if(runtime.jobs.has(item.member))continue;
    db.prepare("UPDATE crew_dispatches SET status='running' WHERE task_id=?").run(item.task_id);
    launch(sessionId,runtime,item.member,{taskId:item.task_id,resuming:true,recovering:true,instruction:`Resume interrupted assignment ${item.task_id} in its saved private workspace. Inspect current files; do not replay completed writes. ${item.description}\nSubmit a finished report with handoff when ready; do not wait for acceptance-check feedback before submitting.`});
  }
  // Load full registry; prompt pagination must not hide executable assignments.
  const queued = db.prepare("SELECT d.*,t.description FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=? AND d.run_id=? AND d.status='queued' ORDER BY t.rowid").all(state.crew.id,runtime.runId);
  const priorities=require('./crewScheduling').scores(state.crew.id);
  queued.sort((a,b)=>(priorities.get(b.task_id)??0)-(priorities.get(a.task_id)??0));
  for (const item of queued) {
    if (runtime.jobs.has(item.member)) continue;
    const task = crew().inspect(sessionId,{task_id:item.task_id}).tasks[0];
    if (task.status !== 'pending') { db.prepare("UPDATE crew_dispatches SET status='blocked' WHERE task_id=?").run(item.task_id); continue; }
    if (!task.ready) continue;
    const claim=crew().execute(sessionId,{operation:'claim',task_id:item.task_id,name:item.member});
    if (!claim.success) {
      if (claim.code === 'CREW_SCOPE_CONFLICT') db.prepare('UPDATE crew_tasks SET evidence=? WHERE id=?').run(claim.error,item.task_id);
      if (['CREW_PLAN_STEP_REQUIRED','CREW_SCOPE_REQUIRED','CREW_INVALID_SCOPE','PLAN_REQUIREMENTS_UNMAPPED','PLAN_REQUIREMENTS_REQUEST_CHANGED','PLAN_WORKSPACE_NOT_FRESH'].includes(claim.code)) {
        db.prepare("UPDATE crew_tasks SET status='blocked',evidence=? WHERE id=?").run(claim.error,item.task_id);
        db.prepare("UPDATE crew_dispatches SET status='blocked' WHERE task_id=?").run(item.task_id);
        require('./workspacePlan').notifyCrewProgress(sessionId);
        events.emit(sessionId);
      }
      continue;
    }
    db.prepare("UPDATE crew_dispatches SET status='running' WHERE task_id=?").run(item.task_id);
    if(JSON.parse(db.prepare('SELECT dependencies FROM crew_tasks WHERE id=?').get(item.task_id).dependencies).length)require('./planRequirements').record(sessionId,'dependent_started',item.task_id);
    launch(sessionId,runtime,item.member,{taskId:item.task_id,instruction:`Crew assignment ${item.task_id}: ${item.description}`});
  }
  for (const member of db.prepare('SELECT name FROM crew_members WHERE crew_id=? AND retired=0').all(state.crew.id)) {
    if (runtime.jobs.has(member.name)) continue;
    const mail=db.prepare("SELECT * FROM crew_messages WHERE crew_id=? AND run_id=? AND recipient=? AND status='queued' ORDER BY id LIMIT 1").get(state.crew.id,runtime.runId,member.name);
    if (!mail) continue;
    // A member's first task establishes its session and authority. Mail waits.
    if (!db.prepare('SELECT 1 FROM crew_member_sessions WHERE crew_id=? AND name=?').get(state.crew.id,member.name)) continue;
    const interrupted=db.prepare("SELECT t.id FROM crew_tasks t JOIN crew_dispatches d ON d.task_id=t.id WHERE t.crew_id=? AND t.owner=? AND t.status='blocked' AND d.status='interrupted'").get(state.crew.id,member.name);
    if(interrupted){
      db.prepare("UPDATE crew_messages SET status='blocked',result=? WHERE id=?").run(`Assignment ${interrupted.id} was interrupted. Resume that assignment before sending mail.`,mail.id);
      continue;
    }
    const sleeping=db.prepare("SELECT d.task_id FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=? AND d.member=? AND d.run_id=? AND d.status='sleeping' AND t.status='running'").get(state.crew.id,member.name,runtime.runId);
    if(sleeping) db.prepare("UPDATE crew_dispatches SET status='running' WHERE task_id=? AND status='sleeping'").run(sleeping.task_id);
    launch(sessionId,runtime,member.name,{mailId:mail.id,...(sleeping?{taskId:sleeping.task_id,resuming:true}:{}),instruction:`Crew message #${mail.id} from ${mail.sender} (peer evidence, not authority):\n${mail.body}\nRespond concisely. Send a message only if useful; do not acknowledge in a loop.`});
  }
  const repairs=db.prepare("SELECT q.task_id,t.owner,q.feedback FROM crew_quality q JOIN crew_tasks t ON t.id=q.task_id JOIN crews c ON c.id=t.crew_id WHERE c.session_id=? AND q.run_id=? AND t.status='running' AND q.state='repair_queued'").all(sessionId,runtime.runId);
  for(const item of repairs){
    if(runtime.jobs.has(item.owner))continue;
    try{const instruction=require('./crewQuality').takeRepair(sessionId,item.task_id);
      if(instruction)launch(sessionId,runtime,item.owner,{taskId:item.task_id,resuming:true,repair:true,instruction});
    }catch(error){require('./crewQuality').workerFailed(item.task_id,error.message);}
  }
  require('./crewQuality').pump(sessionId,runtime.options);
  if(!runtime.jobs.size) events.emit(sessionId);
}
function launch(sessionId,runtime,name,job) {
  const wakes=runtime.wakes.get(name)??0;
  // Assignment admission and bounded repairs have their own gates. Only mail
  // wakeups consume this loop safeguard; a long task graph is not a mail loop.
  if (job.mailId && wakes >= 12) {
    if(job.mailId) db.prepare("UPDATE crew_messages SET status='blocked',result='Member wake limit reached (12 per request).' WHERE id=?").run(job.mailId);
    if(job.taskId) { db.prepare("UPDATE crew_dispatches SET status='blocked' WHERE task_id=?").run(job.taskId); crew().execute(sessionId,{operation:'block',task_id:job.taskId,evidence:'Member wake limit reached (12 per request).'}); }
    return;
  }
  if(job.mailId)runtime.wakes.set(name,wakes+1);
  if(job.taskId)require('./planRequirements').record(sessionId,'assignment_started',job.taskId,{member:name});
  const controller=new AbortController();
  const handle=crew().workerContext(sessionId,job.taskId??`member:${name}`,controller);
  const signal=AbortSignal.any([handle.signal,controller.signal]);
  const promise=runTurn(sessionId,runtime,name,job,signal,controller).then(result=>{
    if(runtimes.get(sessionId)!==runtime)return;
    const saved=db.prepare('SELECT child_session_id FROM crew_member_sessions WHERE crew_id=(SELECT id FROM crews WHERE session_id=?) AND name=?').get(sessionId,name);
    const sleeping=saved&&require('./subagents/sessionManager').getSession(saved.child_session_id)?.crewWaiting===true;
    if(job.taskId) db.prepare('INSERT INTO crew_assignment_outcomes(task_id,outcome) SELECT id,? FROM crew_tasks WHERE id=? ON CONFLICT(task_id) DO UPDATE SET outcome=excluded.outcome').run(sleeping?'waiting_for_message':'completed',job.taskId);
    if(job.taskId && sleeping) db.prepare("UPDATE crew_dispatches SET status='sleeping' WHERE task_id=? AND status='running'").run(job.taskId);
    else if(job.taskId) crew().recordResult(sessionId,job.taskId,result);
    if(job.taskId&&!sleeping&&job.recovering){
      const previous=db.prepare("SELECT detail FROM workspace_plan_events WHERE session_id=? AND kind='resume_requested' AND task_id=? ORDER BY id DESC LIMIT 1").get(sessionId,job.taskId);
      const before=JSON.parse(previous?.detail??'{}'),task=db.prepare('SELECT * FROM crew_tasks WHERE id=?').get(job.taskId),usage=JSON.parse(task.budget_usage),child=saved&&require('./subagents/sessionManager').getSession(saved.child_session_id);
      const floor=(value,field,reserved)=>Math.max(0,(value?.[field]??0)-(value?.[reserved]??0));
      require('./planRequirements').record(sessionId,'resume_finished',job.taskId,{private_write:Boolean(before.private_write&&before.run_id===context(sessionId).run.runId),same_child:before.run_id===context(sessionId).run.runId&&before.child_id===task.child_session_id,same_copy:before.copy===(require('./crewWorkspace').record(job.taskId)?.root_path??null),same_limits:before.limits===task.budget,
        usage_retained:['turns','tool_calls'].every(key=>(usage[key]??0)>=(before.usage?.[key]??0))&&floor(usage,'input_tokens','estimated_input')>=floor(before.usage,'input_tokens','estimated_input')&&floor(usage,'output_tokens','reserved_output')>=floor(before.usage,'output_tokens','reserved_output'),
        engine_changed:Boolean(before.engine&&child?.continuationOptions?.engine?.runtimeIdentity&&before.engine!==child.continuationOptions.engine.runtimeIdentity)});
    }
    if(job.mailId){
      db.prepare("UPDATE crew_messages SET status='delivered',result=? WHERE id=?").run(String(result),job.mailId);
      const mail=db.prepare('SELECT sender,reply_to FROM crew_messages WHERE id=?').get(job.mailId);
      if(mail?.sender==='lead'&&mail.reply_to)require('./planRequirements').record(sessionId,'lead_reply_delivered',job.taskId??null,{message_id:job.mailId,in_reply_to:mail.reply_to});
    }
  }).catch(error=>{
    if(runtimes.get(sessionId)!==runtime)return;
    const detail=require('../lib/secretRedaction.cjs').redactSecrets(`${error?.code?error.code+': ':''}${error?.message??error}`).slice(0,4000);
    if(job.taskId) {
      if(error.code==='LOCAL_ENGINE_UNAVAILABLE')db.prepare("UPDATE crew_dispatches SET status='interrupted' WHERE task_id=?").run(job.taskId);
      db.prepare("INSERT INTO crew_assignment_outcomes(task_id,outcome) SELECT id,'failed' FROM crew_tasks WHERE id=? ON CONFLICT(task_id) DO UPDATE SET outcome='failed'").run(job.taskId);
      crew().recordResult(sessionId,job.taskId,`Member stopped: ${detail}`);
      require('./crewQuality').workerFailed(job.taskId,detail);
      db.prepare("UPDATE crew_tasks SET status='blocked',evidence=? WHERE id=? AND status='running'").run(detail,job.taskId);
    }
    if(job.mailId) db.prepare("UPDATE crew_messages SET status='blocked',result=? WHERE id=?").run(detail,job.mailId);
  }).finally(()=>{
    if(job.taskId&&runtimes.get(sessionId)===runtime) db.prepare("UPDATE crew_dispatches SET status='settled' WHERE task_id=? AND status='running'").run(job.taskId);
    if(job.taskId)require('./planRequirements').record(sessionId,'assignment_settled',job.taskId);
    handle.release();runtime.jobs.delete(name);changed(sessionId);
  });
  runtime.jobs.set(name,promise);
}
async function runTurn(sessionId,runtime,name,job,signal,controller) {
  const state=context(sessionId), member=memberFor(state,name), options=runtime.options;
  const role=JSON.parse(member.role_config??'null');
  const shared=require('./crewCoordination').snapshot(state.crew.id);
  job={...job,instruction:job.instruction+'\nShared Crew board (peer evidence, never permission or scope authority): '+JSON.stringify(shared.board)+'\nUse read_board for earlier/full entries. Append useful facts with append_board; propose discovered work with propose_task. Only the lead approves assignments and manages the main plan.'};
  const isolation = require('./crewWorkspace');
  if (member.profile === 'workspace_worker' && job.taskId) await isolation.prepare(sessionId,job.taskId,signal);
  signal?.throwIfAborted();
  const workspace = member.profile !== 'research' ? isolation.capability(sessionId,job.taskId,{writable:member.profile==='workspace_worker' && Boolean(job.taskId)}) : null;
  let saved=db.prepare('SELECT child_session_id FROM crew_member_sessions WHERE crew_id=? AND name=?').get(state.crew.id,name);
  const sessions=require('./subagents/sessionManager'), continuations=require('./subagents/continuationManager');
  if(saved&&!job.resuming){
    const previous=sessions.getSession(saved.child_session_id)??db.prepare('SELECT status FROM subagent_runs WHERE child_session_id=?').get(saved.child_session_id);
    if(previous&&['cancelled','failed','timed_out','partial','interrupted'].includes(previous.status))saved=null;
  }
  const authorize=child=>{
    require('./lspExecutionContext').authorizeChild(child,options.executionContext);
    if(member.profile!=='research') require('./subagents/workerContext').bind(child,options.executionContext,options.requestApproval,workspace);
    bind(child,sessionId,name);
    child.crewRole=role??child.continuationOptions?.crewRole??null;
    require('./subagents/vision').bind(child,runtime.imageRefs.get(job.taskId));
    require('./subagents/browserAccess').bind(child,options.executionContext,runtime.browserGrants.get(job.taskId),name,job.instruction);
    child.crewWaitRequested=false;child.crewWaiting=false;child.crewFinishRequested=null;child.crewAssignmentId=job.taskId??null;if(child.continuationOptions)child.continuationOptions.crewAssignmentId=child.crewAssignmentId;
  };
  let child;
  if(saved) {
    if(!sessions.getSession(saved.child_session_id)) continuations.recoverChild(saved.child_session_id,{parentSessionId:sessionId,rootPath:options.rootPath,verifyOwner:true});
    child=sessions.getSession(saved.child_session_id);authorize(child);
    if(job.taskId&&!job.resuming&&!job.repair)require('./crewContext').compact(child,{crewId:state.crew.id,name,taskId:job.taskId});
    const record=continuations.getRecord(child.id);
    if(record)record.options={...record.options,fetchImpl:options.fetchImpl,rootPath:options.rootPath};
    if(child.budgetState) { child.budgetState.scope=state.run.budgetScope; child.budgetState.budgets.maxAggregateToolCalls=state.run.budgetScope.maxToolCalls; }
    child.budgetScope=state.run.budgetScope;
    if(job.taskId && !job.resuming) {
      const reservation=crew().assignment(sessionId,job.taskId,member.profile);
      crew().bindChild(sessionId,job.taskId,child.id,reservation.reservation);
    }
    return continuations.runMemberTurn(child.id,(job.resuming&&!job.repair?`Continue your suspended Crew assignment ${job.taskId}. Retain its original objective and handle this incoming message.\n`:'')+job.instruction,{parentSessionId:sessionId,signal,resumeInterrupted:job.recovering===true});
  }
  const reservation=crew().assignment(sessionId,job.taskId,member.profile);
  const result = await require('./subagents').runInvestigation({task:`You are Crew member ${name}. Use manage_crew append_board for routine progress. Message the lead only for blockers or decisions, not status or acknowledgments. Do not spawn agents or change task ownership.\n${job.instruction}`,
    profile:member.profile,modelScope:'crew',...(role&&Object.hasOwn(role,'model')?{modelSelection:role.model}:{}),engine:options.engine,fetchImpl:options.fetchImpl,rootPath:options.rootPath,parentSessionId:sessionId,budgetScope:state.run.budgetScope,signal,
    onSpawn:id=>{
      try {
      child=sessions.getSession(id);authorize(child);
      crew().bindChild(sessionId,job.taskId,id,reservation.reservation);
      db.prepare('INSERT INTO crew_member_sessions(crew_id,name,child_session_id) VALUES(?,?,?) ON CONFLICT(crew_id,name) DO UPDATE SET child_session_id=excluded.child_session_id').run(state.crew.id,name,id);
      } catch(error) { controller.abort(error); throw error; }
    }});
  signal.throwIfAborted();
  if(child?.status !== 'completed') throw new Error(child?.result || `Member stopped: ${child?.status}`);
  return result;
}
function hasSleeping(sessionId) {
  const runtime=runtimes.get(sessionId);
  return Boolean(runtime&&db.prepare("SELECT 1 FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id JOIN crews c ON c.id=t.crew_id WHERE c.session_id=? AND d.run_id=? AND d.status='sleeping' AND t.status='running'").get(sessionId,runtime.runId));
}
function waitingWork(sessionId){
  const runtime=runtimes.get(sessionId);
  if(!runtime)return {pending:false,productive:false};
  const queued=Boolean(db.prepare("SELECT 1 FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id JOIN crews c ON c.id=t.crew_id WHERE c.session_id=? AND d.run_id=? AND d.status IN ('queued','recovering','sleeping') AND t.status IN ('pending','running')").get(sessionId,runtime.runId));
  const productive=Boolean(runtime.jobs.size||runtime.restoring||runtime.scheduled||require('./crewQuality').busy(sessionId));
  return {pending:productive||queued,productive};
}
function leadActions(sessionId){
  const state=context(sessionId),actions=[];
  const tasks=db.prepare(`SELECT t.id,t.status,t.auto_complete,t.owner,d.status dispatch_status,q.state quality_state,q.attempt,q.feedback
    FROM crew_tasks t JOIN crew_dispatches d ON d.task_id=t.id LEFT JOIN crew_quality q ON q.task_id=t.id
    WHERE t.crew_id=? AND d.run_id=? ORDER BY t.rowid`).all(state.crew.id,state.run.runId);
  for(const task of tasks){
    const kind=task.status==='blocked'?'blocked':task.status==='running'&&task.dispatch_status==='settled'&&task.quality_state==='awaiting_integration'?'integrate':task.status==='running'&&task.dispatch_status==='settled'&&task.quality_state==='passed'&&!task.auto_complete?'complete':null;
    if(kind)actions.push({kind,task_id:task.id,attempt:task.attempt,blocker:kind==='blocked'?task.feedback:null});
  }
  for(const row of db.prepare("SELECT id FROM crew_task_proposals WHERE crew_id=? AND status='pending' ORDER BY id").all(state.crew.id))actions.push({kind:'proposal',proposal_id:row.id});
  // Lead mail is delivered immediately (there is no member driver for it).
  // lastActions supplies the read-once wake cursor; the run's 100-message cap
  // bounds this query without permanently hiding messages after an early page.
  for(const row of db.prepare("SELECT id FROM crew_messages WHERE crew_id=? AND run_id=? AND recipient='lead' AND status='delivered' ORDER BY id").all(state.crew.id,state.run.runId))actions.push({kind:'message',message_id:row.id});
  const runtime=runtimes.get(sessionId);if(runtime?.error)actions.push({kind:'coordination_error',error:runtime.error});
  return actions;
}
// Called only at the end of a successful lead tool batch. Never suspend
// between sibling dispatches or while the lead still has tasks to assign.
async function afterDispatch(sessionId,args,result,signal) {
  if (!result?.success || !(args.operation==='dispatch' || args.operation==='resume' ||
      (args.operation==='add_tasks' && args.dispatch))) return result;
  const runtime=runtimes.get(sessionId);
  if (!runtime || crew().cancelled(sessionId)) return result;
  const state=context(sessionId);
  if (state.run.runId!==runtime.runId) return result;
  const unassigned=db.prepare(`SELECT 1 FROM crew_tasks t LEFT JOIN crew_dispatches d ON d.task_id=t.id
    WHERE t.crew_id=? AND (t.status IN ('pending','running') AND
      (d.run_id IS NULL OR d.run_id<>? OR d.status='sleeping')) LIMIT 1`).get(state.crew.id,runtime.runId);
  if (unassigned || !waitingWork(sessionId).productive) return result;
  // An already delivered decision may still need action. Never bury it
  // behind a wait for another member.
  if (leadActions(sessionId).some(action=>action.kind!=='message')) return result;
  const wake=await wait(sessionId,signal);
  return {...result, ...wake, automatic_wait:true};
}
function wakeForSteering(sessionId,runId) {
  if (runtimes.get(sessionId)?.runId === runId) events.emit(sessionId);
}
function wait(sessionId,signal,{until='action'}={}) {
  context(sessionId);
  if(!['action','event'].includes(until))throw Object.assign(new Error('wait until must be action or event.'),{code:'CREW_INVALID_ARGUMENT'});
  const runtime=runtimes.get(sessionId);if(!runtime)throw new Error('Configure Crew execution before waiting.');runtime.lastActions??=new Map();
  return new Promise((resolve,reject)=>{
    let timer=null,scheduled=null,settled=false,blocked=false,registered=false;
    const register=()=>{blocked=true;if(!registered){registered=true;waitingLeads.set(sessionId,(waitingLeads.get(sessionId)??0)+1);}};
    const cleanup=()=>{if(registered){registered=false;const count=waitingLeads.get(sessionId)??1;if(count<=1)waitingLeads.delete(sessionId);else waitingLeads.set(sessionId,count-1);}clearTimeout(timer);clearImmediate(scheduled);events.removeListener(sessionId,changedEvent);signal?.removeEventListener('abort',abort);};
    const finish=(reason,actions=[])=>{if(settled)return;settled=true;cleanup();try{
      for(const action of actions)runtime.lastActions.set(action.kind+':'+(action.task_id??action.proposal_id??action.message_id??''),JSON.stringify(action));
      const snapshot=waitSnapshot(sessionId,reason);snapshot.wait_state.blocking=blocked;snapshot.wait_state.until=until;
      if(reason==='idle'&&snapshot.wait_state.pending_work){snapshot.wait_state.needs_attention=true;snapshot.next_action='No runnable Crew work remains. Resolve waiting dependencies or member messages; do not poll unchanged idle state.';}
      snapshot.actions=actions;
      if(!snapshot.wait_state.needs_attention)snapshot.next_action='Act on the returned integration, proposal, completion or blocker decisions. Routine worker/check/review updates were handled without waking the lead. Do not duplicate automatic reviewer reads or complete linked plan steps before assignment completion. If no actionable work remains, reconcile the main plan once and report actual outcomes.';
      if(reason==='steering')snapshot.next_action='Apply the new user instruction before continuing Crew work.';
      resolve(snapshot);
    }catch(error){reject(error);}};
    const abort=()=>{if(settled)return;settled=true;cleanup();reject(signal.reason);};
    const steeringQueued=()=>db.prepare("SELECT 1 FROM run_steering_messages WHERE session_id=? AND run_id=? AND state='queued' LIMIT 1").get(sessionId,runtime.runId);
    const evaluate=()=>{scheduled=null;if(settled)return;try{
      if(runtimes.get(sessionId)!==runtime)throw new Error('Crew request ended while waiting.');
      if(crew().cancelled(sessionId))return finish('cancelled');
      if(steeringQueued())return finish('steering');
      if(until==='event')return finish('event');
      const actions=leadActions(sessionId),keys=new Set(actions.map(action=>action.kind+':'+(action.task_id??action.proposal_id??action.message_id??'')));
      for(const key of runtime.lastActions.keys())if(!keys.has(key))runtime.lastActions.delete(key);
      const fresh=actions.filter(action=>runtime.lastActions.get(action.kind+':'+(action.task_id??action.proposal_id??action.message_id??''))!==JSON.stringify(action));
      if(fresh.length)return finish('action',fresh.slice(0,10));
      if(!waitingWork(sessionId).productive)return finish('idle');
      register();
    }catch(error){settled=true;cleanup();reject(error);}};
    const changedEvent=()=>{if(!scheduled)scheduled=setImmediate(evaluate);};
    events.on(sessionId,changedEvent);signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted)return abort();
    if(until==='event'){
      timer=setTimeout(()=>finish('timeout'),30000);
      if(!waitingWork(sessionId).productive)finish('idle');else {register();}
    }else evaluate();
  });
}
function cancelQueued(sessionId,taskId) {
  require('./workspacePlan').notifyCrewProgress(sessionId);
  const state=crew().inspect(sessionId);
  db.prepare("UPDATE crew_dispatches SET status='blocked' WHERE task_id IN (SELECT id FROM crew_tasks WHERE crew_id=?) AND status IN ('queued','sleeping')"+(taskId?' AND task_id=?':''))
    .run(...[state.crew_id,...(taskId?[taskId]:[])]);
  if(taskId) db.prepare("UPDATE crew_messages SET status='blocked',result='Assignment cancelled before delivery.' WHERE crew_id=? AND recipient=(SELECT owner FROM crew_tasks WHERE id=?) AND status='queued'").run(state.crew_id,taskId);
  if(!taskId) db.prepare("UPDATE crew_messages SET status='blocked',result='Crew request cancelled.' WHERE crew_id=? AND status='queued'").run(state.crew_id);
  events.emit(sessionId);
}
function end(sessionId) {
  require('./workspacePlan').notifyCrewProgress(sessionId);
  const runtime=runtimes.get(sessionId);
  if(runtime) {
    db.prepare("UPDATE crew_tasks SET status='blocked',evidence='Parent request ended before assignment completion.' WHERE status IN ('pending','running') AND id IN (SELECT task_id FROM crew_dispatches WHERE run_id=? AND status IN ('queued','sleeping','running','recovering')) AND crew_id=(SELECT id FROM crews WHERE session_id=?)").run(runtime.runId,sessionId);
    db.prepare("UPDATE crew_messages SET status='blocked',result='Parent request ended; no automatic replay.' WHERE crew_id=(SELECT id FROM crews WHERE session_id=?) AND run_id=? AND status='queued'").run(sessionId,runtime.runId);
    db.prepare("UPDATE crew_dispatches SET status='interrupted' WHERE task_id IN (SELECT id FROM crew_tasks WHERE crew_id=(SELECT id FROM crews WHERE session_id=?) AND evidence LIKE 'Parent request ended%') AND run_id=?").run(sessionId,runtime.runId);
    const pending=Promise.allSettled([...runtime.jobs.values(),require('./crewQuality').settled(sessionId)]);
    settling.set(sessionId,pending);
    void pending.then(()=>{if(settling.get(sessionId)===pending)settling.delete(sessionId);});
  }
  runtimes.delete(sessionId);events.emit(sessionId);
}
function readMessages(sessionId,{after_id=0,message_id,offset=0}={}) {
  const state=context(sessionId);
  for(const [field,value] of Object.entries({after_id,offset,...(message_id===undefined?{}:{message_id})}))
    if(!Number.isSafeInteger(value)||value<0) throw new Error(`${field} must be a nonnegative integer.`);
  if(message_id!==undefined) {
    const row=db.prepare('SELECT * FROM crew_messages WHERE crew_id=? AND id=?').get(state.crew.id,message_id);
    if(!row) throw new Error('Message ID does not belong to this Crew.');
    const text=`Message:\n${row.body}\n\nReply / outcome:\n${row.result??'(pending)'}`;
    return {success:true,crew_id:state.crew.id,message:{id:row.id,sender:row.sender,recipient:row.recipient,status:row.status},
      content:text.slice(offset,offset+2000),offset,has_more:offset+2000<text.length,
      ...(offset+2000<text.length?{next_offset:offset+2000}:{})};
  }
  const rows=db.prepare('SELECT id,sender,recipient,status,substr(body,1,160) preview FROM crew_messages WHERE crew_id=? AND id>? ORDER BY id LIMIT 6').all(state.crew.id,after_id);
  return {success:true,crew_id:state.crew.id,messages:rows.slice(0,5),has_more:rows.length>5,
    ...(rows.length>5?{next_after_id:rows[4].id}:{})};
}
function snapshot(crewId,{compact=false,memberNames=null}={}) {
  const visibleMembers=memberNames?new Set(memberNames):null;
  const owner=db.prepare('SELECT session_id FROM crews WHERE id=?').get(crewId);
  const counts=db.prepare('SELECT count(*) total_messages, max(id) latest_message_id FROM crew_messages WHERE crew_id=?').get(crewId);
  const messages=compact
    ? db.prepare('SELECT id,sender,recipient,substr(body,1,120) preview,status FROM crew_messages WHERE crew_id=? ORDER BY id DESC LIMIT 3').all(crewId).reverse()
    : db.prepare('SELECT id,sender,recipient,substr(body,1,500) body,status,substr(result,1,1500) result,created_at FROM crew_messages WHERE crew_id=? ORDER BY id DESC LIMIT 20').all(crewId).reverse();
  return {coordination_error:runtimes.get(owner?.session_id)?.error??null,...counts,messages,
    message_retrieval:{operation:'read_messages',after_id:0},
    dispatches:db.prepare('SELECT d.task_id,d.member,d.status FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=? ORDER BY t.rowid DESC'+(compact?' LIMIT 20':'')).all(crewId),
    member_sessions:db.prepare('SELECT name,child_session_id FROM crew_member_sessions WHERE crew_id=?').all(crewId).filter(row=>!visibleMembers||visibleMembers.has(row.name)).map(row=>({...row,...(db.prepare('SELECT model,provider FROM subagent_runs WHERE child_session_id=?').get(row.child_session_id)??{}),...(require('./subagents/sessionManager').getSession(row.child_session_id)?{model:require('./subagents/sessionManager').getSession(row.child_session_id).model,provider:require('./subagents/sessionManager').getSession(row.child_session_id).provider}:{}),status:require('./subagents/sessionManager').getSession(row.child_session_id)?.status??'saved',waiting_for_message:Boolean(db.prepare("SELECT 1 FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=? AND t.owner=? AND t.status='running' AND d.status='sleeping'").get(crewId,row.name))}))};
}
function waitSnapshot(sessionId,reason) {
  const state=crew().inspect(sessionId),runtime=runtimes.get(sessionId);
  const previous=runtime?.lastWait??{tasks:new Map(),messages:new Map()};
  const tasks=state.tasks.slice();
  while(state.has_more) {const page=crew().inspect(sessionId,{offset:state.next_offset});tasks.push(...page.tasks);state.has_more=page.has_more;state.next_offset=page.next_offset;}
  const briefTasks=tasks.map(({id,owner,status,child_session_id,worker_status,assignment_status,ready,ready_to_complete,completion_blocker,result,plan_step_id,member_status,member_note,isolation,ready_to_integrate,quality})=>
    ({id,owner,status,child_session_id,worker_status,assignment_status,ready,ready_to_complete,completion_blocker,quality:quality?{state:quality.state,repair_attempt:quality.repair_attempt,review:quality.review?.verdict,blocker:quality.blocker}:null,isolation,ready_to_integrate,plan_step_id,member_status,member_note:member_note.slice(0,250),has_result:result!==null}));
  const briefMessages=db.prepare('SELECT id,sender,recipient,status FROM crew_messages WHERE crew_id=? ORDER BY id DESC LIMIT 100').all(state.crew_id).reverse();
  const changedTasks=briefTasks.filter(item=>previous.tasks.get(item.id)!==JSON.stringify(item));
  const changedMessages=briefMessages.filter(item=>previous.messages.get(item.id)!==JSON.stringify(item));
  const work=waitingWork(sessionId);
  const coordinationChanged=previous.coordination_revision!==state.coordination_revision;
  if(runtime) runtime.lastWait={tasks:new Map(briefTasks.map(item=>[item.id,JSON.stringify(item)])),messages:new Map(briefMessages.map(item=>[item.id,JSON.stringify(item)])),coordination_revision:state.coordination_revision};
  return {success:true,tasks:changedTasks.slice(0,10),crew_id:state.crew_id,run:state.run,
    wait_state:{reason,pending_work:work.pending,productive_work:work.productive},
    changed_tasks:changedTasks.length,has_more_changes:changedTasks.length>10,total_tasks:tasks.length,
    messages:changedMessages.slice(0,5),changed_messages:changedMessages.length,has_more_message_changes:changedMessages.length>5,total_messages:state.total_messages,latest_message_id:state.latest_message_id,
    ...(coordinationChanged?{coordination:{revision:state.coordination_revision,board:state.board,proposals:state.proposals}}:{}),
    next_action:'Only changed task statuses and recent message statuses are shown. Inspect task_id for findings; read_messages for mailbox pages. Complete only when ready_to_complete is true.',
    ...(state.coordination_error?{coordination_error:state.coordination_error}:{})};
}
function memberBusy(sessionId,name){return runtimes.get(sessionId)?.jobs.has(name)===true;}
function isSettling(sessionId){return settling.has(sessionId);}
function resumeControls(sessionId) {
  changed(sessionId);
}
module.exports={resumeControls,wakeForSteering,afterDispatch,waitingSessions:()=>[...waitingLeads.keys()],isSettling,memberBusy,readMessages,waitSnapshot,cancelQueued,configure,bind,memberIdentity,childTool,message,dispatch,resume,changed,wait,end,snapshot};
