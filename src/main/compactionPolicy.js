'use strict';
// Internal policy: generation room is independent of the retained conversation.
const CONVERSATION_LIMIT = 4999;
const SUMMARY_TARGET = 2048;
function triggerTokens(limit, usableInput, method) {
  const buffer = Math.max(Math.floor(limit * .1), limit >= 32000 ? 8192 : 0);
  return Math.floor(Math.min(usableInput * .9, limit - buffer) * (method === 'server-template-tokenizer' ? 1 : .95));
}
function outputAllowance(limit, modelOutputLimit) {
  const supported = Math.min(4096, Number.isSafeInteger(modelOutputLimit) && modelOutputLimit > 0 ? modelOutputLimit : 4096);
  // Small windows must leave useful room for source material too.
  return Math.max(1, Math.min(supported, Math.max(64, Math.floor(limit * .25))));
}
module.exports = { CONVERSATION_LIMIT, SUMMARY_TARGET, triggerTokens, outputAllowance };
