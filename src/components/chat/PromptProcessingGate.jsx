import { useActiveSubscription } from "../../context/ViewActivity.jsx";
import '../../styles/agent-activity.css';
import React, { useSyncExternalStore } from 'react';
import { RecoveryActions } from './ProviderRecovery.jsx';
import { recoveryLabel } from '../../lib/mascotStatus.mjs';
import { hasPromptOutput } from '../../lib/messageIdentity.mjs';

const subscribeToNothing = () => () => {};
const noText = () => false;

// Subscribe to a boolean: only the first text chunk changes this snapshot,
// so processing status never makes the message tree render for every token.
export default function PromptProcessingGate({ message, buffer, recovery, children }) {
  const hasLiveText = useSyncExternalStore(
    useActiveSubscription(buffer?.subscribe ?? subscribeToNothing),
    buffer ? () => buffer.getSnapshot().length > 0 : noText,
    noText,
  );
  const hasOutput = hasPromptOutput(message,hasLiveText);
  if (message.streaming && recovery?.state === 'decision') {
    return <>{hasOutput && children}<RecoveryActions decision={recovery} /></>;
  }
  const retry = message.streaming && recoveryLabel(recovery);
  if (retry) {
    return <>{hasOutput && children}<p role="status" className="py-1 text-sm text-[var(--text-muted)]">
      {retry}{recovery.state === 'waiting' && ' Your run is preserved. Use Stop to cancel.'}
    </p></>;
  }
  if (message.streaming && !hasOutput) {
    return <p role="status" aria-live="polite" className="py-1 text-sm text-[var(--text-muted)]"><span className="agent-processing-text">Processing prompt…</span></p>;
  }
  return children;
}
