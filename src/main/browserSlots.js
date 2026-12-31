'use strict';
// One lease per assignment, independent of the number of concurrent open calls.
// A blocked shared profile never prevents an unrelated isolated job from starting.
function browserSlots(limit = 3) {
  const active = new Set(), waiting = [];
  function drain() {
    for (const item of [...waiting]) {
      const g = item.scope;
      if (!active.has(g) && ([...active].filter(a=>a.workspace === g.workspace).length >= limit ||
          g.shared && [...active].some(a=>a.shared))) continue;
      active.add(g);
      item.settle();
    }
  }
  async function enter(scope, signal) {
    signal?.throwIfAborted();
    if (scope.finished) throw Error('Browser assignment ended.');
    if (active.has(scope)) return;
    const deadline = require('./subagents/executionDeadline').getExecutionDeadline(scope.child.id);
    await new Promise((resolve,reject)=>{
      let paused = false;
      const abort = () => item.settle(signal.reason || Error('Browser wait cancelled.'));
      const item = {scope, settle(error) {
        waiting.splice(waiting.indexOf(item),1);
        signal?.removeEventListener('abort',abort);
        if (paused) deadline?.resume();
        if (error) reject(error); else resolve();
      }};
      waiting.push(item);
      signal?.addEventListener('abort',abort,{once:true});
      drain();
      if (waiting.includes(item)) { paused = true; deadline?.pause(); }
    });
  }
  function leave(scope) {
    active.delete(scope);
    if (scope.finished) for (const item of [...waiting]) {
      if (item.scope === scope) item.settle(Error('Browser assignment ended.'));
    }
    drain();
  }
  return {enter,leave,resize(value) { limit = value; drain(); }};
}
module.exports = { browserSlots };
