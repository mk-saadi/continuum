import {createMascotGreeting} from '../../lib/mascotGreeting.mjs';
import {hudCard} from '../../lib/mascotHud.mjs';

export function mascotMode(canvas,action,refresh,config,appearance) {
  let status, hover, pinned=false, hoverTimer, bubble, bubbleTimer, dragging=false, processing=false;
  const greeting = createMascotGreeting(refresh);
  const busy = () => processing || dragging || status?.busy || status?.active || status?.approval || status?.question;
  function paint() {
    if (!config().compact) return;
    const title=config().privacy?'Private chat':status?.title || 'New chat';
    const card=bubble || ((hover || pinned) && hudCard(config().privacy ? {...status,preview:'',plan:null,workers:null} : status || {},title));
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
    greeting.leave();
    clearTimeout(hoverTimer);
    if (hover) {hover=false;paint();}
  }
  function reset() {
    greeting.clear();
    clearTimeout(hoverTimer);clearTimeout(bubbleTimer);
    status=bubble=null;
    dragging=processing=pinned=hover=false;
  }
  canvas.addEventListener('pointerenter',event=>{
    if (!config().compact) return;
    greeting.enter(event,status?.expression || 'idle',busy());
    clearTimeout(hoverTimer);
    hoverTimer=setTimeout(()=>{hover=true;paint();},500);
  });
  canvas.addEventListener('pointerleave',leave);
  canvas.addEventListener('pointercancel',()=>{greeting.clear();leave();});
  document.addEventListener('visibilitychange',()=>{if (document.hidden) {greeting.clear();leave();}});
  canvas.addEventListener('contextmenu',e=>{
    if (!config().compact) return;
    e.preventDefault();leave();action('menu');
  });
  function receive(next) {
    const prev=status;
    status=next;
    if (busy() || prev?.request!==next.request || prev?.expression!==next.expression) greeting.clear();
    refresh();
    if (next.reminder && !config().privacy && (hover || pinned)) speak(next.reminder,'',6500);
    else paint();
  }
  function expression() {
    if (processing) return 'file-process';
    if (dragging) return 'files';
    if (status?.recovery || status?.approval || status?.question) return 'confused';
    if (status?.active) {
      if (status.workers?.crew?.working || status.tool==='manage_crew') return 'crew';
      if (status.workers?.agents?.working || ['spawn_sub_agent','delegate_task','wait_for_agent','wait_for_agents'].includes(status.tool)) return 'subagents';
    }
    return greeting.reaction || status?.expression || 'idle';
  }
  return {toggle,paint,privacyChanged,reset,receive,expression,speak,
    drag(value){if (dragging!==value) {dragging=value;greeting.clear();refresh();paint();}},
    process(value){processing=value;greeting.clear();refresh();paint();},
    get busy(){return processing || status?.busy || status?.active;}};
}
