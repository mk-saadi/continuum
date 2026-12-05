'use strict';
// Phase 3 recovery UI backing: IPC service, ownership, retention, settings.
// Run with: node --test tests/recoveryIpc.test.cjs
// Temp dirs under os.tmpdir() only; never touches /tmp/opencode.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec3-db-'));
const handlers = new Map();
const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') {
    return {
      app: { isReady: () => true, getPath: () => dbDir },
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), removeHandler: (channel) => handlers.delete(channel) },
    };
  }
  return load.call(this, name, ...args);
};
const db = require('../src/main/db');
db.initDatabase(dbDir);
const recovery = require('../src/main/recoveryStore');
const service = require('../src/main/recoveryIpc');
const tools = require('../src/main/tools/agentTools');

const workspaces = [];
function makeWorkspace(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rec3-ws-'));
  workspaces.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return root;
}
const sessionsByRoot = new Map();
const projectsByRoot = new Map();
let sessionSeq = 0;
function projectFor(root) {
  if (!projectsByRoot.has(root)) {
    projectsByRoot.set(root, require('../src/main/projectManager').createProject({ name: `rec3-${++sessionSeq}`, root_path: root }));
  }
  return projectsByRoot.get(root);
}
function chatFor(root, tag = '') {
  const key = `${root}::${tag}`;
  if (!sessionsByRoot.has(key)) {
    const sid = `rec3-chat-${++sessionSeq}`;
    require('../src/main/sessionManager').getOrCreateSession(sid, 'model', projectFor(root).id);
    sessionsByRoot.set(key, sid);
  }
  return sessionsByRoot.get(key);
}
const dbConn = () => require('../src/main/db').db;
const toolCall = (root, name, args = {}, tag = '') =>
  tools.executeAgentTool({ name, arguments: args, sessionId: chatFor(root, tag), permissionMode: 'workspace_write' });

test.after(() => {
  Module._load = load;
  try { db.closeDatabase(); } catch {}
  for (const root of workspaces) fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(dbDir, { recursive: true, force: true });
});

test('overview: empty, protected, and partial states', async () => {
  const root = makeWorkspace({ 'a.txt': 'a\n' });
  const sid = chatFor(root);
  assert.deepEqual(await service.recoveryOverview(sid), { state: 'empty', reason: 'no-history' });
  await toolCall(root, 'write_project_file', { relative_path: 'b.txt', content: 'b\n' });
  const protectedView = await service.recoveryOverview(sid);
  assert.equal(protectedView.state, 'protected');
  assert.equal(protectedView.checkpointCount, 1);
  assert.ok(protectedView.runStart);
  assert.equal(protectedView.otherCheckpointCount, 0);
  // Partial: uncapturable content on the latest checkpoint.
  fs.writeFileSync(path.join(root, 'huge.bin'), Buffer.alloc(3 * 1024 * 1024, 1));
  await recovery.captureOperation({ root, chatSessionId: sid, toolName: 't', paths: ['huge.bin'] });
  const partial = await service.recoveryOverview(sid);
  assert.equal(partial.state, 'partial');
  assert.equal(partial.checkpointCount, 2);
});

test('overview distinguishes other chats without leaking their state', async () => {
  const root = makeWorkspace({ 'w.txt': 'w\n' });
  const sidA = chatFor(root, 'A');
  const sidB = chatFor(root, 'B');
  await tools.executeAgentTool({ name: 'write_project_file', arguments: { relative_path: 'w.txt', content: 'w2\n' }, sessionId: sidA, permissionMode: 'workspace_write' });
  const viewB = await service.recoveryOverview(sidB);
  assert.equal(viewB.state, 'empty');
  assert.equal(viewB.otherCheckpointCount, 1, 'other chat work is counted, not shown as mine');
  const historyB = await service.recoveryHistory(sidB, 50);
  assert.equal(historyB.mine.length, 0);
  assert.equal(historyB.other.length, 1);
  assert.ok(historyB.other[0].originChat, 'origin labeled');
  // B's newer content still conflict-guards A's restore (no silent overwrite).
  fs.writeFileSync(path.join(root, 'w.txt'), 'B-edit\n');
  const onlyA = (await service.recoveryHistory(sidA, 50)).mine[0];
  const refused = await service.recoveryRestore(sidA, onlyA.id, {}, false);
  assert.equal(refused.complete, false);
  assert.ok(refused.skipped.some((s) => s.path === 'w.txt'));
});

