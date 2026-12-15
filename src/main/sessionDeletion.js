'use strict';

// Serialize deletion while existing execution/authorization owners settle. The
// content-free SQL marker handles stale requests across application restarts.
const pending = new Map();
const messageDeletions = new Map();
function assertAvailable(sessionId) {
  if (pending.has(sessionId) || messageDeletions.has(sessionId) || require('./db').db.prepare('SELECT 1 FROM deleted_sessions WHERE id = ?').get(sessionId))
    throw Object.assign(new Error('Conversation was permanently deleted or is being deleted.'), { code: 'deleted-conversation' });
}
function deleteConversation(sessionId, sender, ownsController) {
  if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.includes('\0')) throw new TypeError('Invalid sessionId.');
  if (messageDeletions.has(sessionId)) throw new Error('Message deletion is in progress. Retry after it completes.');
  const controller = require('./engineManager').activeStreams.get(sessionId);
  if (controller && !ownsController(controller)) throw new Error('This conversation is running in another session.');
  if (pending.has(sessionId)) return pending.get(sessionId);
  // Install the guard synchronously, before yielding to any cancellation work.
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  pending.set(sessionId, promise);
  void (async () => {
    require('./sessionManager').loadSession(sessionId); // Validate before revocation.
    require('./lspExecutionContext').forget(sessionId);
    require('./promptMeasurement').invalidateMeasuredContext(sessionId);
    controller?.abort(Object.assign(new Error('Conversation deletion requested.'), { code: 'deleted-conversation' }));
    await require('./mainChatCompaction').cancelSessionCompression(sessionId);
    await require('./subagents/continuationManager').forgetParent(sessionId);
    if (controller) {
      if (!controller.settled) throw new Error('Active run cleanup cannot be verified. Retry after it stops.');
      await controller.settled;
    }
    await require('./backgroundCommands').forgetSession(sessionId);
    require('./workPanelTerminal').forgetSession(sessionId);
    require('./workPanelSideChat').forgetSession(sessionId);
    const result = require('./sessionManager').deleteSession(sessionId);
    require('./promptMeasurement').invalidateMeasuredContext(sessionId);
    require('./mcpManager').forgetSession(sessionId);
    require('./nativeToolActivation').forgetSession(sessionId);
    // Mounted tabs and sidebars discard their references to the deleted ID.
    try { if (sender && !sender.isDestroyed()) sender.send('session:deleted', { sessionId }); }
    catch (error) { console.error('Conversation deleted; renderer notification failed:', error.message); }
    return result;
  })().then(resolve, reject).finally(() => pending.delete(sessionId));
  return promise;
}
function deleteConversationMessage(sessionId, messageId) {
  assertAvailable(sessionId);
  if (!Number.isSafeInteger(messageId) || messageId <= 0) throw new TypeError('Invalid messageId.');
  if (!require('./db').db.prepare('SELECT id FROM messages WHERE session_id=? AND id=?').get(sessionId, messageId))
    throw new Error('Message not found in this session.');
  if (require('./engineManager').activeStreams.has(sessionId)) throw new Error('Stop the active run before deleting messages.');
  const promise = Promise.resolve().then(async () => {
    await require('./mainChatCompaction').cancelSessionCompression(sessionId);
    await require('./subagents/continuationManager').forgetParent(sessionId);
    await require('./backgroundCommands').forgetSession(sessionId);
    return require('./sessionManager').deleteMessage(sessionId, messageId);
  }).finally(() => messageDeletions.delete(sessionId));
  messageDeletions.set(sessionId, promise);
  return promise;
}
async function deleteFolder(folderName, sender, ownsController) {
  const { db } = require('./db');
  if (typeof folderName !== 'string' || !folderName.trim() || folderName.includes('\0') || folderName === 'Uncategorized') throw new Error('Invalid folder.');
  if (!db.prepare('SELECT 1 FROM chat_folders WHERE name=?').get(folderName)) throw new Error('Folder not found.');
  const sessions = db.prepare('SELECT id FROM sessions WHERE folder_name=?').all(folderName);
  for (const { id } of sessions) {
    const controller = require('./engineManager').activeStreams.get(id);
    if (controller && !ownsController(controller)) throw new Error('A chat in this folder is running in another session. Stop it before deleting this folder.');
  }
  for (const { id } of sessions) await deleteConversation(id, sender, ownsController);
  if (db.prepare('SELECT 1 FROM sessions WHERE folder_name=?').get(folderName)) throw new Error('A chat was added while deleting. Please retry.');
  db.prepare('DELETE FROM chat_folders WHERE name=?').run(folderName);
  return { deleted: true, deletedChats: sessions.length };
}
module.exports = { assertAvailable, deleteConversation, deleteConversationMessage, deleteFolder };
