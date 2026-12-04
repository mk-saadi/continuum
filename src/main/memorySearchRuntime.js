'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');

function searchMemoryInWorker(request, signal) {
  const { getDatabasePath } = require('./db');
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'memorySearchWorker.js'), {
      workerData: { databasePath: getDatabasePath(), request },
    });
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(result);
    };
    const abort = () => { worker.terminate(); finish(signal.reason instanceof Error ? signal.reason : new Error('Memory search cancelled.')); };
    const timer = setTimeout(() => {
      worker.terminate();
      finish(null, JSON.stringify({ results: { facts: [], chats: [] }, has_more: true, next_cursor: null, timed_out: true,
        instructions: 'Search incomplete: the 30-second limit was reached before a page was returned. No continuation cursor is available. Retry with a narrower project, chat, or date filter. Do not claim that no matches exist or that this search is complete.' }));
    }, 30500);
    worker.once('message', message => {
      worker.terminate();
      if (message.error) finish(new Error(message.error)); else finish(null, message.result);
    });
    worker.once('error', error => finish(error));
    worker.once('exit', code => { if (!settled) finish(new Error(`Memory search worker exited before returning a result (exit ${code}).`)); });
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  });
}

module.exports = { searchMemoryInWorker };
