'use strict';

const { parentPort, workerData } = require('node:worker_threads');
const Database = require('better-sqlite3');
const { searchMemoryDatabase } = require('./memorySearchCore');

let connection;
try {
  connection = new Database(workerData.databasePath, { readonly: true, fileMustExist: true });
  const result = searchMemoryDatabase(connection, { ...workerData.request, deadline: Date.now() + 30000 });
  parentPort.postMessage({ result: JSON.stringify({
    results: { facts: result.permanentMatches, chats: result.chatMatches },
    has_more: result.partial,
    next_cursor: result.nextCursor,
    timed_out: result.timedOut,
    instructions: result.partial
      ? 'Search incomplete. Continue with next_cursor and the same query and filters. For all relevant history, continue until has_more is false. If you stop early, explicitly say the results are incomplete. Switching order starts a separate search and does not complete this one.'
      : 'Search complete for these keywords and filters. Results are excerpts, not full messages. Keyword search does not cover attachments, thinking, or tool outputs.',
  }) });
} catch (error) {
  parentPort.postMessage({ error: error.message });
} finally {
  connection?.close();
}
