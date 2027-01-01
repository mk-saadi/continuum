import React, { useLayoutEffect, useRef, useState } from 'react';
import { FiRefreshCw, FiRepeat, FiSquare } from 'react-icons/fi';
import Tooltip from '../Tooltip.jsx';
import { prepareRecoveryModel } from '../../lib/prepareRecoveryModel.mjs';

// Keep preparation alive if the transcript virtualizes the failed reply.
export function useProviderRecovery(recovery, controls, selectedModel, onSelectModel) {
  const decision = recovery?.state === 'decision' ? recovery : null;
  const menu = useRef(null);
  const pending = useRef(null);
  const [action, setAction] = useState('');
  const [error, setError] = useState('');
  const [allModels, setAllModels] = useState(false);
  useLayoutEffect(() => {
    setAction('');
    setError('');
    setAllModels(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [decision]);

  if (!decision) return null;
  async function respond(choice, modelId) {
    if (pending.current) return;
    if (choice === 'switch' && (!modelId || modelId === selectedModel)) {
      setError('Choose a different model to continue.');
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setAction(choice);
    setError('');
    try {
      if (choice === 'switch' && !modelId.startsWith('cloud:')) {
        await prepareRecoveryModel(modelId, {
          api: window.terminalAPI,
          load: controls?.onLoadModel && (id => controls.onLoadModel(id, {throwOnError:true})),
          signal: controller.signal,
        });
      }
      controller.signal.throwIfAborted();
      await window.chatAPI.respondToRecovery(decision.requestId, decision.decisionId, choice, modelId);
      if (choice === 'switch') (controls?.onSelectModel || onSelectModel)(modelId);
    } catch (failure) {
      if (controller.signal.aborted) return;
      pending.current = null;
      setAction('');
      setError(failure.message || 'Could not resume the run.');
    }
  }
  return {...decision, action, error, respond, menu, allModels, setAllModels,
    select: id => respond('switch', id)};
}

export function RecoveryActions({decision}) {
  const {canRetry, reason, status, respond, action, error, menu} = decision;
  const message = canRetry ? 'The provider is still unavailable. Your run is paused.' :
    reason === 'content-policy' ? 'The provider blocked this response under its content policy.' :
    reason === 'context-or-size' ? 'The provider could not fit this request.' :
    `The provider rejected this request (HTTP ${status}).`;
  function button(label, Icon, onClick) {
    return <Tooltip content={label}>
      <button type="button" aria-label={label} disabled={!!action} onClick={onClick}
        className="ui-secondary-button material-control sk-button sk-icon-button ui-radius-round! inline-flex size-8 cursor-pointer items-center justify-center disabled:cursor-default disabled:opacity-50">
        <Icon size={15} aria-hidden="true" />
      </button>
    </Tooltip>;
  }
  return <div className="py-1 text-sm text-[var(--text-muted)]">
    <p role="status">{action === 'switch' ? 'Preparing model…' : message}</p>
    <div className="recovery-actions mt-2 flex items-center gap-2">
      {canRetry && button('Keep trying', FiRefreshCw, () => respond('retry'))}
      {button('Switch model and retry', FiRepeat, () => menu.current?.open())}
      {button('Stop', FiSquare, () => respond('stop'))}
    </div>
    {error && <p role="alert" className="mt-2 text-[var(--error)]">{error}</p>}
  </div>;
}
