'use strict';
const controls = require('./liveControl');

function desktop(waiting) {
  // Follow the existing interruption notification preferences. Keep only
  // attempt IDs in OS callbacks, never the workers' full model contexts.
  require('../services/notificationService').sendDesktopNotification({
    type:'error',
    title:'Agents paused due to low RAM',
    body:waiting.length+' waiting. Completed work is preserved. Execution resumes automatically.',
    actions:[{type:'button',text:'View details'},{type:'button',text:'Cancel waiting agents'}],
    onOpen(win) {
      const current = waiting.find(entry=>entry.active);
      if (current) win.webContents.send('subagent:ram-details',current.id);
    },
    onAction(index,open) {
      if (index===0) open();
      if (index!==1) return;
      for (const entry of waiting) {
        if (!entry.active) continue;
        const attempt = require('./executionStore').listExecutions(entry.id).find(a=>a.id===entry.attempt);
        if (attempt?.status==='running') attempt.controller?.abort();
      }
    },
  });
}

function createMonitor(notify = desktop, timers = globalThis) {
  const waiting = new Set();
  let alarms = [];
  const report = () => {
    if (!waiting.size) return;
    try { notify([...waiting]); } catch { /* Desktop notifications are optional. */ }
  };
  return function enter(session) {
    if (!session) return () => {};
    const entry = { id:session.id, active:true, attempt:require('./executionStore').listExecutions(session.id).at(-1)?.id };
    waiting.add(entry);
    const status = timers.setTimeout(()=>{
      controls.ram(session,true);
      require('./sessionManager').pushActivity(session,{type:'note',text:'Waiting for available RAM. Execution resumes automatically.'});
    },30000);
    if (waiting.size === 1) alarms = [120000,600000].map(ms=>timers.setTimeout(()=>report(),ms));
    return () => {
      entry.active=false;
      waiting.delete(entry);
      timers.clearTimeout(status);
      controls.ram(session,false);
      if (!waiting.size) { for (const alarm of alarms) timers.clearTimeout(alarm); alarms=[]; }
    };
  };
}
module.exports = { createMonitor, enter:createMonitor() };
