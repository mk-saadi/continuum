import {describeStatus, elapsed, workerLine} from './mascotStatus.mjs';

// Pick a side for the expanded card, independent of the current number of rows.
export const HUD_HEIGHT = 320;
export function hudPlacement(x, y, width, height, viewport, cardWidth) {
  const center = x + width / 2;
  const left = Math.max(0, Math.min(viewport.width-cardWidth, Math.round(center-cardWidth/2)));
  const spaceBelow = viewport.height-y-height;
  const below = y < HUD_HEIGHT && spaceBelow > y;
  return {left, below, edge:below ? y+height : y, anchor:Math.max(24,Math.min(cardWidth-24,center-left))};
}

export function workerSummary(workers) {
  return [workerLine('Subagents',workers?.agents),workerLine('Crew',workers?.crew)]
    .filter(Boolean).join('\n');
}

export function isDelegationTool(tool) {
  return ['spawn_sub_agent','delegate_task','wait_for_agent','wait_for_agents','send_agent_message','manage_crew'].includes(tool);
}

export function hudCard(s, title) {
  const counts = workerSummary(s.workers);
  const waiting = s.approval || s.question || s.recovery || s.attention;
  const working = s.active || (s.busy && !s.outcome);
  if (!working && !waiting) {
    if (s.expression === 'listening') return {title, tag:'LISTENING'};
    if (s.outcome === 'completed' && s.settled) return {title, tag:'IDLE'};
  }
  const tag = waiting ? 'WAIT' : working ? (s.tool ? 'EXEC' : s.responding ? 'REPLY' : 'BUSY')
    : s.outcome === 'completed' ? 'DONE' : s.outcome === 'cancelled' ? 'STOP' : s.outcome ? 'ERROR' : 'IDLE';
  const delegating = counts && working && !waiting && isDelegationTool(s.tool);
  const label = tag === 'DONE' ? s.preview : delegating ? '' : describeStatus(s);
  return {title, tag, counts, label,
    completedAt:tag === 'DONE' ? s.completedAt : null, pulse:!!working,
    started:s.started, duration:s.duration, plan:s.plan};
}

function add(parent, name, text = '') {
  const el = document.createElement('div');
  el.className = 'hud-' + name;
  el.textContent = text;
  parent.append(el);
  return el;
}

// Both surfaces use text nodes for chat titles and status messages.
export function renderHud(host, card) {
  host.replaceChildren();
  const glass = add(host,'glass');
  const row = add(glass,'row');
  add(row,card.pulse ? 'led hud-pulse' : 'led');
  if (card.title) {
    add(row,'tag',card.tag);
    add(row,'title',card.title);
  } else add(row,'title',card.label || card.tag);
  const time = add(row,'time');
  if (card.title && card.label) {
    const label = add(glass,'status',card.label);
    if (card.completedAt) {
      label.classList.add('hud-preview');
      label.style.animationDelay = (3500 - Math.max(0, Date.now()-card.completedAt))+'ms';
    }
  }
  for (const line of (card.counts || '').split('\n').filter(Boolean)) {
    add(glass,'counts',line);
  }
  return renderProgress(glass,card,time);
}

export function renderProgress(host, card, time = add(host,'time')) {
  if (card.plan?.total > 0) {
    const {done,total} = card.plan;
    const footer = add(host,'row');
    const bars = add(footer,'bars');
    const n = Math.min(total,32);
    for (let i=0;i<n;i++) add(bars,i < Math.round(done*n/total) ? 'on' : 'off');
    add(footer,'steps',done+'/'+total);
  }
  const tick = () => { time.textContent = elapsed(card.duration ?? Date.now()-card.started); };
  if (card.started || card.duration != null) tick();
  const timer = card.started && card.duration == null && card.pulse ? setInterval(tick,1000) : null;
  return () => clearInterval(timer);
}
