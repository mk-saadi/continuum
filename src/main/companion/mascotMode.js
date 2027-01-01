import {countWorkers,workerLine} from '../../lib/mascotStatus.mjs';
import {hudCard} from '../../lib/mascotHud.mjs';

export function mascotMode(canvas,action,refresh,config,appearance) {
  let status, agents, crew, hover, pinned=false, hoverTimer, bubble, bubbleTimer, dragging=false, processing=false;
  function detail() {
    return config().privacy ? '' : [workerLine('Subagents',agents),workerLine('Crew',crew)].filter(Boolean).join('\n');
  }
  function paint() {
    if (!config().compact) return;
    const title=config().privacy?'Private chat':status?.title || 'New chat';
    const card=bubble || ((hover || pinned) && hudCard({...status,plan:config().privacy?null:status?.plan},title,detail()));
    action('card',card ? {...card,...appearance()} : null);
  }
  function privacyChanged() {
    clearTimeout(bubbleTimer);
    bubble=null;
    paint();
  }
  function toggle() {
    clearTimeout(hoverTimer);
    hover=false;
    bubble=null;
    pinned=!pinned;
    paint();
  }
  function speak(label,counts='',duration=3800) {
    clearTimeout(bubbleTimer);
    bubble={label,counts};
    if (duration) bubbleTimer=setTimeout(()=>{bubble=null;paint();},duration);
    paint();
  }
  function leave() {
    clearTimeout(hoverTimer);
    if (hover) {hover=false;paint();}
  }
  function reset() {
    clearTimeout(hoverTimer);clearTimeout(bubbleTimer);
    status=agents=crew=bubble=null;
    dragging=processing=pinned=hover=false;
  }
  canvas.addEventListener('pointerenter',()=>{
    if (!config().compact) return;
    clearTimeout(hoverTimer);
    hoverTimer=setTimeout(()=>{hover=true;paint();},500);
  });
  canvas.addEventListener('pointerleave',leave);
  canvas.addEventListener('contextmenu',e=>{
    if (!config().compact) return;
    e.preventDefault();leave();action('menu');
  });
  function receive(next) {
    const prev=status;
    if (prev?.request!==next.request) agents=crew=null;
    status=next;
    refresh();
    if (next.reminder && !config().privacy && (hover || pinned)) speak(next.reminder,'',6500);
    else paint();
  }
  function workers(value) {
    agents=countWorkers(value.agents);
    crew=countWorkers(value.members);
    refresh();
    paint();
  }
  function expression() {
    if (processing) return 'file-process';
    if (dragging) return 'files';
    if (status?.approval || status?.question) return 'confused';
    if (status?.active) {
      if (crew?.working || status.tool==='manage_crew') return 'crew';
      if (agents?.working || ['spawn_sub_agent','delegate_task','wait_for_agent','wait_for_agents'].includes(status.tool)) return 'subagents';
    }
    return status?.expression || 'idle';
  }
  return {toggle,paint,privacyChanged,reset,receive,workers,expression,speak,
    drag(value){if (dragging!==value) {dragging=value;refresh();paint();}},
    process(value){processing=value;refresh();paint();},
    get busy(){return processing || status?.busy || status?.active;}};
}
