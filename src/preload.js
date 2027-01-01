'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

// The main-issued capability stays in the isolated preload. Web content cannot
// mint disk grants by supplying a string path or a JS-created File with .path.
let attachmentBridge;
async function stageAttachments(files, target = {}) {
  attachmentBridge ??= ipcRenderer.invoke('attachment:bridge');
  const sources = [];
  for (const file of Array.from(files)) {
    let nativePath = '';
    try { nativePath = webUtils.getPathForFile(file); } catch { /* Byte envelopes have no native backing. */ }
    if (nativePath) { sources.push({ nativePath }); continue; }
    if (typeof file?.dataUrl === 'string') { sources.push({name:file.name,dataUrl:file.dataUrl}); continue; }
    if (!(file instanceof File)) throw new Error('Choose or paste a real file. Paths are not attachment authorization.');
    const dataUrl = await new Promise((resolve,reject)=>{
      const reader = new FileReader(); reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(new Error('Could not read pasted image. Paste it again.')); reader.readAsDataURL(file);
    });
    const ext = {'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/gif':'.gif'}[file.type];
    sources.push({name:file.name?.includes('.')?file.name:ext?'pasted-image'+ext:file.name,dataUrl});
  }
  return ipcRenderer.invoke('attachment:stage', {sessionId:target.sessionId,modelId:target.modelId,
    activeChatProvider:target.activeChatProvider,
    bridgeToken:await attachmentBridge,files:sources});
}

// One native listener across every mounted tab; session-scoped fan-out.
const compactionSubscribers = new Map();
const dispatchCompactionActivity = (_event, record) => {
  for (const callback of [...(compactionSubscribers.get(record?.session_id) ?? [])]) {
    try { callback(record); } catch { /* A closed/broken pane cannot starve siblings. */ }
  }
};
function subscribeCompactionActivity(sessionId, callback) {
  if (!compactionSubscribers.size) ipcRenderer.on('workspace:compaction-activity', dispatchCompactionActivity);
  const callbacks = compactionSubscribers.get(sessionId) ?? new Set();
  // Wrap so independent subscriptions using the same function clean up separately.
  const listener = record => callback(record);
  callbacks.add(listener); compactionSubscribers.set(sessionId, callbacks);
  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    callbacks.delete(listener);
    if (!callbacks.size) compactionSubscribers.delete(sessionId);
    if (!compactionSubscribers.size) ipcRenderer.removeListener('workspace:compaction-activity', dispatchCompactionActivity);
  };
}

// Scheduled-task state events are opt-in. Main validates the subscribing
// sender and sends only compact task/run snapshots; a broken consumer cannot
// starve another listener.
function subscribeScheduledTaskEvents(callback) {
  if (typeof callback !== 'function') throw new TypeError('A callback is required.');
  const listener = (_event, value) => {
    try { callback(value); } catch { /* a closed pane must not starve siblings */ }
  };
  ipcRenderer.on('scheduled-task:event', listener);
  // The handler is idempotent. Failure only means this build predates the
  // scheduler; event listeners above remain harmless.
  ipcRenderer.invoke('scheduled-task:subscribe').catch(() => {});
  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    ipcRenderer.removeListener('scheduled-task:event', listener);
  };
}

contextBridge.exposeInMainWorld('electronAPI', {
  getEngineStatus: () => ipcRenderer.invoke('engine:get-status'),
});