test('history/detail/preview accuracy and dry-run safety', async () => {
  const root = makeWorkspace({ 'd1.txt': 'd1\n', 'd2.txt': 'd2\n' });
  const sid = chatFor(root);
  await toolCall(root, 'write_project_file', { relative_path: 'd1.txt', content: 'D1\n' });
  const history = await service.recoveryHistory(sid, 50);
  assert.equal(history.mine.length, 1);
  assert.equal(history.other.length, 0);
  const summary = history.mine[0];
  assert.equal(summary.coverageComplete, true);
  assert.equal(summary.pinned, false);
  const detail = await service.recoveryDetail(sid, summary.id);
  assert.equal(detail.totalPaths, 1);
  const entry = detail.paths.find((p) => p.path === 'd1.txt');
  assert.equal(entry.recorded, 'file');
  assert.equal(entry.status, 'modified');
  assert.ok(entry.diff && !entry.diff.identical, 'compare excerpts included');
  // Preview changes nothing on disk.
  fs.writeFileSync(path.join(root, 'd1.txt'), 'D2\n');
  const before = fs.readFileSync(path.join(root, 'd1.txt'), 'utf8');
  const refusedPreview = await service.recoveryPreview(sid, summary.id, {});
  assert.equal(refusedPreview.dryRun, true);
  assert.ok(refusedPreview.skipped.some((r) => r.path === 'd1.txt'), 'preview surfaces the conflict');
  const preview = await service.recoveryPreview(sid, summary.id, { force: true });
  assert.ok(preview.restored.some((r) => r.path === 'd1.txt'));
  assert.equal(fs.readFileSync(path.join(root, 'd1.txt'), 'utf8'), before, 'preview writes nothing');
  assert.equal(preview.preRestoreCheckpointId, null, 'preview captures nothing');
});

test('restore via service creates a pre-restore point and restores', async () => {
  const root = makeWorkspace({ 'r.txt': 'r0\n' });
  const sid = chatFor(root);
  const op = await toolCall(root, 'write_project_file', { relative_path: 'r.txt', content: 'r1\n' });
  fs.writeFileSync(path.join(root, 'r.txt'), 'r2\n');
  const done = await service.recoveryRestore(sid, op.recoveryCheckpointId, {});
  assert.equal(done.complete, false, 'r2 conflicts without force');
  const forced = await service.recoveryRestore(sid, op.recoveryCheckpointId, { force: true });
  assert.equal(forced.complete, true);
  assert.ok(Number.isSafeInteger(forced.preRestoreCheckpointId), 'pre-restore point saved first');
  assert.equal(fs.readFileSync(path.join(root, 'r.txt'), 'utf8'), 'r0\n');
  // The pre-restore point itself restores (undo of the undo).
  const undo = await service.recoveryRestore(sid, forced.preRestoreCheckpointId, { force: true });
  assert.equal(undo.complete, true);
  assert.equal(fs.readFileSync(path.join(root, 'r.txt'), 'utf8'), 'r2\n');
});

test('risky restore through the service needs explicit authorization', async () => {
  const root = makeWorkspace({ 'e.txt': '' });
  const sid = chatFor(root);
  const cap = await recovery.captureOperation({ root, chatSessionId: sid, toolName: 't', paths: ['e.txt'] });
  fs.writeFileSync(path.join(root, 'e.txt'), 'valuable\n');
  const gated = await service.recoveryRestore(sid, cap.checkpointId, { force: true });
  assert.equal(gated.complete, false);
  assert.equal(gated.strategy, 'authorization-required');
  assert.equal(gated.needsAuthorization, true);
  assert.equal(gated.safety.verdict, 'authorization-required');
  assert.deepEqual(gated.safety.anomalies[0].paths, [{ path: 'e.txt', currentSize: 9 }]);
  assert.equal(fs.readFileSync(path.join(root, 'e.txt'), 'utf8'), 'valuable\n', 'nothing written without authorization');
  const preview = await service.recoveryPreview(sid, cap.checkpointId, { force: true });
  assert.equal(preview.dryRun, true);
  assert.equal(preview.safety.verdict, 'authorization-required', 'preview reports the same verdict');
  const allowed = await service.recoveryRestore(sid, cap.checkpointId, { force: true, allowRisky: true });
  assert.equal(allowed.complete, true);
  assert.equal(allowed.undoPinned, true);
  assert.equal(fs.readFileSync(path.join(root, 'e.txt'), 'utf8'), '');
});

test('selective restore touches only selected conflict-free paths', async () => {
  const root = makeWorkspace({ 's1.txt': 's1\n', 's2.txt': 's2\n' });
  const sid = chatFor(root);
  const cap = await recovery.captureOperation({ root, chatSessionId: sid, toolName: 't', paths: ['s1.txt', 's2.txt'] });
  fs.writeFileSync(path.join(root, 's1.txt'), 'S1\n');
  fs.writeFileSync(path.join(root, 's2.txt'), 'S2\n');
  const done = await service.recoveryRestore(sid, cap.checkpointId, { paths: ['s1.txt'], force: true });
  assert.equal(done.complete, true);
  assert.equal(fs.readFileSync(path.join(root, 's1.txt'), 'utf8'), 's1\n');
  assert.equal(fs.readFileSync(path.join(root, 's2.txt'), 'utf8'), 'S2\n', 'unselected path untouched');
});

