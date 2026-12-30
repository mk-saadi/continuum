'use strict';
// Discovery never invokes Git, follows a parent repository, or initializes one.
const fs = require('node:fs');
const path = require('node:path');
const inside = (root, value) => value === root || value.startsWith(root + path.sep);
function hasRepository(marker) {
  try {
    let dir = fs.realpathSync(marker);
    if (!fs.statSync(dir).isDirectory()) {
      if (fs.statSync(dir).size > 16384) return false;
      const match = fs.readFileSync(dir, 'utf8').match(/^gitdir:\s*(.+)\s*$/);
      if (!match) return false;
      dir = path.resolve(path.dirname(marker), match[1].trim());
    }
    return fs.statSync(path.join(dir, 'HEAD')).isFile();
  } catch { return false; }
}
function repository(root) {
  try {
    root = fs.realpathSync(root);
    const marker = path.join(root, '.git');
    if (!fs.existsSync(marker)) {
      let parent = path.dirname(root);
      while (parent !== path.dirname(parent)) {
        if (hasRepository(path.join(parent, '.git'))) return { state: 'outside', reason: 'The Git repository belongs to a parent workspace.' };
        parent = path.dirname(parent);
      }
      return { state: 'absent' };
    }
    const real = fs.realpathSync(marker);
    if (!inside(root, real)) return { state: 'outside', reason: 'Git metadata resolves outside the authorized workspace.' };
    let gitdir = real;
    if (!fs.statSync(real).isDirectory()) {
      if (fs.statSync(real).size > 16384) return { state: 'invalid', reason: 'Oversize .git file.' };
      const match = fs.readFileSync(real, 'utf8').match(/^gitdir:\s*(.+)\s*$/);
      if (!match) return { state: 'invalid', reason: 'Invalid .git file.' };
      gitdir = fs.realpathSync(path.resolve(root, match[1].trim()));
    }
    if (!hasRepository(marker)) return { state: 'invalid', reason: 'Git metadata has no valid HEAD.' };
    const commonFile = path.join(gitdir, 'commondir');
    const common = fs.existsSync(commonFile) ? fs.realpathSync(path.resolve(gitdir, fs.readFileSync(commonFile, 'utf8').trim())) : gitdir;
    if (![gitdir, common].every(p => inside(root, p))) return { state: 'outside', reason: 'Linked worktree/submodule metadata is outside the authorized workspace; select an authorized repository containing its metadata.' };
    return { state: 'detected', root, gitdir };
  } catch (error) { return { state: 'invalid', reason: `Repository metadata is unavailable (${error.code || 'invalid'}).` }; }
}
function failure(code, operation, reason, next, extra = {}) {
  return Object.assign(new Error(`${code}: ${operation}: ${reason} ${next}`), {
    code, gitDetails: { operation, operation_executed: false, side_effects: false, recoveryCheckpointId: null, suggested_action: next, ...extra },
  });
}
// Explicit selection only. Never follow a symlink or ../ outside the workspace,
// including in Full Access: repo_path is a workspace selector, not an escape.
function resolveRoot(workspaceRoot, repoPath = '.') {
  const next = 'Use repo_path:"." for the workspace root or an existing workspace-relative repository directory. Do not move or delete .git.';
  const details = { workspace_root: workspaceRoot, requested_repo_path: repoPath };
  if (typeof repoPath !== 'string' || !repoPath || repoPath.includes('\0') || path.isAbsolute(repoPath) || repoPath.split(/[\\/]/).includes('..'))
    throw failure('INVALID_REPO_PATH', 'repository selection', 'repo_path must stay inside the workspace.', next, details);
  try {
    const workspace = fs.realpathSync(workspaceRoot);
    const selected = fs.realpathSync(path.resolve(workspace, repoPath));
    if (!inside(workspace, selected) || !fs.statSync(selected).isDirectory()) throw new Error('outside or not a directory');
    return selected;
  } catch {
    throw failure('INVALID_REPO_PATH', 'repository selection', `Repository directory ${JSON.stringify(repoPath)} is missing, inaccessible, or outside the workspace.`, next, details);
  }
}
function discover(root) {
  const candidates = [], pending = [{ dir: root, depth: 0 }];
  let visited = 0, depthLimited = false;
  while (pending.length && visited++ < 300 && candidates.length < 20) {
    const { dir, depth } = pending.shift();
    if (dir !== root && repository(dir).state === 'detected') {
      candidates.push(path.relative(root, dir).split(path.sep).join('/'));
      continue;
    }
    if (depth >= 3) { depthLimited = true; continue; }
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
        if (entry.isDirectory() && !entry.name.startsWith('.') && !['node_modules', 'vendor', 'dist', 'build'].includes(entry.name))
          pending.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
      }
    } catch { /* Discovery is best effort, never authority to execute. */ }
  }
  return { repository_candidates: candidates, discovery_truncated: depthLimited || pending.length > 0 };
}
function assertRepository(root, operation, { workspaceRoot = root } = {}) {
  const repo = repository(root);
  if (repo.state === 'detected') return repo;
  if (repo.state === 'absent' || repo.state === 'invalid') {
    const discovery = discover(root);
    discovery.repository_candidates = discovery.repository_candidates.map(candidate => path.relative(workspaceRoot, path.join(root, candidate)).split(path.sep).join('/'));
    const next = discovery.repository_candidates.length
      ? `Select the intended repository explicitly with repo_path; workspace-relative candidates: ${JSON.stringify(discovery.repository_candidates)}. File paths are relative to that repository. Do not retry the same selection or remove/move .git.`
      : 'Inspect the intended repository location and select it using repo_path, or initialize Git there only when authorized. Do not retry unchanged or remove/move .git. File tools, tests and recovery remain available.';
    throw failure('NOT_A_GIT_REPOSITORY', operation,
      `Not a git repository at selected directory ${JSON.stringify(root)}${repo.reason ? ` (${repo.reason})` : ''}.`, next,
      { repository_root: root, repository_state: repo.state, ...discovery,
        recovery_call: discovery.repository_candidates.length === 1 ? { tool: 'git_read', arguments: { operation: 'status', repo_path: discovery.repository_candidates[0] } } : null });
  }
  throw failure('GIT_REPOSITORY_OUTSIDE_WORKSPACE', operation, repo.reason, 'Select the actual authorized repository root; do not retry against a parent repository.');
}
function section(mode, root) {
  if (mode !== 'workspace_write' || !root) return '';
  const repo = repository(root);
  if (repo.state !== 'detected') return ` Git: ${repo.state === 'absent' ? 'not detected' : repo.state} at workspace root. Git tools can select an existing nested repository using repo_path; a missing selection returns candidates and recovery guidance. Files/tests/recovery available; no automatic init or .git relocation.`;
  return ' Git: project root by default; repo_path explicitly selects a nested repository and makes Git paths repository-relative. Workspace Git tools (git_status, git_diff, git_log, git_show, git_branch, git_blame, git_stage, git_unstage, git_commit, git_create_branch, git_switch, git_sync, git_stash); hooks disabled; stash needs coverage; remote fetch policy, pull/push review; destructive history approval.';
}
const writes = new Map();
const leases = new WeakMap();
function lockRoot(root) {
  try { return fs.realpathSync(root); }
  catch (error) {
    // A shell command may have deleted the workspace being recovered.
    if (error.code !== 'ENOENT') throw error;
    return path.resolve(root);
  }
}
function enter(root, operation, git) {
  root = lockRoot(root);
  const state = writes.get(root) || { files: 0, git: false };
  if (state.git || (git && state.files) || overlapsRestore(root)) throw failure('GIT_RECOVERY_REQUIRED', operation,
    'A conflicting workspace write is active.', 'Wait for that operation to finish, inspect changes and retry with fresh authorization.');
  if (git) state.git = true; else state.files++;
  writes.set(root, state);
  const release = () => {
    if (!leases.delete(release)) return;
    if (git) state.git = false; else state.files--;
    if (!state.git && !state.files) writes.delete(root);
  };
  leases.set(release, { root, state, exclusive: git });
  return release;
}

