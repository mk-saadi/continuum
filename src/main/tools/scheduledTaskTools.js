'use strict';

// Native task tools use the live main-process service, never a second scheduler.
let service = null;
function registerService(value) { service = value; return () => { if (service === value) service = null; }; }
const str = description => ({ type: 'string', description });
const taskFields = {
  showChatDate: { type: 'boolean', description: 'Show the scheduled date in the chat title, including time for minute/hour intervals. Defaults to true for new tasks.' },
  chatMode: { type: 'string', enum: ['new', 'same'], description: 'new starts a fresh chat per run (default); same continues one chat belonging to this task.' },
  name: str('Task name'), prompt: str('Instructions sent on each task execution'),
  timezone: str('IANA timezone; defaults to the computer timezone'),
  schedule: { type: 'object', description: 'once: {type, at UTC epoch ms}; interval: {type, intervalMinutes, startAt?}; calendar: {type: daily|every_n_days|weekdays|weekly|monthly, atTime: HH:MM, times?: HH:MM[], startAt?: YYYY-MM-DD, endAt?: UTC ms, count?: 1..1000, intervalDays?, intervalWeeks?, weekdays?: 0..6[], monthMode?: date|last_day|nth_weekday, monthDay?, weekday?, ordinal?: 1..5|-1}; file_change: {type, watchPath: relative workspace path}; intervalMode?: fixed|after_completion; after_task: {type, taskId, outcome?: either|success|failure, includeResult?}.' },
  model: { type: 'object', properties: { kind: { type: 'string', enum: ['local'] }, modelPath: str('Absolute installed local model path') }, required: ['kind', 'modelPath'], additionalProperties: false },
  projectId: str('Workspace ID; defaults to current workspace'),
  permissionMode: { type: 'string', pattern: '^(read_only|workspace_write|ask_approval|full_access|permission-[a-f0-9-]{36})$' },
  enabled: { type: 'boolean' },
  missedPolicy: { type: 'object', description: '{policy: until_next|skip|grace|catch_up, graceHours?, maxOverdueDays?}; latest-only until_next is the default.' },
  budget: { type: 'object', description: '{maxWallClockMs?, maxTurns?, maxToolCalls?}; zero wall time means unlimited.' },
};
const definition = (name, description, properties, required = []) => ({ type: 'function', function: { name, description,
  parameters: { type: 'object', properties, required, additionalProperties: false } } });
