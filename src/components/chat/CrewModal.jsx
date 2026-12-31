import WorkerControls from './WorkerControls.jsx';
import { childRunStopMessage } from "../../lib/runStopDisplay.mjs";
import React, { useEffect, useId, useRef, useState } from 'react';
import { useActiveEffect } from '../../context/ViewActivity.jsx';
import SubagentTranscriptModal from './SubagentTranscriptModal.jsx';
import ReactMarkdown from 'react-markdown';
import { TextField, SelectField } from '../FormControls.jsx';
import { FiUsers, FiX, FiSquare, FiActivity, FiMessageSquare, FiList, FiArrowRight, FiSend, FiChevronRight, FiAlertCircle } from 'react-icons/fi';
import './crew.css';

export default function CrewModal({ crewId, onClose }) {
  const dialog = useRef(null), title = useId();
  const [state, setState] = useState(null), [error, setError] = useState(''), [worker, setWorker] = useState(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);
  useActiveEffect(() => {
    let cancelled = false, timer, nextActive=true;
    setState(null); setError('');
    const load = async () => {
      try {
        const next = await window.api.getCrewSnapshot(crewId);
        if (!cancelled) { setState(next); setError(''); nextActive=next.active; }
      } catch (failure) { if (!cancelled) setError(failure.message); }
      if (!cancelled) timer = setTimeout(load, nextActive ? 1000 : 10000);
    };
    void load();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [crewId]);
  const [stopping, setStopping] = useState(false);
  const stop = async taskId => {
    setStopping(true);
    try { await window.api.cancelCrew(crewId, taskId); setState(await window.api.getCrewSnapshot(crewId)); setError(''); }
    catch (failure) { setError(failure.message); }
    finally { setStopping(false); }
  };
  const canStop = state?.active && state?.run?.status === 'running' && typeof window.api.cancelCrew === 'function';
  const [recipient,setRecipient]=useState('lead'), [message,setMessage]=useState(''), [sending,setSending]=useState(false);
  const send = async event => {
    event.preventDefault(); setSending(true);
    try { const result=await window.api.messageCrew(crewId,recipient,message); if(!result.success) throw new Error(result.error); setMessage(''); setState(await window.api.getCrewSnapshot(crewId)); setError(''); }
    catch(failure) { setError(failure.message); } finally { setSending(false); }
  };
  const tasks = state?.tasks ?? [];
  const names = new Map(tasks.map((task, index) => [task.id, `Task ${index + 1}`]));
  const [page, setPage] = useState('tasks');
  const [recoveryBusy,setRecoveryBusy]=useState(false),[restorePreview,setRestorePreview]=useState(null);
  const recover=async(runId,apply=false)=>{
    setRecoveryBusy(true);setError('');
    try{const result=await window.api.restoreCrew(crewId,runId,{preview:!apply,checkpointId:apply?restorePreview?.checkpoint_id:undefined});if(apply){if(!result.success)throw new Error('Rollback was partial; inspect recovery history before further work.');setRestorePreview(null);setState(await window.api.getCrewSnapshot(crewId));}else setRestorePreview({...result,runId});}
    catch(failure){setError(failure.message);}finally{setRecoveryBusy(false);}
  };
  const releaseRecovery=async runId=>{setRecoveryBusy(true);try{await window.api.releaseCrewRecovery(crewId,runId);setState(await window.api.getCrewSnapshot(crewId));setRestorePreview(null);}catch(failure){setError(failure.message);}finally{setRecoveryBusy(false);}};
  const [query,setQuery]=useState(''),[listPage,setListPage]=useState(0);
  useEffect(()=>setListPage(0),[page,query]);
  const matches=value=>!query.trim()||String(value).toLowerCase().includes(query.trim().toLowerCase());
  const filteredTasks=tasks.filter(task=>matches([task.owner,task.description,task.status,names.get(task.id)].join(' ')));
  const filteredMembers=(state?.members??[]).filter(member=>matches([member.name,member.profile,member.role_name,member.persona_name,member.retired?'retired':'active'].join(' ')));
  const filteredActivity=(state?.activity??[]).filter(event=>matches([event.operation,event.status,event.error].join(' ')));
  const count=page==='tasks'?filteredTasks.length:page==='members'?filteredMembers.length:filteredActivity.length;
  const currentPage=Math.min(listPage,Math.max(0,Math.ceil(count/25)-1));
  const visible=rows=>rows.slice(currentPage*25,currentPage*25+25);
  const completed = tasks.filter(task => task.status === 'completed').length;
  const blocked = tasks.filter(task => task.status === 'blocked').length;
  const tabs = [['tasks', 'Tasks', FiList, tasks.length], ['board', 'Board', FiList, (state?.board?.total??0)+(state?.proposals?.pending??0)], ['members', 'Members', FiUsers, state?.members?.length ?? 0], ['messages', 'Messages', FiMessageSquare, state?.messages?.length ?? 0], ['activity', 'Activity', FiActivity, state?.activity?.length ?? 0],['recovery','Recovery',FiActivity,state?.checkpoints?.length??0]];
  const button = 'ui-secondary-button material-control sk-button ui-radius-control crew-button';
  const badge = value => <span className="crew-badge" data-state={value}>{({pending:'Queued',running:'Working',completed:'Completed',blocked:'Blocked',partial:'Partial',cancelled:'Stopped',ended:'Finished',delivered:'Delivered',queued:'Queued',sleeping:'Waiting',waiting:'Waiting for message'})[value] ?? value}</span>;
  return <>
    <dialog ref={dialog} aria-labelledby={title} onCancel={event => { event.preventDefault(); onClose(); }}
      className="crew-modal subagent-transcript-modal sk-surface-floating material-dialog sk-window sk-dialog fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-24px)] max-w-[1040px] overflow-hidden p-0 text-[var(--text-primary)]">
      <div className="subagent-transcript-layout flex max-h-[88dvh] flex-col">
        <header className="subagent-transcript-header crew-header">
          <span className="crew-emblem material-well sk-well"><FiUsers aria-hidden="true" size={22}/></span>
          <div className="min-w-0 flex-1"><h2 id={title} className="font-semibold">Crew activity</h2><p className="text-xs text-[var(--text-muted)]">{state?.active ? 'Live activity' : state ? 'Saved activity' : 'Loading…'} · {completed} of {tasks.length} tasks completed</p></div>
          {canStop && <button type="button" disabled={stopping} onClick={() => stop()} className={button}><FiSquare aria-hidden="true"/>Stop Crew</button>}
          {state?.session_id&&!state.active&&state.has_recoverable_work&&<button type="button" className={button} onClick={()=>{const event=new CustomEvent('continuum:resume-crew',{cancelable:true,detail:{sessionId:state.session_id,resumeMessageId:state.resume_message_id}});if(!window.dispatchEvent(event))onClose();else setError('Open this Crew in its owning chat to resume it.');}}>Resume Crew</button>}
          <button type="button" onClick={onClose} aria-label="Close Crew activity" className={`${button} crew-close`}><FiX aria-hidden="true" size={18}/></button>
        </header>
        {state?.found && <>
          <div className="crew-overview">
            {state.controls && <WorkerControls key={state.controls.executionId} controls={state.controls} parentSessionId={state.session_id} crewId={crewId}/>}
            <div className="crew-summary-line">{badge(state.run?.status ?? 'ended')}<span>{tasks.filter(task=>task.status==='running').length} working</span><span>{blocked} blocked</span>
              {state.run && <span className="crew-budget">Shared tool budget: {state.run.tool_calls} / {state.run.max_tool_calls ?? 'unlimited'}</span>}
            </div>
            <progress aria-label="Completed Crew tasks" value={completed} max={Math.max(tasks.length,1)} className="crew-progress"/>
            <details className="crew-objective"><summary><FiChevronRight aria-hidden="true"/>Request details</summary><p className="whitespace-pre-wrap break-words mt-2">{state.objective}</p></details>
          </div>
          <div role="tablist" aria-label="Crew sections" className="crew-tabs ui-tab-strip">{tabs.map(([id,label,Icon,count],index)=><button key={id} className="material-tab sk-tab" role="tab" id={`${title}-${id}-tab`} aria-controls={`${title}-panel`} aria-selected={page===id} tabIndex={page===id?0:-1} onClick={()=>setPage(id)} onKeyDown={event=>{let next;if(event.key==='ArrowRight')next=(index+1)%tabs.length;if(event.key==='ArrowLeft')next=(index+tabs.length-1)%tabs.length;if(event.key==='Home')next=0;if(event.key==='End')next=tabs.length-1;if(next!==undefined){event.preventDefault();setPage(tabs[next][0]);document.getElementById(`${title}-${tabs[next][0]}-tab`)?.focus();}}}><Icon aria-hidden="true"/>{label}<span>{count}</span></button>)}</div>
        </>}
        <div id={`${title}-panel`} role="tabpanel" aria-labelledby={`${title}-${page}-tab`} className="subagent-transcript-body crew-body min-h-0 flex-1 overflow-auto overscroll-contain">
          {error && <p role="alert" className="crew-alert"><FiAlertCircle aria-hidden="true"/>Could not refresh Crew: {error}</p>}
          {!state && !error && <p className="crew-empty">Loading Crew activity…</p>}
          {state?.found === false && <p className="crew-empty">No saved Crew was found.</p>}
          {state?.found && <>
            {state.coordination_error && <p role="alert" className="crew-alert">Crew dispatch paused: {state.coordination_error}</p>}
            {page==='recovery'&&<section aria-label="Crew recovery"><p className="crew-muted mb-3">Restore only this Crew run’s integrated file changes. Stop workspace activity first. Newer conflicting edits are preserved. A rollback also saves undo recovery and invalidates affected task evidence.</p>
              {!state.checkpoints?.length&&<p className="crew-empty">No Crew changes have been integrated yet. Workers’ private copies remain separate.</p>}
              {state.checkpoints?.map(point=><article key={point.run_id} className="crew-task mb-3"><strong>{point.state==='restored'?'Rolled back':point.state==='partial'?'Partial rollback · inspect recovery':'Saved Crew restore point'}</strong><p className="crew-muted mt-1">{point.created_at} · {point.integrations} integration checkpoints</p><p className="crew-muted break-all">Run: {point.run_id}</p>
                {!state.active&&point.state!=='restored'&&typeof window.api.restoreCrew==='function'&&<button type="button" className={button} disabled={recoveryBusy} onClick={()=>recover(point.run_id)}>Preview rollback</button>}
                {!state.active&&typeof window.api.releaseCrewRecovery==='function'&&<details className="mt-2"><summary>Recovery retention</summary><p className="crew-muted">Release protection to let normal recovery retention remove this run’s checkpoints later. This does not change workspace files.</p><button type="button" className={button} disabled={recoveryBusy} onClick={()=>releaseRecovery(point.run_id)}>Release recovery protection</button></details>}
                {restorePreview?.runId===point.run_id&&<div className="mt-3" role="status"><p>{restorePreview.preview.restored.length} paths to restore · {restorePreview.preview.removed.length} removals · {restorePreview.preview.skipped.length} conflicts or skipped paths</p><p className="crew-muted">Safety: {restorePreview.preview.safety?.verdict}</p>{restorePreview.preview.complete&&restorePreview.preview.safety?.verdict==='safe'&&<button type="button" className={button} disabled={recoveryBusy||state.active} onClick={()=>recover(point.run_id,true)}>Roll back this Crew run</button>}</div>}
              </article>)}
            </section>}
            {page==='board' && <section aria-label="Crew shared board">
              <h3 className="font-semibold mb-2">Shared decisions and facts</h3>
              <p className="crew-muted mb-3">Members append findings. The lead maintains the final board and approves proposed work.</p>
              {!state.board?.entries?.length && <p className="crew-empty">No shared decisions yet.</p>}
              {state.board?.entries?.map(entry=><article key={entry.id} className="crew-task mb-2"><p className="crew-muted">{entry.author}{entry.edited_by_lead?' · edited by lead':''}</p><p className="whitespace-pre-wrap break-words">{entry.body}</p></article>)}
              <h3 className="font-semibold mt-4 mb-2">Task proposals · {state.proposals?.pending??0} pending</h3>
              {!state.proposals?.items?.length && <p className="crew-empty">No proposed work yet.</p>}
              {state.proposals?.items?.map(proposal=><article key={proposal.id} className="crew-task mb-2"><p className="crew-muted">{proposal.author} · {proposal.status==='pending'?'Awaiting lead approval':proposal.status==='approved'?'Approved as assignment':'Rejected'}</p><p className="whitespace-pre-wrap break-words">{proposal.description}</p>{proposal.note&&<p className="crew-muted mt-1">{proposal.note}</p>}</article>)}
            </section>}
            {['tasks','members','activity'].includes(page)&&<div className="crew-list-controls"><TextField label="Search Crew" aria-label="Search Crew" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Filter by name, role, status or text…"/><div className="crew-summary-line"><span className="crew-muted">{count?currentPage*25+1:0}–{Math.min((currentPage+1)*25,count)} of {count}</span><button type="button" className={button} aria-label="Previous Crew page" disabled={currentPage===0} onClick={()=>setListPage(currentPage-1)}>Previous</button><button type="button" className={button} aria-label="Next Crew page" disabled={(currentPage+1)*25>=count} onClick={()=>setListPage(currentPage+1)}>Next</button></div></div>}
            {page==='tasks' && <section aria-label="Crew tasks" className="space-y-3">{!tasks.length && <p className="crew-empty">Tasks will appear here when the lead assigns work.</p>}{visible(filteredTasks).map(task => <article key={task.id} className="ui-card material-panel sk-panel ui-radius-control crew-task">
              <div className="crew-task-heading"><strong title={task.id}>{names.get(task.id)}</strong>{badge(task.completion_blocker==='waiting_for_message'?'waiting':task.status)}<span className="crew-muted">{task.owner ?? 'Unassigned'}</span>
                {task.controls?.waitingForRam && <span role="status" className="crew-muted">Waiting for available RAM</span>}
                <div className="crew-task-actions">{task.controls && state.controls && <WorkerControls compact controls={task.controls} parentSessionId={state.session_id} childSessionId={task.child_session_id}/>}{canStop && ['pending','running'].includes(task.status) && <button type="button" disabled={stopping} onClick={()=>stop(task.id)} className={button}><FiSquare aria-hidden="true"/>Stop worker</button>}
                {task.child_session_id && !task.child_session_id.startsWith('dispatch:') && <button type="button" className={button} onClick={()=>setWorker(task)}><FiActivity aria-hidden="true"/>View worker</button>}</div>
              </div>
              <p className="crew-description">{task.description}</p>
              <p className="crew-muted mt-2">{task.plan_step_id ? (task.plan_step_description ? `Main plan · step ${task.plan_step_position}: ${task.plan_step_description}` : 'Linked plan step was removed · lead can relink assignment') : 'Legacy assignment · no plan link'}</p>
              {task.write_scope?.length > 0 && <p className="crew-muted mt-2">Owns: {task.write_scope.join(', ')}</p>}
              {task.isolation && <p className="crew-muted mt-2">{{preparing:'Preparing private workspace',ready:task.ready_to_integrate?'Private changes ready for lead integration':'Working in a private workspace',integrated:'Changes integrated into main workspace',discarded:'Private changes discarded',failed:'Private workspace preparation failed'}[task.isolation]}</p>}
              {task.status==='pending' && task.evidence?.startsWith('Write scope overlaps') && <p className="crew-muted mt-2">Waiting for another assignment to release these files.</p>}
              {task.member_status && <p className="crew-muted mt-2">Member report: {task.member_status === 'finished' ? (task.status === 'completed' ? 'Finished · verified by lead' : 'Finished · awaiting lead verification') : task.member_status} — {task.member_note}</p>}
              {task.status==='blocked' && <p className="crew-muted mt-2">{
                task.evidence?.includes('stopped by request') ? 'You stopped this worker.' :
                task.worker_diagnostic ?? childRunStopMessage({ status: task.worker_status, stopReason: task.worker_stop_reason,
                  accounting: { completionClass: task.worker_completion_class } }) ??
                (task.evidence?.includes('aggregate_tool_limit') ? 'Crew reached its shared tool-call limit.' :
                  task.completion_blocker === 'waiting_for_message' ? 'The worker is waiting for a message.' :
                  'The assignment is blocked. See the details below for saved progress.')
              }</p>}
              {task.quality && <div className="crew-muted mt-2" data-crew-quality="">
                <p>Verification: {{pending:'Waiting for assignment',working:'Member working',pending_private:'Checks queued',checking_private:'Checking private changes',awaiting_integration:'Ready for lead integration',pending_merged:'Merged checks queued',checking_merged:'Checking merged result',reviewing:'Independent review running',repair_queued:'Repair queued',passed:task.quality.review_required?'Checks and independent review passed':task.quality.acceptance_checks?.length?'Acceptance checks passed':'Member outcome recorded',blocked:'Blocked',stale:'Evidence needs refreshing'}[task.quality.state] ?? task.quality.state}
                  {task.quality.repair_attempt > 0 ? ` · repair ${task.quality.repair_attempt}/${task.quality.repair_limit}` : ''}</p>
                {task.quality.blocker && <p className="mt-1 whitespace-pre-wrap">{task.quality.blocker}</p>}
                {task.quality.review?.findings?.map((finding,index)=><p key={index} className="mt-1">{finding}</p>)}
                {task.quality.reviewer_child_session_id && <button type="button" className={button} onClick={()=>setWorker({...task,owner:'Independent reviewer',child_session_id:task.quality.reviewer_child_session_id})}><FiActivity aria-hidden="true"/>View independent review</button>}
              </div>}
              {task.ready_to_complete && <p className="crew-muted mt-2">Ready for lead verification</p>}
              {task.auto_complete && <p className="crew-muted mt-2">Automatic assignment completion enabled · checks{task.quality?.review_required?', integration and independent review':''} required</p>}
              {task.budget&&<p className="crew-muted mt-2">Assignment budget: {task.budget.usage.tool_calls??0} / {task.budget.limits.maxToolCalls??'shared'} tools · {task.budget.usage.turns??0} / {task.budget.limits.maxTurns??'shared'} requests<br/>Tokens: {task.budget.usage.input_tokens??0} / {task.budget.limits.maxInputTokens??'shared'} input · {task.budget.usage.output_tokens??0} / {task.budget.limits.maxOutputTokens??'shared'} output{(task.budget.usage.estimated_input||task.budget.usage.estimated_output||task.budget.usage.reserved_output)?' · includes estimated/reserved usage':''}{task.priority?` · priority ${task.priority}`:''}</p>}
              {task.completion_blocker==='waiting_for_message' && <p className="crew-muted mt-2">Waiting for message · assignment unfinished</p>}
              {!!task.dependencies.length && <p className="crew-muted mt-2">Depends on {task.dependencies.map(id=>names.get(id)??'Unknown task').join(', ')} · {task.status==='pending'&&!task.ready?'Waiting for prerequisites':task.ready?'Ready':'Prerequisites checked before work'}</p>}
              {<details className="crew-task-details"><summary><FiChevronRight aria-hidden="true"/>Results and assignment details</summary>
                <p className="whitespace-pre-wrap break-words mt-3">{task.description}</p>
                {task.quality?.handoff && <div className="mt-3"><h4 className="font-semibold mb-2">Member handoff</h4><p>{task.quality.handoff.summary}</p>
                  {task.quality.handoff.files_changed?.length > 0 && <p className="crew-muted mt-1">Reported files: {task.quality.handoff.files_changed.join(', ')}</p>}
                  {task.quality.handoff.evidence?.length > 0 && <p className="crew-muted mt-1">Reported evidence: {task.quality.handoff.evidence.join(' · ')}</p>}
                  {task.quality.handoff.open_questions?.length > 0 && <p className="crew-muted mt-1">Open questions: {task.quality.handoff.open_questions.join(' · ')}</p>}
                </div>}
                {task.quality?.last_failure && <p className="crew-muted mt-3 whitespace-pre-wrap">Last failed verification (attempt {task.quality.last_failure.attempt}): {task.quality.last_failure.check}{task.quality.last_failure.output ? ` · ${task.quality.last_failure.output}` : ''}</p>}
                {task.quality?.checks?.length > 0 && <div className="mt-3"><h4 className="font-semibold mb-2">Acceptance checks</h4>{task.quality.checks.map((check,index)=><p key={index} className="crew-muted whitespace-pre-wrap">{check.stage}: {check.command ?? check.path} · {check.status}{check.exit_code !== null ? ` (exit ${check.exit_code})` : ''}{check.output ? `\n${check.output}` : ''}</p>)}</div>}
                {task.evidence && <div className="mt-3"><h4 className="font-semibold mb-2">{task.status==='blocked'?'Why this task stopped':'Evidence'}</h4><div className="assistant-markdown"><ReactMarkdown skipHtml disallowedElements={['img']}>{task.evidence}</ReactMarkdown></div></div>}
                {task.result && <div className="mt-3"><h4 className="font-semibold mb-2">Returned findings</h4><div className="assistant-markdown"><ReactMarkdown skipHtml disallowedElements={['img']}>{task.result}</ReactMarkdown></div></div>}
                {task.truncated && <p className="crew-muted mt-2">Preview shortened. Open worker details for full findings.</p>}
              </details>}
            </article>)}</section>}
            {page==='members' && <section aria-label="Crew members" className="crew-members">{visible(filteredMembers).map(member=>{
              const saved=state.member_sessions?.find(item=>item.name===member.name);
              const current=tasks.find(task=>task.owner===member.name&&task.status==='running');
              const status=member.retired?'Retired · history retained':saved?.waiting_for_message?'Waiting for message':current?(current.worker_status==='unavailable'?'Awaiting dispatch':current.worker_status):saved?(['completed','saved'].includes(saved.status)?'Idle · context retained':saved.status):'Not started';
              return <article key={member.name} className="ui-card material-panel sk-panel ui-radius-control crew-member"><FiUsers aria-hidden="true" className="crew-member-icon"/><strong>{member.name}</strong><p className="crew-muted">{member.profile.replaceAll('_',' ')}{member.role_name?` · ${member.role_name}`:''}{member.persona_name?` · persona: ${member.persona_name}`:''}</p><p className="crew-member-status">{status}</p>{saved?.model && <p className="crew-muted mb-3 break-words" title={saved.model}>{saved.provider==='local'?'Local':'Cloud'} · {saved.provider==='local'?saved.model.split('/').pop():saved.model}</p>}{saved && <button type="button" className={button} onClick={()=>setWorker({child_session_id:saved.child_session_id,owner:member.name})}><FiActivity aria-hidden="true"/>View member</button>}</article>;
            })}{!state.members.length&&<p className="crew-empty">No members assigned yet.</p>}</section>}
            {page==='messages' && <section aria-label="Crew messages"><p className="crew-muted mb-3">Latest 20 messages between the lead and Crew members.</p>
              {!(state.messages??[]).length && <p className="crew-empty"><FiMessageSquare aria-hidden="true" size={24}/>No messages yet. Member conversations will appear here.</p>}
              <ol className="space-y-3">{(state.messages??[]).map(item=><li key={item.id} className="ui-card material-panel sk-panel ui-radius-control crew-task"><div className="crew-task-heading"><strong>{item.sender}</strong><FiArrowRight aria-hidden="true"/><strong>{item.recipient}</strong>{badge(item.status)}</div><p className="whitespace-pre-wrap break-words mt-3">{item.body}</p>{item.result&&<details className="crew-task-details"><summary><FiChevronRight aria-hidden="true"/>Reply / outcome</summary><div className="assistant-markdown mt-2"><ReactMarkdown skipHtml disallowedElements={['img']}>{item.result}</ReactMarkdown></div></details>}</li>)}</ol>
              {canStop && typeof window.api.messageCrew==='function' && <form onSubmit={send} className="crew-message-form"><SelectField label="Recipient" aria-label="Message recipient" value={recipient} onChange={event=>setRecipient(event.target.value)}><option value="lead">Lead</option>{state.members.filter(member=>!member.retired).map(member=><option key={member.name} value={member.name}>{member.name}</option>)}</SelectField><TextField label="Message" aria-label="Crew message" value={message} onChange={event=>setMessage(event.target.value)} maxLength={2000} placeholder="Message a member…"/><button type="submit" disabled={sending||!message.trim()} className={button}><FiSend aria-hidden="true"/>{sending?'Sending…':'Send'}</button></form>}
            </section>}
            {page==='activity' && <section aria-label="Crew execution history"><p className="crew-muted mb-3">Latest 100 coordination events.</p><ol className="crew-events">{visible(filteredActivity).map((event,index)=><li key={`${event.id}-${index}`}><FiActivity aria-hidden="true"/><div><strong>{({add_member:'Member added',retire_member:'Member retired',reactivate_member:'Member reactivated',list_roles:'Roles inspected',add_task:'Task created',dispatch:'Worker dispatched',wait:'Waiting for updates',complete:'Task completed',inspect:'Progress checked',message:'Message sent',read_messages:'Messages read',cancel:'Work stopped',claim:'Task claimed',block:'Task blocked',release:'Task released'})[event.operation]??'Crew update'}</strong><span className="crew-muted ml-2">{event.status}</span>{event.error&&<p className="crew-alert whitespace-pre-wrap break-words">{event.error}</p>}</div></li>)}</ol>{!state.activity.length&&<p className="crew-empty">No activity recorded yet.</p>}</section>}
          </>}
        </div>
      </div>
    </dialog>
    {worker && <SubagentTranscriptModal childSessionId={worker.child_session_id} task={worker.description} memberName={worker.owner} memberWaiting={Boolean(state?.member_sessions?.find(member=>member.name===worker.owner)?.waiting_for_message)} onClose={()=>setWorker(null)}/>}
  </>;
}