test('incomplete coverage is never a complete restore', async () => {
  const root = makeWorkspace({ 'ok.txt': 'ok\n' });
  const sid = chatFor(root);
  fs.writeFileSync(path.join(root, 'big.bin'), Buffer.alloc(3 * 1024 * 1024, 2));
  const cap = await recovery.captureOperation({ root, chatSessionId: sid, toolName: 't', paths: ['ok.txt', 'big.bin'] });
  assert.equal(cap.coverage.complete, false);
  fs.writeFileSync(path.join(root, 'ok.txt'), 'ok2\n');
  fs.writeFileSync(path.join(root, 'big.bin'), Buffer.alloc(3 * 1024 * 1024, 3));
  const done = await service.recoveryRestore(sid, cap.checkpointId, { force: true });
  assert.equal(done.complete, false, 'uncapturable path cannot restore');
  assert.ok(done.skipped.some((s) => s.path === 'big.bin'));
  assert.equal(fs.readFileSync(path.join(root, 'ok.txt'), 'utf8'), 'ok\n', 'captured paths still restore');
});

test('cross-workspace ids, traversal, and symlink escapes are rejected', async () => {
  const rootA = makeWorkspace({ 'a.txt': 'a\n' });
  const rootB = makeWorkspace({ 'b.txt': 'b\n' });
  const sidA = chatFor(rootA);
  const sidB = chatFor(rootB);
  const op = await toolCall(rootA, 'write_project_file', { relative_path: 'a.txt', content: 'a2\n' });
  const id = op.recoveryCheckpointId;
  await assert.rejects(service.recoveryDetail(sidB, id), /another workspace/);
  await assert.rejects(service.recoveryPreview(sidB, id, {}), /another workspace/);
  await assert.rejects(service.recoveryRestore(sidB, id, { force: true }), /another workspace/);
  await assert.rejects(service.recoveryPin(sidB, id, true), /another workspace/);
  await assert.rejects(service.recoveryRestore(sidA, 999999999, { force: true }), /Unknown recovery checkpoint/);
  await assert.rejects(service.recoveryRestore(sidA, id, { paths: ['../evil'], force: true }), /not in checkpoint/);
  await assert.rejects(service.recoveryRestore('no-such-chat', id, {}, true), /project workspace/);
});

test('pins survive pruning; active and latest points are immune', async () => {
  const root = makeWorkspace({ 'p.txt': 'p0\n' });
  const sid = chatFor(root);
  const first = await toolCall(root, 'write_project_file', { relative_path: 'p.txt', content: 'p1\n' });
  await service.recoveryPin(sid, first.recoveryCheckpointId, true);
  const ids = [first.recoveryCheckpointId];
  for (let i = 0; i < 4; i++) {
    const op = await toolCall(root, 'write_project_file', { relative_path: 'p.txt', content: `p${i + 2}\n` });
    ids.push(op.recoveryCheckpointId);
  }
  // Age everything out except pinned + latest-10 floor, then prune.
  const old = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 19).replace('T', ' ');
  dbConn().prepare("UPDATE recovery_checkpoints SET created_at = ? WHERE id IN (SELECT id FROM recovery_checkpoints WHERE session_id = (SELECT id FROM recovery_sessions WHERE project_root = ?))")
    .run(old, root);
  const report = await recovery.pruneRecovery({ retentionDays: 30, storageCapMB: 512, latestPerSession: 2 });
  assert.ok(!report.pruned.includes(first.recoveryCheckpointId), 'pinned survives');
  const remaining = (await service.recoveryHistory(sid, 200)).mine.map((e) => e.id);
  assert.ok(remaining.includes(first.recoveryCheckpointId));
  assert.ok(remaining.includes(ids[ids.length - 1]), 'latest survives');
  assert.ok(remaining.includes(ids[ids.length - 2]), 'latest-N floor holds');
  assert.ok(!remaining.includes(ids[1]), 'aged middle checkpoint pruned');
});

