import React, { useEffect, useRef, useState } from 'react';
import { FiMessageSquare, FiFolder, FiImage, FiCheckCircle, FiAlertCircle, FiPauseCircle } from 'react-icons/fi';
import { imageSuggestionProvider, lastViewedChat, lastWorkedWorkspace, latestTaskResult, suggestionRotation, rotateSuggestions } from '../../lib/casualSuggestions.mjs';
import { formatDateTime, runExplanation } from '../../lib/scheduledTasks.mjs';

export default function CasualSuggestions({ active, sessionId, groups, projects = [], onWorkspace, onContinue, onTask, onStage, disabled }) {
  const root = useRef(null);
  const [offset, setOffset] = useState(0);
  const [actionError, setActionError] = useState('');
  const [imageBusy, setImageBusy] = useState(false);
  const [typing, setTyping] = useState(false);
  const [data, setData] = useState({ run: null, image: null });
  useEffect(() => {
    if (!active) return;
    setOffset(suggestionRotation(sessionId));
    setActionError('');
    const parent = root.current?.parentElement;
    const update = () => setTyping(Boolean(parent?.querySelector('textarea')?.value.trim()));
    const frame = requestAnimationFrame(update);
    parent?.addEventListener('input', update);
    parent?.addEventListener('focusin', update);
    return () => { cancelAnimationFrame(frame); parent?.removeEventListener('input', update); parent?.removeEventListener('focusin', update); };
  }, [active, sessionId]);
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let request = 0;
    let timer;
    const refresh = async () => {
      const version = ++request;
      const api = window.api;
      const results = await Promise.allSettled([
        api?.scheduledTasks?.history?.({ status: ['completed', 'failed', 'interrupted'], limit: 20 }),
        api?.scheduledTasks?.list?.({}), api?.getCloudProviders?.(), api?.getCloudProviderDefaults?.(),
      ]);
      if (disposed || version !== request) return;
      const values = results.map(result => result.status === 'fulfilled' ? result.value : undefined);
      setData({ run: latestTaskResult(values[0], values[1]), image: imageSuggestionProvider(values[2], values[3]), defaultImageId: values[3]?.default_image_provider_id });
    };
    refresh();
    const off = window.api?.scheduledTasks?.onEvent?.(() => { clearTimeout(timer); timer = setTimeout(refresh, 200); });
    window.addEventListener('focus', refresh);
    window.addEventListener('cloud-providers-changed', refresh);
    return () => { disposed = true; clearTimeout(timer); off?.(); window.removeEventListener('focus', refresh); window.removeEventListener('cloud-providers-changed', refresh); };
  }, [active, sessionId]);
  const chat = lastViewedChat(groups, sessionId);
  const workspace = lastWorkedWorkspace(projects, localStorage, groups);
  const run = data.run;
  const status = { completed: 'Succeeded', failed: 'Failed', interrupted: 'Interrupted' }[run?.status];
  const StatusIcon = run?.status === 'completed' ? FiCheckCircle : run?.status === 'failed' ? FiAlertCircle : FiPauseCircle;
  const visible = rotateSuggestions([chat && 'chat', workspace && onWorkspace && 'workspace', run && (run.sessionId || onTask) && 'task', data.image && 'image'], offset);
  const stageImage = async () => {
    setImageBusy(true);
    setActionError('');
    try {
      if (data.defaultImageId !== data.image.id) {
        await window.api.saveCloudProviderDefaults({ default_image_provider_id: data.image.id });
        window.dispatchEvent(new Event('cloud-providers-changed'));
      }
      onStage('Generate an image of ');
      setTyping(true);
    } catch (error) { setActionError(error.message || 'Could not select the image provider.'); }
    finally { setImageBusy(false); }
  };
  const rows = {
    chat: chat && <button className="sk-hover-surface" key="chat" type="button" disabled={disabled} onClick={() => onContinue(chat.id)}><FiMessageSquare aria-hidden="true" /><span><strong>Continue {chat.title || chat.name || 'your last chat'}</strong><small>Last opened chat</small></span></button>,
    workspace: workspace && <button className="sk-hover-surface" key="workspace" type="button" disabled={disabled} onClick={() => onWorkspace(workspace.id)}><FiFolder aria-hidden="true" /><span><strong>Continue working on {workspace.name}</strong><small>Last workspace</small></span></button>,
    task: run && <button className="sk-hover-surface" key="task" type="button" disabled={disabled} onClick={() => run.sessionId ? onContinue(run.sessionId) : onTask?.(run)} title={run.status === 'completed' ? undefined : runExplanation(run)}><StatusIcon aria-hidden="true" data-status={run.status} /><span><strong>{run.name}</strong><small><span data-status={run.status}>{status}</span> · {formatDateTime(run.finishedAt ?? run.scheduledFor)}</small></span></button>,
    image: data.image && <button className="sk-hover-surface" key="image" type="button" disabled={disabled || imageBusy} onClick={stageImage}><FiImage aria-hidden="true" /><span><strong>Generate an image</strong><small>{data.image.name} · {data.image.modelId}</small></span></button>,
  };
  return <div ref={root} className="casual-empty-suggestions" hidden={!active} data-concealed={typing} aria-label="Suggested actions">
    {visible.map(key => rows[key])}
    {actionError && <small role="alert">{actionError}</small>}
  </div>;
}
