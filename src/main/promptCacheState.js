'use strict';
const { createHash } = require('node:crypto');
const { isDynamicTailMessage } = require('../lib/systemMessages.cjs');
// Only bounded hashes/positions are retained, never conversation text or tokens.
const sessions = new Map();
function prepare(identity, body, reset = false) {
  const previous = reset ? null : sessions.get(identity);
  const hash = createHash('sha256').update(JSON.stringify([body.model, body.tools ?? [], body.system ?? []]));
  let count = 0, seam = null, next = null;
  for (let messageIndex = 0; messageIndex < (body.messages?.length ?? 0); messageIndex++) {
    const message = body.messages[messageIndex];
    for (let blockIndex = 0; blockIndex < (message.content?.length ?? 0); blockIndex++) {
      const block = message.content[blockIndex];
      hash.update(JSON.stringify([message.role, block])); count++;
      const digest = hash.copy().digest('hex');
      if (!isDynamicTailMessage(block) && ['text', 'image', 'tool_use', 'tool_result'].includes(block.type)) {
        next = { count, digest };
        if (previous?.count === count && previous.digest === digest) seam = { messageIndex, blockIndex };
      }
    }
  }
  return { seam, commit(ok) {
    sessions.delete(identity);
    if (ok && next) sessions.set(identity, next);
    if (sessions.size > 128) sessions.delete(sessions.keys().next().value);
  } };
}
module.exports = { prepare };
