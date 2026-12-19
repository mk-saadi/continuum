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
    let cancelled = false, timer;
    setState(null); setError('');
    const load = async () => {
      try {
        const next = await window.api.getCrewSnapshot(crewId);
        if (!cancelled) { setState(next); setError(''); }
      } catch (failure) { if (!cancelled) setError(failure.message); }
      if (!cancelled) timer = setTimeout(load, 1000);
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
  const completed = tasks.filter(task => task.status === 'completed').length;
  const blocked = tasks.filter(task => task.status === 'blocked').length;
  const tabs = [['tasks', 'Tasks', FiList, tasks.length], ['members', 'Members', FiUsers, state?.members?.length ?? 0], ['messages', 'Messages', FiMessageSquare, state?.messages?.length ?? 0], ['activity', 'Activity', FiActivity, state?.activity?.length ?? 0]];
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
          <button type="button" onClick={onClose} aria-label="Close Crew activity" className={`${button} crew-close`}><FiX aria-hidden="true" size={18}/></button>
        </header>
        {state?.found && <>
          <div className="crew-overview">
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
            {page==='tasks' && <section aria-label="Crew tasks" className="space-y-3">{!tasks.length && <p className="crew-empty">Tasks will appear here when the lead assigns work.</p>}{tasks.map(task => <article key={task.id} className="ui-card material-panel sk-panel ui-radius-control crew-task">
              <div className="crew-task-heading"><strong title={task.id}>{names.get(task.id)}</strong>{badge(task.completion_blocker==='waiting_for_message'?'waiting':task.status)}<span className="crew-muted">{task.owner ?? 'Unassigned'}</span>
                <div className="crew-task-actions">{canStop && ['pending','running'].includes(task.status) && <button type="button" disabled={stopping} onClick={()=>stop(task.id)} className={button}><FiSquare aria-hidden="true"/>Stop worker</button>}
                {task.child_session_id && !task.child_session_id.startsWith('dispatch:') && <button type="button" className={button} onClick={()=>setWorker(task)}><FiActivity aria-hidden="true"/>View worker</button>}</div>
              </div>
              <p className="crew-description">{task.description}</p>
              <p className="crew-muted mt-2">{task.plan_step_id ? (task.plan_step_description ? `Main plan · step ${task.plan_step_position}: ${task.plan_step_description}` : 'Linked plan step was removed · lead can relink assignment') : 'Legacy assignment · no plan link'}</p>
              {task.member_status && <p className="crew-muted mt-2">Member report: {task.member_status === 'finished' ? (task.status === 'completed' ? 'Finished · verified by lead' : 'Finished · awaiting lead verification') : task.member_status} — {task.member_note}</p>}
              {task.status==='blocked' && <p className="crew-muted mt-2">{
                task.evidence?.includes('stopped by request') ? 'You stopped this worker.' :
                childRunStopMessage({ status: task.worker_status, stopReason: task.worker_stop_reason,
                  accounting: { completionClass: task.worker_completion_class } }) ??
                (task.evidence?.includes('aggregate_tool_limit') ? 'Crew reached its shared tool-call limit.' :
                  task.completion_blocker === 'waiting_for_message' ? 'The worker is waiting for a message.' :
                  'The assignment is blocked. See the details below for saved progress.')
              }</p>}
              {task.ready_to_complete && <p className="crew-muted mt-2">Ready for lead verification</p>}
              {task.completion_blocker==='waiting_for_message' && <p className="crew-muted mt-2">Waiting for message · assignment unfinished</p>}
              {!!task.dependencies.length && <p className="crew-muted mt-2">Depends on {task.dependencies.map(id=>names.get(id)??'Unknown task').join(', ')} · {task.status==='pending'&&!task.ready?'Waiting for prerequisites':task.ready?'Ready':'Prerequisites checked before work'}</p>}
              {<details className="crew-task-details"><summary><FiChevronRight aria-hidden="true"/>Results and assignment details</summary>
                <p className="whitespace-pre-wrap break-words mt-3">{task.description}</p>
                {task.evidence && <div className="mt-3"><h4 className="font-semibold mb-2">{task.status==='blocked'?'Why this task stopped':'Evidence'}</h4><div className="assistant-markdown"><ReactMarkdown skipHtml disallowedElements={['img']}>{task.evidence}</ReactMarkdown></div></div>}
                {task.result && <div className="mt-3"><h4 className="font-semibold mb-2">Returned findings</h4><div className="assistant-markdown"><ReactMarkdown skipHtml disallowedElements={['img']}>{task.result}</ReactMarkdown></div></div>}
                {task.truncated && <p className="crew-muted mt-2">Preview shortened. Open worker details for full findings.</p>}
              </details>}
            </article>)}</section>}
            {page==='members' && <section aria-label="Crew members" className="crew-members">{state.members.map(member=>{
              const saved=state.member_sessions?.find(item=>item.name===member.name);
              const current=tasks.find(task=>task.owner===member.name&&task.status==='running');
              const status=saved?.waiting_for_message?'Waiting for message':current?(current.worker_status==='unavailable'?'Awaiting dispatch':current.worker_status):saved?(['completed','saved'].includes(saved.status)?'Idle · context retained':saved.status):'Not started';
              return <article key={member.name} className="ui-card material-panel sk-panel ui-radius-control crew-member"><FiUsers aria-hidden="true" className="crew-member-icon"/><strong>{member.name}</strong><p className="crew-muted">{member.profile.replaceAll('_',' ')}</p><p className="crew-member-status">{status}</p>{saved?.model && <p className="crew-muted mb-3 break-words" title={saved.model}>{saved.provider==='local'?'Local':'Cloud'} · {saved.provider==='local'?saved.model.split('/').pop():saved.model}</p>}{saved && <button type="button" className={button} onClick={()=>setWorker({child_session_id:saved.child_session_id,owner:member.name})}><FiActivity aria-hidden="true"/>View member</button>}</article>;
            })}{!state.members.length&&<p className="crew-empty">No members assigned yet.</p>}</section>}
            {page==='messages' && <section aria-label="Crew messages"><p className="crew-muted mb-3">Latest 20 messages between the lead and Crew members.</p>
              {!(state.messages??[]).length && <p className="crew-empty"><FiMessageSquare aria-hidden="true" size={24}/>No messages yet. Member conversations will appear here.</p>}
              <ol className="space-y-3">{(state.messages??[]).map(item=><li key={item.id} className="ui-card material-panel sk-panel ui-radius-control crew-task"><div className="crew-task-heading"><strong>{item.sender}</strong><FiArrowRight aria-hidden="true"/><strong>{item.recipient}</strong>{badge(item.status)}</div><p className="whitespace-pre-wrap break-words mt-3">{item.body}</p>{item.result&&<details className="crew-task-details"><summary><FiChevronRight aria-hidden="true"/>Reply / outcome</summary><div className="assistant-markdown mt-2"><ReactMarkdown skipHtml disallowedElements={['img']}>{item.result}</ReactMarkdown></div></details>}</li>)}</ol>
              {canStop && typeof window.api.messageCrew==='function' && <form onSubmit={send} className="crew-message-form"><SelectField label="Recipient" aria-label="Message recipient" value={recipient} onChange={event=>setRecipient(event.target.value)}><option value="lead">Lead</option>{state.members.map(member=><option key={member.name} value={member.name}>{member.name}</option>)}</SelectField><TextField label="Message" aria-label="Crew message" value={message} onChange={event=>setMessage(event.target.value)} maxLength={2000} placeholder="Message a member…"/><button type="submit" disabled={sending||!message.trim()} className={button}><FiSend aria-hidden="true"/>{sending?'Sending…':'Send'}</button></form>}
            </section>}
            {page==='activity' && <section aria-label="Crew execution history"><p className="crew-muted mb-3">Latest 100 coordination events.</p><ol className="crew-events">{state.activity.map((event,index)=><li key={`${event.id}-${index}`}><FiActivity aria-hidden="true"/><div><strong>{({add_member:'Member added',add_task:'Task created',dispatch:'Worker dispatched',wait:'Waiting for updates',complete:'Task completed',inspect:'Progress checked',message:'Message sent',read_messages:'Messages read',cancel:'Work stopped',claim:'Task claimed',block:'Task blocked',release:'Task released'})[event.operation]??'Crew update'}</strong><span className="crew-muted ml-2">{event.status}</span>{event.error&&<p className="crew-alert whitespace-pre-wrap break-words">{event.error}</p>}</div></li>)}</ol>{!state.activity.length&&<p className="crew-empty">No activity recorded yet.</p>}</section>}
          </>}
        </div>
      </div>
    </dialog>
    {worker && <SubagentTranscriptModal childSessionId={worker.child_session_id} task={worker.description} memberName={worker.owner} memberWaiting={Boolean(state?.member_sessions?.find(member=>member.name===worker.owner)?.waiting_for_message)} onClose={()=>setWorker(null)}/>}
  </>;
}