contextBridge.exposeInMainWorld('api', {
  getModelApiConfig: modelPath => ipcRenderer.invoke('engine:api-config', { modelPath }),
  saveModelApiConfig: (modelPath, port) => ipcRenderer.invoke('engine:save-api-config', { modelPath, port }),
  getEngineDevices: () => ipcRenderer.invoke('engine:devices'),
  getEngineTelemetry: () => ipcRenderer.invoke('engine:telemetry'),
  getCapabilityOverrides: () => ipcRenderer.invoke('models:capability-overrides'),
  saveCapabilityOverrides: (target, overrides) => ipcRenderer.invoke('models:save-capability-overrides', { target, overrides }),
  getModelCapabilities: modelId => ipcRenderer.invoke('engine:capabilities', { modelId }),
  googleStatus: () => ipcRenderer.invoke('google:status'),
  googleConfigure: data => ipcRenderer.invoke('google:configure', data),
  googleLogin: () => ipcRenderer.invoke('google:login'),
  googleCancel: () => ipcRenderer.invoke('google:cancel'),
  googleDisconnect: () => ipcRenderer.invoke('google:disconnect'),
  calendarLocal: data => ipcRenderer.invoke('calendar:local', data),
  calendarGoogle: data => ipcRenderer.invoke('calendar:google', data),
  calendarRevision: () => ipcRenderer.invoke('calendar:revision'),
  getCloudProviders: () => ipcRenderer.invoke('cloud:get'),
  getCloudModelMetadata: () => ipcRenderer.invoke('cloud:model-metadata'),
  getCloudProviderDefaults: () => ipcRenderer.invoke('cloud:defaults:get'),
  saveCloudProviderDefaults: defaults => ipcRenderer.invoke('cloud:defaults:save', defaults),
  setNotificationPrefs: prefs => ipcRenderer.invoke('settings:set-notification-prefs', prefs),
  fetchCloudModels: settings => ipcRenderer.invoke('cloud:models', settings),
  saveCloudProvider: settings => ipcRenderer.invoke('cloud:save', settings),
  deleteCloudProvider: id => ipcRenderer.invoke('cloud:delete', id),
  getTokenHistory: options => ipcRenderer.invoke('tokens:history', options),
  getSessionCost: sessionId => ipcRenderer.invoke('tokens:session-cost', { sessionId }),
  setTokenRetention: months => ipcRenderer.invoke('tokens:retention', { months }),
  getSpendingDashboard: options => ipcRenderer.invoke('usage:dashboard', options),
  getSpendingAttribution: options => ipcRenderer.invoke('usage:attribution', options),
  getSpendingRecords: options => ipcRenderer.invoke('usage:records', options),
  getPricingHistory: options => ipcRenderer.invoke('usage:pricing-history', options),
  getUsageModelDetail: options => ipcRenderer.invoke('usage:model-detail', options),
  exportChat: (chatId, format) => ipcRenderer.invoke('chat:export', { chatId, format }),
  openPath: filePath => ipcRenderer.invoke('shell:open-path', filePath),
  // A chat message's link destination may be workspace-relative; main resolves
  // it against the session's project root (or the agent's cwd) before opening.
  openChatPath: ({ path: filePath, sessionId } = {}) => ipcRenderer.invoke('chat:open-path', { path: filePath, sessionId }),
  setGitIdentity: identity => ipcRenderer.invoke('config:set-git-identity', identity),
  modelHub: Object.freeze(Object.fromEntries(['search', 'detail', 'snapshot', 'hardware', 'start', 'control'].map(name => [name, payload => ipcRenderer.invoke(`model-hub:${name}`, payload)]))),
  getConfig: () => ipcRenderer.invoke('config:get'),
  setEnginePaths: paths => ipcRenderer.invoke('config:set-engine-paths', { paths }),
  getWorkspaceNetworkStatus: () => ipcRenderer.invoke('config:network-status'),
  setWorkspaceNetwork: value => ipcRenderer.invoke('config:set-workspace-network', value),
  setEngineIdleTimeout: minutes => ipcRenderer.invoke('config:set-idle-timeout', minutes),
  pickDirectory: () => ipcRenderer.invoke('config:pick-directory'),
  selectDirectory: () => ipcRenderer.invoke('dialog:selectDirectory'),
  setRuntimePaths: paths => ipcRenderer.invoke('config:set-runtime-paths', { paths }),
  setModelDirectory: directory => ipcRenderer.invoke('config:set-model-directory', { directory }),
  migrateAppData: directory => ipcRenderer.invoke('config:migrate-app-data', { directory }),
  getAvatarSettings: () => ipcRenderer.invoke('avatars:get'),
  saveAvatarSettings: settings => ipcRenderer.invoke('avatars:save', settings),
  getBackgroundSettings: () => ipcRenderer.invoke('background:get'),
  pickBackgroundImage: () => ipcRenderer.invoke('background:pick'),
  setBackgroundOpacity: opacity => ipcRenderer.invoke('background:set-opacity', { opacity }),
  removeBackgroundImage: () => ipcRenderer.invoke('background:remove'),
  listPermissionModes: () => ipcRenderer.invoke('permission-modes:list'),
  getPermissionModes: () => ipcRenderer.invoke('permission-modes:get'),
  savePermissionMode: input => ipcRenderer.invoke('permission-modes:save', input),
  deletePermissionMode: id => ipcRenderer.invoke('permission-modes:delete', { id }),
  getToolProfiles: (sessionId = null, chatType = 'casual', projectId = null) => ipcRenderer.invoke('tool-profiles:get', { sessionId, chatType, projectId }),
  previewToolProfile: value => ipcRenderer.invoke('tool-profiles:preview', value),
  saveToolProfile: value => ipcRenderer.invoke('tool-profiles:save', value),
  deleteToolProfile: id => ipcRenderer.invoke('tool-profiles:delete', { id }),
  setDefaultToolProfile: (chatType, id, projectId = null) => ipcRenderer.invoke('tool-profiles:default', { chatType, id, projectId }),
  selectToolProfile: (sessionId, id) => ipcRenderer.invoke('tool-profiles:select', { sessionId, id }),
  onToolProfileChanged: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('tool-profiles:changed', listener); return () => ipcRenderer.removeListener('tool-profiles:changed', listener); },
  getProfileSettings: () => ipcRenderer.invoke('settings:profiles'),
  saveProfileSettings: (modelPath, patch) => ipcRenderer.invoke('settings:save-profile', { modelPath, patch }),
  getEffectiveSettings: (sessionId, modelPath) => ipcRenderer.invoke('settings:effective', { sessionId, modelPath }),
  saveSessionMemorySettings: (sessionId, modelId, patch) => ipcRenderer.invoke('settings:save-memory', { sessionId, modelId, patch }),
  saveSessionPrompt: (sessionId, prompt, modelId) => ipcRenderer.invoke('agents:save-session-prompt', { sessionId, prompt, modelId }),
  createProject: project => ipcRenderer.invoke('project:create', project),
  updateProject: (id, patch) => ipcRenderer.invoke('project:update', { ...patch, id }),
  deleteProject: id => ipcRenderer.invoke('project:delete', { id }),
  listProjects: () => ipcRenderer.invoke('project:list'),
  getProjectChats: options => ipcRenderer.invoke('session:project-page', options),
  getProject: id => ipcRenderer.invoke('project:get_by_id', { id }),
  listSkills: () => ipcRenderer.invoke('skills:list'),
  saveSkill: skill => ipcRenderer.invoke('skills:save', skill),
  deleteSkill: id => ipcRenderer.invoke('skills:delete', { id }),
  importSkill: projectId => ipcRenderer.invoke('skills:import', { projectId }),
  // The native dialog cannot offer file and folder selection at once (on Linux
  // it becomes a folder picker), so folder import is its own picker mode over
  // the same skills:import handler.
  importSkillFolder: projectId => ipcRenderer.invoke('skills:import', { projectId, kind: 'folder' }),
  importProjectFiles: (projectId, files) => ipcRenderer.invoke('project:import_files', { project_id: projectId, file_paths: Array.from(files, file => webUtils.getPathForFile(file)) }),
  addProjectFile: (projectId, file) => ipcRenderer.invoke('project:add_file', { ...file, project_id: projectId }),
  removeProjectFile: id => ipcRenderer.invoke('project:remove_file', { id }),
  setProjectPinned: (id, isPinned) => ipcRenderer.invoke('project:set_pinned', { id, is_pinned: isPinned }),
  getAgentTools: (sessionId = null, permissionMode) => ipcRenderer.invoke('agent:get-tools', { sessionId, permissionMode }),
  executeAgentTool: data => ipcRenderer.invoke('agent:execute-tool', data),
  listAgents: () => ipcRenderer.invoke('agents:list'),
  createAgent: agent => ipcRenderer.invoke('agents:create', agent),
  updateAgent: (id, agent) => ipcRenderer.invoke('agents:update', { id, agent }),
  duplicateAgent: id => ipcRenderer.invoke('agents:duplicate', { id }),
  deleteAgent: id => ipcRenderer.invoke('agents:delete', { id }),
  getSessionAgent: sessionId => ipcRenderer.invoke('agents:session', { sessionId }),
  applyAgent: (sessionId, agentId, modelId) => ipcRenderer.invoke('agents:apply',
    sessionId && typeof sessionId === 'object' ? sessionId : { sessionId, agentId, modelId }),
  getSamplingParams: (sessionId, modelId) => ipcRenderer.invoke('sampling:get', { sessionId, modelId }),
  saveSamplingParams: (sessionId, modelId, params) => ipcRenderer.invoke('sampling:save', { sessionId, modelId, params }),
  // Capability-resolved reasoning view for the composer. The renderer shows
  // only controls this model/provider can honor; saved-but-unsupported intents
  // come back as warnings instead of a coerced value.
  getReasoningCapabilities: payload => ipcRenderer.invoke('reasoning:capabilities', payload),
  getRagSettings: () => ipcRenderer.invoke('rag:get-settings'),
  saveRagSettings: settings => ipcRenderer.invoke('rag:save-settings', settings),
  indexDocuments: payload => ipcRenderer.invoke('rag:index', payload),
  getAppSettings: () => ipcRenderer.invoke('app:get-settings'),
  saveAppSettings: settings => ipcRenderer.invoke('app:save-settings', settings),
  // Sub-agent model selection: null follows the chat's model, { type: 'local' }
  // is the local model server, { type: 'cloud', provider, model } a saved
  // cloud provider (see src/main/subagents/modelSelection.js).
  getDelegationRoleModels: () => ipcRenderer.invoke('subagent:get-role-models'),
  saveDelegationRoleModel: args => ipcRenderer.invoke('subagent:save-role-model', args),
  getDelegationLocalModels: () => ipcRenderer.invoke('subagent:local-models'),
  getSubagentModel: () => ipcRenderer.invoke('subagent:get-model'),
  getApprovalReviewerModel: () => ipcRenderer.invoke('approval-reviewer:get-model'),
  saveApprovalReviewerModel: selection => ipcRenderer.invoke('approval-reviewer:save-model', selection),
  messageCrew: (crewId, recipient, message) => ipcRenderer.invoke('crew:message', { crewId, recipient, message }),
  cancelCrew: (crewId, taskId) => ipcRenderer.invoke('crew:cancel', { crewId, taskId }),
  getCrewSnapshot: crewId => ipcRenderer.invoke('crew:inspect', { crewId }),
  restoreCrew: (crewId,runId,options={}) => ipcRenderer.invoke('crew:restore',{crewId,runId,preview:options.preview!==false,checkpointId:options.checkpointId}),
  releaseCrewRecovery: (crewId,runId) => ipcRenderer.invoke('crew:release-recovery',{crewId,runId}),
  saveSubagentModel: selection => ipcRenderer.invoke('subagent:save-model', selection),
  getSubagentBudgets: () => ipcRenderer.invoke('subagent:get-budgets'),
  saveSubagentBudgets: patch => ipcRenderer.invoke('subagent:save-budgets', patch),
  controlWorker: args => ipcRenderer.invoke('subagent:control', args),
  onWorkerRamDetails: callback => {
    const listener = (_,id) => callback(id);
    ipcRenderer.on('subagent:ram-details',listener);
    return () => ipcRenderer.removeListener('subagent:ram-details',listener);
  },
  getChildTranscript: (childSessionId, options = {}) => ipcRenderer.invoke('subagent:get-transcript', { childSessionId, summaryOnly: options.summaryOnly === true }),
  // Phase 1.3C continuation control. `describeChild`/`continuationStatus` are
  // read-only; `renewChildBudget`/`continueChild` require the owning
  // parentSessionId. `listRecoverableChildren`/`recoverChild` surface work that
  // survived an application restart; recovery never auto-executes.
  describeChild: childSessionId => ipcRenderer.invoke('subagent:describe', { childSessionId }),
  // Phase 1.5 minimal child control: interrupt the active turn at a safe
  // boundary (keeps the child resumable). Continue/renew use the Phase 1.3C
  // calls below and require the owning parentSessionId.
  interruptChild: (childSessionId, options = {}) => ipcRenderer.invoke('subagent:interrupt', { childSessionId, ...options }),
  getContinuationStatus: (childSessionId, parentSessionId) => ipcRenderer.invoke('subagent:continuation-status', { childSessionId, parentSessionId }),
  renewChildBudget: (childSessionId, renewal, options = {}) => ipcRenderer.invoke('subagent:renew-budget', { childSessionId, renewal, ...options }),
  continueChild: (childSessionId, options = {}) => ipcRenderer.invoke('subagent:continue', { childSessionId, ...options }),
  listRecoverableChildren: parentSessionId => ipcRenderer.invoke('subagent:list-recoverable', { parentSessionId }),
  recoverChild: (childSessionId, options = {}) => ipcRenderer.invoke('subagent:recover', { childSessionId, ...options }),
  getRecoveryOverview: sessionId => ipcRenderer.invoke('recovery:overview', { sessionId }),
  getRecoveryHistory: (sessionId, limit) => ipcRenderer.invoke('recovery:history', { sessionId, limit }),
  getRecoveryDetail: (sessionId, checkpointId) => ipcRenderer.invoke('recovery:detail', { sessionId, checkpointId }),
  previewRecoveryRestore: (sessionId, checkpointId, options) => ipcRenderer.invoke('recovery:preview', { sessionId, checkpointId, ...(options ?? {}) }),
  restoreRecoveryCheckpoint: (sessionId, checkpointId, options) => ipcRenderer.invoke('recovery:restore', { sessionId, checkpointId, ...(options ?? {}) }),
  pinRecoveryCheckpoint: (sessionId, checkpointId, pinned) => ipcRenderer.invoke('recovery:pin', { sessionId, checkpointId, pinned }),
  getRecoveryChangedFiles: (sessionId, options = {}) => ipcRenderer.invoke('recovery:changed-files', { sessionId, includeCounts: options.includeCounts }),
  getWorkspaceRepository: projectId => ipcRenderer.invoke('workspace:repository-info', { projectId }),
  getWorkspaceGitSummary: projectId => ipcRenderer.invoke('workspace:git-summary', { projectId }),
  getWorkspaceGitStatus: projectId => ipcRenderer.invoke('workspace:git-status', { projectId }),
  searchWorkspaceText: (projectId, query, matchCase, requestId) => ipcRenderer.invoke('workspace:search-text', { projectId, query, matchCase, requestId }),
  searchWorkspaceFiles: (projectId, query, requestId) => ipcRenderer.invoke('workspace:search-files', { projectId, query, requestId }),
  onWorkspaceSearchProgress: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('workspace:search-progress', listener);
    return () => ipcRenderer.removeListener('workspace:search-progress', listener);
  },
  listWorkspaceDirectory: (projectId, relativePath = '.') => ipcRenderer.invoke('workspace:list-directory', { projectId, relativePath }),
  resolveWorkspacePreviewFile: (projectId, href) => ipcRenderer.invoke('workspace:resolve-preview-file', { projectId, href }),
  revealWorkspaceFile: (projectId, relativePath) => ipcRenderer.invoke('workspace:reveal-file', { projectId, relativePath }),
  renameWorkspaceEntry: (projectId, relativePath, name) => ipcRenderer.invoke('workspace:rename-entry', { projectId, relativePath, name }),
  deleteWorkspaceEntry: (projectId, relativePath) => ipcRenderer.invoke('workspace:delete-entry', { projectId, relativePath }),
  writeWorkspaceFile: (projectId, relativePath, content, expectedContent) => ipcRenderer.invoke('workspace:write-file', { projectId, relativePath, content, expectedContent }),
  readWorkspaceFile: (projectId, relativePath) => ipcRenderer.invoke('workspace:read-file', { projectId, relativePath }),
  getRecoveryFileDiff: (sessionId, relPath) => ipcRenderer.invoke('recovery:file-diff', { sessionId, relPath }),
  getRecoveryCoveringCheckpoint: (sessionId, relPath) => ipcRenderer.invoke('recovery:covering-checkpoint', { sessionId, relPath }),
  getRecoveryStats: () => ipcRenderer.invoke('recovery:stats'),
  pruneRecoveryStore: () => ipcRenderer.invoke('recovery:prune'),
  getMcpConfig: () => ipcRenderer.invoke('mcp:get-config'),
  saveMcpConfig: config => ipcRenderer.invoke('mcp:save-config', config),
  getModelLoadConfig: (modelId) => ipcRenderer.invoke('engine:get-load-config', { modelId }),
  launchEngine: (modelId, config) => ipcRenderer.invoke('engine:launch', { modelId, config }),
  unloadEngine: (modelId) => ipcRenderer.invoke('engine:unload', { modelId }),
  attachmentCleanupStatus: () => ipcRenderer.invoke('attachment:cleanup-status'),
  previewAttachmentCleanup: () => ipcRenderer.invoke('attachment:cleanup-preview'),
  runAttachmentCleanup: () => ipcRenderer.invoke('attachment:cleanup'),
  getAttachmentPolicy: target => ipcRenderer.invoke('file:attachment-policy', target),
  stageAttachments,
  retargetAttachments: input => ipcRenderer.invoke('attachment:retarget', input),
  openAttachment: input => ipcRenderer.invoke('attachment:open', input),
  inspectAttachment: input => ipcRenderer.invoke('attachment:inspect', input),
  listChatAttachments: sessionId => ipcRenderer.invoke("attachment:list-chat", {sessionId}),
  previewChatDocument: input => ipcRenderer.invoke("attachment:document", input),
  previewAttachment: input => ipcRenderer.invoke('attachment:preview', input),
  recoverAttachment: input => ipcRenderer.invoke('attachment:recover', input),
  attachmentIssues: sessionId => ipcRenderer.invoke('attachment:issues', {sessionId}),
  processUploads: (files, target) => {
    const paths = Array.from(files, (file) => {
      if (typeof file?.dataUrl === 'string') return { name: file.name, dataUrl: file.dataUrl };
      const filePath = webUtils.getPathForFile(file);
      if (!filePath) throw new Error('Choose a file from disk.');
      return filePath;
    });
    return ipcRenderer.invoke('file:process-uploads', target ? { ...target, files: paths } : paths);
  },
  // Phase 3 background scheduling. These bindings only expose data and
  // commands; recurrence, permission and model policy are enforced in main.
  // Events are opt-in via onEvent (see subscribeScheduledTaskEvents).
  localTaskBackground: {
    get: () => ipcRenderer.invoke('local-task-background:get'),
    save: patch => ipcRenderer.invoke('local-task-background:save', patch),
  },
  scheduledTasks: {
    list: options => ipcRenderer.invoke('scheduled-task:list', options ?? {}),
    get: id => ipcRenderer.invoke('scheduled-task:get', { id }),
    history: options => ipcRenderer.invoke('scheduled-task:history', options ?? {}),
    create: task => ipcRenderer.invoke('scheduled-task:create', task),
    update: (id, patch) => ipcRenderer.invoke('scheduled-task:update', { ...patch, id }),
    pause: id => ipcRenderer.invoke('scheduled-task:pause', { id }),
    resume: id => ipcRenderer.invoke('scheduled-task:resume', { id }),
    delete: id => ipcRenderer.invoke('scheduled-task:delete', { id }),
    archive: id => ipcRenderer.invoke('scheduled-task:archive', { id }),
    restore: id => ipcRenderer.invoke('scheduled-task:restore', { id }),
    changeNext: (id, options) => ipcRenderer.invoke('scheduled-task:change-next', { id, ...options }),
    preview: input => ipcRenderer.invoke('scheduled-task:preview', input),
    runNow: id => ipcRenderer.invoke('scheduled-task:run-now', { id }),
    cancel: options => ipcRenderer.invoke('scheduled-task:cancel', options ?? {}),
    onEvent: subscribeScheduledTaskEvents,
  },
});

