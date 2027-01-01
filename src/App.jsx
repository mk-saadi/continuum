import { useCompanionTabs, CompanionMascot } from "./hooks/useCompanionTabs.jsx";
import BrowserPane, { BrowserDock, BrowserHeader } from "./components/browser/BrowserPane.jsx";
import { providerModelSelection } from "./lib/providerModelSelection.mjs";
import HibernatingTab from "./components/main-app/HibernatingTab.jsx";
import { usePageVisible } from "./context/ViewActivity.jsx";
import FloatingMascot from './components/mascot/FloatingMascot';
import CommandSpotlight from "./components/CommandSpotlight.jsx";
import SubagentTranscriptModal from './components/chat/SubagentTranscriptModal.jsx';
import NotificationSoundLifecycle from './components/NotificationSoundLifecycle.jsx';
import ProjectsView from "./components/ProjectsView";
import ProjectWorkspace from "./components/ProjectWorkspace";
import ModelsPage from "./components/ModelsPage.jsx";
import CalendarPage, { CalendarReminders } from './components/CalendarPage.jsx';
import EnginePage from "./components/EnginePage.jsx";
import TasksView from "./components/scheduled-tasks/TasksView.jsx";
import ProjectModal from "./components/ProjectModal";
import PageChrome from "./components/main-app/PageChrome.jsx";
import Header from "./components/main-app/Header.jsx";
import SettingsModal from "./components/main-app/SettingsModal.jsx";
import ModelSelectorModal from "./components/main-app/ModelSelectorModal.jsx";
import useAvatarSettings from "./hooks/useAvatarSettings";
import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from "react";
import { useMemoryPalace } from "./components/MemoryPalace.jsx";
import { ChatInterface } from "./components/main-app/ChatInterface.jsx";
import { Titlebar } from "./components/main-app/Titlebar.jsx";
import TabBar from "./components/TabBar.jsx";
import { TabProvider, useTabs, useUtilityNavigation } from "./context/TabContext.jsx";
import { CompressionEventsProvider } from "./context/CompressionEventsContext.jsx";
import { ChatSidebarProvider, UIStateProvider, useModalActions, useModalState, useTheme } from "./context/UIStateContext.jsx";
import useBackgroundSettings from "./hooks/useBackgroundSettings";
import { defaultPermissionMode } from "./lib/permissionModes.mjs";
import { workspaceHeaderFor } from "./lib/headerWorkspace.mjs";

// Global modal visibility lives in UIStateContext, so this subscriber is the
// only thing that re-renders when a modal opens or closes — AppContent, the tab
// list and every mounted chat transcript stay put.
function GlobalModals({
	models,
	selectedModel,
	engines,
	cloudProviders,
	activeChatProvider,
	onSelectProvider,
	onSelectModel,
	scanning,
	onScan,
	engineRunning,
	serverError,
	onLoadedModel,
	onUnloadModel,
	onCreateProject,
}) {
	const actions = useModalActions();
	const modals = useModalState();
	const openUtility = useUtilityNavigation();
	return (
		<>
			{modals?.modelSelectorOpen && (
				<ModelSelectorModal
					models={models}
					selectedModel={selectedModel}
					engines={engines}
					cloudProviders={cloudProviders}
					activeChatProvider={activeChatProvider}
					onSelectProvider={onSelectProvider}
					onSelectModel={onSelectModel}
					scanning={scanning}
					onScan={onScan}
					engineRunning={engineRunning}
					serverError={serverError}
					onLoaded={onLoadedModel}
					onUnloadModel={onUnloadModel}
					onDiscover={() => { actions.closeModelSelector(); openUtility("models"); }}
					onClose={actions.closeModelSelector}
				/>
			)}
			{modals?.projectModalOpen && (
				<ProjectModal onClose={actions.closeProjectModal} onCreate={onCreateProject} />
			)}
		</>
	);
}

