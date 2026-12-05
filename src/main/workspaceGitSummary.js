'use strict';
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);

// Read only the workspace's own authorized repository.
async function workspaceGitSummary(root) {
  const repo = require('./workspaceGit').repository(root);
  if (repo.state !== 'detected') return { available: false };
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  Object.assign(env, { GIT_DIR: repo.gitdir, GIT_WORK_TREE: root, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
  const { stdout } = await run('git', ['-c', 'core.fsmonitor=false', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], { cwd: root, env, timeout: 5000, maxBuffer: 4 * 1024 * 1024 });
  const result = { available: true, root, branch: null, oid: null, staged: 0, unstaged: 0, untracked: 0, conflicts: 0, changed: 0, ahead: null, behind: null };
  const records = stdout.split('\0');
  for (let i = 0; i < records.length; i++) {
    const line = records[i];
    if (line.startsWith('# branch.head ')) result.branch = line.slice(14);
    else if (line.startsWith('# branch.oid ')) result.oid = line.slice(13);
    else if (line.startsWith('# branch.ab ')) {
      const match = line.match(/\+(\d+) -(\d+)/);
      if (match) { result.ahead = Number(match[1]); result.behind = Number(match[2]); }
    } else if (line.startsWith('? ')) { result.untracked++; result.changed++; }
    else if (/^[12u] /.test(line)) {
      result.changed++;
      if (line[0] === 'u') result.conflicts++;
      else {
        const xy = line.split(' ')[1];
        if (xy[0] !== '.') result.staged++;
        if (xy[1] !== '.') result.unstaged++;
      }
      if (line[0] === '2') i++; // Rename source is a second NUL-delimited path.
    }
  }
  if (result.branch === '(detached)') result.branch = `Detached · ${result.oid?.slice(0, 7)}`;
  return result;
}
module.exports = { workspaceGitSummary };
