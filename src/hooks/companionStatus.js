import { watchMascotExpression } from '../lib/mascotActivity.mjs';
import { mascotStatus } from '../lib/mascotStatus.mjs';

const reminded = new Map();
export function observeStatus(id, publish, {reminders=true} = {}) {
  let snapshot = {}, plan, closed = false, pushed = false, reminderTimer, revision = 0;
  const palace = window.memoryPalace;
  const update = value => {
    if (closed) return;
    const steps = value?.steps;
    plan = steps?.length ? {done:steps.filter(step=>step.status==='completed').length,total:steps.length} : null;
    publish({...snapshot,plan});
  };
  const off = watchMascotExpression(id,(expression,session)=>{
    snapshot = mascotStatus(session,expression);
    publish({...snapshot,plan});
  });
  const unsubscribe = palace?.onPlanUpdated?.(event=>{
    if (event.sessionId === id) { pushed=true; update(event.plan); }
  });
  palace?.getPlan?.(id).then(result=>{if (!pushed) update(result);}).catch(()=>{});

  if (!reminders) return ()=>{closed=true;off();unsubscribe?.();};

  // Schedule just the nearest reminder. No interval or model call.
  const tasks = window.api?.scheduledTasks;

  async function schedule() {
    const token = ++revision;
    clearTimeout(reminderTimer);
    if (!tasks) return;
    const list = await tasks.list().catch(()=>[]);
    if (closed || token !== revision) return;
    const now = Date.now();
    for (const [key,at] of reminded) if (at<=now) reminded.delete(key);
    const next = list.filter(t=>t.enabled && !t.archivedAt && t.nextRunAt>now &&
      !reminded.has(t.id+':'+t.nextRunAt)).sort((a,b)=>a.nextRunAt-b.nextRunAt)[0];
    if (!next) return;
    reminderTimer = setTimeout(()=>{
      const remaining = next.nextRunAt-Date.now();
      if (remaining<=600001) {
        reminded.set(next.id+':'+next.nextRunAt,next.nextRunAt);
        if (remaining>0) publish({...snapshot,plan,reminder:next.name+' in '+Math.min(10,Math.ceil(remaining/60000))+' min'});
      }
      schedule();
    },Math.min(2147483647,Math.max(0,next.nextRunAt-now-600000)));
  }
  const stop = tasks?.onEvent?.(schedule);
  schedule();
  return ()=>{closed=true;off();unsubscribe?.();stop?.();clearTimeout(reminderTimer);};
}
