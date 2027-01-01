import { recoveryLabel } from './mascotStatus.mjs';
import { hasPromptOutput, activeReplyVariant, assistantAvatarUrl, assistantLabel } from './messageIdentity.mjs';
import { visibleReplyContent } from './runStopDisplay.mjs';
import { progressTextOffset } from './executionEvents.mjs';

export function recentConversation(messages) {
  const recent = [];
  for (let i = messages.length - 1; i >= 0 && recent.length < 6; i--) {
    const m = messages[i];
    if (m.role === 'assistant' || m.role === 'user') recent.unshift(m);
  }
  return recent;
}

export function projectReply(m, o, live) {
  const assistant = m.role === 'assistant';
  const reply = assistant ? activeReplyVariant(m) : m;
  const settings = o.avatarSettings;
  const avatar = settings?.showAvatars && assistant
    ? assistantAvatarUrl(m) || settings.modelAvatars?.[m.modelId || o.selectedModel] || settings.globalAvatarUrl || ''
    : null;
  const raw = assistant ? visibleReplyContent(reply) : m.content;
  const content = live ?? (typeof raw === 'string' ? raw : '');
  return {role:m.role, time:reply.stats?.finishedAtMs ?? reply.created_at ?? m.created_at ?? m.timestamp,
    name:assistant ? assistantLabel(m,o.activeModelName) : null, avatar,
    streaming:!!m.streaming, content:assistant ? content.slice(progressTextOffset(reply.executionSteps)) : content,
    attachments:m.attachments?.map(a => a.name) };
}

export function companionActivity(o, last, live) {
  if (o.toolApprovals.length) return 'Waiting for approval';
  if (Object.keys(o.pendingQuestions).length) return 'Waiting for an answer';
  const recovery = o.streaming && recoveryLabel(o.providerRecovery);
  if (recovery) return recovery;
  if (o.pausedLoop || o.toolLimit) return 'Continue in Continuum';
  if (['compacting','started','generating','validating','checking-fit','committing'].includes(o.compactionActivity.at(-1)?.status))
    return 'Compacting conversation';
  if (!o.streaming) return o.loading || o.agentLoading ? 'Preparing' : '';
  if (!last || last.role !== 'assistant' || !hasPromptOutput(last, !!live)) return 'Processing prompt…';
  const step = last.executionSteps?.at(-1);
  if (step?.type === 'tool_call' && ['running','in_progress','pending','preparing'].includes(step.status)) return 'Working';
  if ((step?.type === 'thought' && step.status !== 'complete') || !(live || last.content)) return 'Thinking…';
  return 'Responding';
}