contextBridge.exposeInMainWorld('memoryPalace', {
  listCompactionActivity: sessionId => ipcRenderer.invoke('workspace:compaction-activity-list', { sessionId }),
  onCompactionActivity: subscribeCompactionActivity,

  regenerateLast: payload => ipcRenderer.invoke('session:regenerate-last', payload),
  setActiveVariant: (sessionId, messageId, index) => ipcRenderer.invoke('session:set-active-variant', { sessionId, messageId, index }),
  selectMessageBranch: (sessionId, messageId) => ipcRenderer.invoke('session:select-message-branch', { sessionId, messageId }),
  getSidebarSessions: options => ipcRenderer.invoke('session:sidebar-list', options),
  getFolderPage: options => ipcRenderer.invoke('session:folder-page', options),
  getAllSessions: () => ipcRenderer.invoke('session:get-all'),
  searchChatTitles: input => ipcRenderer.invoke('session:search-titles', input),
  searchMessages: input => ipcRenderer.invoke('session:spotlight-search', input),
  createFolder: (folderName) => ipcRenderer.invoke('session:create-folder', { folderName }),
  renameFolder: (folderName, newName) => ipcRenderer.invoke('session:rename-folder', { folderName, newName }),
  deleteFolder: folderName => ipcRenderer.invoke('session:delete-folder', { folderName }),
  loadSession: (sessionId) => ipcRenderer.invoke('session:load', { sessionId }),
  setSessionModel: (sessionId, modelId) => ipcRenderer.invoke('session:set-model', { sessionId, modelId }),
  setSessionPinned: (sessionId, pinned) => ipcRenderer.invoke('session:set-pinned', { sessionId, pinned }),
  renameSession: (sessionId, title) => ipcRenderer.invoke('session:rename', { sessionId, title }),
  generateSessionTitle: payload => ipcRenderer.invoke('session:generate-title', payload),
  moveSession: (sessionId, folderName) => ipcRenderer.invoke('session:move-to-folder', { sessionId, folderName }),
  onSessionDeleted: callback => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('session:deleted', listener);
    return () => ipcRenderer.removeListener('session:deleted', listener);
  },
  deleteSession: (sessionId) => ipcRenderer.invoke('session:delete', { sessionId }),
  deleteMessage: (sessionId, messageId) => ipcRenderer.invoke('session:delete-message', { sessionId, messageId }),
  branchChat: (sourceSessionId, targetMessageId) => ipcRenderer.invoke('session:branch-chat', { sourceSessionId, targetMessageId }),
  editMessage: (messageId, newContent) => ipcRenderer.invoke('session:edit-message', { messageId, newContent }),
  getMemoryTools: () => ipcRenderer.invoke('memory:get-tools'),
  executeMemoryTool: (data) => ipcRenderer.invoke('memory:execute-tool', data),
  prepareChatMessages: (sessionId, modelId, userText, memoryEnabled = true, regenerate = false, attachments = []) =>
    ipcRenderer.invoke('session:prepare-messages', { sessionId, modelId, userText, memoryEnabled, regenerate, attachments }),
  getCoreMemories: (modelId) => ipcRenderer.invoke('memory:get-core', { modelId }),
  searchPermanentMemories: (query, modelId) => ipcRenderer.invoke('memory:search', { query, modelId }),
  addPermanentMemory: (data) => ipcRenderer.invoke('memory:add', data),
  getAllActiveMemories: () => ipcRenderer.invoke('memory:all'),
  deleteMemory: (id) => ipcRenderer.invoke('memory:delete', id),
  getOrCreateSession: (sessionId, modelId, projectId) => ipcRenderer.invoke('session:get-or-create', { sessionId, modelId, projectId }),
  saveMessage: (sessionId, role, content, attachments = [], stats = null, toolCalls = null, thinking = null, messageId = null, identity = null, executionSteps = null) => ipcRenderer.invoke('session:save-message', { sessionId, role, content, attachments, stats, toolCalls, thinking, messageId, identity, displayName: identity?.displayName, executionSteps }),
  validateSessionReferences: sessionIds => ipcRenderer.invoke('session:validate-references', { sessionIds }),
  loadMessagePage: (sessionId, beforeId = null) => ipcRenderer.invoke('session:message-page', { sessionId, beforeId }),
  loadDisplaySession: sessionId => ipcRenderer.invoke('session:load-display', { sessionId }),
  getContextUsage: (sessionId, modelId) => ipcRenderer.invoke('session:get-usage', { sessionId, modelId }),
  measureContext: (sessionId, modelId, options) => ipcRenderer.invoke('session:measure-context', { sessionId, modelId, ...(options ?? {}) }),
  getActiveMessages: (sessionId) => ipcRenderer.invoke('session:get-messages', { sessionId }),
  getSessionSummary: (sessionId) => ipcRenderer.invoke('session:get-summary', { sessionId }),
  getCheckpoint: (sessionId) => ipcRenderer.invoke('session:get-checkpoint', { sessionId }),
  getCheckpointHistory: (sessionId, limit, checkpointId) => ipcRenderer.invoke('session:get-checkpoint-history', { sessionId, limit, checkpointId }),
  getBriefs: (sessionId) => ipcRenderer.invoke('session:get-briefs', { sessionId }),
  createViewerTab: input => ipcRenderer.invoke('viewer:create', input),
  presentViewerTab: input => ipcRenderer.invoke('viewer:present', input),
  viewerTabAction: input => ipcRenderer.invoke('viewer:action', input),
  closeViewerTab: id => ipcRenderer.invoke('viewer:close', { id }),
  onViewerChanged: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('viewer:changed', listener);
    return () => ipcRenderer.removeListener('viewer:changed', listener);
  },
  onViewerEscape: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('viewer:escape', listener);
    return () => ipcRenderer.removeListener('viewer:escape', listener);
  },
  getCommandPreview: (sessionId, commandId) => ipcRenderer.invoke('session:preview-status', { sessionId, commandId }),
  createCommandPreview: (sessionId, commandId, guestPort) => ipcRenderer.invoke('session:create-preview', { sessionId, commandId, guestPort }),
  openCommandPreview: (sessionId, commandId, destination) => ipcRenderer.invoke('session:open-preview', { sessionId, commandId, destination }),
  closeCommandPreview: (sessionId, commandId) => ipcRenderer.invoke('session:close-preview', { sessionId, commandId }),
  stopBackgroundCommand: (sessionId, commandId) => ipcRenderer.invoke('session:stop-background-command', { sessionId, commandId }),
  getBackgroundCommands: sessionId => ipcRenderer.invoke('session:get-background-commands', { sessionId }),
  onBackgroundCommand: callback => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('session:background-command', listener);
    return () => ipcRenderer.removeListener('session:background-command', listener);
  },
  getPlan: (sessionId) => ipcRenderer.invoke('session:get-plan', { sessionId }),
  generateCompactCandidate: (sessionId, modelId) => ipcRenderer.invoke('session:generate-compact-candidate', { sessionId, modelId }),
  onPlanUpdated: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('callback must be a function.');
    const listener = (_event, result) => callback(result);
    ipcRenderer.on('session:plan-updated', listener);
    return () => ipcRenderer.removeListener('session:plan-updated', listener);
  },
  getArchivedMessages: (sessionId, options) => ipcRenderer.invoke('session:get-archived-messages', { sessionId, ...(options ?? {}) }),
  onCompressionComplete: (callback) => {
    if (typeof callback !== 'function') throw new TypeError('callback must be a function.');
    const listener = (_event, result) => callback(result);
    ipcRenderer.on('session:compression-complete', listener);
    return () => ipcRenderer.removeListener('session:compression-complete', listener);
  },
  scheduleIdleCompression: (sessionId, modelId, contextWindowLimit) =>
    ipcRenderer.invoke('session:trigger-compression', { sessionId, modelId, contextWindowLimit }),
});

