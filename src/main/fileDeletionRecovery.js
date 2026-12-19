'use strict';
const path = require('node:path');

function failure(sessionId, relative) {
  const error = require('./deferredRunActions').failure(sessionId, {
    name: 'delete_project_file', path: relative, code: 'RECOVERY_CAPTURE_FAILED',
    message: `Recovery capture failed; ${relative} was not deleted. A complete, verified recovery copy is required.`,
    suggested_action: 'Leave this file in place, continue independent work, and report the deferred deletion. Retry only after the recovery storage problem is resolved; do not bypass it with a shell delete.',
  });
  error.deleteOutcome = 'recovery_failed';
  return error;
}
async function verify(checkpoint, root, snapshot, sessionId) {
  try {
    const recovery = require('./recoveryStore');
    if (!checkpoint?.checkpointId) throw new Error('No recovery checkpoint.');
    // Re-read durable metadata and actual blob bytes. An in-memory capture
    // result alone cannot establish that recovery remains possible.
    const stored = recovery.getCheckpoint(checkpoint.checkpointId);
    const coverage = stored.coverage;
    const record = stored.manifest?.paths?.[snapshot.rel];
    const realRoot = await require('node:fs/promises').realpath(root);
    if (path.resolve(stored.manifest.root) !== realRoot || coverage?.complete !== true || coverage.skipped?.length || coverage.excluded?.length ||
        record?.kind !== 'file' || record.hash !== snapshot.hash || record.size !== snapshot.size)
      throw new Error('Incomplete or changed recovery metadata.');
    const bytes = await recovery.readBlob(record.hash);
    if (bytes.length !== snapshot.size) throw new Error('Recovery byte count changed.');
    require('./deferredRunActions').resolve(sessionId, { name: 'delete_project_file', path: snapshot.rel, code: 'RECOVERY_CAPTURE_FAILED' });
    return { checkpointId: stored.id, manifest: stored.manifest, coverage };
  } catch { throw failure(sessionId, snapshot.rel); }
}
module.exports = { verify, failure };