// Per-tab settings panel. Subscribing to the modal + theme contexts here means
// opening the panel (or switching theme) never re-renders the tab's transcript.
export function SettingsModalSlot({ active, palace, avatars, models, engineRunning, serverPort, serverError }) {
	const actions = useModalActions();
	const modals = useModalState();
	const themeState = useTheme();
	// The palace publishes a new object on every 2-second context poll. The
	// settings modal only reads a few fields from it, so it is narrowed here:
	// passing the whole object made every poll rebuild the entire settings
	// tree, which is what made opening and scrolling the modal feel heavy.
	const palaceView = useMemo(
		() => ({
			api: palace?.api,
			enabled: palace?.enabled,
			toggle: palace?.toggle,
			mcpStatus: palace?.mcpStatus,
			refresh: palace?.refresh,
		}),
		[palace?.api, palace?.enabled, palace?.toggle, palace?.mcpStatus, palace?.refresh],
	);
	if (!modals?.settingsOpen || !active) return null;
	return (
		<SettingsModal
			initialTab={modals.settingsTab}
			palace={palaceView}
			avatars={avatars}
			models={models}
			theme={themeState?.theme}
			onChangeTheme={themeState?.setTheme}
			engineRunning={engineRunning}
			serverPort={serverPort}
			serverError={serverError}
			onClose={actions.closeSettings}
		/>
	);
}