test('cap enforcement evicts oldest first including pinned and recent points', async () => {
  const root = makeWorkspace({ 'c.txt': 'c0\n' });
  const sid = chatFor(root);
  const seen = [];
  for (let i = 0; i < 8; i++) {
    const op = await toolCall(root, 'write_project_file', { relative_path: 'c.txt', content: `content-${i}\n`.padEnd(300000, '.') });
    seen.push(op.recoveryCheckpointId);
  }
  await service.recoveryPin(sid, seen[0], true);
  const old = new Date(Date.now() - 48 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  dbConn().prepare('UPDATE recovery_checkpoints SET created_at = ? WHERE id = ?').run(old, seen[1]);
  dbConn().prepare('UPDATE recovery_checkpoints SET created_at = ? WHERE id = ?').run(old, seen[2]);
  const report = await recovery.pruneRecovery({ retentionDays: 365, storageCapMB: 1, latestPerSession: 10 });
  assert.ok(report.capEvicted.includes(seen[0]), 'oldest pinned point is eligible under hard cap');
  assert.deepEqual(report.capEvicted, [...report.capEvicted].sort((a, b) => a - b));
  assert.equal(report.capShortfallMB, 0);
  assert.ok(report.storage.physicalBytes <= 1024 * 1024);
  const remaining = (await service.recoveryHistory(sid, 200)).mine.map((e) => e.id);
  assert.ok(remaining.includes(seen[seen.length - 1]), 'stop evicting once under cap');

});

test('storage stats distinguish physical from logical bytes', async () => {
  const root = makeWorkspace({ 'u1.txt': 'shared-bytes\n', 'u2.txt': 'shared-bytes\n' });
  const sid = chatFor(root);
  await recovery.captureOperation({ root, chatSessionId: sid, toolName: 't', paths: ['u1.txt', 'u2.txt'] });
  await recovery.captureOperation({ root, chatSessionId: sid, toolName: 't', paths: ['u1.txt', 'u2.txt'] });
  const stats = await service.recoveryStats();
  assert.ok(stats.physicalBytes > 0 && stats.logicalBytes > 0);
  assert.ok(stats.physicalBytes === stats.blobBytes + stats.metadataBytes, 'cap counts blobs and metadata');
  assert.ok(stats.checkpointCount >= 2 && stats.blobFiles >= 1);
  assert.equal(typeof stats.usagePercent, 'number');
});

test('exhaustion is visible, never false success', async () => {
  const root = makeWorkspace({ 'e.txt': 'e\n' });
  const sid = chatFor(root);
  const blobsDir = path.join(require('../src/main/configStore').getConfig().appDataDirectory, 'recovery', 'blobs');
  fs.mkdirSync(blobsDir, { recursive: true });
  fs.chmodSync(blobsDir, 0o555);
  try {
    const r = await toolCall(root, 'write_project_file', { relative_path: 'e.txt', content: 'e2\n' });
    assert.equal(r.success, false);
    assert.match(r.error, /Recovery capture failed/);
    assert.equal(fs.readFileSync(path.join(root, 'e.txt'), 'utf8'), 'e\n', 'original untouched');
  } finally {
    fs.chmodSync(blobsDir, 0o755);
  }
});

test('restore blocked while the run is active', async () => {
  const root = makeWorkspace({ 'a.txt': 'a\n' });
  const sid = chatFor(root);
  const op = await toolCall(root, 'write_project_file', { relative_path: 'a.txt', content: 'a2\n' });
  const { activeStreams } = require('../src/main/engineManager');
  activeStreams.set(sid, { fake: true });
  try {
    await assert.rejects(service.recoveryRestore(sid, op.recoveryCheckpointId, { force: true }, true), /Stop the run/);
  } finally {
    activeStreams.delete(sid);
  }
  // Handler-level check below covers the real wiring; here the flag contract:
  const done = await service.recoveryRestore(sid, op.recoveryCheckpointId, { force: true }, false);
  assert.equal(done.complete, true);
});

test('recovery IPC channels are registered and round-trip', async () => {
  const { EventEmitter } = require('node:events');
  const seen = new Map();
  const onlyElectron = Module._load;
  Module._load = function (name, ...args) {
    if (name === 'electron') {
      return {
        app: { isReady: () => true, getPath: () => dbDir },
        ipcMain: { handle: (channel, fn) => seen.set(channel, fn), removeHandler: (channel) => seen.delete(channel) },
      };
    }
    return onlyElectron.call(this, name, ...args);
  };
  let dispose = () => {};
  try {
    const { registerIpcHandlers } = require('../src/main/ipcHandlers');
    const sender = new EventEmitter();
    sender.isDestroyed = () => false;
    sender.send = () => {};
    dispose = registerIpcHandlers({ isTrustedSender: () => true, getEngineConfig: () => null });
    for (const channel of ['recovery:overview', 'recovery:history', 'recovery:detail', 'recovery:preview',
      'recovery:restore', 'recovery:pin', 'recovery:stats', 'recovery:prune']) {
      assert.equal(typeof seen.get(channel), 'function', `${channel} registered`);
    }
    const root = makeWorkspace({ 'ipc.txt': 'ipc\n' });
    const sid = chatFor(root, 'ipc');
    assert.deepEqual(await seen.get('recovery:overview')({ sender }, { sessionId: sid }),
      await service.recoveryOverview(sid));
    await toolCall(root, 'write_project_file', { relative_path: 'ipc.txt', content: 'ipc2\n' }, 'ipc');
    const history = await seen.get('recovery:history')({ sender }, { sessionId: sid });
    assert.equal(history.mine.length, 1);
    const stats = await seen.get('recovery:stats')({ sender }, {});
    assert.ok(stats.checkpointCount >= 1 && typeof stats.usagePercent === 'number');
    // Active run refuses through the real handler wiring.
    const { activeStreams } = require('../src/main/engineManager');
    activeStreams.set(sid, { fake: true });
    try {
      await assert.rejects(
        seen.get('recovery:restore')({ sender }, { sessionId: sid, checkpointId: history.mine[0].id, force: true }),
        /Stop the run/,
      );
    } finally {
      activeStreams.delete(sid);
    }
    const pinned = await seen.get('recovery:pin')({ sender }, { sessionId: sid, checkpointId: history.mine[0].id, pinned: true });
    assert.equal(pinned.pinned, true);
  } finally {
    // Keep the suite's Electron paths available for lazy sandbox setup.
    Module._load = onlyElectron;
    dispose();
  }
});

const { execSync: execSyncCheck, execFileSync: gitBin } = require('node:child_process');
const git = (args, cwd) => gitBin('git', args, { cwd, encoding: 'utf8', timeout: 15000 });
let gitSandboxOk = null;
// Diff-review reads run git through the bwrap sandbox: Linux + git + bwrap
// or the tests skip instead of failing on other platforms.
function gitSandboxAvailable() {
  if (gitSandboxOk === null) {
    try {
      gitSandboxOk = process.platform === 'linux'
        && execSyncCheck('command -v git', { stdio: 'pipe' }).toString().trim().length > 0
        && execSyncCheck('command -v bwrap', { stdio: 'pipe' }).toString().trim().length > 0;
    } catch {
      gitSandboxOk = false;
    }
  }
  return gitSandboxOk;
}
function makeGitWorkspace(files = {}) {
  const root = makeWorkspace(files);
  git(['init', '-b', 'main'], root);
  git(['config', 'user.email', 't@t'], root);
  git(['config', 'user.name', 't'], root);
  git(['add', '-A'], root);
  git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-m', 'init'], root);
  return root;
}

test('diff review: changed files list staged, unstaged, and untracked rows', async (t) => {
  if (!gitSandboxAvailable()) return t.skip('needs Linux git+bwrap sandbox');
  const root = makeGitWorkspace({ 'a.txt': 'one\n', 'b.txt': 'two\n' });
  const sid = chatFor(root, 'review-list');
  fs.writeFileSync(path.join(root, 'a.txt'), 'one\nchanged\n');
  fs.writeFileSync(path.join(root, 'b.txt'), 'two\nchanged\n');
  git(['add', 'b.txt'], root);
  fs.writeFileSync(path.join(root, 'c.txt'), 'new1\nnew2\nnew3\n');
  const changed = await service.recoveryChangedFiles(sid);
  assert.equal(changed.branch, 'main');
  assert.equal(changed.truncated, false);
  const byPath = Object.fromEntries(changed.files.map((entry) => [entry.path, entry]));
  assert.equal(byPath['a.txt'].status, 'modified');
  assert.equal(byPath['a.txt'].staged, false);
  assert.equal(byPath['a.txt'].unstaged, true);
  assert.equal(byPath['a.txt'].added, 1);
  assert.equal(byPath['a.txt'].deleted, 0);
  assert.equal(byPath['b.txt'].staged, true);
  assert.equal(byPath['b.txt'].added, 1);
  assert.equal(byPath['c.txt'].status, 'untracked');
  assert.equal(byPath['c.txt'].added, 3);
  const lightweight = await service.recoveryChangedFiles(sid, { includeCounts: false });
  assert.deepEqual(lightweight.files.map(file => file.path), changed.files.map(file => file.path));
  assert.equal(lightweight.branch, changed.branch);
  assert.ok(lightweight.files.every(file => file.added === undefined && file.bytes === undefined), 'embedded review skips per-file counts and reads');

  assert.equal(byPath['c.txt'].deleted, 0);
  // Non-repos fail closed exactly like the agent git tools.
  const plain = makeWorkspace({ 'x.txt': 'x\n' });
  await assert.rejects(service.recoveryChangedFiles(chatFor(plain, 'review-plain')), /Not a git repository/);
  await assert.rejects(service.recoveryChangedFiles('no-such-session'), /project workspace/);
});

test('diff review: per-file diff text, binary, truncation, and clean states', async (t) => {
  if (!gitSandboxAvailable()) return t.skip('needs Linux git+bwrap sandbox');
  const root = makeGitWorkspace({ 'a.txt': 'one\ntwo\n', 'bin.dat': Buffer.from([0, 1, 2, 3]) });
  const sid = chatFor(root, 'review-diff');
  fs.writeFileSync(path.join(root, 'a.txt'), 'one\nTWO\nthree\n');
  const modified = await service.recoveryFileDiff(sid, 'a.txt');
  assert.equal(modified.binary, false);
  assert.equal(modified.truncated, false);
  assert.match(modified.text, /-two/);
  assert.match(modified.text, /\+TWO/);
  fs.writeFileSync(path.join(root, 'bin.dat'), Buffer.from([0, 9, 9, 9]));
  const binary = await service.recoveryFileDiff(sid, 'bin.dat');
  assert.equal(binary.binary, true);
  assert.equal(binary.text, null);
  assert.ok(typeof binary.bytes === 'number');
  // Large diffs truncate with the same marker convention as other outputs.
  fs.writeFileSync(path.join(root, 'big.txt'), Array.from({ length: 3000 }, (_, i) => `line ${i}\n`).join(''));
  git(['add', 'big.txt'], root);
  const big = await service.recoveryFileDiff(sid, 'big.txt');
  assert.equal(big.truncated, true);
  assert.match(big.text, /\[Output truncated\]$/);
  // A file matching HEAD reports clean instead of erroring.
  git(['checkout', '--', 'a.txt'], root);
  const clean = await service.recoveryFileDiff(sid, 'a.txt');
  assert.equal(clean.clean, true);
  assert.equal(clean.text, '');
  // Untracked content arrives as capped text; hostile paths never reach git.
  fs.writeFileSync(path.join(root, 'new.txt'), 'hello\n');
  const untracked = await service.recoveryFileDiff(sid, 'new.txt');
  assert.equal(untracked.untracked, true);
  assert.equal(untracked.text, 'hello\n');
  for (const bad of ['../outside.txt', '/abs.txt', '', 'a'.repeat(1025)]) {
    await assert.rejects(service.recoveryFileDiff(sid, bad), /project-relative|escapes/);
  }
});

test('diff review: covering checkpoint resolution and single-file revert', async (t) => {
  if (!gitSandboxAvailable()) return t.skip('needs Linux git+bwrap sandbox');
  const root = makeGitWorkspace({ 'a.txt': 'one\n', 'b.txt': 'two\n' });
  const sid = chatFor(root, 'review-revert');
  const op = await toolCall(root, 'write_project_file', { relative_path: 'a.txt', content: 'one\nchanged\n' }, 'review-revert');
  assert.ok(op.recoveryCheckpointId);
  const covering = await service.recoveryCoveringCheckpoint(sid, 'a.txt');
  assert.equal(covering.checkpointId, op.recoveryCheckpointId);
  assert.equal((await service.recoveryCoveringCheckpoint(sid, 'missing.txt')).checkpointId, null);
  // Latest wins: a newer checkpoint covering the same path supersedes.
  const op2 = await toolCall(root, 'write_project_file', { relative_path: 'a.txt', content: 'one\nchanged again\n' }, 'review-revert');
  assert.equal((await service.recoveryCoveringCheckpoint(sid, 'a.txt')).checkpointId, op2.recoveryCheckpointId);
  // Dry-run preview first (the UI confirm flow), then the real single-path
  // restore: only a.txt moves, b.txt is untouched.
  fs.writeFileSync(path.join(root, 'b.txt'), 'two\nchanged\n');
  const preview = await service.recoveryPreview(sid, op2.recoveryCheckpointId, { paths: ['a.txt'], force: false });
  assert.equal(preview.complete, true);
  const done = await service.recoveryRestore(sid, op2.recoveryCheckpointId, { paths: ['a.txt'], force: false }, false);
  assert.equal(done.complete, true);
  assert.ok(done.preRestoreCheckpointId);
  // Single-path restore returns a.txt to op2's before-image; b.txt keeps its
  // unrelated manual edit.
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'one\nchanged\n');
  assert.equal(fs.readFileSync(path.join(root, 'b.txt'), 'utf8'), 'two\nchanged\n');
  await assert.rejects(service.recoveryCoveringCheckpoint(sid, '../a.txt'), /escapes/);
});

