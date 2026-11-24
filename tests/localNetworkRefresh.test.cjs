'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { prepare } = require('../scripts/prepare-local-network.cjs');
const { audit } = require('../scripts/audit-workspace-network.cjs');
const source = path.resolve(__dirname, '../.continuum-local/resources');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function fixture(t) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'network-refresh-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const output = path.join(parent, 'resources'); fs.cpSync(source, output, { recursive: true });
  const root = path.join(output, 'workspace-network');
  const file = path.join(root, 'networkExecutionWorker.py');
  const stale = () => {
    fs.appendFileSync(file, '\n# previous source revision\n');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json')));
    manifest.sha256['networkExecutionWorker.py'] = hash(fs.readFileSync(file));
    fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest));
  };
  return { output, root, file, stale, options: { output, assertVersions() {} } };
}
test('valid stale resources refresh completely, retain previous set, and unchanged resources are not rebuilt', t => {
  const f = fixture(t); f.stale();
  assert.equal(audit(f.output, {localDevelopment:true}).storedIntegrity, true);
  assert.deepEqual(audit(f.output, {localDevelopment:true}).stalePayloads, ['networkExecutionWorker.py']);
  const result = prepare(f.options);
  assert.equal(result.changed, true);
  assert.equal(audit(f.output, {localDevelopment:true}).payloadIntegrity, true);
  assert.match(fs.readFileSync(path.join(result.previous, 'workspace-network/networkExecutionWorker.py'), 'utf8'), /previous source revision/);
  const inode = fs.statSync(f.file).ino;
  assert.equal(prepare({...f.options, assembleResources(){throw Error('Unnecessary rebuild');}}).changed, false);
  assert.equal(fs.statSync(f.file).ino, inode);
});
test('failed refresh keeps previous resources at the active path', t => {
  const f = fixture(t); f.stale(); const bytes = fs.readFileSync(f.file);
  assert.throws(() => prepare({...f.options, assembleResources({output}) {fs.mkdirSync(output);throw Error('Assembly interrupted');}}), /Assembly interrupted/);
  assert.deepEqual(fs.readFileSync(f.file), bytes);
  assert.deepEqual(fs.readdirSync(path.dirname(f.output)), ['resources']);
});
test('corrupt resources and invalid helper or review pins remain rejected', t => {
  for (const relative of ['networkExecutionWorker.py', 'x64/slirp4netns', 'review/helper-review.tar.gz']) {
    const f = fixture(t); fs.appendFileSync(path.join(f.root, relative), 'corrupt');
    assert.throws(() => prepare(f.options), /corrupt|invalid pinned/);
  }
  for (const relative of ['x64/slirp4netns', 'review/helper-review.tar.gz']) {
    const f = fixture(t); f.stale();
    const file = path.join(f.root, relative); fs.appendFileSync(file,'changed');
    const manifestPath = path.join(f.root,'manifest.json'); const manifest = JSON.parse(fs.readFileSync(manifestPath));
    manifest.sha256[relative] = hash(fs.readFileSync(file)); fs.writeFileSync(manifestPath,JSON.stringify(manifest));
    assert.throws(() => prepare(f.options), /corrupt|invalid pinned/);
  }
  const f = fixture(t); const invalid = path.join(path.dirname(f.output),'invalid'); fs.writeFileSync(invalid,'invalid');
  for (const key of ['helper','reviewArchive']) assert.throws(() => prepare({...f.options,[key]:invalid}), /independently pinned/);
});
test('an invalid complete replacement and a failed activation both preserve the active set', t => {
  const {assemble} = require('../scripts/assemble-workspace-network.cjs');
  for (const failure of ['validation','activation']) {
    const f = fixture(t); f.stale(); const before = fs.readFileSync(f.file);
    if (failure === 'validation') {
      assert.throws(() => prepare({...f.options,assembleResources(options) {
        assemble(options); fs.appendFileSync(path.join(options.output,'workspace-network/networkExecutionWorker.py'),'corrupt');
      }}), /Replacement failed verification/);
    } else {
      const rename = fs.renameSync;
      fs.renameSync = (from,to) => {
        if(path.basename(from).startsWith('resources-staging-')) throw Error('Activation failed');
        return rename(from,to);
      };
      try { assert.throws(() => prepare(f.options), /Activation failed/); }
      finally {fs.renameSync = rename;}
    }
    assert.deepEqual(fs.readFileSync(f.file),before);
    assert.deepEqual(fs.readdirSync(path.dirname(f.output)),['resources']);
  }
});