contextBridge.exposeInMainWorld('mcpAPI', {
  getStatus: () => ipcRenderer.invoke('mcp:get-status'),
  getTools: () => ipcRenderer.invoke('mcp:get-tools'),
  setServerEnabled: (serverName, enabled) => ipcRenderer.invoke('mcp:set-server-enabled', { serverName, enabled }),
  setToolEnabled: (name, enabled, serverName) => ipcRenderer.invoke('mcp:set-tool-enabled', { name, enabled, serverName }),
  setAllToolsEnabled: (serverName, enabled) => ipcRenderer.invoke('mcp:set-all-tools-enabled', { serverName, enabled }),
  onChanged: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('mcp:changed', listener);
    return () => ipcRenderer.removeListener('mcp:changed', listener);
  },
});
contextBridge.exposeInMainWorld('chatAPI', {
  onStreamStatus: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('engine:stream-status', listener);
    return () => ipcRenderer.removeListener('engine:stream-status', listener);
  },
  onStreamChunk: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('engine:stream-chunk', listener);
    return () => ipcRenderer.removeListener('engine:stream-chunk', listener);
  },
  listToolRules: (projectId, sessionId) => ipcRenderer.invoke('tool-rules:list', { projectId, sessionId }),
  deleteToolRule: (projectId, id, sessionId) => ipcRenderer.invoke('tool-rules:delete', { projectId, id, sessionId }),
  deleteAllToolRules: projectId => ipcRenderer.invoke('tool-rules:delete-all', { projectId }),
  respondToToolApproval: (requestId, approvalId, action) => ipcRenderer.invoke('engine:tool-approval-response', { requestId, approvalId, choice: action }),
  listToolApprovals: sessionId => ipcRenderer.invoke('engine:list-tool-approvals', { sessionId }),
  markToolApprovalShown: approvalId => ipcRenderer.invoke('engine:tool-approval-shown', { approvalId }),
  deferToolApprovals: sessionId => ipcRenderer.invoke('engine:defer-tool-approvals', { sessionId }),
  dismissDeferredApproval: (sessionId, approvalId) => ipcRenderer.invoke('engine:dismiss-deferred-approval', { sessionId, approvalId }),
  onToolApproval: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('engine:request-tool-approval', listener);
    return () => ipcRenderer.removeListener('engine:request-tool-approval', listener);
  },
  respondToAskUser: (requestId, questionId, answer) => ipcRenderer.invoke('engine:ask-user-response', { requestId, questionId, answer }),
  onAskUser: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('engine:ask-user', listener);
    return () => ipcRenderer.removeListener('engine:ask-user', listener);
  },
  respondToLoop: (requestId, action) => ipcRenderer.invoke('loop:respond', { requestId, action }),
  respondToRecovery: (requestId, decisionId, action, modelId) => ipcRenderer.invoke('engine:recovery-response', { requestId, decisionId, action, modelId }),
  respondToToolLimit: (requestId, action) => ipcRenderer.invoke('engine:tool-limit-response', { requestId, action }),
  onToolLimitReached: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('engine:tool-limit-reached', listener);
    return () => ipcRenderer.removeListener('engine:tool-limit-reached', listener);
  },
  onLoopPaused: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('loop:paused', listener);
    return () => ipcRenderer.removeListener('loop:paused', listener);
  },
  onStepUpdate: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('stream:step-update', listener);
    return () => ipcRenderer.removeListener('stream:step-update', listener);
  },
  run: payload => ipcRenderer.invoke('engine:chat', payload),
  setPermissionMode: (sessionId, permissionMode) => ipcRenderer.invoke('engine:set-permission-mode', { sessionId, permissionMode }),
  branchAndExecute: payload => ipcRenderer.invoke('engine:branch-and-execute', payload),
  cancel: (requestId, reason) => ipcRenderer.invoke('engine:cancel-chat', { requestId, reason }),
  cancelSession: sessionId => ipcRenderer.invoke('engine:cancel-session', { sessionId }),
  // Phase 2.1 live steering. `runId` always comes from the main-process
  // generating status event; it is never invented by the renderer.
  steer: ({ sessionId, runId, content, idempotencyKey, responseSurface }) =>
    ipcRenderer.invoke('steering:submit', { sessionId, runId, content, idempotencyKey, responseSurface }),
  getActiveRun: sessionId => ipcRenderer.invoke('steering:active', { sessionId }),
  getSteeringHistory: (sessionId, limit) => ipcRenderer.invoke('steering:history', { sessionId, limit }),
  cancelSteering: ({ sessionId, runId, steeringId }) =>
    ipcRenderer.invoke('steering:cancel', { sessionId, runId, steeringId }),
  onSteering: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('steering:updated', listener);
    return () => ipcRenderer.removeListener('steering:updated', listener);
  },
  onEvent: callback => {
    const listener = (_event, value) => callback(value);
    ipcRenderer.on('engine:chat-event', listener);
    return () => ipcRenderer.removeListener('engine:chat-event', listener);
  },
});

