'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-git-push-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, Notification: { isSupported: () => false } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db'); database.initDatabase(directory);
const config = require('../src/main/configManager');
const permissions = require('../src/main/toolPermissions');
const tools = require('../src/main/tools/agentTools');
const policy = require('../src/main/gitPushPolicy');
const git = (root, ...args) => cp.execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let serial = 0;
function fixture() {
  const root = path.join(directory, `repo-${++serial}`);
  fs.mkdirSync(root);
  const project = require('../src/main/projectManager').createProject({ name: `Push fixture ${serial}`, root_path: root });
  const sessionId = `push-policy-${serial}`;
  require('../src/main/sessionManager').getOrCreateSession(sessionId, 'model', project.id);
  return { root, project, sessionId };
}
const execute = (f, args, extra = {}) => tools.executeAgentTool({ name: 'git_sync', arguments: args,
  sessionId: f.sessionId, permissionMode: 'full_access', ...extra });
test.afterEach(() => { config.saveAppSettings({ allowAgentGitPush: true }); });
test.after(() => { database.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });

test('push preference defaults on, validates booleans, and survives a database reopen', () => {
  assert.equal(config.getAppSettings().allowAgentGitPush, true);
  for (const value of [null, 'false', 0]) assert.throws(() => config.normalizeAppSettings({ allowAgentGitPush: value }), /boolean/);
  config.saveAppSettings({ allowAgentGitPush: false });
  database.closeDatabase(); database.initDatabase(directory);
  assert.equal(config.getAppSettings().allowAgentGitPush, false);
  assert.match(policy.instructions(), /disabled by the user/);
});

test('disabled pushes fail before remote preparation in every writable permission mode', async () => {
  const f = fixture(); // Intentionally not a Git repository.
  config.saveAppSettings({ allowAgentGitPush: false });
  for (const permissionMode of ['workspace_write', 'ask_approval', 'full_access']) {
    await assert.rejects(permissions.guardTool({ name: 'git_sync', args: { action: 'push' }, ...f, permissionMode,
      requestApproval: async () => { throw Error('Must not ask to override the setting'); } }),
    { code: 'GIT_PUSH_DISABLED', executionStarted: false, deferred: true });
    const result = await execute(f, { action: 'push' }, { permissionMode, permissionGranted: true, approval: { mode: permissionMode, approved: true } });
    assert.equal(result.code, 'GIT_PUSH_DISABLED');
    assert.equal(result.executionStarted, false);
    assert.equal(result.status, 'deferred');
  }
});

test('enabling pushes permits a real push to a temporary local bare remote; disabling preserves local commits', async () => {
  const f = fixture();
  const remote = path.join(directory, 'remote.git');
  fs.mkdirSync(remote); git(remote, 'init', '--bare', '-q');
  git(f.root, 'init', '-qb', 'main');
  git(f.root, 'config', 'user.name', 'Fixture'); git(f.root, 'config', 'user.email', 'fixture@example.test');
  fs.writeFileSync(path.join(f.root, 'file.txt'), 'local work');
  git(f.root, 'add', 'file.txt'); git(f.root, 'commit', '-qm', 'local commit');
  git(f.root, 'remote', 'add', 'origin', remote);
  const sha = git(f.root, 'rev-parse', 'HEAD');
  const approval = await permissions.guardTool({ name: 'git_sync', args: { action: 'push' }, ...f, permissionMode: 'full_access' });
  config.saveAppSettings({ allowAgentGitPush: false });
  const denied = await execute(f, { action: 'push' }, { permissionGranted: true, approval });
  assert.equal(denied.code, 'GIT_PUSH_DISABLED', 'a grant issued before the setting changed cannot publish');
  assert.equal(fs.existsSync(path.join(remote, 'refs/heads/main')), false);
  assert.equal(git(f.root, 'rev-parse', 'HEAD'), sha, 'local history is preserved');
  fs.writeFileSync(path.join(f.root, 'file.txt'), 'more local work while pushes are disabled');
  for (const [name, args] of [['git_stage', { paths: ['file.txt'] }], ['git_commit', { message: 'local commit with pushes disabled' }]]) {
    const local = await tools.executeAgentTool({ name, arguments: args, sessionId: f.sessionId, permissionMode: 'full_access' });
    assert.notEqual(local.success, false, JSON.stringify(local));
  }
  const publishedSha = git(f.root, 'rev-parse', 'HEAD');
  assert.notEqual(publishedSha, sha);
  for (const action of ['fetch', 'verify']) {
    const result = await execute(f, { action });
    assert.notEqual(result.success, false, JSON.stringify(result));
  }
  config.saveAppSettings({ allowAgentGitPush: true });
  const pushed = await execute(f, { action: 'push' });
  assert.notEqual(pushed.success, false, JSON.stringify(pushed));
  assert.equal(pushed.verified, true);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), publishedSha);
});
