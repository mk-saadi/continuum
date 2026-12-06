const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-actions-'));
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory } };
  return originalLoad.call(this, name, ...args);
};
const storage = require('../src/main/db');
const sessions = require('../src/main/sessionManager');
const { deleteFolder } = require('../src/main/sessionDeletion');
(async () => {
 try {
  storage.initDatabase(directory);
  const { db } = storage;
  db.prepare("INSERT INTO projects(id,name) VALUES('p','Workspace')").run();
  sessions.createFolder('original'); sessions.createFolder('existing');
  db.prepare("INSERT INTO sessions(id,folder_name,project_id) VALUES('casual','original',NULL),('workspace','original','p'),('keep','Uncategorized',NULL)").run();
  db.prepare("INSERT INTO messages(session_id,role,content) VALUES('casual','user','delete casual'),('workspace','user','delete workspace'),('keep','user','keep')").run();
  sessions.renameFolder('original','renamed');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE folder_name='renamed'").get().n,2);
  assert.throws(() => sessions.renameFolder('renamed','existing'), /already exists/);
  assert.throws(() => sessions.renameFolder('renamed','Uncategorized'), /reserved/);
  const streams = require('../src/main/engineManager').activeStreams;
  streams.set('workspace', { abort() { throw new Error('must not abort foreign run'); } });
  await assert.rejects(deleteFolder('renamed', null, () => false), /running in another session/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE folder_name='renamed'").get().n,2);
  streams.delete('workspace');
  const result = await deleteFolder('renamed', null, () => true);
  assert.equal(result.deletedChats,2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE id IN ('casual','workspace')").get().n,0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE session_id IN ('casual','workspace')").get().n,0);
  assert.equal(db.prepare("SELECT 1 FROM chat_folders WHERE name='renamed'").get(),undefined);
  assert.ok(db.prepare("SELECT 1 FROM sessions WHERE id='keep'").get());
  assert.equal((await deleteFolder('existing',null,()=>true)).deletedChats,0);
  await assert.rejects(deleteFolder('Uncategorized',null,()=>true),/Invalid folder/);
  console.log('Folder rename, duplicate validation, casual/workspace deletion, foreign-run protection, empty deletion and unrelated chat preservation passed.');
 } finally { storage.closeDatabase(); Module._load=originalLoad; fs.rmSync(directory,{recursive:true,force:true}); }
})().catch(error=>{console.error(error);process.exitCode=1;});