test('diff review IPC channels are registered', async () => {
  const onlyElectron = Module._load;
  const seen = new Map();
  Module._load = function (name, ...args) {
    if (name === 'electron') {
      return {
        app: { isReady: () => true, getPath: () => dbDir },
        ipcMain: { handle: (channel, fn) => seen.set(channel, fn), removeHandler: (channel) => seen.delete(channel) },
      };
    }
    return onlyElectron.call(this, name, ...args);
  };
  let dispose = () => {};
  try {
    // ipcHandlers captures electron's ipcMain at module top level, so a
    // second registration in this process must reload the module for this
    // test's mock to take effect (the earlier channel test owns the first).
    delete require.cache[require.resolve('../src/main/ipcHandlers')];
    const { registerIpcHandlers } = require('../src/main/ipcHandlers');
    const { EventEmitter } = require('node:events');
    const sender = new EventEmitter();
    sender.isDestroyed = () => false;
    sender.send = () => {};
    dispose = registerIpcHandlers({ isTrustedSender: () => true, getEngineConfig: () => null });
    for (const channel of ['recovery:changed-files', 'recovery:file-diff', 'recovery:covering-checkpoint']) {
      assert.equal(typeof seen.get(channel), 'function', `${channel} registered`);
    }
    // Round-trip through real wiring on a non-repo: fails closed, not crashed.
    const root = makeWorkspace({ 'x.txt': 'x\n' });
    const sid = chatFor(root, 'review-wire');
    await assert.rejects(
      seen.get('recovery:changed-files')({ sender }, { sessionId: sid }),
      /Not a git repository/,
    );
  } finally {
    Module._load = onlyElectron;
    dispose();
  }
});

