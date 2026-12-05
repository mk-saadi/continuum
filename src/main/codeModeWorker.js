'use strict';

const { parentPort, workerData } = require('node:worker_threads');
const { getQuickJS } = require('quickjs-emscripten');
const errorMessage = value => value?.message || (typeof value === 'string' ? value : JSON.stringify(value)) || 'Script threw an empty error.';

// User JavaScript executes inside QuickJS WASM, never Node's vm/eval.
(async () => {
  const QuickJS = await getQuickJS();
  const runtime = QuickJS.newRuntime();
  runtime.setMemoryLimit(64 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + workerData.timeoutMs;
  runtime.setInterruptHandler(() => Date.now() >= deadline);
  const vm = runtime.newContext();
  const pending = new Map();
  let nextId = 0, ended = false;
  const done = error => {
    if (ended) return;
    ended = true;
    parentPort.postMessage({ type: 'done', ...(error ? { error: String(error.message ?? error) } : {}) });
  };
  const drain = () => {
    if (ended) return;
    const result = runtime.executePendingJobs();
    if (result.error) { const error = vm.dump(result.error); result.error.dispose(); done(errorMessage(error)); }
    // No timers or other sources of progress exist in the guest.
    setImmediate(() => { if (!ended && !pending.size) done('Code Mode script is waiting on a promise that cannot settle.'); });
  };
  const install = (name, callback) => {
    const handle = vm.newFunction(name, callback);
    vm.setProp(vm.global, name, handle); handle.dispose();
  };
  install('__call', (name, args) => {
    const id = ++nextId;
    const deferred = vm.newPromise();
    pending.set(id, deferred);
    parentPort.postMessage({ type: 'call', id, name: vm.getString(name), json: vm.getString(args) });
    return deferred.handle;
  });
  install('__text', value => { parentPort.postMessage({ type: 'output', text: vm.getString(value) }); });
  parentPort.on('message', message => {
    if (ended || message.type !== 'result') return;
    const deferred = pending.get(message.id);
    if (!deferred) return;
    pending.delete(message.id);
    const handle = vm.newString(message.error ?? message.json);
    if (message.error) deferred.reject(handle); else deferred.resolve(handle);
    handle.dispose(); deferred.dispose(); drain();
  });
  const source = `
    const tools = Object.freeze(Object.fromEntries(${JSON.stringify(workerData.names)}.map(name =>
      [name, async (args) => { let result; try { result = await __call(name, JSON.stringify(args)); } catch (error) { throw Error(String(error)); } return JSON.parse(result); }])));
    const text = value => __text(typeof value === 'string' ? value : JSON.stringify(value) ?? String(value));
    (async () => { const value = await (async () => {\n${workerData.code}\n})(); if (value !== undefined) text(value); })()
  `;
  const evaluated = vm.evalCode(source, 'continuum-code-mode.js');
  if (evaluated.error) {
    const error = vm.dump(evaluated.error); evaluated.error.dispose(); done(errorMessage(error));
  } else {
    const handle = evaluated.value;
    vm.resolvePromise(handle).then(result => {
      if (result.error) { const error = vm.dump(result.error); result.error.dispose(); done(errorMessage(error)); }
      else { result.value.dispose(); done(); }
    }).catch(done);
    handle.dispose(); drain();
  }
})().catch(error => parentPort.postMessage({ type: 'done', error: String(error.message ?? error) }));
