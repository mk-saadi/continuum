'use strict';

// Run-local controls. No pause marker, status, timestamp or control ID is
// projected into a provider request. Only actual steering extends the tail.
const { randomUUID } = require('node:crypto');
const states = new WeakMap();
const groups = new WeakMap();
const memberships = new WeakMap();
const sessions = () => require('./sessionManager');
const live = s => ['created','running','waiting'].includes(s?.status);
function state(target) {
  if (!states.has(target)) states.set(target, { paused:false, messages:[], waiters:new Set() });
  return states.get(target);
}
function bind(session, run) {
  if (!run || memberships.get(session) === run) return;
  memberships.set(session, run);
  const group = state(run);
  if (!groups.has(run)) groups.set(run,new Set());
  groups.get(run).add(session);
  if (!session.checkOnly) for (const {id,text} of group.messages)
    state(session).messages.push({id,text,status:'Queued'});
}
function closeGroup(run) {
  for (const child of groups.get(run) ?? []) {
    if (memberships.get(child) !== run) continue;
    memberships.delete(child);
    const own = states.get(child);
    if (own) {
      own.paused=false;
      wake(own);
      for (const message of own.messages)
        if (message.status==='Queued') message.status='Undelivered';
    }
  }
  groups.delete(run);
  const group=states.get(run);
  if (group) { group.paused=false; wake(group); }
}
function groupOf(session) {
  const run = memberships.get(session);
  return run && state(run);
}
function snapshot(target) {
  const own = states.get(target), group = groupOf(target);
  return {
    paused: !!own?.paused, crewPaused: !!group?.paused,
    waitingForRam: !!own?.waitingForRam, atBoundary: !!own?.atBoundary,
    checkOnly: !!target?.checkOnly,
    messages: (own?.messages ?? []).map(m => ({...m})),
  };
}
function wake(control) {
  for (const resume of [...control.waiters]) resume();
}
function apply(target, action, text, broadcast = false) {
  const control = state(target);
  if (action === 'steer') {
    if (typeof text !== 'string' || !text.trim() || text.includes('\0') || text.length > 4000 || target.checkOnly)
      throw new Error('Provide a worker instruction of 1–4000 characters.');
    const message = {id:randomUUID(), text:text.trim(), status:'Queued'};
    control.messages.push(message);
    if (broadcast) for (const child of groups.get(target) ?? []) {
      if (!child.checkOnly && memberships.get(child) === target) state(child).messages.push({...message});
    }
  } else if (action === 'pause' || action === 'resume') {
    control.paused = action === 'pause';
    wake(control);
  } else throw new Error('Unknown worker control.');
  return snapshot(target);
}
function command({parentSessionId,childSessionId,crewId,action,text,executionId}, notifyParent) {
  if (!parentSessionId || Boolean(crewId) === Boolean(childSessionId)) throw new Error('Invalid worker target.');
  let target;
  if (crewId) {
    const {crew,run} = require('../crew').collaborationContext(parentSessionId);
    if (crew.id !== crewId || run.runId !== executionId) throw new Error('Crew run changed.');
    target = run;
  } else {
    target = sessions().getSession(childSessionId);
    if (!live(target) || target.parentSessionId !== parentSessionId || require('./executionStore').listExecutions(target.id).at(-1)?.id !== executionId)
      throw new Error('Worker is no longer running in this chat.');
  }
  const result = apply(target,action,text,!!crewId);
  if (crewId && action === 'resume') require('../crewCollaboration').resumeControls(parentSessionId);
  if (action === 'steer') notifyParent?.(crewId ? 'Crew' : childSessionId, text.trim());
  return result;
}
function paused(session) {
  return !!(states.get(session)?.paused || groupOf(session)?.paused);
}
async function boundary(session, signal) {
  signal?.throwIfAborted();
  while (paused(session)) {
    const own = state(session);
    const control = own.paused ? own : groupOf(session);
    const deadline=require('./executionDeadline').getExecutionDeadline(session?.id);
    deadline?.pause();
    own.atBoundary = true;
    try {
      await new Promise((resolve,reject) => {
        const cleanup = () => { control.waiters.delete(resume); signal?.removeEventListener('abort',abort); };
        const resume = () => { cleanup(); resolve(); };
        const abort = () => { cleanup(); reject(signal.reason); };
        control.waiters.add(resume);
        signal?.addEventListener('abort',abort,{once:true});
      });
    } finally { own.atBoundary = false; deadline?.resume(); }
    signal?.throwIfAborted();
  }
}
function pending(session) {
  return states.get(session)?.messages.some(m=>m.status==='Queued') ?? false;
}
function append(session, add) {
  for (const m of states.get(session)?.messages ?? []) {
    if (m.status !== 'Queued') continue;
    add({role:'user',content:'[User steering]\n'+m.text});
    m.status='Appended';
  }
}
function advance(session, from, to) {
  for (const m of states.get(session)?.messages ?? []) {
    if (m.status !== from) continue;
    m.status=to;
    const run = memberships.get(session);
    const groupMessage = run && state(run).messages.find(item=>item.id===m.id);
    if (groupMessage && groupMessage.status!=='Acknowledged') groupMessage.status=to;
  }
}
function ram(session,waiting) { if (session) state(session).waitingForRam=waiting; }
module.exports={ bind, closeGroup, snapshot, command, paused, boundary, pending, append, advance, ram };
