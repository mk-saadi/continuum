import { isDelegationTool, workerSummary } from '../lib/mascotHud.mjs';
import { observeStatus } from './companionStatus.js';
import { readFavorites } from '../components/ComposerModelSelect.jsx';
import { recentConversation, projectReply, companionActivity } from '../lib/companionDisplay.mjs';
import { getMascotSettings, subscribeMascotSettings, initializeMascotSettings } from '../lib/mascotStore.mjs';
import { useCallback, useLayoutEffect, useRef } from 'react';

function validModel(owner, value) {
  const controls = owner.modelControls;
  if (typeof value !== 'string' || !value) return false;
  if (!value.startsWith('cloud:')) return (controls?.models ?? owner.models).some(m => m.id === value);
  const favorites = controls?.cloudFavorites ?? readFavorites();
  return controls?.cloudProviders?.some(p => p.configured && Array.isArray(favorites[p.id]) &&
    favorites[p.id].some(id => value === 'cloud:' + p.id + ':' + id));
}

// The existing pane is the only execution owner. A companion cannot construct
// a prompt, choose a session for a command, or supply approval arguments.
export function useCompanionOwner(owner) {
  const api = window.desktopCompanion;
  const key = owner.companion?.id === owner.id ? owner.companion?.key : null;
  const current = useRef();
  const draft = useRef({revision: 0, text: ''});
  const timer = useRef();
  const previous = useRef({});
  const onDraft = useCallback(text => {
    if (!key) return;
    const revision = draft.current.revision + 1;
    draft.current = {revision,text};
    api.state({key,draft:draft.current});
  }, [api,key]);

  const compact = !!owner.companion?.compact;
  const status = useRef({});
  const emitStatus = useCallback(snapshot=>{
    const o=current.current;
    if (!o || !key || !compact) return;
    if (snapshot) status.current.snapshot=snapshot;
    const detail = {...status.current.snapshot, title:o.title, run:o.activeRunId || status.current.snapshot?.run,
      stopRun:o.activeRunId, busy:!!o.streaming, approval:!!o.toolApprovals.length, question:!!Object.keys(o.pendingQuestions).length};
    const signature = JSON.stringify(detail);
    if (signature !== status.current.signature) {
      status.current.signature = signature;
      api.state({key,status:detail});
      if (snapshot?.reminder) delete snapshot.reminder;
    }
  },[api,key,compact]);
  const schedule = useCallback(() => {
    if (!key || compact || timer.current != null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      const o = current.current;
      if (!o) return;
      const recent = recentConversation(o.messages);
      const last = recent.at(-1);
      const live = last?.streaming && last.id === o.activeStreamMessageIdRef.current
        ? o.streamBuffer.getSnapshot() || undefined : undefined;
      const activity = companionActivity(o,last,live);
      const tool = activity === 'Working' ? last?.executionSteps?.at(-1)?.toolName : undefined;
      const prev = previous.current;
      const mc = o.modelControls || {};
      // The owning pane retains the request ID, engine lifecycle and pending action.
      const decision = o.modelRecovery;
      const recovery = decision ? {
        decisionId:decision.decisionId, canRetry:decision.canRetry, reason:decision.reason,
        status:decision.status, action:decision.action, error:decision.error
      } : null;
      const {workers,progress} = o.streaming ? status.current : {};
      const controls = {activity,tool,workers:workers || '',progress:progress || null,delegating:isDelegationTool(tool),recovery,run:o.activeRunId,streaming:o.streaming,
        busy:o.loading || o.agentLoading || o.historyPending || o.steeringBusy,
        available:o.chatAvailable, model:o.selectedModel, title:o.title,
        engineRunning:mc.engineRunning ?? (o.chatAvailable && !o.selectedModel?.startsWith('cloud:')),
        contextStatus:mc.contextStatus, loadProgress:mc.loadProgress, loadWarning:mc.loadWarning,
        serverError:mc.serverError, engines:mc.engines?.map(({modelPath,isLoaded})=>({modelPath,isLoaded})),
        workspace:o.chatProjectId ? o.project?.name || 'Workspace' : '',
        files:o.selectedFiles.map(f => f.name), questions:Object.values(o.pendingQuestions), approvals:o.toolApprovals,
        queue:[...o.steeringForRun.filter(i => i.state !== 'delivered'),
          ...o.steeringItems.filter(i => i.state === 'undelivered' && i.sessionId === o.id).slice(-3)],
        notice:o.historyError || o.steeringError, quote:o.quotedSelection || o.choiceText };
      const signature = JSON.stringify(controls);
      const update = {key};
      if (signature !== prev.signature) update.controls = controls;
      const models = mc.models ?? o.models;
      if (prev.models !== models || prev.providers !== mc.cloudProviders) {
        update.models = models.map(({id,name})=>({id,name}));
        update.cloudProviders = mc.cloudProviders?.map(({id,name,configured})=>({id,name,configured}));
        update.cloudFavorites = mc.cloudFavorites ?? readFavorites();
      }
      const projection = recent.map((m,i) => {
        const text = m === last ? live : undefined;
        if (prev.recent?.[i] === m && prev.avatarSettings === o.avatarSettings && prev.model === o.selectedModel &&
            (!m.streaming || text === prev.live)) return prev.projection[i];
        return projectReply(m,o,text);
      });
      let keep = 0;
      while (keep < projection.length && prev.projection?.[keep] === projection[keep]) keep++;
      if (keep !== projection.length || prev.projection?.length !== keep) {
        const before = prev.projection?.[keep], after = projection[keep];
        // Avoid repeatedly transferring the growing response and avatar.
        if (after?.streaming && before?.streaming && keep === projection.length - 1 &&
            prev.recent[keep]?.id === last.id && prev.projection.length === projection.length &&
            before.avatar === after.avatar && before.name === after.name &&
            after.content.startsWith(before.content)) {
          update.append = after.content.slice(before.content.length);
        } else {
          update.keep = keep;
          update.messages = projection.slice(keep);
        }
      }
      previous.current = {recent,projection,signature,models,providers:mc.cloudProviders,model:o.selectedModel,avatarSettings:o.avatarSettings,live};
      if (update.controls || update.models || update.messages || update.append) api.state(update);
    }, current.current?.streaming ? 180 : 35);
  }, [api,key,compact]);
  useLayoutEffect(() => {
    if (!key) return;
    current.current = { ...owner, localStream:owner.streaming, streaming:owner.streaming || !!owner.activeRunId };
    if (compact && status.current.snapshot) emitStatus();
    schedule();
  });
  useLayoutEffect(() => {
    if (!key) return;
    if (compact) {
      status.current={};
      const stop=observeStatus(owner.id,emitStatus);
      return ()=>{stop(); status.current={};};
    }
    const stopStatus = observeStatus(owner.id, snapshot => {
      const workers = snapshot.active ? workerSummary(snapshot.workers) : '';
      const progress = snapshot.active ? {started:snapshot.started,plan:snapshot.plan,pulse:true} : null;
      if (workers === status.current.workers && progress?.started === status.current.progress?.started &&
          progress?.plan === status.current.progress?.plan) return;
      status.current.progress = progress;
      status.current.workers = workers;
      schedule();
    }, {reminders:false});
    const refresh = () => { previous.current.models = null; schedule(); };
    window.addEventListener('cloud-model-favorites-changed',refresh);
    const stop = owner.streamBuffer.subscribe(schedule);
    return () => { stopStatus(); status.current={}; window.removeEventListener('cloud-model-favorites-changed',refresh); stop(); clearTimeout(timer.current); timer.current = null; previous.current = {}; };
  }, [api,key,compact,owner.id,schedule,owner.streamBuffer,emitStatus]);
  useLayoutEffect(() => {
    if (!key) return;
    const syncMascot = () => {
      const root = document.documentElement;
      const styles = getComputedStyle(root);
      const palette = {};
      for (const name of ['bg-primary','bg-secondary','bg-tertiary','bg-input','sk-inset','material-line-soft','surface','surface-raised','surface-hover','user-bubble',
        'text-primary','text-secondary','text-muted','accent','on-accent','error','border','subtle-border',
        'control-border','shadow','flat-action-ink','flat-action-tint','flat-surface-border','ui-radius-control',
        'ui-radius-surface','window-shadow','link','inline-code-bg','inline-code-text','scrollbar-thumb','accent-hover','ui-radius-round']) {
        const value = styles.getPropertyValue('--'+name).trim();
        if (value) palette[name] = value;
      }
      api.state({key, mascot:getMascotSettings().settings, style:root.dataset.appearance,
        theme:root.dataset.theme, mode:root.dataset.themeMode, palette});
    };
    const unsubscribe = subscribeMascotSettings(syncMascot);
    const observer = new MutationObserver(syncMascot);
    observer.observe(document.documentElement, {attributes:true,attributeFilter:['data-appearance','data-theme','data-theme-mode','style','class']});
    initializeMascotSettings();
    syncMascot();
    let submitting = false;
    const off = api.subscribe('command', async command => {
      if (command.key !== key) return;
      const o = current.current;
      const {type,value,run,revision} = command;
      const fail = error => api.state({key,error});
      try {
        if (type==='insert' && typeof value==='string') {
          if (!o.composerRef.current || o.historyPending) return fail('Wait for the chat to load.');
          const text=draft.current.text;
          o.composerRef.current.setDraft(text ? text+'\n'+value : value);
          api.state({key,dropped:true});
          return;
        }
        if (type === 'draft') {
          if (revision !== draft.current.revision || typeof value !== 'string' || !o.composerRef.current)
            return api.state({key, conflict:true, draft:draft.current});
          o.composerRef.current.setDraft(value);
          if (value === draft.current.text) onDraft(value);
          return;
        }

        if (type === 'recovery') {
          const decision = o.modelRecovery;
          if (!decision || !o.localStream || o.companion?.compact || decision.action ||
              decision.decisionId !== value?.decisionId) return;
          const {choice,modelId} = value;
          if (choice === 'allModels') return decision.setAllModels(true);
          if (choice === 'stop' || (choice === 'retry' && decision.canRetry)) return decision.respond(choice);
          if (choice === 'switch' && typeof modelId === 'string' && validModel(o,modelId))
            return decision.select(modelId);
          return;
        }
        if (type === 'decision') {
          const request = o.toolApprovals.find(a => a.approvalId === value.id);
          if (!request || request.state === 'reviewing' || !['allow','deny'].includes(value.choice)
              || (request.casualTerminal && value.choice === 'allow')) return fail('Review this action in Continuum.');
          await window.chatAPI.respondToToolApproval(request.requestId, request.approvalId, value.choice);
          window.dispatchEvent(new Event('tool-approvals-changed'));
          return;
        }
        if (type === 'answer') {
          const question = Object.values(o.pendingQuestions).find(q => q.questionId === value.id);
          if (question) await o.answerQuestion(question, value.text);
          return;
        }
        if (type === 'withdraw') {
          const item = o.steeringForRun.find(i => i.id === value && i.state === 'queued');
          if (item) await o.withdrawSteering(item);
          return;
        }
        if (type === 'stop' && run === o.activeRunId && o.streaming) {
          if (o.localStream) o.handleStop();
          else if (run) await window.chatAPI.cancelSession(o.id);
          return;
        }
        if (type === 'send') {
          if (submitting || revision !== draft.current.revision || o.streaming !== command.streaming || run !== o.activeRunId ||
              o.loading || o.agentLoading || o.historyPending || o.steeringBusy || !o.composerRef.current)
            return fail('Chat changed. Review the draft before sending again.');
          const text = draft.current.text;
          if (o.streaming) {
            if (!run) return fail('Waiting for the run to start.');
            submitting = true;
            try { return await o.submitSteering(text); }
            finally { submitting = false; }
          }
          if (!o.chatAvailable || !o.selectedModel || o.busyRef.current) return fail('Check the model and try again.');
          return await o.sendMessage(null, false, text, o.id);
        }
        if (o.streaming || o.loading || o.busyRef.current) {
          if (command.drop) fail('Wait for the current work to finish.');
          return;
        }
        if (type === 'model') {
          if (validModel(o,value)) o.onSelectModel(value);
        }
        if (type === 'load' && o.modelControls?.models?.some(m => m.id === value) && !value.startsWith('cloud:'))
          await o.modelControls.onLoadModel(value, {throwOnError:true});
        if (type === 'unload' && value === o.selectedModel && o.modelControls?.engineRunning)
          await o.modelControls.onUnloadModel(value);
        if (type === 'files') {
          const files = value.map(f => new File([f.bytes],f.name,{type:f.type || 'application/octet-stream'}));
          const staged=await o.addAttachments(files);
          if (command.drop) {
            if (!staged) return fail('Attachment failed. Open chat for details.');
            api.state({key,dropped:true});
          }
        }
        if (type === 'remove' && Number.isInteger(value)) {
          const file = o.selectedFiles[value];
          if (file?.draft_token) await window.api.recoverAttachment({
            sessionId:file.session_id ?? o.id,attachment:file,action:'omit'});
          o.setSelectedFiles(files => files.filter(f => f !== file));
        }
      } catch (error) { fail(error.message); }
    });
    return () => { unsubscribe(); observer.disconnect(); off(); current.current = null; };
  }, [key,api,onDraft]);
  return key ? onDraft : undefined;
}
