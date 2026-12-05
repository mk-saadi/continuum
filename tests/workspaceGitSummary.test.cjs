const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { workspaceGitSummary } = require('../src/main/workspaceGitSummary');
test('local Git summary handles unborn branches, unique changes, renames and detached HEAD without a remote', async () => {
  const root = await fs.mkdtemp('/tmp/composer-git-');
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  try {
    assert.equal((await workspaceGitSummary(root)).available, false);
    git('init', '-b', 'main');
    assert.equal((await workspaceGitSummary(root)).branch, 'main');
    await fs.writeFile(path.join(root, 'a.txt'), 'original\n');
    git('add', 'a.txt');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', 'initial');
    await fs.writeFile(path.join(root, 'a.txt'), 'staged\n');
    git('add', 'a.txt');
    await fs.writeFile(path.join(root, 'a.txt'), 'unstaged\n');
    await fs.writeFile(path.join(root, 'new\nfile.txt'), 'new');
    let summary = await workspaceGitSummary(root);
    assert.equal(summary.changed, 2);
    assert.equal(summary.staged, 1);
    assert.equal(summary.unstaged, 1);
    assert.equal(summary.untracked, 1);
    assert.equal(summary.ahead, null);
    git('restore', '--staged', 'a.txt'); git('restore', 'a.txt');
    git('mv', 'a.txt', 'renamed.txt');
    summary = await workspaceGitSummary(root);
    assert.equal(summary.staged, 1); assert.equal(summary.changed, 2);
    git('switch', '-c', 'feature/test');
    assert.equal((await workspaceGitSummary(root)).branch, 'feature/test');
    git('checkout', '--detach', 'HEAD');
    assert.match((await workspaceGitSummary(root)).branch, /^Detached · [a-f0-9]{7}$/);
    await fs.mkdir(path.join(root, 'nested'));
    assert.equal((await workspaceGitSummary(path.join(root, 'nested'))).available, false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