test('lazy recovery tools restore deleted files without Git through dispatcher', async () => {
  const root = makeWorkspace({ 'lost.txt': 'original\n' });
  const sid = chatFor(root);
  const cp = await recovery.captureOperation({ root, chatSessionId: sid, paths: ['lost.txt'] });
  fs.unlinkSync(path.join(root, 'lost.txt'));
  const listed = await toolCall(root, 'list_file_checkpoints', { relative_path: 'lost.txt' });
  assert.equal(listed.checkpoints[0].checkpoint_id, cp.checkpointId);
  const inspected = await toolCall(root, 'inspect_file_checkpoint', { checkpoint_id: cp.checkpointId, paths: ['lost.txt'] });
  assert.equal(inspected.files[0].saved_text, 'original\n');
  assert.equal(fs.existsSync(path.join(root, 'lost.txt')), false);
  const restored = await toolCall(root, 'restore_file_checkpoint', { checkpoint_id: cp.checkpointId, paths: ['lost.txt'] });
  assert.equal(restored.complete, true);
  assert.equal(fs.readFileSync(path.join(root, 'lost.txt'), 'utf8'), 'original\n');
  assert.ok(restored.preRestoreCheckpointId);
  const blocked = await tools.executeAgentTool({ name: 'restore_file_checkpoint', arguments: { checkpoint_id: cp.checkpointId, paths: ['lost.txt'] }, sessionId: sid, permissionMode: 'read_only' });
  assert.notEqual(blocked.complete, true);
});

