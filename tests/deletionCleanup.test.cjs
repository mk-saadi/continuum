'use strict';
// Run with ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/deletionCleanup.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'deletion-cleanup-'));
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory } };
  return originalLoad.call(this, name, ...args);
};
const storage = require('../src/main/db');
const sessions = require('../src/main/sessionManager');
const projects = require('../src/main/projectManager');
try {
  storage.initDatabase(directory);
  const { db } = storage;
  assert.equal(db.prepare('PRAGMA secure_delete').get().secure_delete, 1);
  db.prepare("INSERT INTO projects(id,name) VALUES('p','Delete me')").run();
  db.prepare("INSERT INTO sessions(id,project_id) VALUES('s','p'),('keep',NULL)").run();
  const secret = 'UNIQUE_ERASED_TEXT_47b95e';
  const insert = db.prepare('INSERT INTO messages(session_id,role,content,parent_id) VALUES(?,?,?,?)');
  const first = Number(insert.run('s','user','keep this turn',null).lastInsertRowid);
  const target = Number(insert.run('s','user',secret,first).lastInsertRowid);
  const child = Number(insert.run('s','assistant',secret,target).lastInsertRowid);
  const kept = insert.run('keep','user','unrelated chat',null).lastInsertRowid;
  db.prepare("UPDATE sessions SET active_leaf_id=? WHERE id='keep'").run(kept);
  db.prepare("UPDATE sessions SET active_leaf_id=? WHERE id='s'").run(child);
  db.prepare("INSERT INTO workspace_task_briefs(session_id,message_id,content_text) VALUES('s',?,?)").run(target,secret);
  db.prepare("INSERT INTO context_rewinds(session_id,message_id,start_turn_index,end_turn_index,summary) VALUES('s',?,0,1,?)").run(child,secret);
  db.prepare("INSERT INTO workspace_checkpoints(session_id,checkpoint_json,summary_text) VALUES('s','{}',?)").run(secret);
  const saved = require('../src/main/memoryToolExecutor').executeMemoryTool({name:'save_memory',sessionId:'s',arguments:{category:'preference',content:secret}});
  assert.equal(saved.success,true);
  assert.equal(db.prepare('SELECT message_id FROM memory_origins').get().message_id,target);
  sessions.deleteMessage('s',target);
  assert.deepEqual(db.prepare("SELECT content FROM messages WHERE session_id='s'").all(),[{content:'keep this turn'}]);
  for (const table of ['workspace_task_briefs','context_rewinds','workspace_checkpoints','permanent_memories','memory_origins'])
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n,0,table);
  assert.equal(db.prepare('PRAGMA freelist_count').get().freelist_count,0);
  assert.ok(!fs.readFileSync(storage.getDatabasePath()).includes(Buffer.from(secret)),'erased text absent from compacted database');
  const wal=storage.getDatabasePath()+'-wal';
  assert.ok(!fs.existsSync(wal)||fs.statSync(wal).size===0,'WAL truncated');
  projects.deleteProject('p');
  assert.equal(db.prepare("SELECT id FROM sessions WHERE id='s'").get(),undefined);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM messages WHERE session_id='s'").get().n,0);
  assert.equal(sessions.loadSession('keep').messages.length,1,'unrelated chat preserved');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  storage.closeDatabase();storage.initDatabase(directory);
  assert.equal(db.prepare("SELECT id FROM sessions WHERE id='s'").get(),undefined,'deletion survives reopen');
  console.log('Deletion cleanup: dependent content, saved-memory origins, workspace chats, byte removal, WAL truncation, space reclamation, isolation and reopen passed.');
} finally {
  storage.closeDatabase();Module._load=originalLoad;
  fs.rmSync(directory,{recursive:true,force:true});
}