// A rollback can borrow its caller's exclusive lock, or temporarily upgrade
// its own file write only when no other writer is active.
const restoring = new Set();
function overlapsRestore(root) {
  for (const other of restoring) if (inside(root, other) || inside(other, root)) return true;
  return false;
}
function enterRestore(root, owner) {
  if (lockRoot(root) !== path.resolve(root)) throw new Error("Workspace location changed since capture.");
  root = path.resolve(root);
  const lease = leases.get(owner);
  const own = lease?.root === root;
  for (const other of writes.keys()) {
    if (other !== root && (inside(root, other) || inside(other, root)))
      throw new Error('A conflicting workspace write is active in an overlapping folder.');
  }
  if (overlapsRestore(root)) throw new Error('A conflicting workspace write is active. Wait for recovery to finish.');
  let release;
  if (!own) release = enter(root, 'Workspace restore', true);
  else if (!lease.exclusive) {
    if (lease.state.git || lease.state.files !== 1) throw new Error('Workspace busy. Wait for other writes before rolling back.');
    lease.state.git = true;
    release = () => { lease.state.git = false; };
  }
  restoring.add(root);
  return () => {
    restoring.delete(root);
    release?.();
  };
}
module.exports = { enter, enterRestore, repository, assertRepository, resolveRoot, discover, failure, section };