test('recovery tools are inactive by default and activation exposes exact schemas', () => {
  const activation = require('../src/main/nativeToolActivation');
  const definitions = require('../src/main/tools/recoveryTools').definitions;
  const sid = chatFor(makeWorkspace());
  activation.begin(sid, 'recovery-test');
  assert.equal(activation.filter(definitions, sid, 'model').length, 0);
  activation.manage({ action: 'activate', tool_names: ['inspect_file_checkpoint'] }, sid, definitions, 'recovery-test');
  assert.deepEqual(activation.filter(definitions, sid, 'model').map(t => t.function.name), ['inspect_file_checkpoint']);
});

test('agent recovery rejects other workspaces, conflicts, traversal and incomplete undo', async () => {
  const root = makeWorkspace({ 'a.txt': 'old' });
  const sid = chatFor(root);
  const cp = await recovery.captureOperation({ root, chatSessionId: sid, paths: ['a.txt'] });
  fs.writeFileSync(path.join(root, 'a.txt'), 'later');
  const api = require('../src/main/tools/recoveryTools');
  const context = { sessionId: sid, project: { root_path: root } };
  const result = await api.execute('restore_file_checkpoint', { checkpoint_id: cp.checkpointId, paths: ['a.txt'] }, context);
  assert.equal(result.complete, false);
  assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'later');
  await assert.rejects(api.execute('inspect_file_checkpoint', { checkpoint_id: cp.checkpointId, paths: ['../a.txt'] }, context));
  await assert.rejects(api.execute('inspect_file_checkpoint', { checkpoint_id: cp.checkpointId, paths: ['a.txt'] }, { project: { root_path: makeWorkspace() } }));
  fs.writeFileSync(path.join(root, 'a.txt'), Buffer.alloc(3 * 1024 * 1024));
  await assert.rejects(api.execute('restore_file_checkpoint', { checkpoint_id: cp.checkpointId, paths: ['a.txt'] }, context), /complete capture/);
});

