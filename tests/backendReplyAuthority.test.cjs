const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'backend-reply-'));
const originalLoad = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory } };
  return originalLoad.call(this, name, ...args);
};
const { db, initDatabase, closeDatabase } = require('../src/main/db');
const sessions = require('../src/main/sessionManager');

test('renderer finalization cannot overwrite backend replies or their variants', () => {
  try {
    initDatabase(directory);
    sessions.getOrCreateSession('chat', 'model');
    for (const [status, content] of [
      ['completed', 'Hello! How can I help you today?'],
      ['interrupted', 'Partial backend output'],
      ['completed', ''],
    ]) {
      const saved = sessions.saveMessage('chat', 'assistant', content, [], { totalTokens: 52 });
      db.prepare('UPDATE messages SET run_id = ?, status = ? WHERE id = ?').run('backend-run', status, saved.id);
      const before = db.prepare('SELECT * FROM messages WHERE id = ?').get(saved.id);
      const result = sessions.saveMessage('chat', 'assistant', 'Hello! How can', [],
        { totalTokens: 1 }, null, null, saved.id, null, []);
      assert.equal(result.content, content);
      assert.equal(result.status, status);
      assert.equal(result.stats.totalTokens, 52);
      assert.deepEqual(db.prepare('SELECT * FROM messages WHERE id = ?').get(saved.id), before);
    }
    const persistence = require('../src/main/engineManager').createMessagePersistence({
      sessionId: 'chat', modelId: 'model', runId: 'stopped-run',
    });
    persistence.update({
      content: 'Saved before stopping', executionSteps: [], status: 'interrupted', stopReason: 'user-cancelled',
    });
    closeDatabase();
    initDatabase(directory);
    const stopped = db.prepare('SELECT * FROM messages WHERE id = ?').get(persistence.messageId);
    assert.equal(stopped.stop_reason, 'user-cancelled');
    assert.equal(JSON.parse(stopped.variants)[0].stopReason, 'user-cancelled');
    // Legacy/non-generated rows retain their existing update contract.
    const legacy = sessions.saveMessage('chat', 'assistant', 'Old');
    assert.equal(sessions.saveMessage('chat', 'assistant', 'Updated', [], null,
      null, null, legacy.id).content, 'Updated');
  } finally {
    closeDatabase();
    Module._load = originalLoad;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