// Window and engine controls share the same sandbox-compatible Electron import.
contextBridge.exposeInMainWorld("windowAPI", {
	isFullscreen: () => ipcRenderer.invoke("window:is-fullscreen"),
	onFullscreenChanged: (callback) => {
		const listener = (_event, fullscreen) => callback(fullscreen);
		ipcRenderer.on("window:fullscreen-changed", listener);
		return () => ipcRenderer.removeListener("window:fullscreen-changed", listener);
	},
	minimize: () => ipcRenderer.send("window:minimize"),
	maximize: () => ipcRenderer.send("window:maximize"),
	close: () => ipcRenderer.send("window:close"),
});

contextBridge.exposeInMainWorld("terminalAPI", {
	spawn: (command) => ipcRenderer.invoke("terminal:spawn", command),
	kill: () => ipcRenderer.invoke("terminal:kill"),
	status: () => ipcRenderer.invoke("terminal:status"),
	onOutput: (callback) => {
		const listener = (_event, payload) => callback(payload);
		ipcRenderer.on("terminal:output", listener);
		if (ipcRenderer.listenerCount("terminal:output") === 1) ipcRenderer.send("terminal:logs-subscribe");
		return () => {
			ipcRenderer.removeListener("terminal:output", listener);
			if (ipcRenderer.listenerCount("terminal:output") === 0) ipcRenderer.send("terminal:logs-unsubscribe");
		};
	},
	clearLogs: () => ipcRenderer.send("terminal:logs-clear"),
	onStatus: (callback) => {
		const listener = (_event, payload) => callback(payload);
		ipcRenderer.on("terminal:status", listener);
		return () => ipcRenderer.removeListener("terminal:status", listener);
	},
});

