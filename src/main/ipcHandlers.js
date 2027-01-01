"use strict";
const cancellationReason = code => Object.assign(new Error(code), { code });
const { effectiveMode, sessionProject, guardTool, requestToolApproval } = require('./toolPermissions');

const { fetchCloudModels, getCloudProviders, getCloudProviderDefaults, saveCloudProviderDefaults,
    saveCloudProvider, deleteCloudProvider, validateChatProvider, createCloudFetch } = require("./cloudProviders");

const { localEngineFetch } = require("./localEngineFetch");

const {
	getLoadConfig,
	getAppSettings,
	saveAppSettings,
	saveNotificationPrefs,
	getRagSettings,
	saveRagSettings,
} = require("./configManager");
const { saveGlobalSamplingParams } = require("./samplingManager");
const reasoningControls = require("../lib/reasoningControls.cjs");
const reasoningRuntime = require("./reasoningRuntime");
const profiles = require("./profileSettings");
const agents = require("./agentManager");
const projects = require("./projectManager");
const skills = require('./skillsManager');
const { agentTools, executeAgentTool } = require("./tools/agentTools");
const { app, ipcMain, dialog, shell, nativeImage } = require("electron");
const { validateLocalPath } = require('./localMedia');
const path = require("node:path");
const {
	getCoreMemories,
	searchPermanentMemories,
	addPermanentMemory,
	getAllActiveMemories,
	deleteMemory,
} = require("./memoryManager");
const {
	getRegenerationTarget, setActiveVariant, appendReplyVariant,
	getOrCreateSession,
	setSessionModel,
	saveMessage,
	getContextUsage,
	getActiveMessages,
} = require("./sessionManager");
const {
	loadSession,
	getAllSessions,
	createFolder,
	updateSession,
	claimTitleGeneration,
	finishTitleGeneration,
	applyGeneratedTitle,
	deleteSession,
	editMessage,
	deleteMessage,
	branchChat,
	selectMessageBranch,
	getSessionSamplingParams,
	saveSessionSamplingParams,
} = require("./sessionManager");

const mcpManager = require("./mcpManager");
const { prepareChatMessages, memoryTools, getToolContext, buildSessionSystemPrompt, sessionDynamicSections, rebuildChatMessages } = require("./promptBuilder");
const { getPlan: getWorkspacePlan } = require("./workspacePlan");
const { indexDocuments, retrieveContext } = require("./ragManager");
const { processUploads } = require("./fileUploads");
const { prependBaseSystemPrompt } = require("./baseSystemPrompt");
const { executeMemoryTool } = require("./memoryToolExecutor");
const { activeStreams, truncateToolOutput } = require('./engineManager');
const { sanitizeWebToolResult } = require('./tools/webSearch');
const { createStreamDispatcher } = require('./streamDispatcher');
const runSteering = require('./runSteering');

const displayValue = value => {
	if (value == null) return value;
	const text = typeof value === 'string' ? value : JSON.stringify(value);
	return text.length <= 10_000 ? value : `${text.slice(0, 10_000)}\n… [output truncated in chat; full result saved in session]`;
};
// The compact tool result no longer carries the plan. Re-read the complete
// authoritative state for the Activity-tab push; a read failure must not turn
// an already-committed mutation into a reported tool failure, so it degrades to
// no push (the card can still refresh via session:get-plan).
const planForPush = (sessionId) => {
	try {
		return getWorkspacePlan(sessionId);
	} catch (error) {
		console.error('[workspacePlan] could not read plan for Activity push:', error?.message ?? error);
		return null;
	}
};
// Truncate only display-oriented text. `args` must stay structured: the
// renderer's SkillProposalCard and normalizeExecutionSteps/finishMessage read
// it as an object (a stringified/truncated args corrupts propose_skill
// registration and breaks save on aborted turns). Display bounds for args are
// applied at render time by ToolCallBlock's formatValue/preview caps.
const displaySteps = steps => steps.map(step => ({ ...step,
	result: displayValue(step.result),
	error: displayValue(step.error),
	streamingArguments: displayValue(step.streamingArguments),
}));

function defaultTrustedSender(event) {
	if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) return false;
	const url = new URL(event.senderFrame.url);
	url.search = "";
	url.hash = "";
	const expected = require("./continuumPreview").rendererOrigin();
	return url.href === expected;
}

