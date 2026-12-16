'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), Module = require('node:module');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'attachment-path-test-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => path.join(root, 'profile') } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db'); database.initDatabase();
const store = require('../src/main/attachmentStore');
const { prepareChatMessages, rebuildChatMessages } = require('../src/main/promptBuilder');
const temporary = [];
test.after(() => {
  database.closeDatabase(); Module._load = load;
  fs.rmSync(root, { recursive: true, force: true });
  for (const p of temporary) fs.rmSync(path.dirname(p), { recursive: true, force: true });
});
test('disk selections always reference the source; edits and timestamp changes do not block delivery', async () => {
  const source = path.join(root, 'source.txt'); fs.writeFileSync(source, 'first');
  const [file] = await store.stage([{ nativePath: source }], { sessionId: 'disk', keepCopy: true });
  assert.equal(file.storage_kind, 'referenced'); assert.equal(file.file_path, source);
  assert.equal(fs.existsSync(store.directory()), false);
  fs.utimesSync(source, new Date(), new Date());
  assert.equal((await store.inspect(file, 'disk')).status, 'ready');
  fs.writeFileSync(source, 'current bytes');
  await store.withSnapshots('disk', [file], () => {
    assert.equal(store.readSnapshot(file).bytes.toString(), 'current bytes');
    prepareChatMessages({ sessionId: 'disk', modelId: 'fixture', userText: 'inspect', attachments: [file] });
  });
  fs.unlinkSync(source);
  const messages = await store.withSnapshots('disk', [], () => rebuildChatMessages({ sessionId: 'disk', modelId: 'fixture' }));
  assert.match(JSON.stringify(messages), /Unavailable attachment/);
});
test('pasted bytes use a temporary absolute path and disappear without a backup or preview error', async () => {
  const [file] = await store.stage([{ name: 'paste.txt', dataUrl: 'data:text/plain;base64,' + Buffer.from('clipboard').toString('base64') }], { sessionId: 'paste' });
  temporary.push(file.file_path);
  assert.equal(file.storage_kind, 'referenced'); assert.ok(path.isAbsolute(file.file_path));
  assert.ok(file.file_path.startsWith(os.tmpdir() + path.sep));
  assert.equal(fs.existsSync(store.directory()), false);
  assert.equal(fs.readFileSync(file.file_path, 'utf8'), 'clipboard');
  assert.equal(store.version(file.version_id).snapshot_path, null);
  await assert.rejects(store.recover(file, 'paste', 'copy'), /Invalid attachment recovery/);
  fs.unlinkSync(file.file_path);
  assert.deepEqual(await store.preview(file, 'paste'), { dataUrl: null, unavailable: true });
});
