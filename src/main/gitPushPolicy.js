'use strict';

function allowed() {
  return !require('./db').isInitialized?.() || require('./configManager').getAppSettings().allowAgentGitPush;
}
function assertAllowed(sessionId) {
  if (allowed()) {
    require('./deferredRunActions').resolve(sessionId, { name: 'git_sync', code: 'GIT_PUSH_DISABLED' });
    return;
  }
  throw require('./deferredRunActions').failure(sessionId, {
    name: 'git_sync', code: 'GIT_PUSH_DISABLED',
    message: 'Git push is disabled in Settings. No push was started. Keep changes and commits local; report that publication is unfinished.',
    suggested_action: 'Continue local work. Only the user can enable Git pushes in Settings; do not bypass this setting through shell commands or external tools.',
  });
}
function instructions() {
  return allowed()
    ? 'Agent Git pushes are enabled. Push only when the user task authorizes publication; use git_sync and verify the remote result.'
    : 'Agent Git pushes are disabled by the user. Keep commits local and report unpublished changes. Do not push through shell commands, scripts, MCP, or another agent, and do not change this setting.';
}
module.exports = { allowed, assertAllowed, instructions };
