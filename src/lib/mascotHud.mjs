import {describeStatus, elapsed} from './mascotStatus.mjs';

export function hudCard(s, title, counts = '') {
  const working = s.active || (s.busy && !s.outcome);
  const tag = s.approval || s.question ? 'WAIT' : working ? (s.tool ? 'EXEC' : s.responding ? 'REPLY' : 'BUSY')
    : s.outcome === 'completed' ? 'DONE' : s.outcome === 'cancelled' ? 'STOP' : s.outcome ? 'ERROR' : 'IDLE';
  return {title, tag, counts, label:tag === 'DONE' ? 'Finished' : describeStatus(s), pulse:!!working,
    started:s.started, duration:s.duration, plan:s.plan};
}

// Both surfaces use text nodes for chat titles and status messages.
export function renderHud(host, card) {
  host.replaceChildren();
  function add(parent, name, text = '') {
    const el = document.createElement('div');
    el.className = 'hud-' + name;
    el.textContent = text;
    parent.append(el);
    return el;
  }
  const glass = add(host,'glass');
  const row = add(glass,'row');
  add(row,card.pulse ? 'led hud-pulse' : 'led');
  if (card.title) {
    add(row,'tag',card.tag);
    add(row,'title',card.title);
  } else add(row,'title',card.label);
  const time = add(row,'time');
  if (card.title) add(glass,'status',card.label);
  for (const line of (card.counts || '').split('\n').filter(Boolean)) {
    const [group, total, ...details] = line.split(' · ');
    const counts = add(glass,'counts');
    add(counts,'workers',group+' · '+total);
    add(counts,'details',details.join(' · '));
  }
  if (card.plan?.total > 0) {
    const {done,total} = card.plan;
    const footer = add(glass,'row');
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