test('agent restores its own edit and refuses risky content without model consent flags', async () => {
  const root = makeWorkspace({ 'edited.txt': 'before' });
  const sid = chatFor(root);
  const cp = await recovery.captureOperation({ root, chatSessionId: sid, paths: ['edited.txt'] });
  fs.writeFileSync(path.join(root, 'edited.txt'), 'after');
  await recovery.recordOpPostState(cp.checkpointId, await recovery.snapshotCurrentState(root, ['edited.txt']));
  const result = await toolCall(root, 'restore_file_checkpoint', { checkpoint_id: cp.checkpointId, paths: ['edited.txt'] });
  assert.equal(result.complete, true);
  assert.equal(fs.readFileSync(path.join(root, 'edited.txt'), 'utf8'), 'before');
  fs.writeFileSync(path.join(root, 'empty.txt'), '');
  const empty = await recovery.captureOperation({ root, chatSessionId: sid, paths: ['empty.txt'] });
  fs.writeFileSync(path.join(root, 'empty.txt'), 'valuable');
  await recovery.recordOpPostState(empty.checkpointId, await recovery.snapshotCurrentState(root, ['empty.txt']));
  const refused = await toolCall(root, 'restore_file_checkpoint', { checkpoint_id: empty.checkpointId, paths: ['empty.txt'] });
  assert.equal(refused.needsAuthorization, true);
  assert.equal(fs.readFileSync(path.join(root, 'empty.txt'), 'utf8'), 'valuable');
});

test('file-specific recovery explains creation, edit, deletion and undo states accurately', async () => {
  const root = makeWorkspace();
  const sid = chatFor(root);
  const rel = 'demo.txt';
  const file = path.join(root, rel);
  const create = await recovery.captureOperation({ root, chatSessionId: sid, toolName: 'write_project_file', paths: [rel] });
  fs.writeFileSync(file, 'original');
  await recovery.recordOpPostState(create.checkpointId, await recovery.snapshotCurrentState(root, [rel]));
  const edit = await recovery.captureOperation({ root, chatSessionId: sid, toolName: 'edit_project_files', paths: [rel] });
  fs.writeFileSync(file, 'edited');
  await recovery.recordOpPostState(edit.checkpointId, await recovery.snapshotCurrentState(root, [rel]));
  const listed = await toolCall(root, 'list_file_checkpoints', { relative_path: rel });
  const creation = listed.checkpoints.find(cp => cp.checkpoint_id === create.checkpointId);
  assert.equal(creation.saved_state.recorded, 'absent');
  assert.equal(creation.saved_state.holds_file_content, false);
  assert.match(creation.purpose, /before write_project_file/);
  const editable = listed.checkpoints.find(cp => cp.checkpoint_id === edit.checkpointId);
  assert.equal(editable.saved_state.size, 8);
  assert.equal(editable.saved_state.holds_file_content, true);
  const conflict = await toolCall(root, 'restore_file_checkpoint', { checkpoint_id: create.checkpointId, paths: [rel] });
  assert.equal(conflict.outcomes[0].action, 'skipped');
  assert.match(conflict.outcomes[0].message, /undo checkpoint does not cause/);
  const restored = await toolCall(root, 'restore_file_checkpoint', { checkpoint_id: edit.checkpointId, paths: [rel] });
  assert.equal(restored.changed_count, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'original');
  const deletion = await recovery.captureOperation({ root, chatSessionId: sid, toolName: 'delete_project_file', paths: [rel] });
  fs.unlinkSync(file);
  await recovery.recordOpPostState(deletion.checkpointId, await recovery.snapshotCurrentState(root, [rel]));
  const absent = await toolCall(root, 'restore_file_checkpoint', { checkpoint_id: create.checkpointId, paths: [rel] });
  assert.equal(absent.changed_count, 0);
  assert.match(absent.outcomes[0].message, /File remains absent/);
  const undo = await toolCall(root, 'inspect_file_checkpoint', { checkpoint_id: absent.preRestoreCheckpointId, paths: [rel] });
  assert.equal(undo.files[0].recorded, 'absent');
  assert.match(undo.files[0].meaning, /did not exist/);
  const recovered = await toolCall(root, 'restore_file_checkpoint', { checkpoint_id: deletion.checkpointId, paths: [rel] });
  assert.equal(recovered.changed_count, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'original');
});