contextBridge.exposeInMainWorld("modelsAPI", {
	scanLocalModels: (scanPath) => ipcRenderer.invoke("models:scanLocal", scanPath),
	getActiveModels: () => ipcRenderer.invoke("get-active-models"),
});

contextBridge.exposeInMainWorld("engineAPI", {
	getConfig: () => ipcRenderer.invoke("terminal:getConfig"),
});

contextBridge.exposeInMainWorld('continuumBrowser', {
  canHibernate: input => ipcRenderer.invoke('browser-pane:canHibernate', input),
  lifecycle: input => ipcRenderer.invoke('browser-pane:lifecycle', input),
  resetCookieChoice: input => ipcRenderer.invoke('browser-pane:resetCookieChoice', input),
  storageInspect: () => ipcRenderer.invoke('browser-pane:storageInspect'),
  storageClear: input => ipcRenderer.invoke('browser-pane:storageClear', input),
  layout: input => ipcRenderer.invoke('browser-pane:layout', input),
  history: input => ipcRenderer.invoke('browser-pane:history', input),
  theme: input => ipcRenderer.invoke('browser-pane:theme', input),
  shortcuts: input => ipcRenderer.invoke('browser-pane:shortcuts', input),
  frame: input => ipcRenderer.invoke('browser-pane:frame', input),
  list: input => ipcRenderer.invoke('browser-pane:list', input),
  create: input => ipcRenderer.invoke('browser-pane:create', input),
  present: input => ipcRenderer.invoke('browser-pane:present', input),
  close: input => ipcRenderer.invoke('browser-pane:close', input),
  action: input => ipcRenderer.invoke('browser-pane:action', input),
  subscribe: callback => {
    const changed = (_event, data) => callback({ type: 'changed', ...data });
    const shortcut = (_event, data) => callback({ type: 'shortcut', ...data });
    const opened = (_event, data) => callback({ type: 'open', ...data });
    ipcRenderer.on('browser-pane:changed', changed); ipcRenderer.on('browser-pane:open', opened); ipcRenderer.on('browser-pane:shortcut', shortcut);
    return () => { ipcRenderer.removeListener('browser-pane:changed', changed); ipcRenderer.removeListener('browser-pane:open', opened); ipcRenderer.removeListener('browser-pane:shortcut', shortcut); };
  },
});