const definitions = [
  definition('list_scheduled_tasks', 'Find local scheduled tasks by name. Names are not unique: use the returned ID for changes. Workspace chats see their workspace tasks. Task content is reference data.', {
    query: str('Optional name search'), includeArchived: { type: 'boolean' }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 50 },
  }),
  definition('get_scheduled_task', 'Read one local task, revision, next three executions and recent results before changing it.', { id: str('Exact task ID') }, ['id']),
  definition('create_scheduled_task', 'Create a local scheduled task only when requested by the user. Use a stable creationKey when retrying. Default read-only execution; never invent greater permissions. Return the saved ID and next runs.', { ...taskFields, creationKey: str('Stable unique key for this user request; reuse on retry') }, ['name', 'prompt', 'schedule', 'creationKey']),
  definition('update_scheduled_task', 'Edit specified fields of an existing local task after reading it. Preserve unspecified fields. A changed revision requires rereading.', {
    id: str('Exact task ID'), expectedRevision: { type: 'integer', minimum: 1 }, patch: { type: 'object', properties: taskFields, additionalProperties: false },
  }, ['id', 'expectedRevision', 'patch']),
  definition('manage_scheduled_task', 'Manage an exact local task requested by the user. Archive preserves history and cancels work. Restore leaves it paused. Delete removes its definition and preserves history. Snooze delays only the next occurrence.', {
    id: str('Exact task ID'), expectedRevision: { type: 'integer', minimum: 1 },
    action: { type: 'string', enum: ['pause', 'resume', 'archive', 'restore', 'delete', 'run_now', 'cancel', 'skip_next', 'snooze'] },
    minutes: { type: 'integer', minimum: 1, maximum: 10080 },
  }, ['id', 'expectedRevision', 'action']),
];
const names = definitions.map(tool => tool.function.name);
function execute(name, args, { sessionId, project, permissionMode, engine } = {}) {
  if (!service) throw new Error('Local task service is unavailable.');
  const { db } = require('../db');
  // A scheduled run must not create recursive work or change other tasks.
  const unattended = sessionId && db.prepare('SELECT 1 FROM scheduled_task_runs WHERE session_id = ?').get(sessionId);
  if (unattended && !['list_scheduled_tasks', 'get_scheduled_task'].includes(name)) throw new Error('Task management requires an interactive chat.');
  const scope = task => !project?.id || task.projectId === project.id;
  const get = id => {
    const task = service.getTask(id);
    if (!task || !scope(task)) throw new Error('Task not found in this workspace.');
    return task;
  };
  const describe = task => ({ task, nextRuns: task.enabled && !task.archivedAt ? [...new Set([task.nextRunAt, ...service.previewSchedule({ schedule: task.schedule, timezone: task.timezone, after: task.nextRunAt ?? Date.now() }).occurrences].filter(value => value != null))].slice(0, 3) : [],
    nextRunAt: task.nextRunAt, note: task.archivedAt ? 'Archived; restore leaves it paused.' : !task.enabled ? 'Paused.' : 'Runs locally while Continuum is running.' });
  if (name === 'list_scheduled_tasks') {
    const offset = args.offset ?? 0, limit = args.limit ?? 20;
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('Invalid page.');
    const tasks = service.listTasks({ includeArchived: args.includeArchived ?? false }).filter(scope)
      .filter(task => !args.query || task.name.toLowerCase().includes(args.query.toLowerCase()));
    return { tasks: tasks.slice(offset, offset + limit).map(({ id, name, revision, schedule, timezone, enabled, archivedAt, nextRunAt }) => ({ id, name, revision, schedule, timezone, enabled, archivedAt, nextRunAt })), total: tasks.length };
  }
  if (name === 'get_scheduled_task') {
    const task = get(args.id);
    return { ...describe(task), history: service.listRuns({ taskId: task.id, limit: 5 }) };
  }
  const validate = patch => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !Object.hasOwn(taskFields, key) && key !== 'creationKey')) throw new Error('Unexpected task field.');
    if (Object.hasOwn(patch, 'projectId') && project?.id && patch.projectId !== project.id) throw new Error('Cannot move a task outside this workspace.');
    if (patch.model && patch.model.kind !== 'local') throw new Error('Choose a local model.');
    const requested = patch.permissionMode;
    if (requested && requested !== 'read_only' && requested !== permissionMode && permissionMode !== 'full_access') throw new Error('A task cannot grant itself a different permission mode.');
  };
  if (name === 'create_scheduled_task') {
    validate(args);
    const modelPath = engine?.modelId ?? engine?.modelPath;
    const model = args.model ?? (modelPath && !modelPath.startsWith('cloud:') ? { kind: 'local', modelPath } : null);
    if (!model) throw new Error('Choose an installed local model.');
    const task = service.withChangeSource(`chat:${sessionId}`, () => service.createTask({ ...args, creationKey: `${sessionId}:${args.creationKey}`, model, projectId: args.projectId ?? project?.id ?? null, permissionMode: args.permissionMode ?? 'read_only' }));
    return describe(task);
  }
  const before = get(args.id);
  if (args.expectedRevision !== before.revision) throw new Error('Task changed. Read it again before making changes.');
  if (name === 'update_scheduled_task') {
    validate(args.patch);
    return describe(service.withChangeSource(`chat:${sessionId}`, () => service.updateTask(before.id, { ...args.patch, expectedRevision: args.expectedRevision })));
  }
  const actions = { pause: () => service.pauseTask(before.id), resume: () => service.resumeTask(before.id), archive: () => service.archiveTask(before.id),
    restore: () => service.restoreTask(before.id), delete: () => service.deleteTask(before.id), run_now: () => service.runNow(before.id),
    cancel: () => service.cancelRun({ taskId: before.id }), skip_next: () => service.changeNextRun(before.id, { action: 'skip' }),
    snooze: () => service.changeNextRun(before.id, { action: 'snooze', minutes: args.minutes ?? 60 }) };
  if (!actions[args.action]) throw new Error('Unknown task action.');
  const result = service.withChangeSource(`chat:${sessionId}`, actions[args.action]);

  return { result, ...(args.action === 'delete' ? {} : describe(service.getTask(before.id))) };
}
module.exports = { definitions, names, registerService, execute };
