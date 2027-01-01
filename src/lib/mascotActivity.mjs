import { recoveryLabel } from './mascotStatus.mjs';

const listeners = new Set(), sessions = new Map();
let foreground = null, snapshot = { state: 'idle', id: 'idle', busy: false };
export const subscribeMascotActivity = fn => { listeners.add(fn); return () => listeners.delete(fn); };
export const getMascotActivity = () => snapshot;
export const LONG_WORK_MS = 30 * 60 * 1000;
export function chooseActivity(s) {
    if (s.attention)
        return { state: 'confused', id: 'attention', busy: true };
    if (s.active && s.recovery) return {state:'confused', busy:true};
    if (s.active) {
        const active = [...s.tools.values()].filter(t => ['pending', 'running', 'preparing'].includes(t.status));
        const names = active.map(t => t.toolName || t.functionName || '');
        if (active.some(t => t.serverName === 'terminal') || names.some(n => /^(run_command|run_script|execute_command|execute_code|shell|bash|terminal|run_shell_command|exec_command|start_background_command|build_project|run_tests|get_command_status|stop_background_command)$/.test(n)))
            return { state: 'terminal', busy: true };
        if (names.includes('manage_crew') || active.some(t=>t.args?.crew_task_id))
            return {state:'crew', busy:true};
        if (names.some(n => /^(spawn_sub_agent|delegate_task|wait_for_agent|wait_for_agents|send_agent_message)$/.test(n)))
            return { state: 'subagents', busy: true };
        if (active.length)
            return { state: 'working', busy: true };
        if (s.indexing) return { state: 'working', busy: true };
        if (s.recoverable)
            return { state: 'error-nan', busy: true };
        return { state: s.phase || 'thinking', busy: true };
    }
    if (s.preparing) return {state:'thinking',busy:true};
    if (s.composing) return {state:'listening',busy:false};
    return { state: s.outcome === 'completed' && !s.settled
        ? (s.durationMs > LONG_WORK_MS ? 'excited' : 'happy')
        : s.outcome === 'interrupted' ? 'error-xx'
            : s.model?.type === 'local' && s.model.selected && !s.model.loaded ? 'sleepy' : 'idle', busy: false };
}
export const activityPriority = Object.freeze({ confused: 100, 'error-xx': 100, terminal: 80, analytical: 70, crew:70, subagents:70, 'thinking-scan': 60, working: 50, 'error-nan': 45, thinking: 30, happy: 20, excited: 20, listening: 10, idle: 0, sleepy: 0 });
let handoffTimer = null, pendingKey = null;
// Observe only the attached session. Text deltas after the first do not change the status.
const sessionObservers = new Set();
export function watchMascotExpression(id, notify) {
    let previous;
    function check() {
        const session = sessions.get(id);
        const state = id === foreground ? snapshot.state : session ? chooseActivity(session).state : 'idle';
        const signature = [state,session?.requestId,session?.runId,session?.revision,session?.settled,session?.outcome,session?.responding].join('|');
        if (previous === signature) return;
        previous = signature;
        notify(state,session);
    }
    sessionObservers.add(check);
    check();
    return () => sessionObservers.delete(check);
}
function publish(immediate = false) {
    publishForeground(immediate);
    sessionObservers.forEach(check => check());
}
function publishForeground(immediate) {
    const s = sessions.get(foreground);
    const value = s ? { ...chooseActivity(s), id: s.requestId || 'idle', reply: s.previewText || '' } : { state: 'idle', id: 'idle', busy: false };
    const key = JSON.stringify(value);
    // Bridge short gaps between tool completion and the next structured event.
    // Attention resolution, request endings and new work always reconcile immediately.
    const defer = !immediate && value.busy && snapshot.busy && value.id === snapshot.id && snapshot.state !== 'confused' && activityPriority[value.state] < activityPriority[snapshot.state];
    if (defer) {
        if (pendingKey !== key) {
            clearTimeout(handoffTimer);
            pendingKey = key;
            handoffTimer = setTimeout(() => { pendingKey = null; publish(true); }, 140);
            handoffTimer.unref?.();
        }
        return;
    }
    clearTimeout(handoffTimer);
    pendingKey = null;
    if (key !== JSON.stringify(snapshot)) {
        snapshot = value;
        listeners.forEach(fn => fn());
    }
}
export function selectMascotSession(id) { foreground = id; publish(true); }
export function mascotModel(sessionId, {type, selected, loaded}) {
    const s = sessions.get(sessionId) || {tools:new Map()};
    const model = {type: type === 'cloud' ? 'cloud' : 'local', selected: !!selected, loaded: !!loaded};
    if (s.model?.type === model.type && s.model?.selected === model.selected && s.model?.loaded === model.loaded) return;
    s.model = model;
    sessions.set(sessionId, s);
    publish(true);
}
export function mascotComposing(sessionId, composing) {
    const s = sessions.get(sessionId) || {tools:new Map()};
    if (!!s.composing === !!composing) return;
    s.composing = !!composing;
    sessions.set(sessionId, s);
    publish(true);
}
export function mascotBusy(sessionId, busy) { const s=sessions.get(sessionId)||{tools:new Map()}; s.preparing=busy;sessions.set(sessionId,s);publish(); }
export function mascotAttention(sessionId, attention) { const s = sessions.get(sessionId) || { tools: new Map() }; s.attention = attention; sessions.set(sessionId, s); publish(); }
export function mascotEvent(sessionId, requestId, event) {
    let s = sessions.get(sessionId);
    if (event.type === 'begin') {
        if (s?.settleTimer)
            clearTimeout(s.settleTimer);
        s = { preparing: s?.preparing || false, requestId, active: true, tools: new Map(), phase: 'thinking', attention: false, composing: false, model: s?.model, startedAt: Date.now() };
        sessions.set(sessionId, s);
    }
    if (!s || s.requestId !== requestId)
        return;
    if (event.type === 'recovery' && s.active && (!event.sessionId || event.sessionId === sessionId)) {
        s.recovery = recoveryLabel(event.recovery);
        s.revision = (s.revision || 0) + 1;
    }
    if (event.type === 'run-started') s.runId = event.runId;
    if (['tool','tool_start','step-update'].includes(event.type)) s.revision=(s.revision||0)+1;
    if (event.type === 'text') s.responding = true;
    if (['thinking','tool_start'].includes(event.type)) s.responding = false;
    if (event.type === 'tool' || event.type === 'tool_start') {
        s.tools.set(event.id, {...s.tools.get(event.id), ...event, ...(event.type === 'tool_start' ? {status:'preparing'} : {})});
        s.recoverable = event.status === 'error';
    }
    if (event.type === 'step-update') {
        for (const t of event.executionSteps || [])
            if (t.type === 'tool_call')
                s.tools.set(t.id, {...s.tools.get(t.id), ...t});
    }
    if (event.type === 'text') {
        s.phase = 'thinking';
        s.previewText = ((s.previewText || '') + String(event.delta || '')).slice(0,12000);
        s.recoverable = false;
    }
    if (event.type === 'thinking')
        s.phase = 'thinking-scan';
    if (event.type === 'indexing') s.indexing = event.progress !== null;
    if (typeof event.reply === 'string') s.previewText = event.reply.slice(0,12000);
    if (['end', 'task-outcome'].includes(event.type) && !event.parentRunId && !event.subagentId && !s.outcome) {
        s.recovery = '';
        s.active = false;
        s.preparing = false;
        s.indexing = false;
        s.outcome = event.outcome;
        // Freeze at completion; duplicate final events must not extend a task.
        s.durationMs = Math.max(0, Date.now() - (s.startedAt ?? Date.now()));
        s.tools.clear();
    }
    if (event.type === 'end' && event.outcome === 'completed' && !event.parentRunId && !event.subagentId && typeof event.reply === 'string') {
        const text = event.reply.slice(event.replyOffset || 0, (event.replyOffset || 0) + 256).trim();
        s.preview = text.split(/\s+/).slice(0,12).join(' ').slice(0,100);
        s.revision = (s.revision || 0) + 1;
    }
    if (s.outcome === 'completed' && !s.settleTimer) {
        s.completedAt = Date.now();
        s.settleTimer = setTimeout(() => { s.settled = true; publish(); }, 8000);
        s.settleTimer.unref?.();
    }
    publish();
}
export function shouldSleep(activity, elapsed, minutes) { return minutes > 0 && !activity.busy && activity.state === 'idle' && elapsed >= minutes * 60000; }

export function mascotRequestFailure(sessionId, id, message) {
    const previous=sessions.get(sessionId);
    if(previous?.settleTimer)clearTimeout(previous.settleTimer);
    sessions.set(sessionId,{requestId:id,model:previous?.model,active:false,preparing:false,outcome:'interrupted',tools:new Map(),previewText:String(message||'The request could not finish.').slice(0,12000)});
    publish();
}