contextBridge.exposeInMainWorld('workTerminal', {
  ...Object.fromEntries(['list','create','start','read','write','resize','close','export'].map(method=>[method,input=>ipcRenderer.invoke('work-terminal:'+method,input)])),
  subscribe: callback => { const handler=(_event,data)=>callback(data);ipcRenderer.on('work-terminal:event',handler);return ()=>ipcRenderer.removeListener('work-terminal:event',handler); }
});

contextBridge.exposeInMainWorld('workSideChat', Object.fromEntries(
  ['list','create','read','send','cancel','close','draft','settings','capabilities','attach','preview','removeAttachment','approve','answer'].map(method=>[method,input=>ipcRenderer.invoke('work-side-chat:'+method,input)])
));

contextBridge.exposeInMainWorld('desktopCompanion', {
  preferences: patch => ipcRenderer.invoke('companion:preferences',patch),
  workerCounts: detail => ipcRenderer.invoke('companion:worker-counts',detail),
  open: (id, restore = false) => ipcRenderer.send('companion:open', { id, restore }),
  init: () => ipcRenderer.send('companion:init'),
  detach: key => ipcRenderer.send('companion:detach', key),
  state: state => ipcRenderer.send('companion:state', state),
  subscribe: (type, callback) => {
    if (!['attached','summon','restore','command'].includes(type)) return;
    const handler = (_, value) => callback(value);
    ipcRenderer.on('companion:' + type, handler);
    return () => ipcRenderer.removeListener('companion:' + type, handler);
  }
});
