'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execute, LIMITS } = require('../src/main/codeMode');
const tools = ['read_project_file', 'list_directory', 'execute_command', 'mcp__read'].map(name => ({ function: { name } }));
const run = (code, options = {}) => execute({ code, tools, dispatch: async (name, args) => ({ name, ...args }), ...options });

test('scripts combine concurrent reads, filter structured results and explicitly return output', async () => {
  let active = 0, peak = 0;
  const result = await run(`const r = await Promise.all(Array.from({length: 8}, (_, i) => tools.read_project_file({relative_path: String(i)}))); return r.map(x => x.path);`, {
    dispatch: async (name, args) => { peak = Math.max(peak, ++active); await new Promise(resolve => setTimeout(resolve, 5)); active--; return { path: args.relative_path, hidden: 'bulk payload' }; },
  });
  assert.equal(result.success, true);
  assert.deepEqual(JSON.parse(result.output[0]), ['0','1','2','3','4','5','6','7']);
  assert.equal(result.calls, 8);
  assert.equal(peak, LIMITS.concurrency);
  assert.ok(!JSON.stringify(result).includes('bulk payload'));
});

test('scripts can follow dependent pagination without a model round trip', async () => {
  const result = await run(`let cursor = 0, all = []; do { const page = await tools.list_directory({relative_path:String(cursor)}); all.push(...page.items); cursor = page.next; } while (cursor); return all;`, {
    dispatch: async (name, args) => ({ items: [Number(args.relative_path)], next: Number(args.relative_path) < 2 ? Number(args.relative_path) + 1 : null }),
  });
  assert.deepEqual(JSON.parse(result.output[0]), [0,1,2]);
});

test('QuickJS exposes no Node, network, timer or import authority', async () => {
  const result = await run(`return [typeof process, typeof require, typeof fetch, typeof setTimeout, typeof Buffer, typeof tools.execute_command, typeof tools.mcp__read, typeof tools.execute_code];`);
  assert.deepEqual(JSON.parse(result.output[0]), Array(8).fill('undefined'));
  assert.equal((await run(`return await import('node:fs');`)).success, false);
  assert.equal((await run(`return Function('return typeof process')();`)).output[0], 'undefined');
  let called = false;
  const bypass = await run(`await __call('execute_command', '{}');`, { dispatch: async () => { called = true; } });
  assert.equal(bypass.success, false); assert.equal(called, false);
});

test('failed calls reject and successful partial output survives script errors', async () => {
  const result = await run(`text('before'); const r = await Promise.allSettled([tools.list_directory({})]); text(r[0].status); throw Error('failure after output');`, { dispatch: async () => { throw Error('denied'); } });
  assert.equal(result.success, false); assert.match(result.error, /failure after output/);
  assert.deepEqual(result.output, ['before', 'rejected']);
  assert.equal((await run('this is invalid JavaScript')).success, false);
});

test('infinite CPU loops, unresolved promises and excess output are bounded', async () => {
  assert.equal((await run('while (true) {}', { timeoutMs: 150 })).success, false);
  assert.match((await run('await new Promise(() => {});')).error, /cannot settle/);
  assert.match((await run(`text('x'.repeat(${LIMITS.outputChars + 1}));`)).error, /output limit/);
  assert.match((await run(`await Promise.all(Array.from({length: 100}, () => tools.list_directory({})));`)).error, /tool-call limit/);
});

test('cancellation aborts queued and active reads', async () => {
  const controller = new AbortController();
  let calls = 0, aborted = 0;
  const pending = run(`await Promise.all(Array.from({length: 10}, () => tools.list_directory({})));`, {
    signal: controller.signal,
    dispatch: (name, args, signal) => new Promise((resolve, reject) => {
      calls++; signal.addEventListener('abort', () => { aborted++; reject(Error('aborted')); }, { once: true });
      if (calls === 4) controller.abort();
    }),
  });
  await assert.rejects(pending, /abort/i);
  assert.equal(calls, 4); assert.equal(aborted, 4);
});

test('scripts do not share global state across executions', async () => {
  assert.equal((await run('globalThis.secret = 42;')).success, true);
  assert.deepEqual((await run('return typeof secret;')).output, ['undefined']);
});

test('unusual thrown values remain failures and oversized tool results never enter the guest', async () => {
  for (const value of ['null', 'undefined', 'false', "''"])
    assert.equal((await run(`throw ${value};`)).success, false, value);
  const result = await run('return await tools.list_directory({});', { dispatch: async () => 'x'.repeat(LIMITS.resultBytes + 1) });
  assert.equal(result.success, false);
  assert.match(result.error, /aggregate tool result limit/);
});
