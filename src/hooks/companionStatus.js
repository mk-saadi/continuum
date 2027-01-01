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
    publish({...snapshot,plan,workers});
  };
  // Both HUDs observe the same run. Refresh only while it has delegated work.
  let workerTimer, workerKey, targets, workers;
  function observeWorkers(next) {
    if (next.request !== snapshot.request || next.settled) {
      targets = workers = null;
    }
    if (next.active && (next.children.length || next.crew)) {
      targets = {sessionId:id, run:next.run, children:next.children, crew:next.crew};
    }
    const key = targets && JSON.stringify([next.request,next.active,targets]);
    if (workerKey === key) return;
    workerKey = key;
    clearTimeout(workerTimer);
    if (!targets || !window.desktopCompanion?.workerCounts) return;
    async function refresh() {
      try {
        const counts = await window.desktopCompanion.workerCounts(targets);
        if (closed || workerKey !== key) return;
        if (counts && JSON.stringify(counts) !== JSON.stringify(workers)) {
          workers = counts;
          publish({...snapshot,plan,workers});
        }
      } catch (error) {
        if (!closed && workerKey === key) console.warn('Mascot worker status unavailable',error.message);
      }
      if (!closed && workerKey === key && snapshot.active) workerTimer = setTimeout(refresh,1500);
    }
    refresh();
  }
  const off = watchMascotExpression(id,(expression,session)=>{
    const next = mascotStatus(session,expression);
    observeWorkers(next);
    snapshot = next;
    publish({...snapshot,plan,workers});
  });
  const unsubscribe = palace?.onPlanUpdated?.(event=>{
    if (event.sessionId === id) { pushed=true; update(event.plan); }
  });
  palace?.getPlan?.(id).then(result=>{if (!pushed) update(result);}).catch(()=>{});

  function close() {
    closed = true;
    clearTimeout(workerTimer);
    off();
    unsubscribe?.();
  }
  if (!reminders) return close;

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
        if (remaining>0) publish({...snapshot,plan,workers,reminder:next.name+' in '+Math.min(10,Math.ceil(remaining/60000))+' min'});
      }
      schedule();
    },Math.min(2147483647,Math.max(0,next.nextRunAt-now-600000)));
  }
  const stop = tasks?.onEvent?.(schedule);
  schedule();
  return ()=>{close();stop?.();clearTimeout(reminderTimer);};
}
