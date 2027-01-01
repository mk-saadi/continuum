'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const MiB = 1024 ** 2;

// Reserve desktop headroom. Count reclaimable memory, not just unused pages.
// Keep swap modest even on hosts with large compressed swap devices.
function calculate({ available, swapFree, cpus, remainingTasks = Infinity }) {
  const memory = Math.floor(available * 0.7 / MiB) * MiB;
  const swap = Math.floor(Math.min(swapFree / 4, memory / 4) / MiB) * MiB;
  const cpu = Math.max(1, Math.floor(cpus * 80));
  const tasks = Math.floor(Math.min(remainingTasks / 2, memory / (4 * MiB)));
  if (memory < 128 * MiB || tasks < 32)
    throw Object.assign(new Error(`Insufficient sandbox headroom (${Math.floor(available/MiB)} MiB available, ${tasks} task slots).`), {code:'SANDBOX_LOW_RESOURCES'});
  return {memory, swap, cpu, tasks};
}

function currentBudget() {
  const info = fs.readFileSync('/proc/meminfo','utf8');
  const bytes = name => Number(info.match(new RegExp('^'+name+':\\s+(\\d+)', 'm'))?.[1] || 0) * 1024;
  const host = {available: bytes('MemAvailable') || os.freemem(), swapFree: bytes('SwapFree'), cpus: os.availableParallelism()};
  const root = '/sys/fs/cgroup';
  const membership = fs.readFileSync('/proc/self/cgroup','utf8').match(/^0::(\/.*)$/m)?.[1];
  // systemd-run --user --scope creates a sibling under app.slice.
  let group = path.join(root, membership || '/');
  if (group.endsWith('.scope') || group.endsWith('.service')) group = path.dirname(group);
  while (group.startsWith(root + '/')) {
    const read = name => {
      try { return fs.readFileSync(path.join(group, name),'utf8').trim(); }
      catch { return 'max'; }
    };
    for (const [key, controller] of [['available','memory'],['swapFree','memory.swap'],['remainingTasks','pids']]) {
      const max = Number(read(controller+'.max'));
      if (Number.isFinite(max)) host[key] = Math.min(host[key] ?? Infinity, Math.max(0, max - Number(read(controller+'.current'))));
    }
    const [quota,period] = read('cpu.max').split(' ').map(Number);
    if (quota > 0 && period > 0) host.cpus = Math.min(host.cpus, quota/period);
    group = path.dirname(group);
  }
  return calculate(host);
}

// Scope directories can already be gone at exit. Only trust the user manager's
// record for this unique scope, never infer OOM from SIGKILL or command text.
function confirmedOOM(unit) {
  return new Promise(resolve => {
    execFile('/usr/bin/journalctl', ['--user','-b','--no-pager','-o','cat','-n','10','USER_UNIT='+unit,'_COMM=systemd'],
      {timeout:1500,maxBuffer:16384}, (err, out) => resolve(!err && /oom-kill|killed by the OOM killer/i.test(out)));
  });
}

const heavy = /(?:^|[\s;(\|&])(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:build|test|check|typecheck)|node\s+--test|vite\s+build|vitest|jest|pytest|cargo\s+(?:build|test)|make|tsc)\b/;


// FIFO admission across worker scopes. Only builds and test runners wait.
// A queued operation still observes cancellation and its original deadline.
function admission() {
  let running = false;
  const waiting = new Set();
  function release() {
    running = false;
    waiting.values().next().value?.start();
  }
  function acquire({signal,timeoutMs,context,onState}) {
    return new Promise((resolve,reject) => {
      let timer;
      const cleanup = () => {
        waiting.delete(entry);
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      };
      const stop = (code,message) => {
        cleanup();
        reject(Object.assign(new Error(message), {code}));
      };
      const abort = () => stop('NETWORK_COMMAND_ABORTED','Cancelled while waiting for another build or test. No process started.');
      const entry = {sessionId: context?.sessionId,
        revoke: () => stop('NETWORK_AUTHORIZATION_REVOKED','Session closed while waiting for build capacity.'),
        start() { cleanup(); running = true; resolve(release); }};
      if (signal?.aborted) return abort();
      if (!running) return entry.start();
      onState?.({waitingForBuild:true});
      waiting.add(entry);
      signal?.addEventListener('abort',abort,{once:true});
      if (timeoutMs != null) timer = setTimeout(() => stop('SANDBOX_QUEUE_TIMEOUT','Time budget expired waiting for another build or test. No process started.'),timeoutMs);
    });
  }
  return {acquire, revoke(id) { for (const item of waiting) if (id == null || item.sessionId === id) item.revoke(); }};
}
module.exports = {calculate, currentBudget, confirmedOOM, heavy, admission};