function registerIpcHandlers({
	isTrustedSender = defaultTrustedSender,
	generateCompactionSummary,
	launchEngine,
	beginEngineRequest,
	onIdleTimeoutChanged,
	getReasoningEfforts = () => [],
	getLocalModelMetadata = () => null,
	getEngineConfig,
    getDelegationLocalModels = () => [],
	getEngineForPort = () => null,
	getEngineLifecycle = () => null,
	getScheduledTasks = () => null,
} = {}) {
	if (typeof isTrustedSender !== "function") {
		throw new TypeError("isTrustedSender must be a function.");
	}

	// Step 7 wiring: the sub-agent model resolver needs the running engine's
	// config (port + loaded model) when the configured child model is the local
	// server. The app hands that accessor to this composition root, so the
	// subagent runtime never reaches for Electron state on its own.
	// The provider is model-aware: a child that follows a local parent resolves
	// that parent's engine, not whichever engine happens to be active.
	require("./subagents/modelSelection").setEngineConfigProvider(
		(modelId) => getEngineConfig?.(modelId) ?? null,
	);
    require('./approvalReviewer').configure({ beginEngineRequest });

	const sideChats = require('./workPanelSideChat').createSideChatService(
        require('./workPanelSideChatRuntime').createSideChatRuntime({getEngineConfig,beginEngineRequest})
    );
	const disposeModelDownloads = require('./modelDownloads').registerModelDownloads({ ipcMain, isTrustedSender });
	const requests = new Map();
    const childOwners = new WeakMap();
    const claimChild = (child, sender) => {
        if (!child || !sender || (childOwners.has(child) && childOwners.get(child) !== sender)) throw new Error('This sender does not own the child.');
        childOwners.set(child, sender);
    };
    // A child approval is addressed through the existing chat approval UI,
    // but owns its cancellation and pending request independently of siblings.
    const childApprovalRouter = (sender, parentSessionId) => async ({ childSessionId, signal, name, args, policy, reviewContext, reviewArgs }) => {
        const child = require('./subagents/sessionManager').getSession(childSessionId);
        if (!sender || sender.isDestroyed() || !child || child.parentSessionId !== parentSessionId || child.status !== 'running') return false;
        claimChild(child, sender);
        const controller = new AbortController();
        controller.childApprovalSessionId = parentSessionId;
        controller.runId = [...steeringRuns.values()].find(run => run.sessionId === parentSessionId && run.sender === sender)?.runId ?? null;
        const abort = () => controller.abort(signal?.reason);
        const requestId = `child-approval-${require('node:crypto').randomUUID()}`;
        let active = requests.get(sender);
        if (!active) { active = new Map(); requests.set(sender, active); }
        active.set(requestId, controller);
        signal?.addEventListener('abort', abort, { once: true });
        sender.once('destroyed', abort);
        if (signal?.aborted) abort();
        try {
            return await requestToolApproval({ controller, sender, requestId, sessionId: parentSessionId, name,
                args: { ...args, delegated_worker: childSessionId }, policy, reviewContext, reviewArgs,
                worker: { id: childSessionId, role: require('./subagents/workerContext').profileOf(child),
                    name: require('./crewCollaboration').memberIdentity(child)?.name ?? 'Subagent',
                    task: String(child.inputSummary?.task?.text ?? child.inputSummary?.task ?? '').slice(0, 300) } });
        } finally {
            controller.abort();
            signal?.removeEventListener('abort', abort); sender.removeListener('destroyed', abort);
            active.delete(requestId); if (!active.size) requests.delete(sender);
        }
    };
    let standaloneDelegation = false;
	// Phase 2.1: trusted in-memory registry of executing main-agent runs. A run
	// id is generated here, never supplied by the renderer. Steering IPC resolves
	// the run from this map and additionally requires the requesting sender to be
	// the one that started it, so supplying another session's id is not enough.
	const steeringRuns = new Map();
	const emitSteeringUpdates = (sender, records, options = {}) => {
		if (!sender || sender.isDestroyed()) return;
		for (const record of records ?? []) {
			if (!record) continue;
			try {
				sender.send('steering:updated', runSteering.toEvent(record, options));
			} catch (error) {
				// A renderer teardown race must not fail an accepted instruction.
				console.error('[steering] could not emit a status update:', error?.message ?? error);
			}
		}
	};
	const resolveSteeringRun = ({ runId, sessionId, sender }) => {
		const entry = steeringRuns.get(runId);
		if (!entry || entry.sessionId !== sessionId || entry.sender !== sender ||
			entry.controller.signal.aborted || activeStreams.get(sessionId) !== entry.controller) {
			throw new Error('No active run matches this steering request.');
		}
		return entry;
	};
	const subscribers = new Set();
	// Scheduled-task events are advisory state updates (task/run changed). A
	// renderer opts in explicitly; disposal removes both the native listener
	// and the subscriber set so a closed window cannot keep receiving events.
	const scheduledSubscribers = new Set();
	const scheduledTaskEvents = getScheduledTasks?.()?.events ?? null;
	const forwardScheduledTaskEvent = event => {
		for (const sender of [...scheduledSubscribers]) {
			if (sender.isDestroyed()) { scheduledSubscribers.delete(sender); continue; }
			try { sender.send('scheduled-task:event', event); }
			catch { scheduledSubscribers.delete(sender); }
		}
	};
	scheduledTaskEvents?.on?.('event', forwardScheduledTaskEvent);
	const scheduledTasks = () => {
		const instance = getScheduledTasks?.();
		if (!instance) throw new Error('Scheduled tasks are not available.');
		return instance;
	};
    const unregisterTaskTools = require('./tools/scheduledTaskTools').registerService(getScheduledTasks?.());
	const context = () => ({ ...mcpManager.getStatus(), ...getToolContext(mcpManager.getTools(null)) });
	const broadcast = () => {
		for (const sender of subscribers) {
			if (sender.isDestroyed()) subscribers.delete(sender);
			else sender.send("mcp:changed", context());
		}
	};
	mcpManager.on("changed", broadcast);
	const selectDirectory = async () => {
		const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
		if (canceled || !filePaths?.length) return null;
		return filePaths[0];
	};
	require('./localEngineFetch').setLocalCapabilityProvider?.((port) => getEngineForPort?.(port) ?? null);
    const attachmentDraftOwners = new WeakMap();
    const handlers = {
        "google:status": () => require('./googleAuth').status(),
        "google:configure": data => require('./googleAuth').configure(data),
        "google:login": () => require('./googleAuth').login(),
        "google:cancel": () => { const auth = require('./googleAuth'); auth.cancel(); return auth.status(); },
        "google:disconnect": () => require('./googleAuth').disconnect(),
        "calendar:local": data => require('./calendarStore').execute(data),
        "calendar:google": data => require('./googleServices').calendar(data),
        "calendar:revision": () => [require('./calendarStore').revision(), require('./googleAuth').revision(), require('./googleAuth').enabled('calendar'), require('./googleServices').revision()],
        "models:capability-overrides": () => require('./capabilityOverrides').readOverrides(),
        "models:save-capability-overrides": ({ target, overrides }) => require('./capabilityOverrides').saveOverrides(target, overrides),
        "engine:capabilities": async ({ modelId }) => {
            const config = getEngineConfig?.(modelId);
            if (!config || config.modelPath !== modelId) throw new Error('Load the selected local model before verifying media support.');
            const capabilities = await require('./modelCapabilities').queryCapabilities(config.port);
            const current = getEngineConfig?.(modelId);
            if (!current || current.port !== config.port || current.modelPath !== modelId) throw new Error('The loaded model changed during capability verification.');
            return capabilities;
        },
        "tokens:history": input => require('./tokenUsage').getTokenHistory(input),
        "tokens:session-cost": input => require('./sessionCosts').getSessionCost(input),
        "tokens:retention": ({ months }) => require('./tokenUsage').setRetention(months),
        // Phase 2.0D spending dashboard. Read-only aggregates over the cost
        // evidence persisted by Phase 2.0C-3; these handlers never estimate a
        // new price and never trigger inference.
        "usage:dashboard": input => require('./spendingDashboard').getDashboard(input),
        "usage:attribution": input => require('./spendingDashboard').getAttribution(input),
        "usage:records": input => require('./spendingDashboard').getRecords(input),
        "usage:pricing-history": input => require('./spendingDashboard').getPricingHistory(input),
        "usage:model-detail": input => require('./spendingDashboard').getModelDetail(input),
        "project:create": input => projects.createProject(input),
        "project:update": async ({ id, ...patch }) => {
            const previous = projects.getProject(id);
            const updated = projects.updateProject(id, patch);
            if (previous.root_path && previous.root_path !== updated.root_path)
                await require("./lspManager").manager.closeRoot(previous.root_path).catch(() => {});
            return updated;
        },
        "project:delete": async ({ id }, _notify, sender) => {
            const previous = projects.getProject(id);
            for (const session of db.prepare('SELECT id FROM sessions WHERE project_id=?').all(id)) {
                const controller = require('./engineManager').activeStreams.get(session.id);
                if (controller && ![...(requests.get(sender)?.values() ?? [])].includes(controller))
                    throw new Error('A workspace conversation is running in another session. Stop it before deleting this workspace.');
            }
            const scheduler = getScheduledTasks?.();
            const taskIds = db.prepare('SELECT id FROM scheduled_tasks WHERE project_id=?').all(id);
            for (const task of taskIds) scheduler?.deleteTask(task.id);
            for (const session of db.prepare('SELECT id FROM sessions WHERE project_id=?').all(id)) {
                await require('./sessionDeletion').deleteConversation(session.id, sender,
                    controller => [...(requests.get(sender)?.values() ?? [])].includes(controller));
            }
            const result = projects.deleteProject(id);
            for (const task of taskIds) {
                db.prepare('DELETE FROM scheduled_task_runs WHERE task_id=?').run(task.id);
                db.prepare('DELETE FROM scheduled_task_changes WHERE task_id=?').run(task.id);
            }
            require('./db').compactAfterDeletion();
            if (previous.root_path) await require("./lspManager").manager.closeRoot(previous.root_path).catch(() => {});
            return result;
        },
        "project:list": () => projects.listProjects(),
        "project:get_by_id": ({ id }) => projects.getProject(id),
        "project:import_files": ({ project_id, file_paths }) => projects.importProjectFiles(project_id, file_paths),
        "project:add_file": ({ project_id, ...file }) => projects.addProjectFile(project_id, file),
        "project:remove_file": ({ id }) => projects.removeProjectFile(id),
        "project:set_pinned": ({ id, is_pinned }) => projects.setProjectPinned(id, is_pinned),
        // Scheduled tasks are fully main-process owned. Every payload is
        // validated again in scheduledTasks before touching SQLite; these
        // handlers only shuttle data and never trust a renderer-supplied id
        // for anything except lookup.
        "local-task-background:get": () => require('./localTaskBackground').read(),
        "local-task-background:save": patch => require('./localTaskBackground').save(patch),
        "scheduled-task:list": input => scheduledTasks().listTasks(input ?? {}),
        "scheduled-task:get": ({ id } = {}) => {
            const task = scheduledTasks().getTask(id);
            if (!task) throw new Error('Scheduled task not found.');
            return task;
        },
        "scheduled-task:history": input => scheduledTasks().listRuns(input ?? {}),
        "scheduled-task:create": input => scheduledTasks().createTask(input),
        "scheduled-task:update": ({ id, ...patch } = {}) => scheduledTasks().updateTask(id, patch),
        "scheduled-task:pause": ({ id } = {}) => scheduledTasks().pauseTask(id),
        "scheduled-task:resume": ({ id } = {}) => scheduledTasks().resumeTask(id),
        "scheduled-task:delete": ({ id } = {}) => scheduledTasks().deleteTask(id),
        "scheduled-task:run-now": ({ id } = {}) => scheduledTasks().runNow(id),
        "scheduled-task:archive": ({ id } = {}) => scheduledTasks().archiveTask(id),
        "scheduled-task:restore": ({ id } = {}) => scheduledTasks().restoreTask(id),
        "scheduled-task:change-next": ({ id, ...options } = {}) => scheduledTasks().changeNextRun(id, options),
        "scheduled-task:preview": input => scheduledTasks().previewSchedule(input),
        "scheduled-task:cancel": input => scheduledTasks().cancelRun(input ?? {}),
        "scheduled-task:subscribe": (_input, _notify, sender) => {
            if (!sender || sender.isDestroyed()) throw new Error('Invalid scheduled-task subscriber.');
            scheduledSubscribers.add(sender);
            sender.once('destroyed', () => scheduledSubscribers.delete(sender));
            return { subscribed: true };
        },
        "skills:list": () => skills.listSkills(),
        "skills:save": input => skills.saveSkill(input),
        "skills:delete": ({ id }) => skills.removeSkill(id),
        // Electron's native picker cannot be a file and a directory selector at
        // the same time: on Linux, listing both properties opens a folder picker,
        // so .md/.zip files cannot be chosen. File and folder imports are
        // therefore separate picker modes over the same skills.importSkill path.
        "skills:import": ({ projectId = null, kind = 'file' }, _notify, sender) => {
            const options = kind === 'folder'
                ? { properties: ['openDirectory'] }
                : { properties: ['openFile'], filters: [{ name: 'Skills', extensions: ['md', 'zip'] }] };
            const result = dialog.showOpenDialogSync(options);
            return result?.[0] ? skills.importSkill(result[0], projectId) : null;
        },
        "chat:export": payload => require('./exportService').exportChat(payload, { dialog }),
        "shell:open-path": async filePath => {
            validateLocalPath(filePath);
            const error = await shell.openPath(filePath);
            if (error) throw new Error(error);
        },
        // A markdown link's destination is a chat-relative reference until this
        // process resolves it: only main knows the session's project root, so
        // the same href opens different files in casual and workspace chat.
        "chat:open-path": async ({ path: target, sessionId } = {}) => {
            const resolved = require('./chatPath').resolveChatPath(target, sessionId);
            const error = await shell.openPath(resolved);
            if (error) throw new Error(error);
            return resolved;
        },
        "cloud:get": () => getCloudProviders(),
        "cloud:model-metadata": () => require("./cloudProviders").getCloudModelMetadata(),
        "cloud:defaults:get": () => {
            const defaults = getCloudProviderDefaults();
            return { defaultImageProviderId: defaults.default_image_provider_id || '',
                defaultVideoProviderId: defaults.default_video_provider_id || '' };
        },
        "cloud:defaults:save": input => {
            if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid media provider defaults.');
            const patch = {};
            if (Object.hasOwn(input, 'defaultImageProviderId')) patch.default_image_provider_id = input.defaultImageProviderId;
            if (Object.hasOwn(input, 'defaultVideoProviderId')) patch.default_video_provider_id = input.defaultVideoProviderId;
            saveCloudProviderDefaults(patch);
            return { success: true };
        },
        "cloud:models": input => fetchCloudModels(input),
        "cloud:save": input => saveCloudProvider(input),
        "cloud:delete": id => deleteCloudProvider(id),
        "config:set-git-identity": identity => require('./configStore').saveConfig({ gitIdentity: require('./gitIdentity').validateIdentity(identity) }),
        "config:network-status": () => require('./configStore').getWorkspaceNetworkStatus(),
        "config:set-workspace-network": value => require('./configStore').setWorkspaceNetwork(value),
        "config:get": () => require('./configStore').getConfig(),
        "config:set-engine-paths": ({ paths }) => {
            const next = require('./enginePaths').normalizeEnginePaths(paths);
            for (const [kind, location] of Object.entries(next)) if (location) require('./basaltEngine').resolveInstalledEngine(kind, location);
            return require('./configStore').saveConfig({ enginePaths: next });
        },
        "config:set-idle-timeout": minutes => {
            const config = require('./configStore').saveConfig({ engineIdleTimeoutMinutes: minutes });
            onIdleTimeoutChanged?.();
            return config;
        },
        "dialog:selectDirectory": selectDirectory,
        "config:pick-directory": selectDirectory,
        "config:set-runtime-paths": ({ paths }) => require('./configStore').saveConfig({ extraReadOnlyRuntimePaths: paths }),
        "config:set-model-directory": ({ directory }) => require('./configStore').setModelDirectory(directory),
        "config:migrate-app-data": ({ directory }) => require('./dataMigration').migrateAppData(directory),
        "avatars:get": () => {
            const row = require('./db').db.prepare("SELECT value_json FROM app_settings WHERE key = 'avatar-settings'").get();
            return row ? JSON.parse(row.value_json) : null;
        },
        "avatars:save": settings => {
            if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Invalid avatar settings.');
            const json = JSON.stringify(settings);
            if (json.length > 20 * 1024 * 1024) throw new Error('Avatar settings are too large.');
            require('./db').db.prepare("INSERT INTO app_settings(key, value_json) VALUES ('avatar-settings', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json").run(json);
            return settings;
        },
        "background:get": () => require('./backgroundSettings').getBackgroundSettings(),
        "background:set-opacity": ({ opacity }) => require('./backgroundSettings').setBackgroundOpacity(opacity),
        "background:remove": () => require('./backgroundSettings').removeBackgroundImage(),
        // The picker runs in main so the chosen file can be copied into the
        // managed backgrounds directory before its path is ever trusted.
        "background:pick": () => {
            const result = dialog.showOpenDialogSync({
                properties: ['openFile'],
                filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'ico'] }],
            });
            if (!result?.[0]) return null;
            return require('./backgroundSettings').adoptBackgroundImage(result[0]);
        },
        "permission-modes:list": () => require('./customPermissions').list().map(({id,label})=>({id,label})),
        "permission-modes:get": () => require('./customPermissions').catalog(),
        "permission-modes:save": input => require('./customPermissions').save(input),
        "permission-modes:delete": ({ id }) => require('./customPermissions').remove(id),
        "tool-profiles:get": ({ sessionId = null, chatType = 'casual', projectId = null } = {}) => require('./toolProfileCatalog').view(sessionId, chatType, projectId),
        "tool-profiles:preview": value => require('./toolProfileCatalog').preview(value),
        "tool-profiles:save": value => require('./toolProfiles').saveCustom(value),
        "tool-profiles:delete": ({ id }) => require('./toolProfiles').remove(id),
        "tool-profiles:default": ({ chatType, id, projectId = null }) => require('./toolProfiles').saveDefault(chatType, id, projectId),
        "tool-profiles:select": ({ sessionId, id }) => require('./toolProfiles').saveSelection(sessionId, id),
        "settings:profiles": () => profiles.getProfileSettings(),
        "settings:save-profile": ({ modelPath, patch }) => profiles.saveProfileSettings(modelPath, patch),
        "settings:save-memory": ({ sessionId, modelId, patch }) => profiles.saveSessionMemorySettings(sessionId, modelId, patch),
        "settings:effective": ({ sessionId, modelPath }) => profiles.getSessionSettings(sessionId, modelPath),
        // Capability view for the composer. It resolves the saved intent against
        // the actual target so the UI only offers controls this model can honor;
        // unsupported values come back as warnings, never as a coerced setting.
        "reasoning:capabilities": async ({ sessionId, modelId, activeChatProvider } = {}) => {
            const target = validateChatProvider(activeChatProvider);
            const config = target.type === 'local' ? getEngineConfig?.(modelId) : null;
            const resolution = await reasoningRuntime.resolveChatReasoning({
                sessionId: sessionId ?? null,
                modelId,
                target,
                localModel: target.type === 'local' ? getLocalModelMetadata(modelId) : null,
                contextSize: target.type === 'local' ? config?.activeModelConfig?.contextLength ?? null : null,
            });
            return reasoningRuntime.describeResolution(resolution);
        },
		"agents:save-session-prompt": ({ sessionId, prompt, modelId }) =>
			agents.saveSessionPrompt(sessionId, prompt, modelId),
		"agents:list": () => agents.listAgents(),
		"agents:create": (input) => agents.createAgent(input),
		"agents:update": ({ id, agent }) => agents.updateAgent(id, agent),
		"agents:duplicate": ({ id }) => agents.duplicateAgent(id),
		"agents:delete": ({ id }) => agents.deleteAgent(id),
		"agents:session": ({ sessionId }) => agents.getSessionAgent(sessionId),
		"agents:apply": ({ sessionId, agentId, modelId } = {}) => {
            // Draft selection is returned to the renderer without a DB transaction.
            if (sessionId == null || sessionId === '') return agents.applyAgent(null, agentId, modelId);
            return agents.applyAgent(sessionId, agentId, modelId);
        },
		"sampling:get": ({ sessionId, modelId }) =>
			sessionId ? getSessionSamplingParams(sessionId, modelId) : { ...profiles.getSessionSettings(null, modelId), overrides: {} },
		"sampling:save": ({ sessionId, modelId, params }) =>
			sessionId
				? saveSessionSamplingParams(sessionId, modelId, params)
				: { params: saveGlobalSamplingParams(params) },
		"rag:get-settings": () => getRagSettings(),
		"rag:save-settings": (settings) => saveRagSettings(settings),
		"rag:index": async ({ requestId, attachments, sessionId }, notify, sender) => {
			if (typeof requestId !== "string" || !requestId || !Array.isArray(attachments))
				throw new Error("Invalid indexing request.");
			if (requests.get(sender)?.size)
				throw new Error("Wait for the current chat or indexing operation.");
			const controller = new AbortController();
			requests.set(sender, new Map([[requestId, controller]]));
			const abort = () => controller.abort(cancellationReason('renderer-destroyed'));
			sender.once("destroyed", abort);
			try {
                notify({ type: "indexing", progress: null });
				return await indexDocuments(attachments.map(file=>file.version_id ? require("./attachmentStore").authorize(file,sessionId) : file), {
					signal: controller.signal,
					onProgress: (progress) => notify({ type: "indexing", ...progress }),
				});
			} finally {
                notify({ type: "indexing", progress: null });
				sender.removeListener("destroyed", abort);
				requests.delete(sender);
			}
		},
		"app:get-settings": () => getAppSettings(),
		// The sub-agent model is its own setting (not part of app:get-settings):
		// it is a model selection, validated against the saved cloud providers,
		// and it decides what a spawned child runs on (see
		// ./subagents/modelSelection.js). null = follow the chat's model.
		"subagent:get-role-models": () => require('./subagents/modelSelection').getRoleModels(),
        "subagent:save-role-model": args => require('./subagents/modelSelection').saveRoleModel(args),
        "subagent:local-models": () => getDelegationLocalModels(),
        "subagent:get-model": () => require("./subagents/modelSelection").getSubagentModel(),
        'crew:message': ({ crewId, recipient, message } = {}) => {
          const state = require('./crew').display(crewId);
          if (!state.found) throw new Error('Crew not found.');
          const row = require('./db').db.prepare('SELECT session_id FROM crews WHERE id=?').get(crewId);
          return require('./crew').execute(row.session_id,{operation:'message',recipient,message});
        },
        'crew:cancel': ({ crewId, taskId } = {}) => require('./crew').cancelDisplay(crewId, taskId),
        'crew:inspect': ({ crewId } = {}) => require('./crew').display(crewId),
        'crew:restore': ({crewId,runId,preview=true,checkpointId}={}) => {
            const row=require('./db').db.prepare('SELECT session_id FROM crews WHERE id=?').get(crewId);
            if(!row)throw new Error('Crew not found.');
            const root=require('node:fs').realpathSync(sessionProject(row.session_id).root_path);
            const isActive=()=>standaloneDelegation||[...activeStreams.keys()].some(id=>{const project=sessionProject(id);try{return project?.root_path&&require('node:fs').realpathSync(project.root_path)===root;}catch{return false;}});
            return require('./crewRecovery').restore(crewId,runId,{preview,checkpointId,isActive});
        },
        'crew:release-recovery': ({crewId,runId}={})=>require('./crewRecovery').release(crewId,runId,standaloneDelegation||activeStreams.size>0),
		"subagent:save-model": (selection) => require("./subagents/modelSelection").saveSubagentModel(selection),
        'approval-reviewer:get-model': () => require('./subagents/modelSelection').getApprovalReviewerModel(),
        'approval-reviewer:save-model': selection => require('./subagents/modelSelection').saveApprovalReviewerModel(selection),
		// Cumulative task token budgets (Automatic default, optional Custom
		// hard limits). Same standalone settings pattern as the model above.
		"subagent:get-budgets": () => {
			const budgets = require("./subagents/budgetSettings").getBudgetSettings();
			return { settings: budgets, policy: require("./subagents/budgets").describeAutoPolicy() };
		},
		"subagent:save-budgets": (patch) => {
			const budgets = require("./subagents/budgetSettings").saveBudgetSettings(patch);
			return { settings: budgets, policy: require("./subagents/budgets").describeAutoPolicy() };
		},
		// Read-only child transcript for the activity modal. The runtime is
		// in-memory, so unknown ids (e.g. after a restart) report found:false
		// instead of throwing; the UI renders that as "no longer available".
        "subagent:control": (args, _notify, sender) => {
            const sessionId = args.parentSessionId;
            const controller = activeStreams.get(sessionId);
            const runId = controller?.runId;
            if (controller) resolveSteeringRun({sessionId,runId,sender});
            return require('./subagents/liveControl').command(args,(target,text)=>{
                if (!controller) return;
                try {
                    const {record} = runSteering.submitSteering({sessionId,runId,
                        content:'User instruction already queued for '+target+'. Coordinate remaining work accordingly. Do not repeat the assignment.\n'+text,
                        idempotencyKey:require('node:crypto').randomUUID()});
                    require('./crewCollaboration').wakeForSteering(sessionId,runId);
                    emitSteeringUpdates(sender,[record],{includeContent:true});
                } catch (error) { console.warn('Could not mirror worker steering to lead:',error.message); }
            });
        },
		"subagent:get-transcript": ({ childSessionId, summaryOnly } = {}) =>
			require("./subagents").getChildTranscript(childSessionId, { summaryOnly: summaryOnly === true }),
		// Phase 1.3C continuation control (minimal contract; Phase 1.5 will build
		// the UI on top of exactly these calls). Authorization is the owning
		// parentSessionId, enforced inside the runtime for every mutating call.
		// `renew-budget` and `continue` reject/return structured results rather
		// than silently doing nothing.
		"subagent:describe": ({ childSessionId } = {}) =>
			require("./subagents").describeChild(childSessionId),
		// Phase 1.5 minimal child controls: interrupt stops the active turn at a
		// safe boundary and keeps the child resumable (never a cancellation).
		"subagent:interrupt": ({ childSessionId, parentSessionId } = {}) =>
			require("./subagents").interrupt(childSessionId, { parentSessionId }),
		"subagent:continuation-status": ({ childSessionId, parentSessionId } = {}) =>
			require("./subagents").continuationStatus(childSessionId, { parentSessionId }),
		"subagent:renew-budget": ({ childSessionId, parentSessionId, renewal, reason } = {}) =>
			require("./subagents").renewChildBudget(childSessionId, renewal ?? {}, { parentSessionId, reason }),
		"subagent:continue": ({ childSessionId, parentSessionId, renewal, message, allowCancelled, allowTimedOut } = {}, _notify, sender) => {
            const child = require('./subagents/sessionManager').getSession(childSessionId);
            if (!child || child.parentSessionId !== parentSessionId) throw new Error('Only the owning parent session may control this child.');
            claimChild(child, sender);
            require('./subagents/workerContext').setApprovalRouter(child, childApprovalRouter(sender, parentSessionId));
            return require("./subagents").continueChild(childSessionId, { parentSessionId, renewal, message, allowCancelled, allowTimedOut });
        },
		"subagent:list-recoverable": ({ parentSessionId } = {}) =>
			require("./subagents").listRecoverableChildren({ parentSessionId }),
		"subagent:recover": ({ childSessionId, parentSessionId, engine } = {}, _notify, sender) => {
            const live = require('./subagents/sessionManager').getSession(childSessionId);
            if (live) {
                if (live.parentSessionId !== parentSessionId) throw new Error('Only the owning parent session may recover this child.');
                claimChild(live, sender);
            }
            const result = require("./subagents").recoverChild(childSessionId, { parentSessionId, engine, verifyOwner: true });
            const child = require('./subagents/sessionManager').getSession(childSessionId);
            claimChild(child, sender);
            require('./subagents/workerContext').setApprovalRouter(child, childApprovalRouter(sender, parentSessionId));
            return result;
        },
		// Workspace file recovery (Phase 3 UI). Every handler resolves the
		// chat session to its project workspace first; checkpoint ids are
		// then gated to that workspace root inside recoveryStore, so a
		// renderer-supplied id can never reach another workspace's files.
		// Restore additionally refuses while the chat has an active run.
		"recovery:overview": ({ sessionId } = {}) =>
			require("./recoveryIpc").recoveryOverview(sessionId),
		"recovery:history": ({ sessionId, limit } = {}) =>
			require("./recoveryIpc").recoveryHistory(sessionId, limit),
		"recovery:detail": ({ sessionId, checkpointId } = {}) =>
			require("./recoveryIpc").recoveryDetail(sessionId, checkpointId),
		"recovery:preview": ({ sessionId, checkpointId, paths, force } = {}) =>
			require("./recoveryIpc").recoveryPreview(sessionId, checkpointId, { paths, force }),
		"recovery:restore": async ({ sessionId, checkpointId, paths, force, allowRisky } = {}) =>
			require("./recoveryIpc").recoveryRestore(sessionId, checkpointId, { paths, force, allowRisky },
				activeStreams.has(sessionId) || standaloneDelegation),
		"recovery:pin": ({ sessionId, checkpointId, pinned } = {}) =>
			require("./recoveryIpc").recoveryPin(sessionId, checkpointId, pinned),
		// Diff review (UI-only reads + checkpoint-backed single-file revert
		// through the standard preview/restore path). No new destructive
		// primitives: revert reuses recovery:preview/recovery:restore below.
		"workspace:repository-info": ({ projectId } = {}) =>
			require("./workspaceExplorer").repositoryInfo(projectId),
		"workspace:git-summary": ({ projectId } = {}) =>
			require("./workspaceExplorer").gitSummary(projectId),
		"workspace:git-status": ({ projectId } = {}) =>
			require("./workspaceExplorer").gitStatus(projectId),
		"workspace:search-text": ({ projectId, query, matchCase } = {}, onProgress) =>
			require("./workspaceExplorer").searchText(projectId, query, matchCase, onProgress),
		"workspace:search-files": ({ projectId, query } = {}, onProgress) =>
			require("./workspaceExplorer").searchFiles(projectId, query, onProgress),
		"workspace:list-directory": ({ projectId, relativePath } = {}) =>
			require("./workspaceExplorer").listDirectory(projectId, relativePath),
		"workspace:resolve-preview-file": ({ projectId, href } = {}) =>
			require("./workspaceExplorer").resolvePreviewFile(projectId, href),
		"workspace:reveal-file": ({ projectId, relativePath } = {}) =>
			require("./workspaceExplorer").revealFile(projectId, relativePath),
		"workspace:rename-entry": ({ projectId, relativePath, name } = {}) =>
			require("./workspaceExplorer").renameEntry(projectId, relativePath, name),
		"workspace:delete-entry": ({ projectId, relativePath } = {}) =>
			require("./workspaceExplorer").deleteEntry(projectId, relativePath),
		"workspace:write-file": ({ projectId, relativePath, content, expectedContent } = {}) =>
			require("./workspaceExplorer").writeFile(projectId, relativePath, content, expectedContent),
		"workspace:read-file": ({ projectId, relativePath } = {}) =>
			require("./workspaceExplorer").readFile(projectId, relativePath),
		"recovery:changed-files": ({ sessionId, includeCounts } = {}) =>
			require("./recoveryIpc").recoveryChangedFiles(sessionId, { includeCounts }),
		"recovery:file-diff": ({ sessionId, relPath } = {}) =>
			require("./recoveryIpc").recoveryFileDiff(sessionId, relPath),
		"recovery:covering-checkpoint": ({ sessionId, relPath } = {}) =>
			require("./recoveryIpc").recoveryCoveringCheckpoint(sessionId, relPath),
		"recovery:stats": () => require("./recoveryIpc").recoveryStats(),
		"recovery:prune": () => require("./recoveryIpc").recoveryPrune(),
		"settings:set-notification-prefs": prefs => saveNotificationPrefs(prefs),
		"app:save-settings": (settings) => {
			const previousMode = getAppSettings().mcpMode;
			const saved = saveAppSettings(settings);
            if (settings.browserConcurrency !== undefined || settings.childTabLimit !== undefined)
                require('./browserPane').updateLimits(saved);
			if (saved.mcpMode !== previousMode) broadcast();
			return saved;
		},
		"mcp:get-config": () => mcpManager.getConfig(),
		"mcp:save-config": (config) => mcpManager.saveConfig(config),
		"mcp:get-status": async () => {
			await mcpManager.init();
			return context();
		},
		"mcp:get-tools": async () => {
			await mcpManager.init();
			return getToolContext(mcpManager.getTools(null));
		},
		"mcp:set-server-enabled": async ({ serverName, enabled }) => {
			const config = await mcpManager.setServerEnabled(serverName, enabled);
			return { ...context(), config };
		},
		"mcp:set-tool-enabled": async ({ name, toolName, serverName, enabled }) => {
			const config = await mcpManager.setToolEnabled(toolName ?? name, enabled, serverName);
			return { ...context(), config };
		},
		"mcp:set-all-tools-enabled": async ({ serverName, enabled }) => {
			const config = await mcpManager.setAllToolsEnabled(serverName, enabled);
			return { ...context(), config };
		},
        "loop:respond": ({ requestId, action }, _notify, sender) => {
            if (!['continue', 'stop'].includes(action)) throw new Error('Invalid loop action.');
            requests.get(sender)?.get(requestId)?.resumeLoop?.(action === 'continue');
        },
        "tool-rules:list": ({ projectId, sessionId }) => require('./rememberedToolRules').list(projectId, sessionId),
        "tool-rules:delete": ({ projectId, id, sessionId }) => require('./rememberedToolRules').remove(projectId, id, sessionId),
        "tool-rules:delete-all": ({ projectId }) => require('./rememberedToolRules').removeAll(projectId),
        "engine:list-tool-approvals": ({ sessionId }, _notify, sender) => require('./toolApprovalQueue').list(sender, sessionId),
        "engine:tool-approval-shown": ({ approvalId }, _notify, sender) => require('./toolApprovalQueue').markShown(sender, approvalId),
        "engine:defer-tool-approvals": ({ sessionId }, _notify, sender) => require('./toolApprovalQueue').deferRun(sender, sessionId),
        "engine:dismiss-deferred-approval": ({ sessionId, approvalId }) => require('./toolApprovalQueue').dismiss(sessionId, approvalId),
        "engine:tool-approval-response": ({ requestId, approvalId, action, choice }, _notify, sender) => {
            action = choice ?? action;
            if (!['allow', 'deny', 'chat', 'project', 'defer'].includes(action)) throw new Error('Invalid tool approval action.');
            const finish = requests.get(sender)?.get(requestId)?.toolApprovals?.get(approvalId);
            if (!finish) throw new Error('Tool approval is no longer pending.');
            finish(action);
        },
        "engine:ask-user-response": ({ requestId, questionId, answer }, _notify, sender) => {
            if (typeof requestId !== 'string' || typeof questionId !== 'string' ||
                typeof answer !== 'string' || !answer.trim() || answer.length > 10000 || answer.includes('\0'))
                throw new Error('Invalid answer.');
            const finish = requests.get(sender)?.get(requestId)?.pendingQuestions?.get(questionId);
            if (!finish) throw new Error('Question is no longer pending.');
            finish(answer.trim());
            return { accepted: true };
        },
        "engine:recovery-response": async ({ requestId, decisionId, action, modelId: switchModelId }, _notify, sender) => {
            const pending = requests.get(sender)?.get(requestId)?.providerDecision;
            if (!pending || pending.id !== decisionId || !['retry', 'stop', 'switch'].includes(action) ||
                (action === 'retry' && !pending.canRetry)) throw new Error('Recovery choice is no longer available.');
            if (action === 'switch') {
                const selection = await pending.switchModel(switchModelId);
                pending.finish(selection);
            } else pending.finish(action);
        },
        "engine:tool-limit-response": ({ requestId, action }, _notify, sender) => {
            if (!['allow', 'deny'].includes(action)) throw new Error('Invalid tool limit action.');
            requests.get(sender)?.get(requestId)?.resolveToolLimit?.(action === 'allow');
        },
		"engine:cancel-chat": ({ requestId, reason }, _notify, sender) => {
			requests.get(sender)?.get(requestId)?.abort(cancellationReason(reason === 'chat-closed' ? 'chat-closed' : 'user-cancelled'));
		},
		"engine:cancel-session": async ({ sessionId }, _notify, sender) => {
			const controller = activeStreams.get(sessionId);
			if (controller && ![...(requests.get(sender)?.values() ?? [])].includes(controller)) throw new Error('This sender does not own the run.');
            await require('./backgroundCommands').terminateSession(sessionId);
            controller?.abort(cancellationReason('user-cancelled'));
		},
		// Phase 2.1 live steering. Every mutation resolves the executing run from
		// trusted in-memory state and requires the calling sender to own it; the
		// renderer cannot steer a run by guessing a session or steering id.
		"engine:set-permission-mode": async ({ sessionId, permissionMode }, _notify, sender) => {
            if (typeof sessionId !== 'string' || !sessionId) throw new Error('Invalid session.');
            const controller = activeStreams.get(sessionId);
            if (controller && ![...(requests.get(sender)?.values() ?? [])].includes(controller)) throw new Error('This sender does not own the run.');
            await require('./lspExecutionContext').setMode(sessionId, permissionMode);
            for (const finish of [...(controller?.toolApprovals?.values() ?? [])]) finish(false);
            for (const pending of requests.get(sender)?.values() ?? []) {
                if (pending.childApprovalSessionId === sessionId)
                    for (const finish of [...(pending.toolApprovals?.values() ?? [])]) finish(false);
            }
            return { success: true };
        },
        "steering:submit": ({ sessionId, runId, content, idempotencyKey, responseSurface }, _notify, sender) => {
			const {controller} = resolveSteeringRun({ runId, sessionId, sender });
			const result = runSteering.submitSteering({ sessionId, runId, content, idempotencyKey });
            if (!result.duplicate && responseSurface === 'floating')
                (controller.floatingSteers ??= new Set()).add(result.record.id);
			require('./backgroundCommands').wake(runId);
			require('./crewCollaboration').wakeForSteering(sessionId, runId);
			emitSteeringUpdates(sender, [result.record], { includeContent: true });
			return result;
		},
		"steering:active": ({ sessionId } = {}, _notify, sender) => {
			if (typeof sessionId !== 'string' || !sessionId) throw new Error('Invalid session.');
			const controller = activeStreams.get(sessionId);
			if (!controller) return null;
			const entry = controller.runId ? steeringRuns.get(controller.runId) : null;
			if (!entry || entry.sender !== sender) return null;
			return { sessionId, runId: entry.runId };
		},
		"steering:history": ({ sessionId, limit } = {}) => {
			if (typeof sessionId !== 'string' || !sessionId) throw new Error('Invalid session.');
			// A session id is minted in the renderer when a tab opens, but the
			// row is only persisted once the first message is sent. Asking for
			// the steering history of a not-yet-persisted session is therefore a
			// normal startup condition, not an error: the steering table is
			// keyed by session id and cannot hold rows for a session that does
			// not exist, so the correct answer is an empty history. Throwing
			// here only produced a spurious unhandled-rejection log at startup.
			return runSteering.getSteeringHistory(sessionId, limit);
		},
		"steering:cancel": ({ sessionId, runId, steeringId }, _notify, sender) => {
			resolveSteeringRun({ runId, sessionId, sender });
			const existing = runSteering.getSteering(sessionId, steeringId);
			if (!existing || existing.runId !== runId) throw new Error('Steering instruction not found.');
			const record = runSteering.cancelSteering({ sessionId, steeringId });
			emitSteeringUpdates(sender, [record]);
			return record;
		},
		"engine:chat": async ({ requestId, modelId, messages, sessionId, displayName, modelName, activeChatProvider, permissionMode, responseSurface = 'main', recoveryContinuation = false, resumeMessageId = null, messageId = requestId }, notify, sender, emitActivity = () => {}) => {
            const { db } = require('./db');
            if (sessionId) require('./sessionDeletion').assertAvailable(sessionId);
            let sessionTime, missingFiles = [], activeImageIds;
            const resumeRow = resumeMessageId == null ? null : db.prepare("SELECT * FROM messages WHERE id = ? AND session_id = ?").get(resumeMessageId, sessionId);
            if (resumeMessageId != null && (!resumeRow || resumeRow.status !== 'interrupted' || !resumeRow.run_id ||
                db.prepare('SELECT active_leaf_id FROM sessions WHERE id = ?').get(sessionId)?.active_leaf_id !== resumeRow.id))
                throw new Error('This response cannot be resumed.');
            if (resumeRow) {
                recoveryContinuation = true;
                messageId = resumeRow.id;
            }
            const rebuildStoredHistory = async () => {
                const stored = require('./sessionManager').getActiveMessages(sessionId);
                sessionTime = require('./baseSystemPrompt').localSessionTime(stored);
                const files = stored.flatMap(row => row.attachments ?? []);
                activeImageIds = new Set(files.filter(file => !file.omitted && file.mime_type.startsWith('image/')).map(file => file.id));
                missingFiles = files
                  .filter(require('./attachmentStore').missingInRequest)
                  .map(file => file.name || require('./fileUploads').attachmentName(file.file_path));
                const localHistory = validateChatProvider(activeChatProvider).type === 'local';
                const runtime = localHistory ? getEngineConfig?.(modelId) : null;
                if (runtime?.modelPath && runtime.modelPath !== modelId) throw new Error('The selected local model is no longer loaded.');
                const contextWindowLimit = runtime?.activeModelConfig?.contextLength;
                const attachmentTokens = localHistory ? await require('./promptBuilder').measureAttachmentTokens(stored,
                    { modelId, contextWindowLimit, port: runtime?.port }) : undefined;
                if (stored.length) messages = rebuildChatMessages({ sessionId, modelId,
                    localHistory, contextWindowLimit, attachmentTokens,
                    excludeMessageIds: !resumeRow && stored.some(message => message.id === messageId && message.role === 'assistant') ? [messageId] : [],
                    userText: stored.filter(message => message.role === 'user').at(-1)?.content ?? '' });
            };
            if (sessionId && !sender.prepareScheduledMessages) await rebuildStoredHistory();
            const cutoffNotice = /\n*\[System: Task incomplete: (output-truncated|context-overflow|incomplete-tool-call|provider-error)\.\]\s*$/;
            const resumedCutoff = cutoffNotice.test(resumeRow?.content ?? '');
            if (resumedCutoff) {
                messages = messages.map(message => message.role === 'assistant' && typeof message.content === 'string'
                    ? { ...message, content: message.content.replace(cutoffNotice, '') } : message);
                messages.push({ role: 'system', content: 'Continue from the saved response and committed tool results. Continue any partial visible answer without repeating it. Do not repeat completed tool operations, and verify actual effects before retrying any operation with an unknown outcome.' });
            } else if (recoveryContinuation) {
                messages.push({ role: 'system', content: 'Continue the interrupted task using the saved conversation and tool observations. Some operations may have been interrupted by process shutdown. Inspect their actual effects before proceeding. Never automatically repeat a tool operation whose outcome is unknown. Ask the user when its effects cannot be verified. Complete the original user request.' });
            }
            if (resumeRow) {
                const intent = require('./restartIntent').restartIntent(require('./executionSteps').readExecutionSteps(resumeRow));
                if (intent) messages.push(intent);
            }
            const project = sessionProject(sessionId);
            permissionMode = effectiveMode(permissionMode, project);
            let target = validateChatProvider(activeChatProvider);
            let cloud = target.type === "cloud";
            let fetchImpl = cloud ? createCloudFetch(target, { cacheIdentity: sessionId, retry: true, onRetry: recovery => notify({ type: 'recovery', sessionId, recovery }) }) : localEngineFetch;
			let executionSteps = resumeRow ? require("./executionSteps").readExecutionSteps(resumeRow) : [];
            const childSessionsByToolCall = new Map();
            const gitCommitReviewsByToolCall = new Map();
            const savedRulesByToolCall = new Map();
            const savedResponse = resumedCutoff ? resumeRow.content.replace(cutoffNotice, '') : resumeRow?.content ?? '';
            let content = savedResponse;
            const contentChunks = [];
            const materializeContent = () => {
                if (contentChunks.length) {
                    content += contentChunks.join('');
                    contentChunks.length = 0;
                }
                return content;
            };
            if (!(typeof messageId === "string" && messageId.length > 0) && !Number.isSafeInteger(messageId)) throw new Error("Invalid message ID.");
			let currentStats = null; // Never reuse a previous turn's final stats.
			let stoppedByLimit = false;
            let soundLimitTimedOut = false;
			let stoppedByCircuitBreak = false;
            let incompleteTask = null;
            let stopReason = null;
            let stopDetail = null;
            let turnLifecycle = null;
			if (
				typeof requestId !== "string" ||
				!requestId ||
				typeof modelId !== "string" ||
				!Array.isArray(messages)
			)
				throw new Error("Invalid chat request.");
			if (displayName != null && (typeof displayName !== "string" || !displayName.trim() || displayName.includes("\0"))) throw new Error("Invalid display name.");
            const capturedAgent = agents.getSessionAgent(sessionId);
            const capturedDisplayName = displayName ?? (typeof modelName === "string" && modelName.trim() ? modelName : modelId).split(/[\\/]/).pop().replace(/\.gguf$/i, "");
			const streamKey = sessionId || `request:${requestId}`;
			if (standaloneDelegation || activeStreams.has(streamKey) || requests.get(sender)?.has(requestId))
				throw Object.assign(new Error('This session is already running.'), { code: 'SESSION_BUSY' });
			const controller = new AbortController();
            require('./toolApprovalQueue').beginRun(sender, sessionId);
			// The run id is minted in the main process. It is the only handle a
			// steering submission may target; the renderer learns it from the
			// generating status event.
			const runId = resumeRow?.run_id ?? require('node:crypto').randomUUID();
			controller.runId = runId;
            let closeApprovalReview = () => {};
            require('./deferredRunActions').begin(sessionId, runId);
            notify({ type: 'run-started', runId });
            let settleRun;
            controller.settled = new Promise(resolve => { settleRun = resolve; });
            const lspExecutionContext = require('./lspExecutionContext').createContext(sessionId, permissionMode, runId);
            const backgroundProject = require('./toolPermissions').sessionProject(sessionId);
            let backgroundNormalCompletion = false;
            const backgroundContext = backgroundProject?.root_path ? { runId, sessionId, workspace: require('node:fs').realpathSync(backgroundProject.root_path) } : null;
            if (backgroundContext) require('./backgroundCommands').openRun({ ...backgroundContext, signal: controller.signal });
            const backgroundUpdate = record => {
                if (record.session_id === sessionId && record.workspace === backgroundContext?.workspace && !sender.isDestroyed()) sender.send('session:background-command', { sessionId, record });
            };
            if (backgroundContext) require('./backgroundCommands').events.on('change', backgroundUpdate);
			const active = requests.get(sender) ?? new Map();
			active.set(requestId, controller);
			requests.set(sender, active);
			activeStreams.set(streamKey, controller);
			if (sessionId) {
				steeringRuns.set(runId, { runId, sessionId, sender, controller });
				sender.send('engine:stream-status', { sessionId, status: 'generating', runId });
			}
			const abort = () => controller.abort(cancellationReason('renderer-destroyed'));
			sender.once("destroyed", abort);
            if (sessionId) require('./mainChatCompaction').bindSource(controller, sessionId, resumeRow?.id ?? null);
            let persistence;
			let persistTimer = null;
            let persistedToolBoundary = "";
			const persist = (status = "in_progress", immediate = false) => {
                // An overflow before any generated data must not leave a blank
                // assistant row on every attempt. Existing real output persists.
                if (!persistence && sessionId && (materializeContent() || executionSteps.length || currentStats || (stopReason && stopReason !== 'context-overflow'))) {
                    persistence = require('./engineManager').createMessagePersistence({ sessionId, modelId, modelName,
                        displayName: capturedDisplayName, agentName: capturedAgent?.name, agentAvatarUrl: capturedAgent?.avatar_url ?? null, runId, resumeMessageId: resumeRow?.id ?? null });
                    notify({ type: 'message-created', messageId: persistence.messageId });
                }

				if (status === "in_progress" && !immediate) {
					if (persistTimer === null) persistTimer = setTimeout(() => {
						persistTimer = null;
						persistence?.update({ content: materializeContent(), executionSteps, stats: currentStats, status: "in_progress" });
					}, 1000);
					return;
				}
				if (persistTimer !== null) clearTimeout(persistTimer);
				persistTimer = null;
				persistence?.update({ content: materializeContent(), executionSteps, stats: currentStats, status, stopReason, stopDetail });
			};
            const finishEngineRequest = cloud ? undefined : beginEngineRequest?.(modelId);
			let turnLease = null;
			try {
                if (sender.prepareScheduledMessages) {
                    messages = sender.prepareScheduledMessages();
                    if (sessionId) await rebuildStoredHistory();
                }
                // A local turn holds the model for its whole duration — every
                // generation and every tool call. Cloud turns never touch the
                // local engine, so they do not take a lease.
                if (!cloud) {
                    turnLifecycle = getEngineLifecycle?.(modelId) ?? null;
                    turnLease = turnLifecycle?.acquireTurnLease?.() ?? null;
                }
                require('./nativeToolActivation').begin(sessionId, runId);
                mcpManager.beginRun?.(sessionId, runId);
                notify({ type: "indexing", progress: null });
                if (require('./toolProfiles').current(sessionId).mcp) await mcpManager.init();
				controller.signal.throwIfAborted();
				let config = getEngineConfig?.(modelId);
				if (!cloud && !config) throw new Error("Start the local model server first.");
                if (!cloud && config.modelPath && config.modelPath !== modelId) throw new Error("The selected local model is no longer loaded.");
				// What a delegated child inherits as its model: this chat's own
				// selection. A cloud chat now carries a cloud descriptor as well, so
				// spawn_sub_agent stays usable for it; the sub-agent model setting may
				// override either shape at the runtime boundary (see
				// ./subagents/modelSelection.js) without changing anything here.
				let chatEngine = require("./subagents/modelSelection")
					.buildChatEngine({ cloud, target, config, modelId });
                closeApprovalReview = require('./approvalReviewer').openContext(sessionId, { getEngine: () => chatEngine,
                    userMessages: messages.filter(message => message.role === 'user').map(message => ({ role: 'user', content: message.content })) });
				// Reasoning is resolved against the actual target/model before any
				// request is built. The renderer cannot inject wire parameters.
				let localModel = cloud ? null : getLocalModelMetadata(modelId);
				const resolveReasoningForRequest = ({ contextSize } = {}) =>
					reasoningRuntime.resolveChatReasoning({
						sessionId, modelId, target, localModel,
						contextSize: cloud ? null : contextSize ?? config?.activeModelConfig?.contextLength ?? null,
					});
				const reasoning = await resolveReasoningForRequest({});
				const { runMemoryChat } = await import("../lib/memoryChat.mjs");
                const { rewindFailedTurnRange, failedToolReason, createProjectToolLoopGuard, createToolFailureCircuitBreaker } = require('./engineManager');
                const { maxConsecutiveToolFailures, maxTotalToolFailures } = getAppSettings();
                const usageTurnId = require('node:crypto').randomUUID();
                const childBudgetScope = require('./subagents/executionBudget').createParentRunBudget();
                const usageTimestamp = new Date().toISOString();
                // Cost evidence is resolved once per turn. For cloud turns the
                // async path refreshes the read-only metadata cache; the
                // synchronous settlement below reads only what is already
                // materialized, so no cost path adds a network call to a turn.
                const costEstimator = require('./costEstimator');
                let turnPricing = null;
                if (cloud) {
                    costEstimator.resolveTurnPricingAsync({ providerId: target.provider, modelId })
                        .then(value => { turnPricing = value; })
                        .catch(() => { /* provider-reported cost still applies */ });
                }
                const usageProjectId = sessionId ? require('./db').db.prepare('SELECT project_id FROM sessions WHERE id = ?').get(sessionId)?.project_id ?? null : null;
				const memoryEnabled = profiles.getSessionSettings(sessionId, modelId).effective.memoryEnabled;
                const currentUserMessage = messages.findLast(message => message.role === 'user');
                const crewUserContent = currentUserMessage?.attachmentQuestion ?? currentUserMessage?.content;
                const crewUserText = typeof crewUserContent === 'string' ? crewUserContent
                    : Array.isArray(crewUserContent) ? crewUserContent.filter(part => part?.type === 'text').map(part => part.text).join('\n') : '';
                require('./crew').begin(sessionId, runId, crewUserText, permissionMode, childBudgetScope);
					const { wireTools: availableTools, pluginTokens, toolTokens } = getToolContext(mcpManager.getTools(sessionId), memoryEnabled, sessionId, permissionMode, modelId);
                    messages = messages.filter(message => !message.memoryContext);
                    const summaryIndex = messages.findIndex(message => message.role === 'system' && message.content?.startsWith(require('./conversationCompaction').MARKER));
                    const currentUserContent = crewUserContent;
                    const currentUserText = typeof currentUserContent === 'string' ? currentUserContent
                        : Array.isArray(currentUserContent) ? currentUserContent.filter(part => part?.type === 'text').map(part => part.text).join('\n') : '';
                    const filterTools = toolList => toolList.filter(tool => {
                        const name = tool.function.name;
                        if (sender.scheduledBudget && ['create_scheduled_task', 'update_scheduled_task', 'manage_scheduled_task'].includes(name)) return false;
                        return true;
                    });
                    const tools = filterTools(availableTools);
                    // The protocol may only describe tools the model can actually call:
                    // it is advertised exactly when spawn_sub_agent survived filtering.
                    const delegationAvailable = tools.some(tool => tool.function.name === 'spawn_sub_agent');
                    messages.splice(summaryIndex < 0 ? 1 : summaryIndex + 1, 0, buildSessionSystemPrompt({ sessionId, modelId, delegationAvailable }));
				notify({ type: "context", pluginTokens, toolTokens });
                const resolveAdvertisedIdentity = name => memoryTools.some(t => t.name === name)
                    ? { serverName: 'memory', toolName: name }
                    : agentTools.some(t => t.function.name === name) || name === 'ask_user'
                        ? { serverName: 'native', toolName: name } : mcpManager.resolveTool(name, sessionId);
                const advertisedTools = require('./advertisedTools').createManifestStore({ sessionId, runId,
                    epoch: () => ({ toolProfile: require('./advertisedTools').fingerprint(require('./toolProfiles').current(sessionId)), permission: require('./lspExecutionContext').revision(sessionId),
                        mcpMode: mcpManager.getMcpMode?.() ?? getAppSettings().mcpMode,
                        configuration: require('./advertisedTools').fingerprint([...(mcpManager.servers ?? [])].map(([name, server]) =>
                            [name, server.definition, server.enabled, [...(server.disabledTools ?? [])]])) }), resolve: resolveAdvertisedIdentity });
                let outputContextLength;
                const taskPermissionRevision = require('./lspExecutionContext').revision(sessionId);
                const initialPlanRevision = usageProjectId ? getWorkspacePlan(sessionId)?.revision : null;
                const currentContinuity = () => sessionId ? require('./promptContinuity').continuity(
                  sessionId, cloud ? target.provider : config?.engine ?? 'local', modelId, cloud ? undefined : activeImageIds) : null;
                let preparedFullProfile = null;
                const prepareProfileBoundary = async history => {
                  const policy = require('./toolProfiles').boundary(sessionId);
                  if (policy.mcp) {
                    await mcpManager.reload();
                    const full = policy.all || (!policy.discovery && policy.groups.includes('mcp'));
                    const key = JSON.stringify([policy.id, policy.revision, [...(mcpManager.servers ?? [])].map(([name, server]) => [name, server.definition])]);
                    if (full && key !== preparedFullProfile) {
                      controller.profileMcpFailures = await mcpManager.prepareFullToolProfile?.(sessionId, { signal: controller.signal }) ?? [];
                      preparedFullProfile = key;
                      if (controller.profileMcpFailures.length) notify({ type: 'context', mcpProfileFailures: controller.profileMcpFailures });
                    }
                  }
                  const notice = JSON.stringify(policy);
                  if (controller.toolProfileNotice !== notice && !sender.isDestroyed()) {
                    controller.toolProfileNotice = notice; sender.send('tool-profiles:changed', { sessionId });
                  }
                  return require('./promptBuilder').refreshProfilePrompt(history, { sessionId, modelId, chronological: !!sessionId });
                };
                const requestProfileChange = async (profileId, reason, stepId) => {
                  controller.profileSuggestions ??= new Set();
                  const result = await require('./toolProfiles').suggest({ sessionId, id: profileId, reason,
                    seen: controller.profileSuggestions, unattended: !!(sender.unattendedApprovals || sender.scheduledBudget), signal: controller.signal,
                    confirm: async (selected, explanation) => {
                      const choice = `Switch to ${selected.label}`;
                      const answer = await require('./engineManager').askUserDuringRun({ controller, sender, requestId, sessionId, stepId, enabled: true,
                        question: `Change tool profile to ${selected.label}? ${explanation} This changes the tool list and may refresh prompt caching; permissions stay the same.`,
                        options: [choice, 'Keep current profile'] });
                      return answer === choice;
                    } });
                  if (result.switched && !sender.isDestroyed()) sender.send('tool-profiles:changed', { sessionId });
                  return result;
                };
				let text = await runMemoryChat({
                    promptContinuity: currentContinuity(),
                    initialState: resumeRow ? { text: savedResponse, executionSteps } : null,
                    onRecovery: recovery => notify({ type: 'recovery', sessionId, recovery }),
                    onRecoveryDecision: sender.scheduledBudget ? null : decision => new Promise(resolve => {
                        if (controller.signal.aborted) { resolve(false); return; }
                        const id = require('node:crypto').randomUUID();
                        const abortDecision = () => finish('cancel');
                        const finish = action => {
                            delete controller.providerDecision;
                            controller.signal.removeEventListener('abort', abortDecision);
                            if (action === 'stop') controller.abort(cancellationReason('user-cancelled'));
                            notify({ type: 'recovery', sessionId, recovery: { state: 'resolved' } });
                            resolve(typeof action === 'object' ? action : action === 'retry');
                        };
                        controller.providerDecision = { id, canRetry: decision.canRetry, finish,
                            switchModel: async nextId => {
                                if (typeof nextId !== 'string' || !nextId.trim()) throw new Error('Choose a model.');
                                const parts = nextId.split(':');
                                const nextTarget = validateChatProvider(nextId.startsWith('cloud:')
                                    ? { type: 'cloud', provider: parts[1], model: parts.slice(2).join(':') } : { type: 'local' });
                                const nextCloud = nextTarget.type === 'cloud';
                                const nextConfig = nextCloud ? null : getEngineConfig?.(nextId);
                                if (!nextCloud && (!nextConfig || nextConfig.modelPath !== nextId)) throw new Error('Load the selected local model first.');
                                const nextFetch = nextCloud ? createCloudFetch(nextTarget, { cacheIdentity: sessionId, retry: true }) : localEngineFetch;
                                controller.signal.throwIfAborted();
                                if (controller.providerDecision?.id !== id) throw new Error('Recovery choice is no longer available.');
                                const nextLifecycle = nextCloud ? null : getEngineLifecycle?.(nextId);
                                const nextLease = nextLifecycle?.acquireTurnLease?.();
                                turnLease?.release();
                                turnLease = nextLease;
                                turnLifecycle = nextLifecycle;
                                target = nextTarget; cloud = nextCloud; config = nextConfig; modelId = nextId;
                                localModel = nextCloud ? null : getLocalModelMetadata(nextId);
                                fetchImpl = nextFetch;
                                chatEngine = require('./subagents/modelSelection').buildChatEngine({ cloud, target, config, modelId });
                                return { modelId, cloud, localModel,
                                    promptContinuity: currentContinuity(),
                                    baseUrl: cloud ? 'https://cloud.invalid' : 'http://127.0.0.1:' + config.port,
                                    contextLength: cloud ? undefined : config.activeModelConfig?.contextLength ?? 32768 };
                            } };
                        controller.signal.addEventListener('abort', abortDecision, { once: true });
                        notify({ type: 'recovery', sessionId, recovery: { ...decision, state: 'decision', decisionId: id } });
                    }),
                    executionLimits: sender.scheduledBudget ?? null,
                    refreshMemoryContext: (history, continuity) => {
                      const notes = sessionDynamicSections({ sessionId, modelId, separateMemories: true, continuity,
                        userText: require('./memoryRetrieval').activityQuery(currentUserText, history) });
                      for (const name of new Set(missingFiles)) notes.push({
                        role: 'system', observation: 'missingAttachment',
                        content: '[Unavailable attachment] ' + JSON.stringify(name) +
                          ' is missing. Use earlier observations only and disclose that the original cannot be reanalyzed.',
                      });
                      const preference = continuity?.responsePreference?.(responseSurface);
                      if (preference) notes.push(preference);
                      if (!controller.profileMcpFailures?.length || require('./toolProfiles').current(sessionId).minimal) return notes;
                      return [...notes, { role: 'system', sessionNotes: true,
                        content: '[MCP PROFILE PREPARATION] Integrations unavailable: ' + controller.profileMcpFailures.map(row => row.server).join(', ') + '. Report missing integrations honestly; ask the user to inspect MCP Settings.' }].filter(Boolean);
                    },
                    getTaskState: usageProjectId ? () => {
                        if (!require('./db').db.prepare('SELECT id FROM sessions WHERE id = ?').get(sessionId)) throw new Error('Task session deleted.');
                        const plan = getWorkspacePlan(sessionId);
                        // An old open plan must not turn a new question into an
                        // execution mandate. Bind only a plan touched this run or
                        // an explicit request to resume the existing task.
                        const taskBound = plan && (plan.revision !== initialPlanRevision ||
                            /^\s*(?:continue|resume|proceed|finish(?: the)? (?:task|work))\b/i.test(currentUserText));
                        return { crewCancelled: require('./crew').cancelled(sessionId), plan: taskBound ? plan : null, planCoverage: taskBound || require('./crew').enabled(sessionId) ? plan?.coverage : null, userText: currentUserText,
                            canContinue: taskPermissionRevision === require('./lspExecutionContext').revision(sessionId) };
                    } : null,
                    onTaskIncomplete: state => { incompleteTask = state; },
                    onAdvertisedTools: schemas => advertisedTools.record(schemas,
                        getToolContext(mcpManager.getTools(sessionId), memoryEnabled, sessionId,
                            lspExecutionContext?.permissionMode ?? permissionMode, modelId).tools),
                        projectId: usageProjectId,
                        workspaceRoot: backgroundContext?.workspace,
                        takeCommandCompletions: backgroundContext ? () => require('./backgroundCommands').take(backgroundContext) : null,
                        waitForCommands: backgroundContext ? signal => {
                            if (runSteering.getRunSteering(sessionId, runId).some(row => row.state === 'queued')) return true;
                            return require('./backgroundCommands').wait(backgroundContext, signal);
                        } : null,
                        onCommandWaiting: waiting => {
                            if (sessionId && !sender.isDestroyed()) sender.send('engine:stream-status', { sessionId, runId, status: waiting ? 'waiting_commands' : 'generating' });
                        },
                        markCommandCompletions: backgroundContext ? (ids, accepted) => require('./backgroundCommands').acknowledge(backgroundContext, ids, accepted) : null,
                        projectToolLoopGuard: usageProjectId ? createProjectToolLoopGuard(usageProjectId) : null,
                        // Phase 2.1: the loop asks for steering only at a model-request
                        // boundary. These callbacks claim/confirm rows for this exact
                        // run id and push compact status events to the owning sender.
                        takeSteeringInstructions: sessionId ? () => {
                            const requestId = require('node:crypto').randomUUID();
                            const batch = runSteering.takeSteering({ sessionId, runId, requestId });
                            // Only claimed instructions affect the next inference. A withdrawn draft cannot change tone.
                            if (batch.length) responseSurface = controller.floatingSteers?.has(batch.at(-1).id) ? 'floating' : 'main';
                            emitSteeringUpdates(sender, batch);
                            return batch;
                        } : null,
                        markSteeringDelivered: sessionId ? (ids, requestId) => {
                            const records = runSteering.markDelivered({ sessionId, runId, ids, requestId });
                            emitSteeringUpdates(sender, records);
                            return records;
                        } : null,
                        markSteeringUndelivered: sessionId ? (ids, reason) => {
                            const records = runSteering.markUndelivered({ sessionId, runId, ids, reason });
                            emitSteeringUpdates(sender, records);
                            return records;
                        } : null,
                        rewindFailedTurnRange,
                        failedToolReason,
                        toolFailureCircuitBreaker: createToolFailureCircuitBreaker({ maxConsecutiveToolFailures, maxTotalToolFailures }),
                        onCircuitBreak: abortReason => {
                            stoppedByCircuitBreak = true;
                            if (!sender.scheduledBudget) require('./services/notificationService').sendDesktopNotification({
                                title: 'Agent Loop Interrupted', body: abortReason, type: 'error',
                            });
                        },
                        onContextRewind: ({ startTurnIndex, endTurnIndex, summary }) => {
                            require('./db').recordContextRewind({ sessionId,
                                messageId: persistence?.messageId, startTurnIndex, endTurnIndex, summary });
                        },
                        casualMode: usageProjectId == null,
                        // Casual tool-call batches extend automatically. The
                        // call-count limit is a pacing prompt, not a permission
                        // grant; each tool still passes its normal permission
                        // and approval checks before execution.
                        onToolLimit: () => Promise.resolve(true),
                        onPaused: state => new Promise(resolve => {
                            const pauseId = require('node:crypto').randomUUID();
                            const finish = resume => {
								if (!resume) stoppedByLimit = true;
                                controller.signal.removeEventListener('abort', stop);
                                delete controller.resumeLoop;
                                if (!sender.isDestroyed()) sender.send('loop:paused', { requestId, sessionId, ...state, pauseId, executionState: resume ? 'running' : 'stopped' });
                                resolve(resume);
                            };
                            const stop = () => finish(false);
                            controller.resumeLoop = finish;
                            controller.signal.addEventListener('abort', stop, { once: true });
                            if (controller.signal.aborted) { stop(); return; }
                            sender.send('loop:paused', { requestId, sessionId, ...state, pauseId });
                        }),
                        fetchImpl: (...args) => fetchImpl(...args),
                        decodeImage: bytes => !nativeImage.createFromBuffer(Buffer.from(bytes)).isEmpty(),
                        loadedContextSize: cloud ? undefined : config.activeModelConfig?.contextLength ?? 32768,
                        getExecutionEnvironment: () => require("./toolProfiles").current(sessionId).minimal ? null : require("./promptBuilder").buildExecutionEnvironmentSection(sessionId),
                        getTemporalContext: () => ({ role: "system", temporalContext: true, content: require("./baseSystemPrompt").buildTemporalAnchor(sessionTime) }),
                        getSessionPlanState: usageProjectId ? () => require('./workspacePlan').buildPlanSection(sessionId) ?? require('./workspacePlan').buildPlanStateSection(sessionId) : null,
                        compactContext: sessionId ? async boundary => {
                            // Flush the current row without completing it or changing run identity.
                            if (persistTimer !== null) clearTimeout(persistTimer);
                            persistTimer = null;
                            persistence?.update({ content: materializeContent(), executionSteps, stats: currentStats, status: 'in_progress' });
                            const measurement = cloud ? require('./promptMeasurement').createCloudWorkspaceMeasurer(target, { cacheIdentity: sessionId })
                                : require('./contextBudget').createPromptMeasurer(require('./localEngineFetch').localEngineFetch);
                            const policyRevision = require('./lspExecutionContext').revision(sessionId);
                            const runtime = getEngineConfig?.(modelId);
                            const providerIdentity = cloud ? JSON.stringify(require('./cloudProviders').getStoredProvider(target.provider)) : null;
                            const isCurrent = () => (cloud ? JSON.stringify(require('./cloudProviders').getStoredProvider(target.provider)) === providerIdentity : (runtime?.modelPath === config.modelPath && runtime?.port === config.port &&
                                runtime?.runtimeIdentity === config.runtimeIdentity &&
                                JSON.stringify(getEngineConfig?.(modelId)?.activeModelConfig) === JSON.stringify(runtime?.activeModelConfig) && !controller.signal.aborted && activeStreams.get(streamKey) === controller &&
                                getEngineConfig?.(modelId)?.runtimeIdentity === runtime?.runtimeIdentity &&
                                getEngineConfig?.(modelId)?.modelPath === runtime?.modelPath && getEngineConfig?.(modelId)?.port === runtime?.port)) &&
                                !controller.signal.aborted && activeStreams.get(streamKey) === controller &&
                                require('./lspExecutionContext').revision(sessionId) === policyRevision &&
                                require('./promptMeasurement').preparedConfigurationIdentity(sessionId, modelId) === configuration;
                            const configuration = require('./promptMeasurement').preparedConfigurationIdentity(sessionId, modelId);
                            try {
                                const summaryReasoning = await reasoningRuntime.resolveCompactionReasoning({
                                    target, modelId, localModel,
                                    contextSize: boundary.contextWindowLimit ?? config?.activeModelConfig?.contextLength,
                                });
                                const summaryRequestFields = reasoningRuntime.requestFieldsForEngine(
                                    cloud ? { provider: 'cloud', chatTarget: target } : {}, summaryReasoning);
                                const result = await require('./mainChatCompaction').compactAtBoundary({ ...boundary,
                                    summaryRequestFields,
                                    sessionId, modelId, owner: controller, messageId: persistence?.messageId ?? resumeRow?.id,
                                    modelOutputLimit: cloud ? require('./cloudProviders').getKnownModelMetadata(target.provider, target.model)?.maxOutputTokens : config?.modelMetadata?.maxOutputTokens,
                                    onActivity: emitActivity, onStatus: (status, details) => { if (!sender.isDestroyed()) sender.send('session:compression-complete', { sessionId, status, deferred: status === 'deferred', ...(status === 'failed' ? { error: details.reason } : {}) }); }, providerId: cloud ? target.provider : 'local',
                                    signal: controller.signal, isCurrent,
                                    measure: payload => cloud ? measurement(payload) : measurement(`http://127.0.0.1:${config.port}/v1/chat/completions`, payload,
                                        { signal: controller.signal, contextWindowLimit: config.activeModelConfig?.contextLength ?? 32768 }, boundary.contextWindowLimit ?? undefined),
                                    generate: cloud ? async (candidateRequest, { signal, onProgress }) => {
                                        const response = await createCloudFetch(target, { stream: true, cacheIdentity: sessionId })('cloud:compaction-summary', {
                                            body: JSON.stringify(candidateRequest), signal });
                                        return require('./subagents/providers/streamCompletion').readCompletion(response, onProgress);
                                    } : (candidateRequest, { signal, onProgress }) => generateCompactionSummary(candidateRequest, modelId, { signal, onProgress }),
                                });
                                if (result.compressed && !sender.isDestroyed()) sender.send('session:compression-complete', {
                                    sessionId, compressed: true });
                                return result;
                            } catch (error) {
                                if (!sender.isDestroyed()) sender.send('session:compression-complete', { sessionId, compressed: false, reason: error.code });
                                throw error;
                            }
                        } : null,

					baseUrl: cloud ? "https://cloud.invalid" : `http://127.0.0.1:${config.port}`,
					modelId,
					reasoning,
					getReasoning: resolveReasoningForRequest,
					cloud,
					localModel,
					messages: require("./promptBuilder").refreshProfilePrompt(messages, { sessionId, modelId, chronological: !!sessionId }),
                    onRequestBoundary: prepareProfileBoundary,
					guardToolContent: truncateToolOutput,
					chatTools: tools,
                    getChatTools: async () => {
                      if (require('./toolProfiles').current(sessionId).mcp) {
                        await mcpManager.reconnectPrepared?.(sessionId, { signal: controller.signal, authorize: async serverName => {
                            const contexts = require('./lspExecutionContext');
                            const mode = contexts.currentMode(sessionId, permissionMode);
                            if (mode === 'read_only' && !mcpManager.getApprovalFacts(serverName).trustedNativePlaywright) return null;
                            let approval;
                            try {
                                approval = await guardTool({ name: 'find_and_prepare_mcp_tools', args: { query: serverName },
                                    permissionMode: mode, sessionId, project, signal: controller.signal,
                                    requestApproval: payload => requestToolApproval({ controller, sender, requestId, sessionId, ...payload }) });
                            } catch (error) {
                                if (['APPROVAL_DENIED', 'PERMISSION_DENIED'].includes(error.code)) return null;
                                throw error;
                            }
                            return () => {
                                controller.signal.throwIfAborted();
                                if (contexts.currentMode(sessionId, permissionMode) !== approval.mode ||
                                    contexts.revision(sessionId) !== approval.policyRevision)
                                    throw new Error('PERMISSION_REVOKED: Permission changed before MCP reconnection.');
                            };
                        } });
                      }
                        const context = getToolContext(mcpManager.getTools(sessionId), profiles.getSessionSettings(sessionId, modelId).effective.memoryEnabled, sessionId, permissionMode, modelId);
                        notify({ type: "context", pluginTokens: context.pluginTokens, toolTokens: context.toolTokens });
                        return filterTools(context.wireTools);
                    },
					signal: controller.signal,
					// Sampling only. Reasoning is resolved separately above, so no
					// legacy budget alias leaks into the provider payload.
					getSamplingParams: () => profiles.getSessionSettings(sessionId, modelId).params,
					retrieveDocuments: sessionId
						? (question, inlineVersions, onScope) => require("./toolProfiles").current(sessionId).minimal ? Promise.resolve([]) :
								retrieveContext(sessionId, question, { inlineVersions, onScope,
									signal: controller.signal,
									onProgress: (progress) => notify({ type: "indexing", ...progress }),
								}).finally(() => notify({ type: "indexing", progress: null }))
						: undefined,
				onText: (delta) => { contentChunks.push(delta); persist(); notify({ type: "text", delta }); },
                    resolveTool: name => memoryTools.some(tool => tool.name === name)
                        ? { serverName: "memory", toolName: name } : agentTools.some(tool => tool.function.name === name)
                        ? { serverName: "native", toolName: name } : name === 'ask_user'
                        ? { serverName: 'native', toolName: name } : mcpManager.resolveTool(name, sessionId),
                    onToolStream: event => notify({ ...event, messageId }),
                    onExecutionSteps: steps => {
                        executionSteps = steps.map(step => {
                            let linked = childSessionsByToolCall.has(step.id)
                                ? { ...step, childSessionId: childSessionsByToolCall.get(step.id) } : step;
                            if (savedRulesByToolCall.has(step.id)) linked = { ...linked, savedRule: savedRulesByToolCall.get(step.id) };
                            const review = gitCommitReviewsByToolCall.get(step.id);
                            return review ? { ...linked, args: { ...linked.args, ...review } } : linked;
                        });
                        // Streaming thoughts/arguments share the one-second checkpoint.
                        // Persist tool transitions before dispatch/after settlement.
                        const boundary = JSON.stringify(executionSteps.filter(step =>
                            step.type === 'tool_call' || step.type === 'model_switch').map(step =>
                            [step.id, step.status, step.result?.status, step.result?.exitCode]));
                        const boundaryChanged = boundary !== persistedToolBoundary;
                        persistedToolBoundary = boundary;
                        persist('in_progress', boundaryChanged);
                        notify({ type: "step-update", messageId, executionSteps: displaySteps(executionSteps) });
                    },
					onStats: (stats) => {
                        const estimate = costEstimator.estimateFromStats({ stats, resolvedPricing: turnPricing,
                            isLocal: !cloud, providerId: cloud ? target.provider : null, modelId });
                        // The renderer shows a compact per-turn cost chip from
                        // this summary; the full evidence (breakdown, rates,
                        // version) is persisted to token history below.
                        const previousCost = currentStats?.cost;
                        currentStats = { ...stats, cost: {
                            total: estimate.totalCost ?? null, currency: estimate.currency,
                            completeness: estimate.completeness, savings: estimate.cacheSavings ?? null,
                            providerReported: estimate.providerReportedCost ?? null, source: estimate.source } };
                        if (!Number.isFinite(currentStats.cost.total) && Number.isFinite(previousCost?.total)) currentStats.cost = previousCost;
						persist("in_progress", true);
                        // Persist the same normalized turn aggregate the UI sees.
                        // Unknown sides are never replaced with zero: the existing
                        // row schema requires gross prompt/completion counts, so a
                        // turn missing either side is not written as a false total.
                        // Cache fields stay nullable and carry their coverage label.
                        if (Number.isSafeInteger(stats.promptTokens) && Number.isSafeInteger(stats.completionTokens)) {
                            require('./tokenUsage').logTokenUsage({ turnId: usageTurnId, chatId: sessionId ?? null, projectId: usageProjectId,
                                timestamp: usageTimestamp,
                                promptTokens: stats.promptTokens,
                                completionTokens: stats.completionTokens,
                                uncachedInputTokens: stats.uncachedInputTokens ?? null,
                                cacheReadTokens: stats.cachedTokens ?? null,
                                cacheCreationTokens: stats.cacheCreationTokens ?? null,
                                reasoningTokens: stats.reasoningTokens ?? null,
                                visibleOutputTokens: stats.visibleCompletionTokens ?? null,
                                inputSource: stats.inputSource ?? null,
                                cacheReadSource: stats.cacheReadSource ?? null,
                                cacheWriteSource: stats.cacheWriteSource ?? null,
                                cacheReadCoverage: stats.cacheReadCoverage ?? null,
                                cacheWriteCoverage: stats.cacheWriteCoverage ?? null,
                                usageCoverage: stats.inputCoverage === 'measured' && stats.outputCoverage === 'measured'
                                    ? 'measured' : 'partially_measured',
                                modelId: modelId ?? null,
                                provider: cloud ? (target.provider ?? null) : 'local',
                                cost: costEstimator.costEvidence(estimate) });
                        }
						notify({ type: "stats", stats: currentStats });
					},
					// Prompt telemetry is separate from the durable live usage snapshot.
                    // Only final measured stats enter token history.
					onPhase: ({ round, cacheReport, promptTokens, completionTokens, cachedTokens, cacheCreationTokens,
						reasoningTokens, visibleCompletionTokens, telemetry, method, budgetContract, timestamp, isEstimate, dispatched, requestSequence }) => {
						if (controller.signal.aborted || activeStreams.get(streamKey) !== controller) return;
						if (dispatched) outputContextLength = require('./commandOutputStore').remaining({budgetContract,tokens:promptTokens},chatEngine?.contextLength);
                        notify({ type: "phase", sessionId, runId, modelId, cacheReport, round, method, budgetContract, timestamp, isEstimate, dispatched, requestSequence,
							promptTokens: promptTokens ?? null,
							completionTokens: completionTokens ?? null,
							cachedTokens: cachedTokens ?? null,
							cacheCreationTokens: cacheCreationTokens ?? null,
							reasoningTokens: reasoningTokens ?? null,
							visibleCompletionTokens: visibleCompletionTokens ?? null,
							telemetry });
					},
                    onLiveUsage: ({ phases, current }) => {
                        if (!cloud) return;
                        const estimates = [...phases, current].map(stats => costEstimator.estimateFromStats({
                            stats, resolvedPricing: turnPricing?.status === 'available' ? turnPricing : null,
                            providerId: target.provider, modelId }));
                        currentStats = require('./runUsageSnapshot').runUsageSnapshot({
                            phases, current, estimates, previous: currentStats });
                        // Live estimates share the streaming checkpoint timer.
                        // Final measured stats and run completion flush immediately.
                        persist();
                        notify({ type: 'stats', stats: currentStats });
                        notify({ type: 'live-cost', cost: { total: currentStats.cost.total,
                            partial: currentStats.cost.completeness === 'partial', estimated: true } });
                    },
					onThinking: (thinking) => notify({ type: "thinking", thinking }),
                    preflightIndependentRead: async call => {
                        controller.signal.throwIfAborted();
                        if (activeStreams.get(streamKey) !== controller) throw new Error('Parent run ownership changed.');
                        if (!require('./db').db.prepare('SELECT id FROM sessions WHERE id = ?').get(sessionId)) throw new Error('Task session deleted.');
                        if (taskPermissionRevision !== require('./lspExecutionContext').revision(sessionId)) return false;
                        const currentTools = getToolContext(mcpManager.getTools(sessionId), memoryEnabled, sessionId,
                            lspExecutionContext?.permissionMode ?? permissionMode, modelId).tools;
                        return require('./toolBatchPreflight').preflightIndependentRead(call, {
                            tools: currentTools, nativeNames: new Set(agentTools.map(tool => tool.function.name)),
                            root: project?.root_path, signal: controller.signal,
                            authorize: (name, args) => guardTool({ name, args, native: true, sessionId, project,
                                permissionMode: lspExecutionContext?.permissionMode ?? permissionMode, signal: controller.signal,
                                requestApproval: async () => { throw new Error('Overflow batch requires approval.'); } }),
                        });
                    },
					executeTool: async (call, activationRequest) => {
                        const toolSignal = activationRequest?.executionSignal ?? controller.signal;
						toolSignal.throwIfAborted();
						const id = require("node:crypto").randomUUID();
						let target;
						try {
							const isMemory = memoryTools.some((t) => t.name === call.name);
                            const isAgent = agentTools.some(t => t.function.name === call.name);
							const isAskUser = call.name === 'ask_user';
							target = isMemory
								? { serverName: "memory", toolName: call.name }
								: isAgent || isAskUser ? { serverName: "native", toolName: call.name } : mcpManager.resolveTool(call.name, sessionId);
							notify({ type: "tool", id, ...target, status: "pending" });
							const args = JSON.parse(call.arguments || "{}");
                            const currentSchema = getToolContext(mcpManager.getTools(sessionId), memoryEnabled, sessionId,
                                lspExecutionContext?.permissionMode ?? permissionMode, modelId).tools.find(t => t.function.name === call.name);
                            if (!currentSchema) {
                              const dormant = getToolContext(mcpManager.getTools(sessionId), memoryEnabled, sessionId, lspExecutionContext?.permissionMode ?? permissionMode, modelId).wireTools.some(t => t.function.name === call.name);
                              throw new Error(dormant ? 'NATIVE_TOOL_INACTIVE: Activate this tool first using manage_native_tools with tool_names.' : 'TOOL_NOT_ADVERTISED: Tool was revoked.');
                            }
                            let acceptedManifest = advertisedTools.accept(activationRequest?.advertisedManifest, call.name, currentSchema.function.parameters, target);
                            advertisedTools.validateArguments(acceptedManifest, call.name, args);
                            require('./toolSchemaValidation').validate(currentSchema.function.parameters, args);

							if (isMemory && !profiles.getSessionSettings(sessionId, modelId).effective.memoryEnabled) throw new Error('Memory is disabled for this chat.');
							let approval;
							if (!isAskUser) approval = await guardTool({ name: target.toolName, args, permissionMode: lspExecutionContext?.permissionMode ?? permissionMode, sessionId, project,
                                native: isAgent || isMemory, serverName: target.serverName,
                                ...(!isAgent && !isMemory ? mcpManager.getApprovalFacts(target.serverName, target.toolName) : {}), signal: toolSignal,
                                requestApproval: payload => requestToolApproval({ controller, sender, requestId, sessionId, ...payload }) });
                            acceptedManifest = advertisedTools.afterAuthorization(acceptedManifest, approval?.policyRevision);
                            if (approval?.savedRule) {
                                savedRulesByToolCall.set(call.id, { ...approval.savedRule, projectId: project?.id ?? null, sessionId });
                                const step = executionSteps.find(step => step?.id === call.id);
                                if (step) {
                                    step.savedRule = { ...approval.savedRule, projectId: project?.id ?? null, sessionId };
                                    persist();
                                    notify({ type: 'step-update', messageId, executionSteps: displaySteps(executionSteps) });
                                }
                            }
                            if (approval?.gitCommitReview) {
                                gitCommitReviewsByToolCall.set(call.id, approval.gitCommitReview);
                                const step = executionSteps.find(step => step?.id === call.id);
                                if (step) {
                                    step.args = { ...step.args, ...approval.gitCommitReview };
                                    persist();
                                    notify({ type: 'step-update', messageId, executionSteps: displaySteps(executionSteps) });
                                }
                            }
							// Sub-agent observability: link the parent step to the child
							// session as soon as the runtime opens it (before the
							// child finishes), and re-assert on completion. The
							// step id matches the tool-call id (see memoryChat),
							// so parallel same-name calls attach independently.
							// childSessionId survives persistence/display because
							// step validation preserves unknown fields.
							const attachChildSession = (childSessionId) => {
								if (typeof childSessionId !== 'string' || !childSessionId) return;
                                claimChild(require('./subagents/sessionManager').getSession(childSessionId), sender);
                                childSessionsByToolCall.set(call.id, childSessionId);
								const step = executionSteps.find(step => step?.id === call.id);
								if (step && step.childSessionId !== childSessionId) {
									step.childSessionId = childSessionId;
									persist();
									notify({ type: "step-update", messageId, executionSteps: displaySteps(executionSteps) });
								}
								return childSessionId;
							};
							let spawnChildId = null;
							const rawOutput = call.name === 'execute_code'
                                ? await require('./codeMode').execute({ code: args.code,
                                    tools: activationRequest.tools,
                                    signal: toolSignal,
                                    dispatch: (name, nestedArgs, nestedSignal) => activationRequest.executeNestedTool(name, nestedArgs, nestedSignal),
                                })
                                : isMemory
								? await executeMemoryTool({ ...call, modelId, sessionId, signal: toolSignal })
								: isAskUser && args.tool_profile ? await requestProfileChange(args.tool_profile, args.question, call.id)
                                : isAskUser ? await require('./engineManager').askUserDuringRun({
									controller, sender, requestId, sessionId, stepId: call.id, ...args,
									enabled: profiles.getSessionSettings(sessionId, modelId).effective.allowMidRunQuestions,
								})
								: isAgent ? await executeAgentTool({ ...call, sessionId, permissionMode: lspExecutionContext?.permissionMode ?? permissionMode, permissionGranted: true, approval, signal: toolSignal,
                                    engine: chatEngine, outputContextLength, budgetScope: childBudgetScope, executionContext: lspExecutionContext, backgroundContext,
                                    requestChildApproval: childApprovalRouter(sender, sessionId),
                                    requestToolProfileChange: (id, reason) => requestProfileChange(id, reason, call.id),
                                    validateToolAuthorization: () => advertisedTools.validateEpoch(acceptedManifest),
                                    validateMcpActivation: async (mcpTools) => {
                                        const active = filterTools(getToolContext(mcpTools, memoryEnabled, sessionId,
                                            lspExecutionContext?.permissionMode ?? permissionMode, modelId).wireTools);
                                        const payload = { ...activationRequest, tools: active };
                                        const { createPromptMeasurer, approximateTokens, createRuntimeBudget } = require('./contextBudget');
                                        if (!cloud) return createPromptMeasurer(require('./localEngineFetch').localEngineFetch)(
                                            `http://127.0.0.1:${config.port}/v1/chat/completions`, payload,
                                            { signal: toolSignal, contextWindowLimit: config.activeModelConfig?.contextLength ?? 32768 });
                                        const metadata = await require('./cloudProviders').getCloudModelMetadata();
                                        const advertised = metadata.find(row => row.providerId === target.provider && row.modelId === target.model)?.contextLength;
                                        const tokens = approximateTokens(payload);
                                        const budgetContract = createRuntimeBudget({ provider: target.provider, modelId,
                                            runtimeContextTokens: advertised, payload, currentInputTokens: tokens });
                                        return { tokens, budget: budgetContract.usableInputTokens, budgetContract, method: 'approximate-full-request' };
                                    },
                                    onChildSession: (childSessionId) => { spawnChildId = attachChildSession(childSessionId); } })
								: await mcpManager.callTool(target.serverName, target.toolName, args, { engine:chatEngine,
										signal: toolSignal, sessionId, permissionMode: lspExecutionContext?.permissionMode ?? permissionMode, permissionGranted: true, approval,
									});
							if (spawnChildId) attachChildSession(spawnChildId);
							const settledOutput = isAgent && call.name === 'manage_crew' && activationRequest?.crewBatchEnd
								? await require('./crewCollaboration').afterDispatch(sessionId,args,rawOutput,toolSignal)
								: rawOutput;
							const output = sanitizeWebToolResult(require('./signedImages').protect(settledOutput, sessionId), call.name);
							// A durable plan change is pushed immediately so the
							// sidebar card updates without polling. Other tabs
							// receive the event but ignore a mismatched sessionId.
							// The tool result is compact, so the card's complete
							// state is re-read from SQLite — the same authoritative
							// rows, never reconstructed from mutation fragments.
							// Failed writes send nothing: the card keeps the last
							// durable state while the agent sees the error.
							if (isAgent && call.name === 'update_plan' && rawOutput?.success && !sender.isDestroyed()) {
								const latestPlan = planForPush(sessionId);
								if (latestPlan) sender.send('session:plan-updated', { sessionId, plan: latestPlan });
							}
							if (isAgent && call.name === 'manage_mcp_servers') {
								const refreshed = getToolContext(mcpManager.getTools(sessionId), memoryEnabled, sessionId, permissionMode, modelId);
								notify({ type: 'context', pluginTokens: refreshed.pluginTokens, toolTokens: refreshed.toolTokens });
							}
							toolSignal.throwIfAborted();
							let result = output;
							if (typeof output === "string") {
								try {
									result = JSON.parse(output);
								} catch {
									/* Tools may return plain text. */
								}
							}
							const failed = Boolean(failedToolReason(output, call.name));
							const formattedTool = (await import('../lib/toolResultFormatter.mjs')).formatToolResult(result, call.name, { workspaceRoot: backgroundContext?.workspace, nativeTool: isAgent ? call.name : undefined });
							result = truncateToolOutput(formattedTool.displayResult);
							notify({
								type: "tool",
								id,
								...target,
								status: failed ? "error" : "complete",
								...(formattedTool.toolImages?.length ? { toolImages: formattedTool.toolImages } : {}),
								result: displayValue(result),
							});
							return output;
						} catch (error) {
                            const gitFailure = target?.serverName === 'native' && call.name.startsWith('git_') && error.gitDetails
                                ? { code: error.code, ...error.gitDetails } : null;
                            const planFailure = call.name === 'update_plan' && !toolSignal.aborted &&
                                (error instanceof SyntaxError || /^TOOL_/.test(error.message ?? ''))
                                ? require('./planToolRecovery').planToolFailure(error, getWorkspacePlan(sessionId)) : null;
                            const editFailure = target?.serverName === 'native' &&
                                ['str_replace_editor', 'edit_project_files', 'apply_patch'].includes(call.name)
                                ? error.editDetails : null;
							notify({
								type: "tool",
								id,
								...target,
								status: toolSignal.aborted ? "cancelled" : "error",
								error: error.message,
                                ...(error.approvalOutcome ? { code: error.code, approvalOutcome: error.approvalOutcome, executionStarted: false } : {}),
                                ...(error.deferred ? { code: error.code, status: 'deferred', deferred: true, executionStarted: false, suggested_action: error.suggested_action } : {}),
                                ...(gitFailure ? { result: { success: false, error: error.message, ...gitFailure } } : {}),
                                ...(editFailure ? { result: { success: false, ...editFailure } } : {}),
                                ...(planFailure ? { result: planFailure } : {}),
							});
							toolSignal.throwIfAborted();
							return { isError: true, error: error.message,
                                ...(error.approvalOutcome ? { code: error.code, approvalOutcome: error.approvalOutcome, executionStarted: false } : {}),
                                ...(error.deferred ? { code: error.code, status: 'deferred', deferred: true, executionStarted: false, suggested_action: error.suggested_action } : {}),
                                ...(gitFailure || {}), ...(editFailure || {}), ...(planFailure || {}) };
						}
					},
				});
                const deferredApprovals = require('./toolApprovalQueue').deferredForRun(sender, sessionId);
                if (deferredApprovals.length && !controller.signal.aborted) {
                    const summary = '\n\n**Needs your decision**\n' + deferredApprovals.slice(0, 20).map(item =>
                        `- ${item.name}${item.worker ? ` (${item.worker.name})` : ''}: ${item.outcome === 'reviewer_failed' ? 'automatic review unavailable'
                            : item.outcome === 'denied_by_reviewer' ? 'declined by automatic review' : `approval ${item.outcome}`}; operation was not started.`).join('\n') +
                        (deferredApprovals.length > 20 ? `\n- ${deferredApprovals.length - 20} more deferred actions are available in the approval queue.` : '');
                    text += summary; contentChunks.push(summary); notify({ type: 'text', delta: summary });
                    incompleteTask ??= { reason: 'approval_deferred', stopReason: 'approval-deferred' };
                }
                const deferredActions = require('./deferredRunActions').list(sessionId, runId);
                if (deferredActions.length && !controller.signal.aborted) {
                    const summary = '\n\n**Deferred actions**\n' + deferredActions.slice(0, 20).map(item =>
                        `- ${item.name}${item.path ? ` (${JSON.stringify(item.path)})` : ''}: ${item.code === 'GIT_PUSH_DISABLED'
                            ? 'Push disabled in Settings; changes remain local.' : 'Recovery capture could not be verified; the file was kept.'}`).join('\n') +
                        (deferredActions.length > 20 ? `\n- ${deferredActions.length - 20} more actions were deferred.` : '');
                    text += summary; contentChunks.push(summary); notify({ type: 'text', delta: summary });
                    // A refused operation is an action outcome, not a run
                    // interruption. The agent may have verified an expected
                    // refusal and finished its task. Keep the evidence visible;
                    // preserve any independently established interruption.
                }
                stopReason = controller.signal.aborted ? controller.signal.reason?.code ?? 'unknown'
                    : stoppedByCircuitBreak ? 'tool-failure-limit'
                    : soundLimitTimedOut ? 'generation-inactivity-timeout'
                    : stoppedByLimit ? 'user-cancelled' : incompleteTask?.stopReason ?? incompleteTask?.reason ?? null;
                const status = stopReason ? 'interrupted' : 'completed';
                persist(status);
                // Live top-level terminal transition, independent of messages and OS notifications.
                notify({ type: 'task-outcome', sessionId, runId, outcome: controller.signal.aborted || (stoppedByLimit && !soundLimitTimedOut)
                    ? 'cancelled' : soundLimitTimedOut || stoppedByCircuitBreak || /\[System: Reasoning loop detected and terminated\./.test(text)
                    || incompleteTask ? 'interrupted' : 'completed', incompleteTask });

				if (!sender.scheduledBudget && !stoppedByCircuitBreak) require('./engineManager').notifyChatOutcome({ text,
					interrupted: stoppedByLimit || !!incompleteTask, aborted: controller.signal.aborted });
				backgroundNormalCompletion = !controller.signal.aborted && !stoppedByLimit && !stoppedByCircuitBreak && !incompleteTask;
				return { text, stats: currentStats, executionSteps, runId, incompleteTask, message: { id: persistence?.messageId ?? messageId, role: "assistant", displayName: capturedDisplayName, content: text, executionSteps, status, stopReason } };
			} catch (error) {
                stopDetail = error?.message ?? String(error);
                stopReason = controller.signal.aborted ? controller.signal.reason?.code ?? 'unknown'
                    : turnLifecycle?.exitReason ? turnLifecycle.exitReason
                    : require('./engineManager').isContextLimitError(error) ? 'context-overflow'
                    : error.finishReason === 'content_filter' || error.finishReason === 'refusal' ? 'provider-safety-stop'
                    : error.code === 'attachment-input' ? 'attachment-input'
                    : error.code === 'INCOMPLETE_TOOL_RESPONSE' ? 'incomplete-tool-call'
                    : ['generation-inactivity-timeout', 'STREAM_INTERRUPTED'].includes(error.code) ? error.code
                    : error.code === 'source-changed' ? 'source-changed'
                    : Number.isInteger(error.status) ? 'provider-error' : 'unknown';
                persist("interrupted");
                notify({ type: 'task-outcome', sessionId, runId, outcome: controller.signal.aborted ? 'cancelled' : 'interrupted' });

				if (!sender.scheduledBudget) require('./engineManager').notifyChatOutcome({ error, aborted: controller.signal.aborted });
                throw error;
			} finally {
                try {
                require('./deferredRunActions').end(sessionId, runId);
                closeApprovalReview();
                require('./crew').end(sessionId, runId);
                // Release the model lease on every exit path — success, error,
                // abort, or an exception during teardown below.
                if (turnLease) { turnLease.release(); turnLease = null; }
				if (persistTimer !== null) clearTimeout(persistTimer);
                finishEngineRequest?.();
                notify({ type: "indexing", progress: null });
				sender.removeListener("destroyed", abort);
				active.delete(requestId);
				if (!active.size) requests.delete(sender);
				if (activeStreams.get(streamKey) === controller) activeStreams.delete(streamKey);
				if (backgroundContext) {
                    await require('./backgroundCommands').closeRun(backgroundContext, { normalCompletion: backgroundNormalCompletion });
                    require('./backgroundCommands').events.removeListener('change', backgroundUpdate);
                }
				steeringRuns.delete(runId);
                require('./nativeToolActivation').end(sessionId, runId);
				// Close the steering queue only after the run is no longer
				// discoverable, so a late submission cannot slip in after this
				// reconciliation. Anything not delivered is reported, never applied.
				if (sessionId) {
					try {
						const remaining = runSteering.finalizeRun({
							sessionId, runId,
							reason: controller.signal.aborted
								? 'The run was stopped before this instruction could be delivered.'
								: undefined,
						});
						emitSteeringUpdates(sender, remaining);
					} catch (error) {
						// Run teardown must never mask the model result or the abort.
						console.error('[steering] could not finalize the run:', error?.message ?? error);
					}
				}
                await mcpManager.endRun?.(sessionId, runId);
				if (sessionId && !sender.isDestroyed()) sender.send('engine:stream-status', { sessionId, status: 'idle', runId, completed: backgroundNormalCompletion });
                } finally {
                    try { await mcpManager.endRun?.(sessionId, runId); }
                    finally { settleRun(); }
                }
			}
		},
		"session:regenerate-last": async (data, notify, sender) => {
			const target = getRegenerationTarget(data.sessionId);
			const messages = prepareChatMessages({ ...data, userText: '', regenerate: true, regenerateLast: true });
            const agent = agents.getSessionAgent(data.sessionId);
            const result = await handlers["engine:chat"]({ ...data, messages, messageId: target.id }, notify, sender);
            const variant = {
                content: result.text, status: result.message.status, executionSteps: result.executionSteps, displayName: result.message.displayName,
                model_name: typeof data.modelName === 'string' && data.modelName.trim() ? data.modelName : data.modelId,
                model_id: data.modelId, agent_name: agent?.name ?? null, agent_avatar_url: agent?.avatar_url ?? null,
                run_id: result.runId ?? null,
                stats: result.stats ? { ...result.stats, tokens_per_sec: result.stats.tokensPerSecond,
                    total_tokens: result.stats.totalTokens, duration: result.stats.time } : null,
                created_at: new Date().toISOString(),
            };
            const { db } = require('./db');
            return db.transaction(() => {
                if (result.message.id !== target.id) db.prepare('DELETE FROM messages WHERE id = ? AND session_id = ?').run(result.message.id, data.sessionId);
                // The surviving reply row now represents this run, so its
                // additional-prompts footer follows the regenerated answer.
                if (result.runId) db.prepare('UPDATE messages SET run_id = ? WHERE id = ? AND session_id = ?').run(result.runId, target.id, data.sessionId);
                db.prepare('UPDATE sessions SET active_leaf_id = ? WHERE id = ?').run(target.id, data.sessionId);
                return { ...result, message: appendReplyVariant(data.sessionId, target, variant) };
            })();
		},
		"session:set-active-variant": ({ sessionId, messageId, index }) => setActiveVariant(sessionId, messageId, index),
		"session:select-message-branch": ({ sessionId, messageId }) => selectMessageBranch(sessionId, messageId),
		"engine:branch-and-execute": async (data, notify, sender) => {
			if (activeStreams.has(data.sessionId)) throw new Error('This session is already running.');
			if (typeof data.modelId !== 'string' || !data.modelId.trim()) throw new Error('Select a model before editing.');
			validateChatProvider(data.activeChatProvider);
			const { branchUserMessage, db } = require('./db');
			if (!db.prepare("SELECT id FROM messages WHERE id = ? AND session_id = ? AND role = 'user'")
				.get(data.messageId, data.sessionId)) throw new Error('User message not found in this session.');
			const { userMessageId, sessionId } = branchUserMessage(data);
			db.prepare('DELETE FROM session_summaries WHERE session_id = ?').run(sessionId);
			db.prepare('UPDATE messages SET archived = 0, is_summarized = 0 WHERE session_id = ?').run(sessionId);
			const { messages } = require('./engineManager').buildBranchContext(userMessageId, data.modelId);
			return { ...await handlers['engine:chat']({ ...data, messages }, notify, sender), userMessageId };
		},
		"engine:get-load-config": ({ modelId }) => getLoadConfig(modelId),
		"engine:launch": ({ modelId, config }) => launchEngine(modelId, config),
        "attachment:cleanup-status": () => require('./attachmentCleanup').status(),
        "attachment:cleanup-preview": () => require('./attachmentCleanup').run({dryRun:true}),
        "attachment:cleanup": () => require('./attachmentCleanup').run(),
        "attachment:bridge": (_input, _notify, sender) => require('./attachmentStore').bridge(sender),
        "attachment:stage": async (input, _notify, sender) => {
            const store=require('./attachmentStore'); store.assertBridge(sender,input.bridgeToken);
            const policy=await require('./attachmentAccess').getAttachmentPolicy(input,getEngineConfig);
            const {assertAttachmentNames}=await import('../lib/attachmentPolicy.mjs');
            if(!Array.isArray(input.files)) throw new Error('Invalid attachment selection.');
            assertAttachmentNames(input.files.map(file=>file.nativePath || file.name),policy);
            const staged=await store.stage(input.files,input);
            let tokens=attachmentDraftOwners.get(sender);
            if(!tokens) {
                tokens=new Set();attachmentDraftOwners.set(sender,tokens);
                sender.once('destroyed',()=>{
                    try {
                        const {db}=require('./db');
                        for(const token of tokens) db.prepare('DELETE FROM attachment_drafts WHERE token=?').run(token);
                    } catch { /* Restart classification recovers closed-database cases. */ }
                    tokens.clear();
                });
            }
            for(const file of staged) {
                if(sender.isDestroyed?.()) require('./db').db.prepare('DELETE FROM attachment_drafts WHERE token=?').run(file.draft_token);
                else tokens.add(file.draft_token);
            }
            return staged;
        },
        "attachment:retarget": ({fromSessionId,toSessionId,attachments}) =>
            require('./attachmentStore').retargetDrafts(attachments,fromSessionId,toSessionId),
        "attachment:open": async ({sessionId,attachment}) => {
            const store=require('./attachmentStore'); store.checkSession(sessionId); const row=store.authorize(attachment,sessionId);
            if(row.omitted) throw new Error('This attachment was explicitly omitted. Restore it in attachment details.');
            await store.verified(store.version(row.version_id));
            return shell.openPath(row.file_path);
        },
        "attachment:inspect": ({sessionId,attachment}) => require('./attachmentStore').inspect(attachment,sessionId),
        "attachment:list-chat": ({sessionId}) => require("./workPanelFiles").list(sessionId),
        "attachment:document": input => require("./workPanelFiles").preview(input),
        "attachment:preview": ({sessionId,attachment,thumbnail}) => require('./attachmentStore').preview(attachment,sessionId,thumbnail === true),
        "attachment:recover": async ({sessionId,attachment,action}) => {
            const store=require('./attachmentStore'); store.checkSession(sessionId); store.authorize(attachment,sessionId);
            let selectedPath;
            if(action==='locate' || action==='replace') {
                // Never accept a relink path from web content. The main dialog grants it.
                const selection=await dialog.showOpenDialog({title:'Locate the original attachment',properties:['openFile']});
                if(selection.canceled || !selection.filePaths.length) return null;
                selectedPath=selection.filePaths[0];
            }
            return store.recover(attachment,sessionId,action,selectedPath);
        },
        "attachment:issues": async ({sessionId}) => {
            require('./attachmentStore').checkSession(sessionId);
            const rows=require('./db').db.prepare(`SELECT a.* FROM message_attachments a JOIN messages m ON m.id=a.message_id WHERE m.session_id=? AND a.version_id IS NOT NULL`).all(sessionId);
            const issues=[];
            for(const row of rows) { const status=await require('./attachmentStore').inspect(row,sessionId); if(status.status!=='ready' && status.status!=='omitted') issues.push(status); }
            return issues;
        },
		"file:attachment-policy": input => require('./attachmentAccess').getAttachmentPolicy(input, getEngineConfig),
        "file:process-uploads": async input => {
            if (Array.isArray(input)) {
                const engine = getEngineConfig?.();
                input = { files: input, modelId: engine?.modelPath, activeChatProvider: { type: 'local' } };
            }
            const policy = await require('./attachmentAccess').getAttachmentPolicy(input, getEngineConfig);
            const { assertAttachmentNames } = await import('../lib/attachmentPolicy.mjs');
            if (!Array.isArray(input.files)) throw new Error('Invalid uploads.');
            assertAttachmentNames(input.files.map(file => typeof file === 'string' ? file : file.name), policy);
            if(input.files.some(file=>typeof file==='string' || file?.nativePath || file?.file_path))
                throw new Error('Disk paths are not attachment authorization. Use the native file selection bridge.');
            return processUploads(input.files);
        },
		"workspace:compaction-activity-list": ({ sessionId }) => require('./workspaceCompactionActivity').list(sessionId),
        "session:get-all": () => getAllSessions(),
        "session:project-page": options => require('./sidebarSessions').getProjectPage(options),
        "session:sidebar-list": options => require('./sidebarSessions').getSidebarSessions(options),
        "session:folder-page": options => require('./sidebarSessions').getFolderPage(options),
        "session:search-titles": input => require('./spotlightSearch').searchChatTitles(require('./db').db, input),
        "session:spotlight-search": input => require('./spotlightSearch').searchSpotlight(require('./db').db, input),
		"session:create-folder": ({ folderName }) => createFolder(folderName),
        "session:rename-folder": ({ folderName, newName }) => require('./sessionManager').renameFolder(folderName, newName),
        "session:delete-folder": ({ folderName }, _notify, sender) => require('./sessionDeletion').deleteFolder(
            folderName, sender, controller => [...(requests.get(sender)?.values() ?? [])].includes(controller)),

		"session:load": ({ sessionId }) => loadSession(sessionId),
		"session:message-page": async ({ sessionId, beforeId = null }) => {
            const session = require('./sessionManager').loadMessagePage(sessionId, beforeId);
            if (!session) return null;
            const { compactMessageForDisplay } = await import('../lib/toolDisplay.mjs');
            return { ...session, messages: session.messages.map(compactMessageForDisplay) };
        },
        "session:load-display": async ({ sessionId }) => {
			// A restored tab can outlive its session row: the chat was deleted in
			// another tab, or the tab was flagged saved for a session whose first
			// message never reached the database. The renderer renders that as an
			// empty chat, so report the absence as `null` instead of throwing a
			// main-process handler error on every launch.
			let session;
			try {
				session = loadSession(sessionId);
			} catch (error) {
				if (error?.message === 'Session not found.') return null;
				throw error;
			}
			const { compactMessageForDisplay } = await import('../lib/toolDisplay.mjs');
			return { ...session, messages: session.messages.map(compactMessageForDisplay) };
		},
		"session:set-model": ({ sessionId, modelId }) => setSessionModel(sessionId, modelId),
		"session:set-pinned": ({ sessionId, pinned }) => require('./sessionManager').setSessionPinned(sessionId, pinned),
		"session:rename": ({ sessionId, title }) => updateSession(sessionId, "title", title),
		// Name only the persisted first prompt, before the main response starts.
		"session:generate-title": async ({ sessionId, prompt, modelId, activeChatProvider }) => {
			if (typeof sessionId !== "string" || !sessionId.trim()) throw new Error("Invalid session.");
			if (typeof modelId !== "string" || !modelId.trim()) throw new Error("Invalid model.");
			if (typeof prompt !== "string" || !prompt.trim()) throw new Error("Invalid prompt.");
			const target = validateChatProvider(activeChatProvider);
			const cloud = target.type === "cloud";
			const config = getEngineConfig?.(modelId);
			if (!cloud && !config) throw new Error("Start the local model server first.");
			const engine = require("./subagents/modelSelection").buildChatEngine({ cloud, target, config, modelId });
			const { resolveProvider, isEngineReady, engineNotReadyError } = require("./subagents/providers");
			if (!isEngineReady(engine)) throw engineNotReadyError(engine, "naming this chat");
			const claim = claimTitleGeneration(sessionId, prompt);
			if (!claim) return { applied: false, title: null };
			const { expectedTitle } = claim;
			const { TITLE_SYSTEM_PROMPT, sanitizeChatTitle } = await import("../lib/chatTitle.mjs");
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), 30_000);
			let finishEngineRequest;
			try {
				finishEngineRequest = cloud ? undefined : beginEngineRequest?.(modelId);
				const reasoning = await reasoningRuntime.resolveCompactionReasoning({ target, modelId: engine.modelId, localModel: config?.modelMetadata, contextSize: engine.contextLength });
				const reasoningFields = reasoningRuntime.requestFieldsForEngine(engine, reasoning);
				const { ok, result, status } = await resolveProvider(engine).chatCompletion({
					engine,
					signal: controller.signal,
					payload: {
						model: engine.modelId,
						messages: [
							{ role: "system", content: TITLE_SYSTEM_PROMPT },
							{ role: "user", content: prompt.trim().slice(0, 2000) },
						],
						temperature: 0.2,
						max_tokens: reasoning.effective?.mode === "off" ? 128 : 1024,
						...reasoningFields,
					},
				});
				if (!ok) throw new Error(`Title generation failed (HTTP ${status}).`);
				const title = sanitizeChatTitle(result);
				if (!title) return { applied: false, title: null };
				const applied = applyGeneratedTitle(sessionId, expectedTitle, title);
				return { applied, title: applied ? title : null };
			} finally {
				clearTimeout(timeout);
				finishTitleGeneration(sessionId);
				finishEngineRequest?.();
			}
		},
		"session:move-to-folder": ({ sessionId, folderName }) =>
			updateSession(sessionId, "folder_name", folderName),
		"session:delete": ({ sessionId }, _notify, sender) => require('./sessionDeletion').deleteConversation(
            sessionId, sender, controller => [...(requests.get(sender)?.values() ?? [])].includes(controller)),
		"session:delete-message": ({ sessionId, messageId }) =>
            require('./sessionDeletion').deleteConversationMessage(sessionId, messageId),
		"session:branch-chat": ({ sourceSessionId, targetMessageId }) =>
			branchChat(sourceSessionId, targetMessageId),
		"session:edit-message": ({ messageId, newContent }) => editMessage(messageId, newContent),
        "agent:get-tools": ({ sessionId = null, permissionMode } = {}) => {
          const nativeNames = new Set(agentTools.map(tool => tool.function.name));
          const memoryEnabled = sessionId ? require('./profileSettings').getSessionSettings(sessionId, null).effective.memoryEnabled : true;
          return getToolContext([], memoryEnabled, sessionId, permissionMode, null, {fullCatalog: true}).tools.filter(tool => nativeNames.has(tool.function.name));
        },
        "agent:execute-tool": async ({ name, arguments: args, sessionId, permissionMode }, _notify, sender) => {
            if (!['delegate_task', 'extract_web_page_data', 'spawn_sub_agent'].includes(name)) {
                const result = await executeAgentTool({ name, arguments: args, sessionId, permissionMode });
                if (name === 'update_plan' && result?.success && !sender.isDestroyed()) {
                    const latestPlan = planForPush(sessionId);
                    if (latestPlan) sender.send('session:plan-updated', { sessionId, plan: latestPlan });
                }
                return result;
            }
            if (requests.size || standaloneDelegation) throw new Error('Wait for the active chat before delegating a standalone task.');
            standaloneDelegation = true;
            const controller = new AbortController();
            const abort = () => controller.abort(cancellationReason('renderer-destroyed'));
            let finish;
            let closeStandaloneReview = () => {};
            try {
                sender.once('destroyed', abort);
                finish = beginEngineRequest?.();
                const config = getEngineConfig?.();
                const engine = { provider: 'local', port: config?.port, modelId: config?.modelPath, contextLength: config?.activeModelConfig?.contextLength };
                closeStandaloneReview = require('./approvalReviewer').openContext(sessionId, { getEngine: () => engine,
                    userMessages: require('./sessionManager').getActiveMessages(sessionId).filter(message => message.role === 'user') });
                return await executeAgentTool({ name, arguments: args, sessionId, permissionMode, signal: controller.signal,
                    requestChildApproval: childApprovalRouter(sender, sessionId),
                    onChildSession: childId => claimChild(require('./subagents/sessionManager').getSession(childId), sender),
                    engine });
            } finally {
                closeStandaloneReview();
                finish?.(); sender.removeListener('destroyed', abort); standaloneDelegation = false;
            }
        },
        "memory:get-tools": () => memoryTools,
		"memory:execute-tool": async (data) => {
            await guardTool({ name: data.name, args: typeof data.arguments === "string" ? JSON.parse(data.arguments) : data.arguments, permissionMode: data.permissionMode, sessionId: data.sessionId, project: sessionProject(data.sessionId) });
            return executeMemoryTool(data);
        },
		"session:prepare-messages": (data) => prepareChatMessages(data),
		"memory:get-core": ({ modelId }) => getCoreMemories(modelId),
		"memory:search": ({ query, modelId }) => searchPermanentMemories(query, modelId),
		"memory:add": (data) => {
			if (!data || typeof data !== "object" || Array.isArray(data)) {
				throw new TypeError("Memory data must be an object.");
			}
			const { category, content, scope, alwaysInject } = data;
			return addPermanentMemory({ category, content, scope, alwaysInject });
		},
		"memory:all": () => getAllActiveMemories(),
		"memory:delete": (id) => deleteMemory(id),
		"session:get-or-create": ({ sessionId, modelId, projectId }) => getOrCreateSession(sessionId, modelId, projectId),
		"session:save-message": ({
			sessionId,
			role,
			content,
			attachments = [],
			stats = null,
			toolCalls = null,
			thinking = null,
			messageId = null,
			identity = null,
            displayName = identity?.displayName,
            executionSteps = null,
		}) => {
			// Accept the captured name on the message payload as well as legacy identity.
            const savedIdentity = displayName == null ? identity : { ...identity, displayName };
			// Persist this generation's captured display names, never live UI selections.
			return saveMessage(
				sessionId,
				role,
				content,
				attachments,
				stats,
				toolCalls,
				thinking,
				messageId,
				 savedIdentity,
                executionSteps,
			);
		},
        "session:validate-references": ({ sessionIds }) => {
            if (!Array.isArray(sessionIds) || sessionIds.length > 50 || sessionIds.some(id => typeof id !== 'string' || !id || id.includes('\0'))) throw new TypeError('Invalid session references.');
            return sessionIds.filter(id => {
                try { require('./sessionDeletion').assertAvailable(id); return false; }
                catch (error) { if (error.code === 'deleted-conversation') return true; throw error; }
            });
        },
		"session:get-usage": ({ sessionId, modelId }) => getContextUsage(sessionId, modelId),
		// Tokenizer-based measurement of the prepared prompt for the next
		// request. Event-driven only (never polled): the renderer calls this
		// after prompt state changes. Failures degrade to a labeled estimate.
		"session:measure-context": async ({ sessionId, modelId, cloud = false, permissionMode = undefined, userText = "" }) => {
			try {
			const config = getEngineConfig?.(modelId);
			return await require("./promptMeasurement").measurePreparedContext({ sessionId, modelId, cloud, permissionMode, userText,
				engine: cloud || !config ? null : { port: config.port, modelPath: config.modelPath ?? config.activeModelConfig?.modelPath ?? null,
					contextLength: config.activeModelConfig?.contextLength ?? 32768,
                    localModel: config.modelMetadata, runtimeIdentity: config.runtimeIdentity, parallelSlots: config.activeModelConfig?.parallel } });
            } catch (error) {
                if (['deleted-conversation', 'stale-measurement'].includes(error?.code))
                    return { sessionId, modelId, cancelled: true, code: error.code };
                throw error;
            }
		},
		"session:get-messages": ({ sessionId }) => getActiveMessages(sessionId),
		"session:get-summary": ({ sessionId }) => require('./contextInspection').getSummaryForDisplay(sessionId),
		// Read-only Workspace Context inspection (see src/main/contextInspection.js).
		// Same trusted-sender + withDataAccess wrapping as every handler below.
		"session:get-checkpoint": ({ sessionId }) => require('./contextInspection').getCheckpointForDisplay(sessionId),
		"session:get-checkpoint-history": ({ sessionId, limit, checkpointId }) => require('./contextInspection').getCheckpointHistoryForDisplay(sessionId, limit, checkpointId),
		"session:get-briefs": ({ sessionId }) => require('./contextInspection').getBriefsForDisplay(sessionId),
		// Read-only durable task plan for the workspace sidebar. Null for a
		// casual session or a task that has not created a plan yet.
		...require('./previewIpc').createHandlers(),
        "session:stop-background-command": async ({ sessionId, commandId }) => {
            const project = require('./toolPermissions').sessionProject(sessionId);
            if (!project?.root_path) throw new Error('Workspace session required.');
            return require('./backgroundCommands').stopForSession(commandId, sessionId, await require('node:fs/promises').realpath(project.root_path));
        },
        "session:get-background-commands": async ({ sessionId }) => {
            const project = require('./toolPermissions').sessionProject(sessionId);
            return project?.root_path ? require('./backgroundCommands').list(sessionId, await require('node:fs/promises').realpath(project.root_path)) : [];
        },
        "session:get-plan": ({ sessionId }) => require('./workspacePlan').getPlan(sessionId),
        // Explicit W2 preparation only. This API never calls the compaction
        // commit path and never changes the prompt or active history.
        "session:generate-compact-candidate": () => ({ compressed: false, reason: 'model-request-boundary' }),
		"session:get-archived-messages": ({ sessionId, limit, offset }) => require('./contextInspection').getArchivedMessagesForDisplay(sessionId, { limit, offset }),
        "session:trigger-compression": () => ({ scheduled: false, reason: 'model-request-boundary' }),
	};

    for(const method of ['list','create','read','send','cancel','close','draft','settings','capabilities','attach','preview','removeAttachment','approve','answer']) handlers[`work-side-chat:${method}`]=input=>sideChats[method](input);
	const registered = [];
    for(const channel of ['session:prepare-messages','engine:chat','engine:branch-and-execute','session:regenerate-last']) {
        const original=handlers[channel];
        handlers[channel]=(...args)=>require('./attachmentStore').withSnapshots(args[0]?.sessionId,args[0]?.attachments,()=>original(...args));
    }

	const unregisterChatTurnHandler = require('./agentTurnRunner').registerChatTurnHandler(handlers["engine:chat"]);
	const dispose = () => {
        sideChats.shutdown();
        disposeModelDownloads();
		unregisterChatTurnHandler();
		mcpManager.off("changed", broadcast);
		subscribers.clear();
        unregisterTaskTools();
		scheduledTaskEvents?.off?.('event', forwardScheduledTaskEvent);
		scheduledSubscribers.clear();
		for (const active of requests.values()) for (const controller of active.values()) controller.abort(cancellationReason('ipc-disposed'));
		for (const channel of registered.splice(0)) ipcMain.removeHandler(channel);
	};
	try {
		for (const [channel, handler] of Object.entries(handlers)) {
			ipcMain.handle(channel, async (event, payload) => {
				if (!isTrustedSender(event)) throw new Error("Unauthorized IPC sender.");
				if (channel === 'config:migrate-app-data') return handler(payload);
                if (['session:prepare-messages','session:save-message','rag:index'].includes(channel) && payload?.attachments?.some(file=>!file?.version_id))
                    throw new Error('Attachment paths are not authorization. Select the file through the native attachment bridge.');
                if(channel==='rag:index') require('./attachmentStore').checkSession(payload?.sessionId);
                return require('./dataAccess').withDataAccess(async () => {
                if (channel.startsWith("mcp:") && !subscribers.has(event.sender)) {
                    subscribers.add(event.sender);
                    event.sender.once('destroyed', () => subscribers.delete(event.sender));
                }
				if (
					channel === "engine:chat" ||
					channel === "engine:branch-and-execute" ||
                    channel === "agent:execute-tool" ||
					channel === "session:regenerate-last" ||
					channel === "engine:cancel-chat" ||
					channel === "engine:cancel-session" ||
                    channel === "loop:respond" ||
                    channel === "engine:recovery-response" ||
                    channel === "engine:tool-limit-response" ||
                    channel === "engine:tool-approval-response" ||
                    channel === 'engine:list-tool-approvals' ||
                    channel === 'engine:tool-approval-shown' ||
                    channel === 'engine:defer-tool-approvals' ||
                    channel === "engine:ask-user-response" ||
					channel === "rag:index"
				) {
					const dispatcher = createStreamDispatcher(event.sender, payload.requestId, payload.sessionId, () => isTrustedSender(event));
					try { return await handler(
						payload,
						(result) => dispatcher.dispatch(result),
						event.sender,
                        record => { if (!event.sender.isDestroyed() && isTrustedSender(event)) event.sender.send('workspace:compaction-activity', record); },
					); } finally { dispatcher.close(); }
				}
                if (channel === 'workspace:search-text' || channel === 'workspace:search-files') {
                    return handler(payload, data => {
                        if (typeof payload?.requestId === 'string' && !event.sender.isDestroyed() && isTrustedSender(event))
                            event.sender.send('workspace:search-progress', { requestId: payload.requestId, ...data });
                    });
                }
				if (channel === "session:trigger-compression") {
					return handler(payload, (result) => {
						if (!event.sender.isDestroyed() && isTrustedSender(event)) {
							event.sender.send("session:compression-complete", result);
						}
					});
				}
				// Steering handlers read/write only main-process state but need the
				// sender identity to prove run ownership. No stream dispatcher is
				// involved: status updates are compact direct events. The scheduled
				// task subscriber needs the sender to address future events.
				if (channel.startsWith("attachment:") || channel.startsWith("steering:") || channel === 'subagent:continue' || channel === 'subagent:recover' || channel === "engine:set-permission-mode" || channel === "session:delete" || channel === "session:delete-folder" ||
					channel === "scheduled-task:subscribe") return handler(payload, () => {}, event.sender);
				return handler(payload);
                });
			});
			registered.push(channel);
		}
	} catch (error) {
		dispose();
		throw error;
	}
	return dispose;
}

module.exports = { registerIpcHandlers, registerMemoryPalaceHandlers: registerIpcHandlers };
