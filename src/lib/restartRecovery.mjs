import { attachmentFailure } from './runStopDisplay.mjs';

const restartReasons = new Set(['application-closed', 'application-restarted', 'renderer-destroyed', 'ipc-disposed']);

export function restartRecoveryState(message) {
  const variant = message?.variants?.[message.active_variant_index ?? 0];
  const reason = message?.stopReason ?? message?.stop_reason ?? variant?.stopReason;
  const interrupted = message?.status === 'interrupted';
  const restart = interrupted && (restartReasons.has(reason) ||
    message?.content?.includes('[Response interrupted by application restart]'));
  const steps = message?.executionSteps ?? variant?.executionSteps ?? [];
  const uncertain = steps.some(step => step.type === 'tool_call' &&
    (['pending', 'running'].includes(step.status) ||
      step.error === 'Execution interrupted by application restart.' ||
      (restart && step.status === 'error' && /cancel|interrupt|stopp/i.test(step.error ?? ''))));
  return {
    automatic: !!restart && !uncertain,
    available: !!interrupted && (!!restart || ((!reason || reason === 'unknown') && !attachmentFailure(message) && !attachmentFailure(variant))),
    uncertain,
  };
}