function AppContent() {
	const pageVisible = usePageVisible();
	const { tabs, activeTab, activeTabId, updateTab, markTabSaved, openSessionTab, openUtility, utilityPage, utilityTarget } = useTabs();
	// Stable action object: opening the project modal from the sidebar must not
	// subscribe AppContent (or TabPane) to modal visibility changes.
    useEffect(() => {
      const openTask = event => { if (typeof event.detail?.taskId === 'string') openUtility('tasks', {taskId:event.detail.taskId,openDetails:true}); };
      window.addEventListener('continuum:open-scheduled-task', openTask);
      return () => window.removeEventListener('continuum:open-scheduled-task', openTask);
    }, [openUtility]);
	const modalActions = useModalActions();
	const utilityHeaderHost = useRef(null);
	const [projects, setProjects] = useState([]);
	const [projectsLoading, setProjectsLoading] = useState(true);
	const [projectsError, setProjectsError] = useState("");
	const refreshProjects = useCallback(async () => {
		setProjectsLoading(true);
		setProjectsError("");
		try {
			setProjects(await window.api.listProjects());
		} catch (error) {
			setProjectsError(error.message);
		} finally {
			setProjectsLoading(false);
		}
	}, []);
	useEffect(() => {
		refreshProjects();
	}, [refreshProjects]);
	const companion = useCompanionTabs(projects,refreshProjects);
	const updateProject = useCallback(
		(updated) =>
			setProjects((previous) =>
				previous
					.map((project) => (project.id === updated.id ? updated : project))
					.sort((a, b) => b.is_pinned - a.is_pinned || b.updated_at.localeCompare(a.updated_at)),
			),
		[],
	);
	const avatars = useAvatarSettings();
	// Owns the custom background image + whole-UI opacity layer (side effect;
	// the returned state is currently unused by the shell itself).
	useBackgroundSettings();
	const [models, setModels] = useState([]);
	const selectedModel = activeTab.modelId;
	// Every running local engine (one per loaded model). The pool is shared by
	// all chat tabs; a tab routes to whichever engine matches its model.
	const [engines, setEngines] = useState([]);
	// The engine the UI last acted on, used when a tab falls back to "local".
	const [activeModelPath, setActiveModelPath] = useState(null);
	const activeChatProvider = activeTab.modelId?.startsWith("cloud:")
		? {
				type: "cloud",
				provider: activeTab.modelId.split(":")[1],
				model: activeTab.modelId.split(":").slice(2).join(":"),
			}
		: { type: "local" };
	const [cloudProviders, setCloudProviders] = useState([]);
	useEffect(() => {
		let active = true;
		const refresh = () =>
			window.api
				.getCloudProviders()
				.then((rows) => {
					if (active) {
						setCloudProviders(rows);
					}
				})
				.catch(console.error);
		refresh();
		window.addEventListener("cloud-providers-changed", refresh);
		return () => {
			active = false;
			window.removeEventListener("cloud-providers-changed", refresh);
		};
	}, []);
	const [scanning, setScanning] = useState(false);
	const scanInProgress = useRef(false);
	const [serverError, setServerError] = useState(null); // last bridge-level error (spawn/bind failure, etc.)
	// Stable array: rebuilt only when the underlying model/cloud lists change,
	// so unrelated AppContent renders do not invalidate every TabPane.
	// Cloud providers no longer store a single model. A provider's legacy saved
	// model is listed for compatibility, and every chat tab's current cloud
	// selection is added so the header and transcript can resolve its name.
	const chatModels = useMemo(() => {
		const cloudModels = [];
		const seen = new Set();
		for (const row of cloudProviders) {
			if (!row.configured) continue;
			const modelId = row.modelId?.trim();
			if (!modelId) continue;
			const id = `cloud:${row.id}:${modelId}`;
			seen.add(id);
			cloudModels.push({ id, name: `${row.name} / ${modelId}` });
		}
		for (const item of tabs) {
			if (!item.modelId?.startsWith("cloud:") || seen.has(item.modelId)) continue;
			const [, providerId, ...rest] = item.modelId.split(":");
			const model = rest.join(":");
			if (!providerId || !model) continue;
			const provider = cloudProviders.find((row) => row.id === providerId);
			seen.add(item.modelId);
			cloudModels.push({
				id: item.modelId,
				name: `${provider?.name || providerId} / ${model}`,
			});
		}
		return [...models, ...cloudModels];
	}, [models, cloudProviders, tabs]);

	// Scan on mount; clicking an empty dropdown also allows a retry.
	const handleScanClick = useCallback(async () => {
		const { modelsAPI } = window;
		if (!modelsAPI || scanInProgress.current) return;
		scanInProgress.current = true;
		setScanning(true);
		try {
			const config = await window.api.getConfig();
			const result = await modelsAPI.scanLocalModels(config.modelDirectory);
			if (result.success) {
				const scannedModels = result.models || [];
				setModels(scannedModels);
			}
		} catch (err) {
			console.error("Model scan failed:", err);
		} finally {
			scanInProgress.current = false;
			setScanning(false);
		}
	}, []);
	useEffect(() => {
		handleScanClick();
	}, [handleScanClick]);
	useEffect(() => {
		window.addEventListener("model-directory-changed", handleScanClick);
		return () => window.removeEventListener("model-directory-changed", handleScanClick);
	}, [handleScanClick]);
	// Listen for engine status changes from the main process. Status now
	// carries the full `engines` pool (one entry per loaded model); this is the
	// only place the pool is written, so its ports always reflect what the
	// backend actually bound.
	useEffect(() => {
		const { terminalAPI, electronAPI } = window;
		if (!terminalAPI) return;
		let statusVersion = 0;
		let disposed = false;
		const applyStatus = (payload) => {
			if (disposed) return;
			statusVersion++;
			const list = Array.isArray(payload?.engines)
				? payload.engines
				: payload?.modelPath
					? [payload]
					: [];
			setEngines(previous => {
				const next = list.map(engine => {
					const old = previous.find(item => item.modelPath === engine.modelPath);
					if (!old) return engine;
					const config = JSON.stringify(old.activeModelConfig) === JSON.stringify(engine.activeModelConfig) ? old.activeModelConfig : engine.activeModelConfig;
					const merged = { ...engine, activeModelConfig: config };
					return JSON.stringify(old) === JSON.stringify(merged) ? old : merged;
				});
				return next.length === previous.length && next.every((engine, index) => engine === previous[index]) ? previous : next;
			});
			const activePath = payload?.modelPath ?? list.at(-1)?.modelPath ?? null;
			setActiveModelPath(activePath);
			if (payload?.modelPath) {
				try {
					localStorage.setItem("lastSelectedModelPath", payload.modelPath);
				} catch {
					/* Selection still works without storage. */
				}
			}
			if (list.length) setServerError(null);
		};
		const cleanupStatus = terminalAPI.onStatus(applyStatus);
		// Initial status check
		const initialVersion = statusVersion;
		Promise.all([terminalAPI.status(), electronAPI?.getEngineStatus()])
			.then(([status, modelStatus]) => {
				if (statusVersion === initialVersion) applyStatus({ ...status, ...modelStatus });
			})
			.catch((error) => {
				if (!disposed && statusVersion === initialVersion) setServerError(error.message);
			});
		// Dedicated error channel for bridge-level failures (bind conflicts,
		// spawn failures, unexpected exits) that aren't just a stdout/stderr
		// log line. Not present in the current preload.js — guarded so this
		// is a no-op until/unless that's added, rather than throwing.
		const cleanupError = terminalAPI.onError
			? terminalAPI.onError((message) => {
					setServerError(message);
				})
			: undefined;
		return () => {
			disposed = true;
			cleanupStatus?.();
			cleanupError?.();
		};
	}, []);
	// Bound to the active tab. Kept stable per active tab so the model selector
	// consumer is not invalidated by unrelated shell renders.
	const setSelectedModel = useCallback((modelId) => updateTab(activeTabId, { modelId }), [updateTab, activeTabId]);
	const defaultLocalModel = activeModelPath ?? engines[0]?.modelPath ?? selectedModel;
	const setActiveChatProvider = useCallback(
		(provider) =>
			updateTab(activeTabId, {
				modelId: providerModelSelection(provider, defaultLocalModel),
			}),
		[updateTab, activeTabId, defaultLocalModel],
	);
	const onLoadedModel = useCallback(
		(result) => {
			setServerError(result.warning || null);
			if (result.modelPath) {
				setSelectedModel(result.modelPath);
				try {
					localStorage.setItem("lastSelectedModelPath", result.modelPath);
				} catch {
					/* Optional. */
				}
			}
		},
		[setSelectedModel],
	);
	const onLoadModel = useCallback(async (modelPath, { throwOnError = false } = {}) => {
		if (!modelPath || modelPath.startsWith("cloud:")) return;
		try {
			const model = models.find(item => item.id === modelPath);
			const { config, remembered, projectorPath } = await window.api.getModelLoadConfig(modelPath);
			const result = await window.api.launchEngine(modelPath, {
				...config,
				reasoningFormat: remembered ? (config.reasoningFormat ?? "auto") : (model?.reasoningFormat ?? "auto"),
				mmprojPath: projectorPath !== undefined ? projectorPath : model?.mmprojPath || null,
				rememberSettings: remembered,
				allowPartialOffload: false,
			});
			if (result?.requiresConfirmation) {
				throw new Error("Review this model’s load settings in the model selector before loading.");
			}
			if (!result?.success) throw new Error(result?.error || "Could not load this model.");
			setServerError(result.warning || null);
		} catch (error) {
			setServerError(error.message || "Could not load this model.");
            if (throwOnError) throw error;
		}
	}, [models]);
	// Unload one engine without touching the others in the pool.
	const onUnloadModel = useCallback(async (modelPath) => {
		try {
			await window.api.unloadEngine(modelPath);
		} catch (error) {
			setServerError(error.message);
		}
	}, []);
	const handleCreateProject = useCallback(
		async (fields) => {
			const project = await window.api.createProject(fields);
			setProjects((previous) => [...previous, project]);
			updateTab(activeTabId, { projectId: project.id, view: "project" });
		},
		[updateTab, activeTabId],
	);
	return (
		<div className="sk-app sk-app-window flex flex-col h-full w-full overflow-hidden bg-[var(--surface)] shadow-[0_8px_32px_var(--window-shadow)]">
			<ChatSidebarProvider sessionId={activeTab?.sessionId} tabId={activeTab?.id}>
				<CommandSpotlight projects={projects} models={models} engines={engines} onLoadedModel={onLoadedModel} />
			</ChatSidebarProvider>
			<Titlebar><TabBar projects={projects} /></Titlebar>
            <div ref={utilityHeaderHost} className="shrink-0" />
            <CalendarReminders open={() => openUtility('calendar')} />
            {utilityPage === 'calendar' && <CalendarPage close={() => openUtility(null)} />}
            <ModelsPage active={utilityPage === "models"} onDownloaded={handleScanClick} />
            {utilityPage === "engine" && <div className="flex min-h-0 flex-1 flex-col">
              <EnginePage engines={engines} serverError={serverError} active={utilityPage === "engine"} />
            </div>}
            {utilityPage === "tasks" && <div className="flex min-h-0 flex-1 flex-col overflow-auto">
              <TasksView initialRun={utilityTarget} models={chatModels} projects={projects} onOpenRun={async id => {
                const session = await (window.memoryPalace.loadMessagePage?.(id) ?? window.memoryPalace.loadDisplaySession(id));
                if (session) openSessionTab(session, defaultPermissionMode(projects.find(project => project.id === session.project_id)), { newTab: true });
              }} />
            </div>}
			<GlobalModals
				models={models}
				selectedModel={selectedModel}
				engines={engines}
				cloudProviders={cloudProviders}
				activeChatProvider={activeChatProvider}
				onSelectProvider={setActiveChatProvider}
				onSelectModel={setSelectedModel}
				scanning={scanning}
				onScan={handleScanClick}
				engineRunning={engines.length > 0}
				serverError={serverError}
				onLoadedModel={onLoadedModel}
				onUnloadModel={onUnloadModel}
				onCreateProject={handleCreateProject}
			/>
			{/* The selected pane owns utility headers too and must stay responsive. */}
			{tabs.map((tab) => (
				<HibernatingTab tabId={tab.id} sessionId={tab.sessionId} key={tab.paneId ?? tab.id} active={tab.id === activeTabId && pageVisible} busy={companion?.id === tab.sessionId || !["idle", "error"].includes(tab.status)}><TabPane
					// History replacement resets conversation state; internal session
					// creation keeps this identity and preserves pending sends.
					key={tab.paneId ?? tab.id}
					tab={tab}
					companion={companion?.id === tab.sessionId ? companion : null}
					active={tab.id === activeTabId && !utilityPage}
                    utilityPage={tab.id === activeTabId ? utilityPage : null}
                    headerHost={utilityHeaderHost.current}
					updateTab={updateTab}
					projects={projects}
					projectsLoading={projectsLoading}
					projectsError={projectsError}
					refreshProjects={refreshProjects}
					updateProject={updateProject}
					avatars={avatars}
					models={chatModels}
					localModels={models}
                    cloudProviders={cloudProviders}
                    onScanModels={handleScanClick} scanningModels={scanning}
					onLoadModel={onLoadModel}
					onCreateProject={modalActions.openProjectModal}
					onUnloadModel={onUnloadModel}
					engines={engines}
					serverError={serverError}
					markTabSaved={markTabSaved}
                    openSessionTab={openSessionTab}
				/></HibernatingTab>
			))}
		</div>
	);
}

