'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const Module = require('node:module');
const { parseSshRemote, withSshTransport, currentSshTransport } = require('../src/main/gitSshTransport');

test('SSH remote parsing scopes the bridge to a plain host and repository', () => {
  assert.deepEqual(parseSshRemote('git@github.com:owner/repo.git'), { user: 'git', host: 'github.com', port: undefined, repository: 'owner/repo.git' });
  assert.deepEqual(parseSshRemote('ssh://git@example.com:2222/repos/repo.git'), { user: 'git', host: 'example.com', port: '2222', repository: '/repos/repo.git' });
  for (const value of ['https://github.com/owner/repo.git', 'git://localhost/repo.git', '/tmp/repo.git', 'file:///tmp/repo.git']) assert.equal(parseSshRemote(value), null);
  for (const value of ['git@-bad:repo', 'git@host:repo;touch x', 'ssh://git:password@host/repo', "git@host:repo'command"]) assert.throws(() => parseSshRemote(value));
});

test('sandboxed Git pushes, fetches and verifies an SSH remote through host transport only', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'git-ssh-test-'));
  const work = path.join(directory, 'work'), remote = path.join(directory, 'remote.git');
  const load = Module._load;
  Module._load = function(name, ...args) {
    if (name === 'electron') return { app: { getPath: () => path.join(directory, 'userdata') } };
    return load.call(this, name, ...args);
  };
  const git = (args, cwd = work) => cp.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const { runGit } = require('../src/main/tools/agentTools');
    fs.mkdirSync(work); git(['init', '-b', 'main']); git(['init', '--bare', remote]);
    fs.writeFileSync(path.join(work, 'file'), 'fixture'); git(['add', 'file']);
    git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'fixture']);
    git(['remote', 'add', 'origin', 'git@github.com:owner/repo.git']);
    const calls = [];
    const spawnSsh = (command, args, options) => {
      calls.push(args);
      assert.equal(command, 'ssh');
      assert.ok(args.includes('StrictHostKeyChecking=yes'));
      assert.ok(args.includes('BatchMode=yes'));
      assert.equal(args.at(-2), 'github.com');
      assert.equal(options.env.GIT_DIR, undefined);
      assert.ok(["git-upload-pack 'owner/repo.git'", "git-receive-pack 'owner/repo.git'"].includes(args.at(-1)));
      return cp.spawn(args.at(-1).split(' ')[0], [remote], options);
    };
    let helper;
    await withSshTransport('git@github.com:owner/repo.git', async () => {
      helper = currentSshTransport().helper;
      await assert.rejects(new Promise((resolve, reject) => cp.execFile(helper, ['github.com', "git-upload-pack 'another/repo.git'"], error => error ? reject(error) : resolve())));
      assert.equal(calls.length, 0, 'bridge must reject a different repository before starting SSH');
      await runGit(work, ['push', 'origin', 'main'], undefined, { network: true, write: true });
      await runGit(work, ['fetch', 'origin', 'main'], undefined, { network: true, write: true });
      const result = await runGit(work, ['ls-remote', 'origin', 'main'], undefined, { network: true });
      assert.ok(result.startsWith(git(['rev-parse', 'HEAD']).trim()));
      const writer = path.join(directory, 'writer');
      git(['clone', '-b', 'main', remote, writer]);
      fs.writeFileSync(path.join(writer, 'file'), 'incoming change');
      git(['add', 'file'], writer);
      git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'incoming'], writer);
      git(['push', 'origin', 'main'], writer);
      await runGit(work, ['pull', '--ff-only', '--no-rebase', 'origin', 'main'], undefined, { network: true, write: true });
      assert.equal(fs.readFileSync(path.join(work, 'file'), 'utf8'), 'incoming change');
    }, { spawnSsh });
    assert.equal(fs.existsSync(helper), false, 'relay helper is removed after use');
    assert.equal(git(['rev-parse', 'main'], remote), git(['rev-parse', 'HEAD']));
    assert.ok(calls.length >= 3);
    await assert.rejects(withSshTransport('git@github.com:owner/repo.git', () => runGit(work, ['ls-remote', 'origin', 'main'], undefined, { network: true }), {
      spawnSsh: (_command, _args, options) => cp.spawn('/bin/sh', ['-c', 'echo "Host key verification failed." >&2; exit 255'], options),
    }), /Host key verification failed/);
    assert.equal(git(['remote', 'get-url', 'origin']).trim(), 'git@github.com:owner/repo.git');
  } finally {
    Module._load = load;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
