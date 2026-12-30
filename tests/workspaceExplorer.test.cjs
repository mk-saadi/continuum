const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');

test('workspace browsing bounds reads and rejects paths outside the project', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-explorer-'));
  const root = path.join(directory, 'project');
  await fs.mkdir(root);
  try {
    await fs.mkdir(path.join(root, 'src'));
    await fs.mkdir(path.join(root, '.git'));
    await fs.writeFile(path.join(root, 'hello.txt'), 'Hello workspace');
    await fs.writeFile(path.join(root, 'large.txt'), 'a'.repeat(600 * 1024));
    await fs.writeFile(path.join(root, 'binary.dat'), Buffer.from([0, 1, 2]));
    await fs.writeFile(path.join(directory, 'outside.txt'), 'outside');
    await fs.symlink(path.join(directory, 'outside.txt'), path.join(root, 'escape'));
    await fs.writeFile(path.join(root, 'image.png'), Buffer.from([0, 1, 2]));
    await fs.writeFile(path.join(root, 'video.mp4'), Buffer.from([0, 1, 2]));
    let revealed;
    const service = { exports: {} };
    vm.runInNewContext(await fs.readFile(path.join(__dirname, '../src/main/workspaceExplorer.js'), 'utf8'), {
      module: service, Buffer, process, URL,
      require: name => name === 'electron' ? { shell: { trashItem: async target => { await fs.rm(target, { recursive: true }); }, showItemInFolder: target => { revealed = target; } } } : name === './projectManager' ? { getProject: id => {
        assert.equal(id, 'project'); return { root_path: root };
      } } : name === './tools/fileMutationQueue' ? require('../src/main/tools/fileMutationQueue') : name === './workspaceGit' ? require('../src/main/workspaceGit') : name === './toolPermissions' ? require('../src/main/toolPermissions') : require(name),
    });
    const { listDirectory, readFile, gitStatus, repositoryInfo } = service.exports;
    const release = require('../src/main/workspaceGit').enterRestore(root);
    try {
      await assert.rejects(service.exports.writeFile('project','hello.txt','changed','Hello workspace'), /conflicting workspace write/);
      await assert.rejects(service.exports.renameEntry('project','hello.txt','changed'), /conflicting workspace write/);
      await assert.rejects(service.exports.deleteEntry('project','hello.txt'), /conflicting workspace write/);
    } finally { release(); }
    await fs.mkdir(path.join(root, 'rename-folder'));
    await fs.writeFile(path.join(root, 'rename-folder', 'draft.txt'), 'draft');
    assert.equal((await service.exports.renameEntry('project', 'rename-folder', 'renamed')).path, 'renamed');
    assert.equal(await fs.readFile(path.join(root, 'renamed', 'draft.txt'), 'utf8'), 'draft');
    await service.exports.renameEntry('project', 'renamed/draft.txt', 'new.txt');
    await assert.rejects(service.exports.renameEntry('project', 'renamed/new.txt', '../outside'), /name/);
    await assert.rejects(service.exports.renameEntry('project', 'renamed', 'src'), /already exists/);
    await assert.rejects(service.exports.deleteEntry('project', '.'), /root/);
    await assert.rejects(service.exports.deleteEntry('project', '.git'), /workspace/);
    await assert.rejects(service.exports.deleteEntry('project', 'escape'), /escapes/);
    await service.exports.deleteEntry('project', 'renamed');
    await assert.rejects(fs.stat(path.join(root, 'renamed')), { code: 'ENOENT' });

    assert.equal((await readFile('project', 'image.png')).kind, 'image');
    const video = await readFile('project', 'video.mp4');
    assert.equal(video.kind, 'video');
    assert.equal(video.content, undefined);
    assert.equal(decodeURIComponent(video.src.slice('local://media/'.length)), path.join(root, 'video.mp4'));
    await service.exports.revealFile('project', 'image.png');
    assert.equal(revealed, path.join(root, 'image.png'));
    await assert.rejects(service.exports.revealFile('project', 'escape'), /escapes/);
    const resolve = service.exports.resolvePreviewFile;
    assert.equal((await resolve('project', 'hello.txt')).path, 'hello.txt');
    assert.equal((await resolve('project', path.join(root, 'hello.txt'))).path, 'hello.txt');
    assert.equal((await resolve('project', 'file://' + path.join(root, 'hello.txt'))).path, 'hello.txt');
    assert.equal(await resolve('project', '../outside.txt'), null);
    assert.equal(await resolve('project', 'escape'), null);
    assert.equal(await resolve('project', 'src'), null);
    assert.equal(await resolve('project', 'missing.txt'), null);
    const listing = await listDirectory('project');
    assert.equal(listing.items[0].name, 'src');
    assert.ok(!listing.items.some(item => item.name === '.git'));
    assert.equal((await readFile('project', 'hello.txt')).content, 'Hello workspace');
    assert.equal((await readFile('project', 'binary.dat')).binary, true);
    const large = await readFile('project', 'large.txt');
    assert.equal(large.content.length, 512 * 1024);
    assert.equal(large.truncated, true);
    await assert.rejects(readFile('project', '../outside.txt'), /escapes/);
    await assert.rejects(readFile('project', 'escape'), /escapes/);
    await assert.rejects(listDirectory('project', '..'), /escapes/);
    await assert.rejects(readFile('project', 'src'), /regular file/);
    await fs.writeFile(path.join(root, 'src', 'SearchTarget.jsx'), 'source');
    await fs.mkdir(path.join(root, 'node_modules'));
    await fs.writeFile(path.join(root, 'node_modules', 'SearchTarget.jsx'), 'dependency');
    await fs.symlink(path.join(directory), path.join(root, 'linked-directory'));
    const search = service.exports.searchFiles;
    const found = await search('project', 'SEARCHtarget');
    assert.equal(found.items.length, 1);
    assert.equal(found.items[0].path, 'src/SearchTarget.jsx');
    assert.equal((await search('project', 'src/search')).items.length, 1);
    assert.equal((await search('project', 'outside.txt')).items.length, 0);
    assert.equal((await search('project', '  ')).items.length, 0);
    assert.equal((await search('project', 'missing-file')).items.length, 0);
    await assert.rejects(search('project', 'x'.repeat(257)), /256/);
    const { writeFile } = service.exports;
    await writeFile('project', 'hello.txt', 'Edited', 'Hello workspace');
    assert.equal(await fs.readFile(path.join(root, 'hello.txt'), 'utf8'), 'Edited');
    await assert.rejects(writeFile('project', 'hello.txt', 'lost update', 'Hello workspace'), /changed on disk/);
    await writeFile('project', 'hello.txt', '', 'Edited');
    assert.equal(await fs.readFile(path.join(root, 'hello.txt'), 'utf8'), '');
    await writeFile('project', 'hello.txt', 'Hello workspace', '');
    await assert.rejects(writeFile('project', 'escape', 'overwrite', 'outside'), /escapes/);
    await assert.rejects(writeFile('project', '../outside.txt', 'overwrite', 'outside'), /escapes/);
    await assert.rejects(writeFile('project', 'large.txt', 'partial', ''), /complete text/);
    await assert.rejects(writeFile('project', 'binary.dat', 'text', ''), /UTF-8/);
    const git = args => require('node:child_process').execFileSync('git', args, { cwd: root, stdio: 'pipe' });
    // Remove the fake metadata marker before initializing a real test repo.
    await fs.rm(path.join(root, '.git'), { recursive: true });
    git(['init']);
    assert.equal((await repositoryInfo('project')).available, true, 'local repository needs no GitHub remote');
    git(['add', 'hello.txt']);
    git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'Initial']);
    await fs.writeFile(path.join(root, 'hello.txt'), 'Modified');
    assert.equal((await gitStatus('project')).connected, false);
    git(['remote', 'add', 'origin', 'https://github.com/example/project.git']);
    const firstRead = gitStatus('project');
    assert.equal(gitStatus('project'), firstRead, 'concurrent status requests share one pending read');
    const status = await firstRead;
    assert.equal(status.connected, true);
    assert.equal(status.branch, git(['branch', '--show-current']).toString().trim());
    assert.equal(status.changed, 1, 'only tracked changes count toward the sidebar summary');
    assert.ok((await gitStatus('project')).modified.includes('hello.txt'));
    git(['add', 'hello.txt']);
    assert.ok((await gitStatus('project')).modified.includes('hello.txt'), 'staged modifications included');
    git(['remote', 'set-url', 'origin', 'git@github.com:example/project.git']);
    assert.equal((await gitStatus('project')).connected, true, 'SSH remote recognized');
    git(['remote', 'set-url', 'origin', 'https://github.com.evil.test/example/project.git']);
    assert.equal((await gitStatus('project')).connected, false, 'lookalike hosts rejected');

  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
