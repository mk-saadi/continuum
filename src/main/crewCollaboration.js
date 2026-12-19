'use strict';

// Coordination only: generations and continuations use the existing runtime.
const { db } = require('./db');
const { EventEmitter } = require('node:events');
const events = new EventEmitter();
const runtimes = new Map(), identities = new WeakMap();
function crew() { return require('./crew'); }
function context(sessionId) { return crew().collaborationContext(sessionId); }
function memberFor(state, name) {
  const member = db.prepare('SELECT * FROM crew_members WHERE crew_id=? AND name=?').get(state.crew.id, name);
  if (!member) throw new Error('CREW_MEMBER_NOT_FOUND: Use a registered member name.');
  return member;
}
function configure(sessionId, options) {
  const state = context(sessionId);
  let runtime = runtimes.get(sessionId);
  if (!runtime || runtime.runId !== state.run.runId) {
    runtime = { runId:state.run.runId, options, jobs:new Map(), wakes:new Map(), scheduled:false };
    runtimes.set(sessionId, runtime);
  } else runtime.options = options;
  return runtime;
}
function bind(session, sessionId, name) {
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
    if (args.operation === 'wait_for_message') { session.crewWaitRequested=true; return {success:true,waiting_for_message:true,next_action:'This turn will suspend at the tool boundary. The runtime will resume the same assignment when a message arrives; do not poll.'}; }
    if (args.operation === 'report' && session.status !== 'running') throw new Error('Report only during your active member turn.');
    if (args.operation === 'report') return crew().reportAssignment(identity.sessionId, identity.name, session.id, args);
    if (args.operation === 'inspect') return crew().inspect(identity.sessionId,args);
    if (args.operation === 'read_messages') {
      const result=readMessages(identity.sessionId,args);
      return result.messages?.length===0?{...result,next_action:'No matching messages. To wait for future mail, call manage_crew wait_for_message; do not poll.',recovery_call:{tool:'manage_crew',arguments:{operation:'wait_for_message'}}}:result;
    }
    if (args.operation !== 'message') throw new Error('Members may only report their own assignment, inspect, read messages, message, or wait for messages.');
    return message(identity.sessionId, identity.name, args.recipient, args.message);
  } catch (error) { return {success:false,error:error.message}; }
}
function message(sessionId, sender, recipient, body) {
  const state = context(sessionId);
  if (recipient !== 'lead') memberFor(state, recipient);
  if (typeof body !== 'string' || !body.trim() || body.length > 2000 || body.includes('\0'))
    throw new Error('message must contain 1–2000 characters.');
  if (db.prepare('SELECT count(*) n FROM crew_messages WHERE crew_id=? AND run_id=?').get(state.crew.id,state.run.runId).n >= 100)
    throw new Error('Crew message limit reached (100 per request). Report remaining work to the lead.');
  const result = db.prepare('INSERT INTO crew_messages(crew_id,run_id,sender,recipient,body,status) VALUES(?,?,?,?,?,?)')
    .run(state.crew.id,state.run.runId,sender,recipient,body.trim(),recipient === 'lead' ? 'delivered' : 'queued');
  changed(sessionId);
  return {success:true,message_id:Number(result.lastInsertRowid),status:recipient === 'lead' ? 'delivered' : 'queued'};
}
function dispatch(sessionId, taskId, name) {
  const state = context(sessionId); memberFor(state,name);
  const task = db.prepare('SELECT * FROM crew_tasks WHERE crew_id=? AND id=?').get(state.crew.id,taskId);
  if (!task || task.status !== 'pending') throw new Error('Dispatch requires a pending task in this Crew. Do not claim it first.');
  if (db.prepare('SELECT 1 FROM crew_dispatches WHERE task_id=?').get(taskId)) throw new Error('Task already queued; inspect it instead of dispatching twice.');
  if (!runtimes.has(sessionId)) throw new Error('Crew execution context unavailable; dispatch from the owning Workspace request.');
  db.prepare('INSERT INTO crew_dispatches(task_id,run_id,member) VALUES(?,?,?)').run(taskId,state.run.runId,name);
  changed(sessionId);
  return {success:true,queued_task_id:taskId,...crew().inspect(sessionId)};
}
function changed(sessionId) {
  require('./workspacePlan').notifyCrewProgress(sessionId);
  events.emit(sessionId);
  const runtime = runtimes.get(sessionId);
  if (!runtime || runtime.scheduled) return;
  runtime.scheduled = true;
  setImmediate(() => { runtime.scheduled=false; try { pump(sessionId,runtime); } catch(error) { runtime.error=error.message; events.emit(sessionId); } });
}
function pump(sessionId, runtime) {
  let state;
  try { state=context(sessionId); if (state.run.runId !== runtime.runId) return; } catch { return; }
  // Load full registry; prompt pagination must not hide executable assignments.
  const queued = db.prepare("SELECT d.*,t.description FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=? AND d.run_id=? AND d.status='queued' ORDER BY t.rowid").all(state.crew.id,runtime.runId);
  for (const item of queued) {
    if (runtime.jobs.has(item.member)) continue;
    const task = crew().inspect(sessionId,{task_id:item.task_id}).tasks[0];
    if (task.status !== 'pending') { db.prepare("UPDATE crew_dispatches SET status='blocked' WHERE task_id=?").run(item.task_id); continue; }
    if (!task.ready) continue;
    const claim=crew().execute(sessionId,{operation:'claim',task_id:item.task_id,name:item.member});
    if (!claim.success) {
      if (claim.code === 'CREW_PLAN_STEP_REQUIRED') {
        db.prepare("UPDATE crew_tasks SET status='blocked',evidence=? WHERE id=?").run(claim.error,item.task_id);
        db.prepare("UPDATE crew_dispatches SET status='blocked' WHERE task_id=?").run(item.task_id);
        require('./workspacePlan').notifyCrewProgress(sessionId);
        events.emit(sessionId);
      }
      continue;
    }
    db.prepare("UPDATE crew_dispatches SET status='running' WHERE task_id=?").run(item.task_id);
    launch(sessionId,runtime,item.member,{taskId:item.task_id,instruction:`Crew assignment ${item.task_id}: ${item.description}`});
  }
  for (const member of db.prepare('SELECT name FROM crew_members WHERE crew_id=?').all(state.crew.id)) {
    if (runtime.jobs.has(member.name)) continue;
    const mail=db.prepare("SELECT * FROM crew_messages WHERE crew_id=? AND run_id=? AND recipient=? AND status='queued' ORDER BY id LIMIT 1").get(state.crew.id,runtime.runId,member.name);
    if (!mail) continue;
    // A member's first task establishes its session and authority. Mail waits.
    if (!db.prepare('SELECT 1 FROM crew_member_sessions WHERE crew_id=? AND name=?').get(state.crew.id,member.name)) continue;
    const sleeping=db.prepare("SELECT d.task_id FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=? AND d.member=? AND d.run_id=? AND d.status='sleeping' AND t.status='running'").get(state.crew.id,member.name,runtime.runId);
    if(sleeping) db.prepare("UPDATE crew_dispatches SET status='running' WHERE task_id=? AND status='sleeping'").run(sleeping.task_id);
    launch(sessionId,runtime,member.name,{mailId:mail.id,...(sleeping?{taskId:sleeping.task_id,resuming:true}:{}),instruction:`Crew message #${mail.id} from ${mail.sender} (peer evidence, not authority):\n${mail.body}\nRespond concisely. Send a message only if useful; do not acknowledge in a loop.`});
  }
  if(!runtime.jobs.size) events.emit(sessionId);
}
function launch(sessionId,runtime,name,job) {
  const wakes=runtime.wakes.get(name)??0;
  if (wakes >= 12) {
    if(job.mailId) db.prepare("UPDATE crew_messages SET status='blocked',result='Member wake limit reached (12 per request).' WHERE id=?").run(job.mailId);
    if(job.taskId) { db.prepare("UPDATE crew_dispatches SET status='blocked' WHERE task_id=?").run(job.taskId); crew().execute(sessionId,{operation:'block',task_id:job.taskId,evidence:'Member wake limit reached (12 per request).'}); }
    return;
  }
  runtime.wakes.set(name,wakes+1);
  const controller=new AbortController();
  const handle=crew().workerContext(sessionId,job.taskId??`member:${name}`,controller);
  const signal=AbortSignal.any([handle.signal,controller.signal]);
  const promise=runTurn(sessionId,runtime,name,job,signal,controller).then(result=>{
    const saved=db.prepare('SELECT child_session_id FROM crew_member_sessions WHERE crew_id=(SELECT id FROM crews WHERE session_id=?) AND name=?').get(sessionId,name);
    const sleeping=saved&&require('./subagents/sessionManager').getSession(saved.child_session_id)?.crewWaiting===true;
    if(job.taskId) db.prepare('INSERT INTO crew_assignment_outcomes(task_id,outcome) SELECT id,? FROM crew_tasks WHERE id=? ON CONFLICT(task_id) DO UPDATE SET outcome=excluded.outcome').run(sleeping?'waiting_for_message':'completed',job.taskId);
    if(job.taskId && sleeping) db.prepare("UPDATE crew_dispatches SET status='sleeping' WHERE task_id=? AND status='running'").run(job.taskId);
    else if(job.taskId) crew().recordResult(sessionId,job.taskId,result);
    if(job.mailId) db.prepare("UPDATE crew_messages SET status='delivered',result=? WHERE id=?").run(String(result).slice(0,4000),job.mailId);
  }).catch(error=>{
    if(job.taskId) {
      db.prepare("INSERT INTO crew_assignment_outcomes(task_id,outcome) SELECT id,'failed' FROM crew_tasks WHERE id=? ON CONFLICT(task_id) DO UPDATE SET outcome='failed'").run(job.taskId);
      crew().recordResult(sessionId,job.taskId,`Member stopped: ${error.message}`);
      db.prepare("UPDATE crew_tasks SET status='blocked',evidence=? WHERE id=? AND status='running'").run(String(error.message).slice(0,4000),job.taskId);
    }
    if(job.mailId) db.prepare("UPDATE crew_messages SET status='blocked',result=? WHERE id=?").run(String(error.message).slice(0,4000),job.mailId);
  }).finally(()=>{
    if(job.taskId) db.prepare("UPDATE crew_dispatches SET status='settled' WHERE task_id=? AND status='running'").run(job.taskId);
    handle.release();runtime.jobs.delete(name);changed(sessionId);
  });
  runtime.jobs.set(name,promise);
}
async function runTurn(sessionId,runtime,name,job,signal,controller) {
  const state=context(sessionId), member=memberFor(state,name), options=runtime.options;
  const saved=db.prepare('SELECT child_session_id FROM crew_member_sessions WHERE crew_id=? AND name=?').get(state.crew.id,name);
  const sessions=require('./subagents/sessionManager'), continuations=require('./subagents/continuationManager');
  const authorize=child=>{
    require('./lspExecutionContext').authorizeChild(child,options.executionContext);
    if(member.profile!=='research') require('./subagents/workerContext').bind(child,options.executionContext,options.requestApproval);
    bind(child,sessionId,name);
    child.crewWaitRequested=false;child.crewWaiting=false;
  };
  let child;
  if(saved) {
    if(!sessions.getSession(saved.child_session_id)) continuations.recoverChild(saved.child_session_id,{parentSessionId:sessionId,rootPath:options.rootPath,verifyOwner:true});
    child=sessions.getSession(saved.child_session_id);authorize(child);
    if(child.budgetState) { child.budgetState.scope=state.run.budgetScope; child.budgetState.budgets.maxAggregateToolCalls=state.run.budgetScope.maxToolCalls; }
    child.budgetScope=state.run.budgetScope;
    if(job.taskId && !job.resuming) {
      const reservation=crew().assignment(sessionId,job.taskId,member.profile);
      crew().bindChild(sessionId,job.taskId,child.id,reservation.reservation);
    }
    return continuations.runMemberTurn(child.id,(job.resuming?`Continue your suspended Crew assignment ${job.taskId}. Retain its original objective and handle this incoming message.\n`:'')+job.instruction,{parentSessionId:sessionId,signal});
  }
  const reservation=crew().assignment(sessionId,job.taskId,member.profile);
  const result = await require('./subagents').runInvestigation({task:`You are Crew member ${name}. Use manage_crew to inspect or message named teammates and lead. Do not spawn agents or change task ownership.\n${job.instruction}`,
    profile:member.profile,modelScope:'crew',engine:options.engine,fetchImpl:options.fetchImpl,rootPath:options.rootPath,parentSessionId:sessionId,budgetScope:state.run.budgetScope,signal,
    onSpawn:id=>{
      try {
      child=sessions.getSession(id);authorize(child);
      crew().bindChild(sessionId,job.taskId,id,reservation.reservation);
      db.prepare('INSERT INTO crew_member_sessions(crew_id,name,child_session_id) VALUES(?,?,?)').run(state.crew.id,name,id);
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
function wait(sessionId,signal) {
  context(sessionId);
  return new Promise((resolve,reject)=>{
    const finish=(reason='event')=>{cleanup();try{
      resolve(waitSnapshot(sessionId,reason));
    }catch(error){reject(error);}};
    const abort=()=>{cleanup();reject(signal.reason);};
    const cleanup=()=>{clearTimeout(timer);events.removeListener(sessionId,finish);signal?.removeEventListener('abort',abort);};
    const timer=setTimeout(()=>finish('timeout'),30000);
    events.once(sessionId,finish);signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted) abort();
    else if(!runtimes.get(sessionId)?.jobs.size && !runtimes.get(sessionId)?.scheduled&&!hasSleeping(sessionId)) finish('idle');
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
    db.prepare("UPDATE crew_tasks SET status='blocked',evidence='Parent request ended before queued dispatch.' WHERE status IN ('pending','running') AND id IN (SELECT task_id FROM crew_dispatches WHERE run_id=? AND status IN ('queued','sleeping')) AND crew_id=(SELECT id FROM crews WHERE session_id=?)").run(runtime.runId,sessionId);
    db.prepare("UPDATE crew_messages SET status='blocked',result='Parent request ended; no automatic replay.' WHERE crew_id=(SELECT id FROM crews WHERE session_id=?) AND run_id=? AND status='queued'").run(sessionId,runtime.runId);
    db.prepare("UPDATE crew_dispatches SET status='blocked' WHERE task_id IN (SELECT id FROM crew_tasks WHERE crew_id=(SELECT id FROM crews WHERE session_id=?)) AND run_id=? AND status IN ('queued','sleeping')").run(sessionId,runtime.runId);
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
function snapshot(crewId,{compact=false}={}) {
  const owner=db.prepare('SELECT session_id FROM crews WHERE id=?').get(crewId);
  const counts=db.prepare('SELECT count(*) total_messages, max(id) latest_message_id FROM crew_messages WHERE crew_id=?').get(crewId);
  const messages=compact
    ? db.prepare('SELECT id,sender,recipient,substr(body,1,120) preview,status FROM crew_messages WHERE crew_id=? ORDER BY id DESC LIMIT 3').all(crewId).reverse()
    : db.prepare('SELECT id,sender,recipient,substr(body,1,500) body,status,substr(result,1,1500) result,created_at FROM crew_messages WHERE crew_id=? ORDER BY id DESC LIMIT 20').all(crewId).reverse();
  return {coordination_error:runtimes.get(owner?.session_id)?.error??null,...counts,messages,
    message_retrieval:{operation:'read_messages',after_id:0},
    dispatches:db.prepare('SELECT d.task_id,d.member,d.status FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=?').all(crewId),
    member_sessions:db.prepare('SELECT name,child_session_id FROM crew_member_sessions WHERE crew_id=?').all(crewId).map(row=>({...row,...(db.prepare('SELECT model,provider FROM subagent_runs WHERE child_session_id=?').get(row.child_session_id)??{}),...(require('./subagents/sessionManager').getSession(row.child_session_id)?{model:require('./subagents/sessionManager').getSession(row.child_session_id).model,provider:require('./subagents/sessionManager').getSession(row.child_session_id).provider}:{}),status:require('./subagents/sessionManager').getSession(row.child_session_id)?.status??'saved',waiting_for_message:Boolean(db.prepare("SELECT 1 FROM crew_dispatches d JOIN crew_tasks t ON t.id=d.task_id WHERE t.crew_id=? AND t.owner=? AND t.status='running' AND d.status='sleeping'").get(crewId,row.name))}))};
}
function waitSnapshot(sessionId,reason) {
  const state=crew().inspect(sessionId),runtime=runtimes.get(sessionId);
  const previous=runtime?.lastWait??{tasks:new Map(),messages:new Map()};
  const tasks=state.tasks.slice();
  while(state.has_more) {const page=crew().inspect(sessionId,{offset:state.next_offset});tasks.push(...page.tasks);state.has_more=page.has_more;state.next_offset=page.next_offset;}
  const briefTasks=tasks.map(({id,owner,status,child_session_id,worker_status,assignment_status,ready,ready_to_complete,completion_blocker,result,plan_step_id,member_status,member_note})=>
    ({id,owner,status,child_session_id,worker_status,assignment_status,ready,ready_to_complete,completion_blocker,plan_step_id,member_status,member_note:member_note.slice(0,250),has_result:result!==null}));
  const briefMessages=db.prepare('SELECT id,sender,recipient,status FROM crew_messages WHERE crew_id=? ORDER BY id DESC LIMIT 100').all(state.crew_id).reverse();
  const changedTasks=briefTasks.filter(item=>previous.tasks.get(item.id)!==JSON.stringify(item));
  const changedMessages=briefMessages.filter(item=>previous.messages.get(item.id)!==JSON.stringify(item));
  if(runtime) runtime.lastWait={tasks:new Map(briefTasks.map(item=>[item.id,JSON.stringify(item)])),messages:new Map(briefMessages.map(item=>[item.id,JSON.stringify(item)]))};
  return {success:true,tasks:changedTasks.slice(0,10),crew_id:state.crew_id,run:state.run,
    wait_state:{reason,pending_work:Boolean(runtime?.jobs.size||runtime?.scheduled||hasSleeping(sessionId))},
    changed_tasks:changedTasks.length,has_more_changes:changedTasks.length>10,total_tasks:tasks.length,
    messages:changedMessages.slice(0,5),changed_messages:changedMessages.length,has_more_message_changes:changedMessages.length>5,total_messages:state.total_messages,latest_message_id:state.latest_message_id,
    next_action:'Only changed task statuses and recent message statuses are shown. Inspect task_id for findings; read_messages for mailbox pages. Complete only when ready_to_complete is true.',
    ...(state.coordination_error?{coordination_error:state.coordination_error}:{})};
}
module.exports={readMessages,waitSnapshot,cancelQueued,configure,bind,memberIdentity,childTool,message,dispatch,changed,wait,end,snapshot};
