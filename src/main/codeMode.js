'use strict';

const { Worker } = require('node:worker_threads');
const path = require('node:path');

// Reviewed native reads only. MCP annotations are not an execution guarantee.
const READ_TOOLS = Object.freeze(['list_directory', 'search_project_content', 'read_project_file',
  'git_read', 'read_history', 'git_status', 'git_diff', 'git_log', 'git_show', 'git_branch', 'git_blame', 'search_memory', 'get_recent_chat_history']);
const LIMITS = Object.freeze({ calls: 72, concurrency: 4, timeoutMs: 60000, outputChars: 24000, inputChars: 32000, resultBytes: 2 * 1024 * 1024 });
const definition = { type: 'function', function: {
  name: 'execute_code',
  description: 'Optional read-only Code Mode. Run an async JavaScript function body (no markdown fences) to combine advertised native reads, follow pages, and filter results. Use tools.<exact_name>(args), await, Promise.all, text(value), or return value. Only explicit output reaches the model. tools contains only advertised supported reads; ordinary tools remain available. No Node, filesystem, network, imports, timers, persistent state, writes, commands, MCP or nested execute_code. Tool errors reject; use Promise.allSettled when useful. Each nested call counts toward limits. Maximum 72 calls, 4 concurrent, 60 seconds, 24000 output characters. Read tools retain their documented argument/result contracts. Prefer simple direct tools for one operation. Preserve source paths/line ranges, continuation cursors, errors and incomplete-result notices in summaries. Supported names when advertised: ' + READ_TOOLS.filter(name => !['git_status','git_diff','git_log','git_show','git_branch','git_blame','search_memory','get_recent_chat_history'].includes(name)).join(', ') + '.',
  parameters: { type: 'object', properties: { code: { type: 'string', minLength: 1, maxLength: LIMITS.inputChars } }, required: ['code'], additionalProperties: false },
} };

// The worker has no authority: only this bridge can dispatch, with a fresh
// normal authorization check for every operation. Each run owns its worker.
async function execute({ code, tools, dispatch, signal, timeoutMs = LIMITS.timeoutMs }) {
  if (typeof code !== 'string' || !code.trim() || code.length > LIMITS.inputChars) throw new Error('Invalid Code Mode script.');
  signal?.throwIfAborted();
  const names = tools.map(tool => tool.function.name).filter(name => READ_TOOLS.includes(name));
  const controller = new AbortController();
  let worker;
  let calls = 0, active = 0, resultBytes = 0;
  const queue = [];
  const activeTasks = new Set();
  const output = [];
  let outputChars = 0;
  return new Promise((resolve, reject) => {
    let finished = false;
    const finish = async (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      controller.abort();
      const terminated = worker?.terminate();
      await Promise.allSettled([...activeTasks, terminated]);
      if (signal?.aborted) reject(signal.reason ?? new Error('Code Mode cancelled.'));
      else resolve({ success: !error, output, calls, ...(error ? { error: String(error?.message ?? error) } : {}) });
    };
    const abort = () => finish(signal.reason ?? new Error('Code Mode cancelled.'));
    const timer = setTimeout(() => finish(new Error('Code Mode execution timed out.')), timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    const pump = () => {
      while (!finished && active < LIMITS.concurrency && queue.length) {
        const call = queue.shift();
        active++;
        const task = Promise.resolve().then(() => { controller.signal.throwIfAborted(); return dispatch(call.name, call.args, controller.signal); })
          .then(result => {
            if (finished) return;
            const json = JSON.stringify(result ?? null);
            resultBytes += Buffer.byteLength(json);
            if (resultBytes > LIMITS.resultBytes) throw new Error('Code Mode aggregate tool result limit reached.');
            worker.postMessage({ type: 'result', id: call.id, json });
          }).catch(error => {
            if (!finished) worker.postMessage({ type: 'result', id: call.id, error: String(error?.message ?? error) });
          }).finally(() => { activeTasks.delete(task); active--; pump(); });
        activeTasks.add(task);
      }
    };
    try {
      worker = new Worker(path.join(__dirname, 'codeModeWorker.js'), { workerData: { code, names, timeoutMs }, resourceLimits: { maxOldGenerationSizeMb: 128 } });
      worker.on('message', message => {
        if (finished) return;
        if (message.type === 'call') {
          if (++calls > LIMITS.calls) return finish(new Error('Code Mode tool-call limit reached.'));
          if (!names.includes(message.name)) return finish(new Error('Tool is not available in read-only Code Mode.'));
          try {
            if (typeof message.json !== 'string' || message.json.length > LIMITS.inputChars) throw new Error('Code Mode arguments too large.');
            const args = JSON.parse(message.json);
            if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool arguments must be an object.');
            queue.push({ id: message.id, name: message.name, args }); pump();
          } catch (error) { finish(error); }
        } else if (message.type === 'output') {
          if (typeof message.text !== 'string' || (outputChars += message.text.length) > LIMITS.outputChars || output.length >= 1000)
            return finish(new Error('Code Mode output limit reached. Return a smaller summary.'));
          output.push(message.text);
        } else if (message.type === 'done') finish(message.error ? new Error(message.error) : null);
      });
      worker.on('error', finish);
      worker.on('exit', code => { if (!finished) finish(new Error(`Code Mode worker exited (${code}).`)); });
    } catch (error) { finish(error); }
  });
}

module.exports = { definition, READ_TOOLS, LIMITS, execute };