// Memoized: every prop above has a stable identity across unrelated shell
// renders (state values, memoized arrays, useCallback handlers, or the tab
// object, whose identity only changes when that tab actually changes). Sidebar,
// modal and theme state no longer pass through here — the components that
// render that chrome subscribe to UIStateContext directly.
const TabPane = memo(function TabPane({
    companion,
	tab,
	active,
	utilityPage = null,
	headerHost = null,
	updateTab,
	projects,
	projectsLoading,
	projectsError,
	refreshProjects,
	updateProject,
	avatars,
	models,
	localModels,
    cloudProviders,
    onScanModels, scanningModels,
	onLoadModel,
	onCreateProject,
	onUnloadModel,
	engines,
	serverError,
	markTabSaved,
	openSessionTab,
}) {
	const pageVisible = usePageVisible();
	const update = useCallback((patch) => updateTab(tab.id, patch), [updateTab, tab.id]);
	const setSessionId = useCallback((id) => update({ sessionId: id }), [update]);
	const isCloud = tab.modelId?.startsWith("cloud:");
	const parts = isCloud ? tab.modelId.split(":") : [];
	// Derived from the tab's model id only. A fresh object on every render would
	// invalidate ChatInterface's send/reply callbacks (and the effects that
	// depend on them) even when the provider itself is unchanged.
	const activeChatProvider = useMemo(
		() =>
			isCloud
				? { type: "cloud", provider: parts[1], model: parts.slice(2).join(":") }
				: { type: "local" },
		[isCloud, tab.modelId],
	);
	// This tab routes to its own engine in the shared pool (if loaded).
	const tabEngine = isCloud
		? null
		: engines.find((engine) => engine.modelPath === tab.modelId) ?? null;
	const localReady = !!tabEngine?.isLoaded;
	const contextStatus = tabEngine?.contextStatus ?? "stopped";
	const activeModelConfig = tabEngine?.activeModelConfig ?? null;
	const serverPort = tabEngine?.port ?? null;
	const loadWarning = tabEngine?.offloadWarning ?? null;
	const palace = useMemoryPalace(
		tab.modelId,
		localReady ? activeModelConfig : null,
		tab.sessionId,
		setSessionId,
		{ isCloud, permissionMode: tab.permissionMode, engineReady: localReady, enginePort: localReady ? serverPort : null, isActive: active && pageVisible },
	);
	const view = tab.view || "chat";
	const onChat = () => update({ view: "chat" });
	const openUtility = useUtilityNavigation();
	const onTasks = (run) => openUtility("tasks", run?.taskId ? run : null);
	const onProject = (id) => update({ projectId: id, view: "project" });
	// Chat vs Workspace Chat for the Header, keyed on tab.projectId.
	const workspaceHeader = workspaceHeaderFor(tab, projects, update);
    const selectComposerModel = useCallback(modelId => update({ modelId }), [update]);
    const modelControls = useMemo(() => ({
      modelId: tab.modelId, models: localModels, cloudProviders, engines, engineRunning: localReady,
      contextStatus, loadProgress: tabEngine?.loadProgress ?? 0, loadWarning, serverError,
      onSelectModel: selectComposerModel, onLoadModel, onUnloadModel, onScan:onScanModels, scanning:scanningModels,
    }), [tab.modelId, localModels, cloudProviders, engines, localReady, contextStatus, tabEngine?.loadProgress,
      loadWarning, serverError, selectComposerModel, onLoadModel, onUnloadModel, onScanModels, scanningModels]);

	return (
		<ChatSidebarProvider sessionId={tab.sessionId} tabId={tab.id}>
		<div
			style={active ? undefined : { display: "none" }}
			aria-hidden={!active}
			className="flex min-h-0 flex-1 flex-col"
		>
			<PageChrome utilityPage={utilityPage} host={headerHost}>
			<BrowserHeader active={active && !utilityPage}>
            <Header
                active={active || Boolean(utilityPage)}
                sidebarsDisabled={Boolean(utilityPage) || view === "projects" || view === "tasks"}
            />
            </BrowserHeader>
			<SettingsModalSlot
				active={active || Boolean(utilityPage)}
				palace={palace}
				avatars={avatars}
				models={localModels}
				engineRunning={engines.length > 0}
				serverPort={serverPort}
				serverError={serverError}
			/>
            </PageChrome>
			{palace.toast && (
				<div
					role="status"
					className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2 ui-radius-control bg-[var(--surface-raised)] px-4 py-2 text-xs shadow-lg"
				>
					{palace.toast}
				</div>
			)}
			<BrowserDock active={active && !utilityPage} modelControls={modelControls}>
			<ChatInterface
                companion={companion} companionTitle={tab.title}
                workspaceNavigation={workspaceHeader}
                modelControls={modelControls}
                onNavigateChat={openSessionTab}
				navigationTarget={tab.navigationTarget}
				tabActive={active}
				view={view}
				projects={projects}
				activeProjectId={tab.projectId}
				onProjects={() => update({ view: "projects" })}
				onProject={onProject}
				onCreateProject={onCreateProject}
				onChat={onChat}
				onTasks={onTasks}
				renderWorkspace={({ groups, loadChat, startProjectChat, busy, canStartChat, chatComposer }) =>
					view === "tasks" ? (active ?
						<TasksView
							models={models}
							projects={projects}
							onOpenRun={loadChat}
							chatBusy={busy}
						/> : null
					) : view === "projects" ? (
						<ProjectsView
							projects={projects}
							loading={projectsLoading}
							error={projectsError}
							onRetry={refreshProjects}
							onCreate={onCreateProject}
							onOpen={onProject}
							onPin={async (project) =>
								updateProject(
									await window.api.setProjectPinned(project.id, !project.is_pinned),
								)
							}
						/>
					) : view === "project" ? (
						<ProjectWorkspace
							key={tab.projectId}
							projectId={tab.projectId}
							sessions={groups.flatMap((group) => group.sessions)}
							onBack={() => update({ view: "projects" })}
							onUpdated={updateProject}
							onLoadChat={loadChat}
							onStartChat={startProjectChat}
                            chatComposer={chatComposer}
							chatDisabled={busy}
							canStartChat={canStartChat}
						/>
					) : null
				}
				models={models}
				onSelectModel={(modelId) => update({ modelId })}
				avatarSettings={avatars.settings}
				selectedModel={tab.modelId}
				activeChatProvider={activeChatProvider}
				baseUrl={localReady && serverPort ? `http://127.0.0.1:${serverPort}` : null}
				engineRunning={localReady}
				activeModel={
					localReady && ["warming", "ready", "warmup-failed"].includes(contextStatus)
						? { modelPath: tab.modelId, contextSize: activeModelConfig?.contextLength ?? 32768 }
						: null
				}
				palace={palace}
				onTabUpdate={update}
				tabPermissionMode={tab.permissionMode}
				tabSaved={tab.saved === true}
				onTabSaved={markTabSaved}
			/>
            </BrowserDock>
		</div>
		</ChatSidebarProvider>
	);
});

export { TabPane };

function ActiveMascot() {
    const {activeTab} = useTabs();
    return <FloatingMascot tab={activeTab} />;
}

export default function App() {
    const [ramChild,setRamChild] = useState(null);
    useEffect(()=>window.api?.onWorkerRamDetails?.(setRamChild),[]);
	return (
		<CompressionEventsProvider>
            <NotificationSoundLifecycle />
			<TabProvider>
                <BrowserPane docked>
				<UIStateProvider>
					<AppContent />
                    {ramChild && <SubagentTranscriptModal childSessionId={ramChild} onClose={()=>setRamChild(null)} />}
					<CompanionMascot><ActiveMascot /></CompanionMascot>
				</UIStateProvider>
                </BrowserPane>
			</TabProvider>
		</CompressionEventsProvider>
	);
}
