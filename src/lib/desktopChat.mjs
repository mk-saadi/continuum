import { progressTextOffset } from './executionEvents.mjs';
import { mascotEvent } from './mascotActivity.mjs';
// Keep Electron events scoped to this request and remove listeners on every exit.
// Reasoning is not a renderer-supplied wire parameter. The selected intent is
// persisted through the settings APIs, and the main process resolves it against
// the actual model/provider when it builds each request.
export async function runDesktopChat({ activeChatProvider, modelId, modelName, displayName, messages, permissionMode, signal, onText, onStats, onLiveCost, onTool, onThinking, onIndexing, onExecutionSteps, onPhase, onRecovery, onMessageCreated, onRunStarted, messageId, sessionId, responseSurface = "main", recoveryContinuation = false, resumeMessageId = null, regenerate = false, branchMessageId, newContent, memoryEnabled = true }) {
  onIndexing?.(null);
  const api = window.chatAPI;
  if (!api) throw new Error('Chat is available in the desktop app.');
  signal?.throwIfAborted();
  const requestId = crypto.randomUUID();
  mascotEvent(sessionId, requestId, {type:"begin"});
  // Batch text and reasoning together: both can arrive once per token. A trailing
  // timer also publishes short bursts when no further token arrives.
  let timer = null;
  const textBuffer = [];
  let thinking, stats, indexing, executionSteps;
  const toolEvents = new Map();
  let liveSteps = [];
  const phaseEvents = [];
  const flush = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const text = textBuffer.join(''), nextThinking = thinking, nextStats = stats, nextIndexing = indexing;
    const tools = [...toolEvents.values()];
    const nextSteps = executionSteps;
    executionSteps = undefined;
    textBuffer.length = 0;
    thinking = stats = indexing = undefined;
    toolEvents.clear();
    const phases = phaseEvents.splice(0, phaseEvents.length);
    if (text) onText?.(text);
    if (nextSteps !== undefined) onExecutionSteps?.(nextSteps);
    if (nextThinking !== undefined) onThinking?.(nextThinking);
    if (nextStats !== undefined) onStats?.(nextStats);
    for (const phase of phases) onPhase?.(phase);
    if (nextIndexing !== undefined) onIndexing?.(nextIndexing);
    for (const tool of tools) onTool?.(tool);
  };
  let reconnecting = false;
  const unsubscribe = api.onEvent(event => {
    if (event.requestId !== requestId || (signal?.aborted && !['step-update', 'message-created', 'stats'].includes(event.type))) return;
    if (event.type === 'recovery' && event.sessionId === sessionId) reconnecting = event.recovery?.state === 'retrying';
    if (reconnecting && ['text','thinking','tool_start','tool'].includes(event.type)) {
      reconnecting = false;
      mascotEvent(sessionId, requestId, {type:'recovery', recovery:{state:'connected'}});
      onRecovery?.(null);
    }
    mascotEvent(sessionId, requestId, event);
    if (event.type === 'run-started') { onRunStarted?.(event.runId); return; }
    if (event.type === 'recovery' && event.sessionId === sessionId) { onRecovery?.({ ...event.recovery, requestId }); return; }
    if (event.type === 'live-cost') { onLiveCost?.(event.cost); return; }
    if (event.type === 'message-created') { onMessageCreated?.(event.messageId); return; }
    if (event.type === 'step-update') executionSteps = liveSteps = event.executionSteps;
    else if (event.type === 'tool_start') {
      liveSteps = [...liveSteps.filter(step => step.id !== event.id), {
        id: event.id, type: 'tool_call', toolName: event.functionName, status: 'preparing', streamingArguments: '',
      }];
      executionSteps = liveSteps;
    } else if (event.type === 'tool_chunk') {
      liveSteps = liveSteps.map(step => step.id === event.id && step.status === 'preparing' ? {
        ...step, streamingParameter: event.parameter,
        streamingArguments: step.streamingArguments + (step.streamingParameter !== event.parameter
          ? `${step.streamingArguments ? '\n\n' : ''}${event.parameter}:\n` : '') + event.content,
      } : step);
      executionSteps = liveSteps;
    }
    else if (event.type === 'text') textBuffer.push(event.delta);
    else if (event.type === 'thinking') thinking = event.thinking;
    else if (event.type === 'stats') stats = event.stats;
    else if (event.type === 'phase' && event.sessionId === sessionId) phaseEvents.push(event);
    else if (event.type === 'indexing') {
      if (event.progress === null) {
        // A reset supersedes any progress still waiting in the batching timer.
        indexing = undefined;
        onIndexing?.(null);
        return;
      }
      indexing = event;
    }
    else if (event.type === 'tool') toolEvents.set(event.id, event);
    else return;
    if (timer === null) timer = setTimeout(flush, 50);
  });
  const abort = () => {
    flush();
    if (signal?.reason?.code === 'chat-closed') api.cancel(requestId, 'chat-closed').catch(() => {});
    else api.cancel(requestId).catch(() => {});
  };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const result = await (branchMessageId ? api.branchAndExecute : regenerate ? window.memoryPalace.regenerateLast : api.run)({ requestId, activeChatProvider, responseSurface, recoveryContinuation, resumeMessageId, messageId: branchMessageId ?? messageId ?? requestId, ...(branchMessageId ? { newContent } : {}), modelId, modelName, displayName, messages, permissionMode, memoryEnabled, ...(sessionId ? { sessionId } : {}) });
    if (!regenerate && Number.isSafeInteger(result.message?.id)) onMessageCreated?.(result.message.id);
    // The invoke result is authoritative even if the final event was delayed.
    if (result.stats) stats = result.stats;
    if (result.executionSteps) executionSteps = result.executionSteps;
    mascotEvent(sessionId, requestId, {
      type: "end", replyOffset: progressTextOffset(result.executionSteps ?? result.message?.executionSteps), reply: result.text || result.message?.content || "",
      outcome: signal?.aborted ? "cancelled"
        : result.incompleteTask || ["interrupted", "error", "failed"].includes(result.message?.status) ? "interrupted" : "completed",
    });
    return result;
  } catch (error) {
    mascotEvent(sessionId, requestId, { type: "end", outcome: signal?.aborted ? "cancelled" : "interrupted" });
    signal?.throwIfAborted();
    throw error;
  } finally {
    unsubscribe();
    signal?.removeEventListener('abort', abort);
    flush();
    onIndexing?.(null);
  }
}

export async function indexDesktopDocuments(attachments, { sessionId, signal, onProgress = () => {} } = {}) {
  onProgress(null);
  signal?.throwIfAborted();
  const requestId = crypto.randomUUID();
  const unsubscribe = window.chatAPI.onEvent(event => {
    if (event.requestId === requestId && !signal?.aborted && event.type === 'indexing') onProgress(event.progress === null ? null : event);
  });
  const abort = () => { window.chatAPI.cancel(requestId).catch(() => {}); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const result = await window.api.indexDocuments({ requestId, attachments, sessionId });
    signal?.throwIfAborted();
    return result;
  } catch (error) { signal?.throwIfAborted(); throw error; }
  finally { unsubscribe(); signal?.removeEventListener('abort', abort); onProgress(null); }
}
