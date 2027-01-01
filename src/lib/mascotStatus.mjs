export function recoveryLabel(recovery) {
  if (recovery?.state === 'waiting')
    return `Connection unavailable · retry ${recovery.attempt} of ${recovery.maxRetries} in about ${Math.ceil(recovery.delayMs / 1000)}s.`;
  if (recovery?.state === 'retrying') return 'Reconnecting…';
  if (recovery?.state === 'decision' || recovery?.state === 'exhausted') return 'Provider paused · check chat';
  return '';
}

// Only a bounded final answer excerpt may accompany the aggregate status.
export function mascotStatus(session = {}, expression = 'idle') {
  const tools = [...(session.tools?.values() ?? [])];
  const active = tools.filter(t => ['running','in_progress','pending','preparing'].includes(t.status));
  const name = t => t.toolName || t.functionName || '';
  const tool = active.at(-1);
  const children = new Map();
  let crew = false;
  for (const t of tools) {
    if (name(t) === 'manage_crew' || t.args?.crew_task_id) { crew = true; continue; }
    if (!['spawn_sub_agent','delegate_task','extract_web_page_data'].includes(name(t))) continue;
    const id = t.childSessionId || t.result?.child_session_id || t.result?.childSessionId;
    if (id) children.set(id,t.result?.status || t.status);
  }
  return {expression, attention:session.attention, recovery:session.recovery, preview:session.settled ? '' : session.preview,
    completedAt:session.completedAt, settled:session.settled, request:session.requestId, run:session.runId, active:!!session.active,
    started:session.startedAt, duration:session.durationMs, outcome:session.outcome,
    tool:tool && name(tool), responding:session.responding, crew, children:[...children]};
}

export function countWorkers(statuses) {
  const counts = {dispatched:0,working:0,finished:0,blocked:0,waiting:0};
  for (const status of statuses) {
    counts.dispatched++;
    if (['working','running','active','preparing','in_progress'].includes(status)) counts.working++;
    else if (['completed','complete','finished','success','settled','done'].includes(status)) counts.finished++;
    else if (['failed','partial','error','interrupted','cancelled','blocked','timed_out','rolled_back'].includes(status)) counts.blocked++;
    else counts.waiting++;
  }
  return counts;
}

export function elapsed(ms) {
  const seconds = Math.max(0,Math.floor(ms/1000));
  return [seconds>=3600 && Math.floor(seconds/3600)+'h',seconds>=60 && Math.floor(seconds/60)%60+'m',seconds%60+'s'].filter(Boolean).join(' ');
}

export function describeStatus(s) {
  if (s.approval) return 'I need your permission.';
  if (s.question) return 'I have a question.';
  if (s.recovery) return s.recovery;
  if (s.attention) return 'Waiting for input…';
  if (s.active || (s.busy && !s.outcome)) {
    if (s.tool === 'run_tests') return 'Running tests…';
    if (/search_web|web_search/.test(s.tool)) return 'Searching the web…';
    if (s.expression==='terminal') return 'Running a command…';
    if (s.tool) return s.category || 'Working…';
    if (s.expression==='thinking-scan') return 'Thinking…';
    if (s.responding) return 'Responding…';
    return 'Processing prompt…';
  }
  if (s.outcome==='completed') return 'Finished in '+elapsed(s.duration || 0)+'.';
  if (s.outcome==='cancelled') return 'Generation stopped.';
  if (s.outcome) return 'Something went wrong.';
  return '';
}

export function workerLine(label,counts) {
  if (!counts?.dispatched) return '';
  return [label+' '+counts.dispatched, counts.working+' working',counts.finished+' done',
    counts.waiting && counts.waiting+' waiting', counts.blocked && counts.blocked+' blocked'].filter(Boolean).join(' · ');
}
