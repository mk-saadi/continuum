import {countWorkers,describeStatus,workerLine} from '../../lib/mascotStatus.mjs';

export function mascotMode(canvas,action,refresh,config) {
  let status, agents, crew, hover, hoverTimer, bubble, bubbleTimer, dragging=false, processing=false;
  function detail() {
    return config().privacy ? '' : [workerLine('Subagents',agents),workerLine('Crew',crew)].filter(Boolean).join('\n');
  }
  function paint() {
    if (!config().compact) return;
    const label=describeStatus(status || {});
    const counts=detail();
    const card=hover ? {title:config().privacy?'Private chat':status?.title || 'New chat',label,counts,
      started:status?.started,duration:status?.duration,plan:config().privacy?null:status?.plan} : bubble;
    action('card',card || null);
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
    dragging=processing=hover=false;
  }
  canvas.addEventListener('pointerenter',()=>{
    if (!config().compact) return;
    hoverTimer=setTimeout(()=>{hover=true;paint();},500);
  });
  canvas.addEventListener('pointerleave',leave);
  canvas.addEventListener('pointerdown',()=>{
    leave();bubble=null;paint();
  });
  canvas.addEventListener('contextmenu',e=>{
    if (!config().compact) return;
    e.preventDefault();leave();action('menu');
  });
  function receive(next) {
    const prev=status;
    if (prev?.request!==next.request) agents=crew=null;
    status=next;
    const label=describeStatus(next);
    if (next.question || next.approval) speak(label,'',0);
    else if (next.reminder && !config().privacy) speak(next.reminder,'',6500);
    else if (prev && next.outcome && (next.request!==prev.request || next.outcome!==prev.outcome))
      speak(label,detail(),6500);
    else if ((next.busy || next.active) && (!prev || label!==describeStatus(prev))) speak(label);
    else {
      if (prev?.question || prev?.approval || prev?.request!==next.request) bubble=null;
      paint();
    }
    refresh();
  }
  function workers(value) {
    agents=countWorkers(value.agents);
    crew=countWorkers(value.members);
    if (detail() && !status?.approval && !status?.question) speak(crew.dispatched?'Crew activity':'Subagent activity',detail(),5000);
    else paint();
    refresh();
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
  return {reset,receive,workers,expression,speak,
    drag(value){if (dragging!==value) {dragging=value;refresh();}},
    process(value){processing=value;refresh();},
    get busy(){return processing || status?.busy || status?.active;}};
}
