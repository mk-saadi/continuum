'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'p4-tools-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, BrowserWindow: { getAllWindows: () => [] } };
  return load.call(this, name, ...args);
};
const storage = require('../src/main/db');
storage.initDatabase(directory);
const recovery = require('../src/main/recoveryStore');
const gate = require('../src/main/recoveryMaintenanceGate');
const { executeAgentTool } = require('../src/main/tools/agentTools');
const root = path.join(directory, 'workspace');
fs.mkdirSync(root);
for (let i = 0; i < 80; i++) fs.writeFileSync(path.join(root, `file-${i}.txt`), `original ${i}`);
const project = require('../src/main/projectManager').createProject({ name: 'P4', root_path: root });
const sessionId = 'p4-tools';
require('../src/main/sessionManager').getOrCreateSession(sessionId, 'model', project.id);
const tool = (name, args) => executeAgentTool({ name, arguments: args, sessionId, permissionMode: 'workspace_write' });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
test.after(async () => {
  await delay(300);
  await gate.exclusive(async () => {});
  storage.closeDatabase();
  Module._load = load;
  fs.rmSync(directory, { recursive: true, force: true });
});
test('native reads finish during exclusive maintenance; mutations still wait', { timeout: 5000 }, async () => {
  let release, entered;
  const held = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const maintenance = gate.exclusive(async () => { entered(); await held; });
  await started;
  let wrote = false;
  const mutation = tool('write_project_file', { relative_path: 'queued.txt', content: 'queued' }).then(result => { wrote = true; return result; });
  try {
    const reads = await Promise.race([
      Promise.all([
        tool('read_project_file', { relative_path: 'file-0.txt' }),
        tool('list_directory', { relative_path: '.' }),
        tool('search_project_content', { query: 'original' }),
      ]),
      delay(1000).then(() => { throw Error('Read tools blocked behind maintenance'); }),
    ]);
    for (const result of reads) assert.notEqual(result.success, false, JSON.stringify(result));
    assert.equal(wrote, false);
    assert.equal(fs.existsSync(path.join(root, 'queued.txt')), false);
  } finally { release(); await maintenance; await mutation; }
  assert.equal(fs.readFileSync(path.join(root, 'queued.txt'), 'utf8'), 'queued');
});
test('shell plus eight native edits, compaction and queued cleanup settle with recoverable bytes', { timeout: 15000 }, async t => {
  await recovery.scanWorkspaceState(root);
  const core = require('../src/main/conversationCompaction');
  const messages = [{ role: 'system', content: 'Current instructions' }];
  for (let i = 0; i < 12; i++) messages.push({ role: 'user', content: `Turn ${i} ${'x'.repeat(500)}` });
  let saved = false;
  const compact = core.compact({ owner: {}, force: true,
    payload: { model: 'fixture', messages, tools: [], max_tokens: 200 },
    measure: async p => ({ tokens: Math.ceil(JSON.stringify(p).length / 4), limit: 2000, reserve: p.max_tokens, method: 'test-estimate' }),
    generate: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'Consolidated objective and next actions.' } }] }),
    save: async () => { saved = true; },
  });
  const start = performance.now();
  const command = require('./helpers/approvedNativeCommand.cjs')({ name: 'execute_command',
    arguments: { command: 'printf shell > shell.txt', cwd: '.' }, sessionId, permissionMode: 'full_access' });
  const edits = Array.from({ length: 8 }, (_, i) => tool('write_project_file', { relative_path: `file-${i}.txt`, content: `edited ${i}` }));
  const cleanup = recovery.pruneRecovery({ storageCapMB: 512 });
  const [shell, results, summary] = await Promise.all([command, Promise.all(edits), compact, cleanup]);
  assert.equal(shell.exitCode, 0, JSON.stringify(shell));
  for (const result of results) assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(summary.compressed, true); assert.equal(saved, true);
  assert.equal(fs.readFileSync(path.join(root, 'shell.txt'), 'utf8'), 'shell');
  for (let i = 0; i < 8; i++) {
    const checkpoint = recovery.getCheckpoint(results[i].recoveryCheckpointId);
    assert.equal((await recovery.readBlob(checkpoint.manifest.paths[`file-${i}.txt`].hash)).toString(), `original ${i}`);
  }
  t.diagnostic(JSON.stringify({ totalMs: performance.now() - start, commandTiming: shell.lifecycle_timing }));
});
test('small warm recovery boundaries keep p95 pre-capture below 250 ms', { timeout: 10000 }, async t => {
  await recovery.scanWorkspaceState(root);
  const samples = [];
  for (let i = 0; i < 12; i++) {
    const timing = require('../src/main/commandTiming').create();
    await require('../src/main/recoveryBoundary').withShellRecovery({ root, timing }, async () => ({ exitCode: 0 }));
    samples.push(timing.snapshot().recovery_pre_capture_ms);
  }
  const p95 = [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1];
  t.diagnostic(JSON.stringify({ preCaptureMs: samples, p95 }));
  assert.ok(p95 < 250, `small warm boundary p95=${p95}ms`);
});
