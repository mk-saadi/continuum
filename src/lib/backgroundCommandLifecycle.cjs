'use strict';

// A requested stop is a successful control action, even though the process
// itself did not exit normally. Keep its exit code and success flag as evidence.
function isIntentionalCommandStop(result) {
  return !!result && result.background === true && typeof result.command_id === 'string'
    && result.status === 'cancelled' && result.reason === 'user_stopped'
    && result.isError !== true && !result.error;
}

module.exports = { isIntentionalCommandStop };
