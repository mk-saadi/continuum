// Browser-native counterpart of backgroundCommandLifecycle.cjs. The main
// process uses CommonJS; Vite serves this module directly during development.
export function isIntentionalCommandStop(result) {
  return !!result && result.background === true && typeof result.command_id === 'string'
    && result.status === 'cancelled' && result.reason === 'user_stopped'
    && result.isError !== true && !result.error;
}
