import { useCompanionOwner } from "../../hooks/useCompanionOwner.js";
import { usePermissionCatalog } from '../usePermissionCatalog.js';
import { commitDraftToolProfile } from '../ToolProfileSelector.jsx';
import ContextUsage from "../ContextUsage.jsx";
import { attachmentFailure } from '../../lib/runStopDisplay.mjs';
import { restartRecoveryState } from '../../lib/restartRecovery.mjs';
import { prepareRecoveryModel } from '../../lib/prepareRecoveryModel.mjs';
import RecoveryModelSwitch from '../chat/RecoveryModelSwitch.jsx';
import {useHibernationCache, useHibernationState} from "./HibernatingTab.jsx";
import BrowserLiveCard from '../browser/BrowserLiveCard.jsx';
import { RichResponseContext } from '../chat/RichResponseContext.jsx';
const lastViewedWorkspaceFiles = new Map();
import { TextAreaField } from "../FormControls.jsx";
import ChatWelcome from './ChatWelcome';
import { ViewActivity, usePageVisible } from "../../context/ViewActivity.jsx";
import "./casualEmptyState.css";
import CasualSuggestions from "./CasualSuggestions.jsx";
import { rememberViewedChat, rememberWorkedWorkspace } from "../../lib/casualSuggestions.mjs";
import { focusComposerOnClick } from "../../lib/composerFocus.mjs";
import { useToastMessage } from "../../hooks/useAppToast.jsx";
import Tooltip from "../Tooltip.jsx";
import { WorkspacePreviewContext } from "../../context/WorkspacePreviewContext.jsx";
import {
	selectMascotSession,
	mascotAttention,
	mascotBusy,
	mascotComposing,
	mascotModel,
	mascotRequestFailure,
} from "../../lib/mascotActivity.mjs";
import { reconcileMessageSnapshot } from "../../lib/messageSnapshot.mjs";
import { useCompactionActivity } from "../../hooks/useCompactionActivity.js";
import RightSidebar from "../RightSidebar";
import { getSidebarMode, getSidebarProjectId, isLeftSidebarVisible } from "../../lib/sidebarControls.mjs";
import AssistantAvatar from "../AssistantAvatar";
import MessageActions from "../MessageActions.jsx";
import ChatMessage, { MessageContextStatus } from "../ChatMessage.jsx";
import AdditionalPrompts from "../AdditionalPrompts.jsx";
import Sidebar from "../Sidebar.jsx";
import ResizableSidebar from "../ResizableSidebar.jsx";
import { WorkspaceSplit, WorkspaceFilePreview } from "../WorkspaceFiles.jsx";
import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from "react";
import { attachmentPolicy, assertAttachmentNames } from "../../lib/attachmentPolicy.mjs";
import { FiArrowDown, FiChevronDown, FiMessageSquare, FiRefreshCw } from "react-icons/fi";
import ChatInput from "../ChatInput";
import { composerFileName } from "../../utils/composerAttachments.mjs";
import { FiFile, FiFilm } from "react-icons/fi";
import { assistantLabel, assistantAvatarUrl, resolveDisplayName, formatModelName } from "../../lib/messageIdentity.mjs";
import { combineQuotedMessage, extractScopedSelectionText } from "../../lib/textSelection.mjs";
import {
	applyFindMarks,
	clearFindMarks,
	markIndexForMessage,
	scrollMarkIntoView,
	setActiveFindMark,
} from "../../lib/chatFind.mjs";
import { findMessageMatches, resolveActiveMatchIndex } from "../../lib/chatSearch.mjs";
import { indexDesktopDocuments, runDesktopChat } from "../../lib/desktopChat.mjs";
import { LuX } from "react-icons/lu";
import { IoIosHourglass } from "react-icons/io";
import { approvalReviewsForMessage } from "../../lib/approvalReviewDisplay.mjs";
import ToolApprovalQueue from "./ToolApprovalQueue.jsx";
import { applyApprovalEvent } from '../../lib/approvalQueueState.mjs';
import ToolLimitToast from "./ToolLimitToast.jsx";
import { WorkspaceMessage } from "../chat/WorkspaceTimeline.jsx";
import TextSelectionMenu from "../chat/TextSelectionMenu.jsx";
import ChatFindBar from "../chat/ChatFindBar.jsx";
import PendingInteractions, { readSkillDecision } from "../chat/PendingInteractions.jsx";
import AttachmentPreview, { isImageAttachment } from "../chat/AttachmentPreview.jsx";
import { activeStepsOf, getTurnInteractions, pendingSkillProposals } from "../../lib/executionEvents.mjs";
import { fetchSessionGroups } from "../../lib/sessionGroups.mjs";
import { useLeftSidebar, useRightSidebar } from "../../context/UIStateContext.jsx";
import { useStreamBuffer } from "./useStreamBuffer.js";
import { OLDER_SCROLL_THRESHOLD_PX, useTranscriptWindow } from "./useTranscriptWindow.js";
import { useTranscriptVirtual } from "./useTranscriptVirtual.js";
import { clearRowUiState } from "../../lib/rowUiState.mjs";
import { compactMessageForDisplay, compactStepsForDisplay } from "../../lib/toolDisplay.mjs";
import { summarizeNoticeFor } from "../../lib/summarizeNotice.mjs";
import {
	availablePermissionModes,
	defaultPermissionMode,
	resolveChatPermissionMode,
} from "../../lib/permissionModes.mjs";

function SelectedFilePreview({ file, onRemove, onChange, disabled }) {
	const [previewUrl, setPreviewUrl] = useState(null);
	const isVideo = String(file.mime_type || file.type || "").startsWith("video/") || /\.(mp4|webm|mov|mkv|avi)$/i.test(file.name || "");
	useEffect(() => {
        setPreviewUrl(null);
        if (!isImageAttachment(file)) return;
		if (file.version_id) {
			let active = true;
			window.api
				.previewAttachment({ sessionId: file.session_id, attachment: file, thumbnail: true })
				.then((result) => {
					if (active) setPreviewUrl(result.dataUrl);
				})
				.catch(() => {
					if (active) setPreviewUrl(null);
				});
			return () => {
				active = false;
			};
		}
	}, [file]);
	return (
		<div className="composer-attachment relative flex w-28 shrink-0 flex-col gap-1 ui-radius-control border border-[var(--border)] bg-[var(--surface)] p-2">
			{previewUrl ? (
				<img
					src={previewUrl}
					alt={file.name}
					onError={() => setPreviewUrl(null)}
					className="h-14 w-full ui-radius-control object-cover"
				/>
			) : (
				<span className="flex h-14 items-center justify-center text-[var(--text-muted)]">{isVideo ? <FiFilm aria-label="Video file" className="size-6" /> : <FiFile aria-label="File" className="size-6" />}</span>
			)}
			<Tooltip content={file.name}>
				<span className="truncate text-[11px]">{file.name}</span>
			</Tooltip>
			<button
				type="button"
				aria-label={`Remove ${file.name}`}
				disabled={disabled}
				onClick={() => onRemove(true)}
				className="absolute right-1 top-1 flex size-5 cursor-pointer items-center justify-center ui-radius-round bg-[var(--input)] text-[var(--text-primary)] shadow disabled:opacity-50"
			>
				<LuX />
			</button>
		</div>
	);
}

// Sidebar chrome state is delivered through a tiny context subscriber, so
// toggling a sidebar re-renders the panels and header controls but not the
// transcript subtree that ChatInterface owns. Explicit props stay supported so
// the standalone sidebar fixtures can drive the panels directly.
function LeftSidebarState({ isSidebarOpen, children }) {
	const sidebar = useLeftSidebar();
	return children(isSidebarOpen ?? sidebar?.open ?? false);
}

function RightSidebarState({ isRightSidebarOpen, onClose, children }) {
	const sidebar = useRightSidebar();
	const open = isRightSidebarOpen ?? sidebar?.open ?? false;
	const close = onClose ?? (() => sidebar?.setOpen(false));
	return children(open, close);
}

// Phase 2.1 steering status helpers live in a small tested module.
import {
	STEERING_STATE_LABELS,
	mergeSteeringHistory,
	mergeSteeringItem,
	steeringPromptsForRun,
	steeringRunIdForMessage,
	visibleSteeringForRun,
} from "../../lib/steeringDisplay.mjs";

export function ChatInterface({
	view = "chat",
	projects = [],
	activeProjectId,
	onProjects,
	onProject,
	onCreateProject,
	onChat = () => {},
	onNavigateChat = null,
	onTasks = null,
	renderWorkspace,
	selectedModel,
    companion, companionTitle, modelControls,
    workspaceNavigation,
	baseUrl,
	activeChatProvider = { type: "local" },
	engineRunning,
	activeModel = null,
	palace,
	isSidebarOpen,
	avatarSettings,
	isRightSidebarOpen,
	onCloseRightSidebar,
	models,
	onSelectModel,
	onTabUpdate,
	tabPermissionMode,
	tabSaved = false,
	onTabSaved,
	tabActive = false,
	navigationTarget,
}) {
	usePermissionCatalog();
	const [permissionBySession, setPermissionBySession] = useState({});
    const [approvalQueue, setApprovalQueue] = useState({ pending: [], deferred: [] });
    const toolApprovals = approvalQueue.pending;
    useEffect(() => {
        let active = true, ready = false;
        const buffered = [];
        setApprovalQueue({ pending: [], deferred: [] });
        const dispose = window.chatAPI?.onToolApproval?.(event => {
            if (!active || event.sessionId !== palace.sessionId) return;
            if (!ready) buffered.push(event);
            else setApprovalQueue(current => applyApprovalEvent(current, event));
        });
        Promise.resolve(window.chatAPI?.listToolApprovals?.(palace.sessionId)).then(snapshot => {
            if (!active) return;
            ready = true;
            setApprovalQueue(buffered.reduce(applyApprovalEvent, snapshot ?? { pending: [], deferred: [] }));
        }).catch(() => {
            if (!active) return;
            ready = true;
            setApprovalQueue(buffered.reduce(applyApprovalEvent, { pending: [], deferred: [] }));
        });
        return () => { active = false; dispose?.(); };
    }, [palace.sessionId]);
	const pageVisible = usePageVisible();
	const presentationActive = tabActive && view === "chat" && pageVisible;
	const chatAvailable = activeChatProvider.type === "cloud" || !!baseUrl;
	const [uploadPolicy, setUploadPolicy] = useState(() => attachmentPolicy());
	useEffect(() => {
		let active = true;
		setUploadPolicy(attachmentPolicy());
		const refresh = async () => {
			if (!presentationActive) return;
			try {
				const policy = await window.api?.getAttachmentPolicy?.({
					modelId: selectedModel,
					activeChatProvider,
				});
				if (active && policy) setUploadPolicy(policy);
			} catch {
				if (active) setUploadPolicy(attachmentPolicy());
			}
		};
		refresh();
		let lastEngineState;
		const unsubscribe = presentationActive ? window.terminalAPI?.onStatus?.(status => {
			const identity = JSON.stringify((status?.engines ?? []).map(engine => [engine.modelPath, engine.isLoaded, engine.contextStatus, engine.capabilities, engine.activeModelConfig?.runtimeIdentity]));
			if (identity !== lastEngineState) { lastEngineState = identity; void refresh(); }
		}) : undefined;
		window.addEventListener("cloud-providers-changed", refresh);
		return () => {
			active = false;
			unsubscribe?.();
			window.removeEventListener("cloud-providers-changed", refresh);
		};
	}, [
		presentationActive,
		selectedModel,
		activeChatProvider.type,
		activeChatProvider.provider,
		activeChatProvider.model,
		engineRunning,
	]);
	const attachmentTarget = { modelId: selectedModel, activeChatProvider, sessionId: palace.sessionId };

	const currentModel = models.find((model) => model.id === selectedModel);
	const currentModelPath = currentModel?.modelPath || currentModel?.path || selectedModel;
	const activeModelName = formatModelName(currentModel?.name || selectedModel);
	const hibernation = useHibernationCache();
	const [messages, setMessages] = useState([]);
	// The session the currently-loaded `messages` belong to. During a
	// conversation switch the session id changes a commit before the new
	// history resolves, so reveal/navigation must wait for this to catch up.
	const loadedSessionRef = useRef(null);
	const [resolvedHistorySessionId, setResolvedHistorySessionId] = useState(null);
	// In-chat find (Ctrl+F): browser-style floating bar scoped to the transcript.
	// Matching runs over the CANONICAL messages (not the rendered window) so
	// older, paginated-out messages stay searchable; the rendered window only
	// supplies the visual highlight for the active result.
	const [findOpen, setFindOpen] = useState(false);
	const [findQuery, setFindQuery] = useState("");
	const [findPosition, setFindPosition] = useState({ active: 0, total: 0 });
	// Bumped to force a re-render when the active result changes; the resolved
	// index itself lives in findActiveRef so it can be read during render.
	const [, setFindTick] = useState(0);
	const findMarksRef = useRef([]);
	const findActiveRef = useRef(0);
	// Identity of the active result ({ messageId, occurrence }), so the current
	// position survives recomputation when messages stream/edit/reorder.
	const findTargetRef = useRef(null);
	// Guards the render-time reset so a new query/session resolves on the first
	// commit instead of a frame later.
	const findKeyRef = useRef("");
	// The last active result whose window was (re)resolved, so a data change that
	// removes a match reveals the next one while an explicit return to the latest
	// messages is not undone.
	const findRevealedRef = useRef(null);
	// Set when navigation should scroll to the active match once its row is
	// mounted (which may require a target window change first).
	const pendingFindScrollRef = useRef(false);
	const pendingJumpBottomRef = useRef(false);
	const closeFindRef = useRef(null);
	const streamBuffer = useStreamBuffer();
	const activeStreamMessageIdRef = useRef(null);
	const historyCursor = useRef(hibernation?.values.get("historyCursor") || { sessionId: null, next: null });
	const historyBusy = useRef(false);
	const [hasBackendOlder, setHasBackendOlder] = useState(false);
	const loadDisplaySession = async (sessionId) => {
		if (!palace.api.loadMessagePage) return palace.api.loadDisplaySession?.(sessionId) ?? palace.api.loadSession(sessionId);
		let session = await palace.api.loadMessagePage(sessionId);
		const pages = historyCursor.current.sessionId === sessionId ? historyCursor.current.pages ?? 1 : 1;
		for (let n = 1; session?.hasOlder && n < pages; n++) {
			const older = await palace.api.loadMessagePage(sessionId, session.nextBeforeId);
			if (!older) break;
			session = { ...session, messages: [...older.messages, ...session.messages], hasOlder: older.hasOlder, nextBeforeId: older.nextBeforeId };
		}
		if (sessionId === sessionIdRef.current) {
			historyCursor.current = { sessionId, next: session?.nextBeforeId ?? null, pages };
			hibernation?.values.set("historyCursor", historyCursor.current);
			setHasBackendOlder(!!session?.hasOlder);
		}
		return session;
	};
	const fetchOlderMessages = async () => {
		const cursor = historyCursor.current;
		if (historyBusy.current || cursor.next == null || cursor.sessionId !== palace.sessionId) return;
		historyBusy.current = true;
		try {
			const page = await palace.api.loadMessagePage(cursor.sessionId, cursor.next);
			if (historyCursor.current !== cursor || sessionIdRef.current !== cursor.sessionId) return;
			virtual.beginHold();
			setMessages(previous => [...(page?.messages ?? []).filter(row => !previous.some(existing => existing.id === row.id)), ...previous]);
			historyCursor.current = { sessionId: cursor.sessionId, next: page?.nextBeforeId ?? null, pages: (cursor.pages ?? 1) + 1 };
			hibernation?.values.set("historyCursor", historyCursor.current);
			setHasBackendOlder(!!page?.hasOlder);
			transcript.loadOlder(true);
		} catch (error) { console.error('Could not load older messages', error); }
		finally { historyBusy.current = false; }
	};

	const displayMessages = (session) =>
		palace.api.loadDisplaySession ? session.messages : session.messages.map(compactMessageForDisplay);
	const [promptQueue, setPromptQueue] = useHibernationState("promptQueue", []);
	const queuePrompt = useCallback((text) => {
		setPromptQueue((previous) => [...previous, { id: Date.now(), text }]);
	}, []);
	const isUserScrolledUp = useRef(!!hibernation?.values.get("scrollAnchor"));
	const [showScrollToBottom, setShowScrollToBottom] = useState(false);
	const composerRef = useRef(null);
	// Keep the composer ready to type: when this tab becomes active, when a
	// new chat starts (session change), or when returning to the chat view,
	// move focus into the textarea so typing works without an extra click.
	// Inactive tabs (display:none) never steal focus; streaming never refocuses.
	useEffect(() => {
		if (!tabActive || view !== "chat") return;
		// After paint: the pane just became visible / the new draft mounted.
		const frame = requestAnimationFrame(() => {
			try {
				composerRef.current?.focusInput?.({ preventScroll: true });
			} catch {
				/* Focusing the composer is optional. */
			}
		});
		return () => cancelAnimationFrame(frame);
	}, [tabActive, view, palace.sessionId]);
	const [selectedFiles, setSelectedFiles] = useHibernationState("attachments", []);
	const previousSelections = useRef([]);
	useEffect(() => {
		for (const file of previousSelections.current) {
			if (file.draft_token && !selectedFiles.some((f) => f.draft_token === file.draft_token))
				window.api
					.recoverAttachment({ sessionId: file.session_id, attachment: file, action: "omit" })
					.catch(() => {});
		}
		previousSelections.current = selectedFiles;
	}, [selectedFiles]);
	useEffect(
		() => () => {
			for (const file of hibernation?.sleeping ? [] : previousSelections.current)
				if (file.draft_token)
					window.api
						.recoverAttachment({ sessionId: file.session_id, attachment: file, action: "omit" })
						.catch(() => {});
		},
		[],
	);
	const [dragActive, setDragActive] = useState(false);
	const dragDepth = useRef(0);
	const [choiceSelections, setChoiceSelections] = useState({});
	useEffect(() => setChoiceSelections({}), [palace.sessionId]);
	const choiceText = Object.values(choiceSelections).filter(item => item.labels.length).map(item => `${item.question}\nSelected: ${item.labels.join('; ')}`).join('\n\n');
	const [quotedSelection, setQuotedSelection] = useHibernationState("quote", "");
	// A quoted selection belongs to the visible draft; drop it on chat switch
	// so it can never leak into another conversation.
	useEffect(() => {
		if (hibernation?.values.get("quoteSession") !== palace.sessionId) setQuotedSelection("");
		hibernation?.values.set("quoteSession",palace.sessionId);
	}, [palace.sessionId]);
	const [indexing, setIndexing] = useState(null);
    const [providerRecovery, setProviderRecovery] = useState(null);


	const fileInputRef = useRef(null);
	const clearFiles = useCallback(() => {
		setSelectedFiles([]);
	}, []);
	const [streaming, setStreaming] = useState(false);

	const [liveResponseCost, setLiveResponseCost] = useState(null);
	useEffect(() => {
		setLiveResponseCost(null);
	}, [palace.sessionId, streaming]);
	// Phase 2.1 live steering state. `activeRunId` is minted by the main process
	// and arrives with the generating status event; it is never guessed here.
	const [activeRunId, setActiveRunId] = useState(null);
	const activeRunIdRef = useRef(null);
	const [steeringItems, setSteeringItems] = useState([]);
	const [steeringBusy, setSteeringBusy] = useState(false);
	const [steeringError, setSteeringError] = useState("");
	const [steeringExpanded, setSteeringExpanded] = useState(true);
	const [codeModeEnabled, setCodeModeEnabled] = useState(false);
	const [codeModeBusy, setCodeModeBusy] = useState(false);
	const [codeModeError, setCodeModeError] = useState("");
	const [allowMidRunQuestions, setAllowMidRunQuestions] = useState(false);
	const [midRunQuestionsBusy, setMidRunQuestionsBusy] = useState(true);
	const [midRunQuestionsError, setMidRunQuestionsError] = useState("");
	useEffect(() => {
		let current = true;
		setAllowMidRunQuestions(false);
		setCodeModeEnabled(false);
		setCodeModeError("");
		setMidRunQuestionsError("");
		setMidRunQuestionsBusy(true);
		if (palace.sessionId && selectedModel)
			window.api
				.getEffectiveSettings(palace.sessionId, selectedModel)
				.then((result) => {
					if (current) {
                        setAllowMidRunQuestions(result.effective.allowMidRunQuestions === true);
                        setCodeModeEnabled(result.effective.codeModeEnabled === true);
                    }
				})
				.catch((error) => {
					if (current) setMidRunQuestionsError(error.message);
				})
				.finally(() => {
					if (current) setMidRunQuestionsBusy(false);
				});
		else setMidRunQuestionsBusy(false);
		return () => {
			current = false;
		};
	}, [palace.sessionId, selectedModel]);
	async function changeCodeMode(value) {
		setCodeModeBusy(true);
		setCodeModeError("");
		try {
			const result = await window.api.saveSessionMemorySettings(palace.sessionId, selectedModel, { codeModeEnabled: value });
			setCodeModeEnabled(result.effective.codeModeEnabled === true);
		} catch (error) {
			setCodeModeError(error.message);
		} finally {
			setCodeModeBusy(false);
		}
	}
	async function changeMidRunQuestions(value) {
		setMidRunQuestionsBusy(true);
		setMidRunQuestionsError("");
		try {
			const result = await window.api.saveSessionMemorySettings(palace.sessionId, selectedModel, {
				allowMidRunQuestions: value,
			});
			setAllowMidRunQuestions(result.effective.allowMidRunQuestions === true);
		} catch (error) {
			setMidRunQuestionsError(error.message);
		} finally {
			setMidRunQuestionsBusy(false);
		}
	}
	const [pendingQuestions, setPendingQuestions] = useState({});
	useEffect(() => {
		setPendingQuestions({});
		return window.chatAPI?.onAskUser?.((request) => {
			if (request.sessionId !== palace.sessionId) return;
			setPendingQuestions((current) => {
				const next = { ...current };
				if (request.resolved) delete next[request.stepId];
				else next[request.stepId] = request;
				return next;
			});
		});
	}, [palace.sessionId]);
	const [pausedLoop, setPausedLoop] = useState(null);
	const [toolLimit, setToolLimit] = useState(null);
	useEffect(
		() =>
			window.chatAPI?.onToolLimitReached?.((state) => {
				if (state.sessionId !== palace.sessionId) return;
				setToolLimit((current) =>
					state.resolved ? (current?.requestId === state.requestId ? null : current) : state,
				);
			}),
		[palace.sessionId],
	);
	useEffect(
		() =>
			window.chatAPI?.onLoopPaused?.((state) => {
				if (state.sessionId !== palace.sessionId) return;
				setPausedLoop(state.executionState === "paused_turn_limit" ? state : null);
			}),
		[palace.sessionId],
	);
	useEffect(() => {
		onTabUpdate?.({
			status:
				toolApprovals.length || toolLimit || pausedLoop || Object.keys(pendingQuestions).length
					? "awaiting_approval"
					: streaming
						? "generating"
						: "idle",
		});
	}, [toolApprovals, toolLimit, pausedLoop, pendingQuestions, streaming, onTabUpdate]);
	useEffect(() => {
		if (!streaming) {
			setPendingQuestions({});
			setPausedLoop(null);
			setToolLimit(null);
		}
	}, [streaming]);
	useEffect(() => {
		if (tabActive) selectMascotSession(view === "chat" ? palace.sessionId : null);
	}, [tabActive, palace.sessionId, view]);
	useEffect(() => {
		mascotAttention(
			palace.sessionId,
			!!(toolApprovals.length || toolLimit || pausedLoop || Object.keys(pendingQuestions).length),
		);
	}, [palace.sessionId, toolApprovals, toolLimit, pausedLoop, pendingQuestions]);
	useEffect(() => {
		mascotBusy(palace.sessionId, streaming || !!indexing);
	}, [palace.sessionId, streaming, indexing]);
	useEffect(() => {
		if (!tabActive || view !== 'chat') return;
		mascotModel(palace.sessionId, {type: activeChatProvider.type, selected: !!selectedModel, loaded: engineRunning});
	}, [tabActive, view, palace.sessionId, activeChatProvider.type, selectedModel, engineRunning]);
	const handleComposingChange = useCallback(composing => {
		mascotComposing(palace.sessionId, tabActive && view === 'chat' && composing);
	}, [palace.sessionId, tabActive, view]);
	// Phase 2.1: the main process mints the run id and announces it on the
	// generating status event. Everything steering-related targets this id.
	useEffect(() => {
		const off = window.chatAPI?.onStreamStatus?.(({ sessionId, status, runId }) => {
			if (sessionId !== sessionIdRef.current) return;
			const next = ["generating", "waiting_commands"].includes(status) ? (runId ?? null) : null;
			activeRunIdRef.current = next;
			setActiveRunId(next);
		});
		return off;
	}, []);
	useEffect(() => {
		let current = true;
		setSteeringItems([]);
		setSteeringError("");
		setSteeringBusy(false);
		setActiveRunId(null);
		activeRunIdRef.current = null;
		const sessionId = palace.sessionId;
		if (!sessionId) return undefined;
		window.chatAPI
			?.getSteeringHistory?.(sessionId, 200)
			.then((items) => {
				if (current) {
					setSteeringItems((previous) =>
						mergeSteeringHistory(previous, Array.isArray(items) ? items : []),
					);
				}
			})
			.catch(() => {});
		// A tab can be reopened while its run is still executing.
		window.chatAPI
			?.getActiveRun?.(sessionId)
			.then((run) => {
				if (current && run?.runId) {
					activeRunIdRef.current = run.runId;
					setActiveRunId(run.runId);
				}
			})
			.catch(() => {});
		return () => {
			current = false;
		};
	}, [palace.sessionId]);
	useEffect(() => {
		const off = window.chatAPI?.onSteering?.((event) => {
			if (!event?.id || event.sessionId !== sessionIdRef.current) return;
			setSteeringItems((previous) => mergeSteeringItem(previous, event));
		});
		return off;
	}, []);
	const submitSteering = useCallback(async (content, responseSurface = "main") => {
		const text = typeof content === "string" ? content : "";
		if (!text.trim()) return false;
		const sessionId = sessionIdRef.current;
		let runId = activeRunIdRef.current;
		if (!runId && sessionId) {
			try {
				const run = await window.chatAPI?.getActiveRun?.(sessionId);
				runId = run?.runId ?? null;
			} catch {
				/* reported below as no active run */
			}
		}
		if (!sessionId || !runId) {
			setSteeringError("The run has already ended. Your instruction was kept in the composer.");
			return false;
		}
		setSteeringError("");
		setSteeringBusy(true);
		try {
			const result = await window.chatAPI.steer({
				sessionId,
				runId,
				content: text.trim(),
                responseSurface,
				idempotencyKey: crypto.randomUUID(),
			});
			if (result?.record) {
				activeRunIdRef.current = runId;
				setActiveRunId(runId);
				setSteeringItems((previous) => mergeSteeringItem(previous, result.record));
			}
			// Clear only when the draft still matches, so text typed while the
			// submission was in flight is never discarded.
			composerRef.current?.clearSubmitted(text, sessionId);
			return true;
		} catch (error) {
			setSteeringError(
				error?.message || "Could not send the steering instruction. Your text was kept.",
			);
			return false;
		} finally {
			setSteeringBusy(false);
		}
	}, []);
	const withdrawSteering = useCallback(async (item) => {
		const sessionId = sessionIdRef.current;
		const runId = item?.runId ?? activeRunIdRef.current;
		if (!sessionId || !runId || !item?.id) return;
		setSteeringError("");
		try {
			const record = await window.chatAPI.cancelSteering({
				sessionId,
				runId,
				steeringId: item.id,
			});
			if (record) {
				setSteeringItems((previous) => mergeSteeringItem(previous, record));
			}
		} catch (error) {
			setSteeringError(error?.message || "Could not withdraw that instruction.");
		}
	}, []);
	const steeringForRun = useMemo(
		() => visibleSteeringForRun(steeringItems, activeRunId),
		[activeRunId, steeringItems],
	);
	// Delivered instructions are attached to the reply's persisted run id, not
	// to the live panel. This keeps the footer accurate after a reload and while
	// later turns are running.
	const additionalPromptsFor = useCallback(
		(message) =>
			message?.role === "assistant"
				? steeringPromptsForRun(steeringItems, steeringRunIdForMessage(message))
				: [],
		[steeringItems],
	);
	// Questions the agent asked and skill-registration decisions the user made
	// while this reply's run executed. They are resolved from the recorded steps
	// only, and they move into the reply footer so the completed task keeps one
	// record of everything the user contributed mid-run.
	const turnInteractionsFor = useCallback(
		(message) =>
			message?.role === "assistant"
				? getTurnInteractions(activeStepsOf(message), {
						pendingQuestions,
						getSkillDecision: readSkillDecision,
					})
				: [],
		[pendingQuestions],
	);
	// Restore the transcript for a tab rehydrated from persisted state. Only
	// committed chats exist in the database; a never-sent tab has no row yet,
	// so its empty history is correct and must not raise an error. A new search
	// target also reloads an existing tab after selecting a branch/reply variant.
	useEffect(() => {
		const sessionId = palace.sessionId;
		if (!sessionId || !tabSaved || !palace.api) return;
		let current = true;
		setLoading(true);
		setSummarizeNotice("");
		loadDisplaySession(sessionId)
			.then((session) => {
				if (!current) return;
				// `null` means the row no longer exists; the tab is about to be
				// dropped by the tab-state validation, so show nothing rather
				// than treating it as a load failure.
				setMessages((previous) =>
					reconcileMessageSnapshot(previous, session ? displayMessages(session) : []),
				);
				loadedSessionRef.current = sessionId;
				setResolvedHistorySessionId(sessionId);
			})
			.catch((error) => {
				// The session can disappear between restore and this read.
				if (current) {
					setMessages([]);
					loadedSessionRef.current = sessionId;
					setResolvedHistorySessionId(sessionId);
				}
			})
			.finally(() => {
				if (current) setLoading(false);
			});
		return () => {
			current = false;
		};
	}, [palace.sessionId, tabSaved, palace.api, navigationTarget?.nonce]);
	const [groups, setGroups] = useState([]);
	// Permission context for the visible chat: an existing session takes its
	// project from its own row (the tab may have been re-bound meanwhile), a
	// fresh chat falls back to the tab's project binding. A project without a
	// connected root behaves as a casual chat — availablePermissionModes and
	// the backend normalizeMode both encode that rule from the shared catalog.
	const activeProject = projects.find((candidate) => candidate.id === activeProjectId) ?? null;
	// Grouped rows are only rebuilt when the history listing or active session
	// changes, not on every transcript render.
	const sessionRow = useMemo(
		() => groups.flatMap((group) => group.sessions).find((row) => row.id === palace.sessionId),
		[groups, palace.sessionId],
	);
	const project = sessionRow
		? (projects.find((candidate) => candidate.id === sessionRow.project_id) ?? null)
		: activeProject;
	const chatProjectId = sessionRow ? (sessionRow.project_id ?? null) : (activeProjectId ?? null);
	const permissionMode = resolveChatPermissionMode({
		sessionId: palace.sessionId,
		currentSessionId: palace.sessionId,
		tabMode: tabPermissionMode,
		sessionMode: permissionBySession[palace.sessionId],
		project,
	});
	// Authoritative sidebar mode: the session row's project wins for existing
	// chats, the tab's project binding for fresh drafts — never the sidebar's
	// own visibility or tab state.
	const isWorkspaceChat = getSidebarMode(chatProjectId) === "workspace";
	const sidebarProjectId = getSidebarProjectId(view, activeProjectId, chatProjectId);
	// Saved panes initially have no messages while their history is in flight.
	// Decide this synchronously; the loading effect runs after the first paint.
	const historyPending = tabSaved && messages.length === 0 && resolvedHistorySessionId !== palace.sessionId;
	const chatEmpty = messages.length === 0 && !historyPending;
	const casualEmpty = !isWorkspaceChat && chatEmpty;
	useEffect(() => {
		if (!tabActive) return;
		const id = view === "project" ? activeProjectId : view === "chat" && messages.length > 0 ? chatProjectId : null;
		if (projects.some(project => project.id === id)) rememberWorkedWorkspace(id);
	}, [tabActive, view, activeProjectId, chatProjectId, messages.length > 0, projects]);
	useEffect(() => {
		if (tabActive && view === "chat" && messages.length > 0) rememberViewedChat(palace.sessionId);
	}, [tabActive, view, palace.sessionId, messages.length > 0]);
	const [selectedWorkspaceFile, setSelectedWorkspaceFile] = useState(null);
	const [workspaceSearchLocation, setWorkspaceSearchLocation] = useState(null);
	const selectWorkspaceFile = useCallback((path, location) => {
		setSelectedWorkspaceFile(path);
		setWorkspaceSearchLocation(location ? { ...location, path } : null);
	}, []);
	const openWorkspacePreview = useCallback(
		async (href) => {
			if (!isWorkspaceChat || !chatProjectId) return false;
			const result = await window.api.resolveWorkspacePreviewFile(chatProjectId, href);
			if (!result) return false;
			setSelectedWorkspaceFile(result.path);
			return true;
		},
		[isWorkspaceChat, chatProjectId],
	);
	const lastWorkspaceFiles = useRef(lastViewedWorkspaceFiles);
	useEffect(() => {
		if (chatProjectId && selectedWorkspaceFile) lastWorkspaceFiles.current.set(chatProjectId, selectedWorkspaceFile);
	}, [chatProjectId, selectedWorkspaceFile]);
	useEffect(() => {
		const toggle = () => {
			if (!tabActive || !pageVisible || view !== "chat" || !chatProjectId) return;
			setSelectedWorkspaceFile(current => current ? null : lastWorkspaceFiles.current.get(chatProjectId) || null);
		};
		window.addEventListener('continuum:toggle-file-view', toggle);
		return () => window.removeEventListener('continuum:toggle-file-view', toggle);
	}, [tabActive, pageVisible, view, chatProjectId]);
	const closeWorkspaceFile = useCallback(() => setSelectedWorkspaceFile(null), []);
	useEffect(() => setSelectedWorkspaceFile(null), [chatProjectId]);
	const compactionActivity = useCompactionActivity(palace.api, palace.sessionId, true, presentationActive);
	// Skill proposals awaiting review above the composer. Resolved decisions
	// persist per step id in localStorage; the transcript shows the outcome.
	// Decision changes have their own version counter so derivation only re-runs
	// when the transcript or a decision actually changed — not on every render,
	// which would rescan every message and its nested steps (with a localStorage
	// read per `propose_skill` step).
	const [skillDecisionVersion, bumpSkillDecisions] = useState(0);
	const skillProposals = useMemo(
		() => pendingSkillProposals(messages, readSkillDecision),
		[messages, skillDecisionVersion],
	);
	const changePermissionMode = (mode) => {
		window.memoryPalace
			?.setPermissionMode?.(palace.sessionId, mode)
			.catch((error) => console.error("Permission update failed", error));
		setPermissionBySession((current) => ({ ...current, [palace.sessionId]: mode }));
		onTabUpdate?.({ permissionMode: mode });
	};
	const [historyError, setHistoryError] = useState("");
	useEffect(() => {
		const changed = (event) => {
			if (event.detail?.sessionId !== palace.sessionId) return;
			setHistoryError("");
			if (palace.api?.loadSession)
				loadDisplaySession(palace.sessionId)
					.then((session) => {
						if (session)
							setMessages((previous) =>
								reconcileMessageSnapshot(previous, displayMessages(session)),
							);
					})
					.catch((error) => setHistoryError(error.message));
		};
		window.addEventListener("attachments-changed", changed);
		return () => window.removeEventListener("attachments-changed", changed);
	}, [palace.sessionId]);
	// Notify when saving a casual reply hits the compression lock.
	const [summarizeNotice, setSummarizeNotice] = useState("");
	useToastMessage(historyError);
	useToastMessage(steeringError);
	useToastMessage(midRunQuestionsError);
	useToastMessage(summarizeNotice, "warning", !isWorkspaceChat);
	const [loading, setLoading] = useState(false);
	const [editing, setEditing] = useHibernationState("editing", null);
	const [editText, setEditText] = useHibernationState("editText", "");
	const busyRef = useRef(false);

	const refreshHistory = useCallback(async () => {
		if (palace.api) setGroups(await (palace.api.getSidebarSessions?.({ sessionId: palace.sessionId }) ?? fetchSessionGroups(palace.api)));
	}, [palace.api, palace.sessionId]);
	useEffect(() => {
		refreshHistory().catch((err) => setHistoryError(err.message));
	}, [refreshHistory]);
	useEffect(() => {
		if (casualEmpty && tabActive && view === "chat") refreshHistory().catch(() => {});
	}, [casualEmpty, tabActive, view, refreshHistory]);
	// Scheduled runs create chats in the background, outside this pane. Refresh
	// when opening a project so its recent chats include those new sessions.
	useEffect(() => {
		if (tabActive && view === "project") refreshHistory().catch((err) => setHistoryError(err.message));
	}, [tabActive, view, activeProjectId, refreshHistory]);
	useEffect(
		() =>
			palace.api?.onSessionDeleted?.(({ sessionId }) => {
				setGroups((current) =>
					current.map((group) => ({
						...group,
						sessions: group.sessions.filter((session) => session.id !== sessionId),
					})),
				);
			}),
		[palace.api],
	);

	const newChat = () => {
		if (busyRef.current) return;
		onChat();
		onTabUpdate?.({
			title: "New chat",
			status: "idle",
			permissionMode: defaultPermissionMode(activeProject),
			// This tab now points at a freshly minted session that has no row
			// until the first message is sent. Keeping the old `saved` value
			// would make the next launch try to load a missing session.
			saved: false,
		});
		pendingAgent.current = null;
		pendingSend.current = null;
		setPromptQueue([]);
		palace.setSessionId(crypto.randomUUID());
		setMessages([]);
		clearFiles();
		setEditing(null);
		palace.setDraftTokens(0);
	};
	const newWorkspaceChat = async (projectId) => {
		if (busyRef.current || agentLoading) return;
		if (!chatAvailable || !selectedModel) {
			setHistoryError("Select and start a model before creating a workspace chat.");
			return;
		}
		if (!projectId) return;
		busyRef.current = true;
		setIndexing(null);
		setLoading(true);
		setHistoryError("");
		try {
			const id = crypto.randomUUID();
			await palace.api.getOrCreateSession(id, selectedModel, projectId);
			const targetProject = projects.find((candidate) => candidate.id === projectId) ?? null;
			pendingAgent.current = null;
			pendingSend.current = null;
			setPromptQueue([]);
			palace.setSessionId(id);
			onTabSaved?.(id);
			onTabUpdate?.({
				title: "New chat",
				status: "idle",
				projectId,
				permissionMode: defaultPermissionMode(targetProject),
			});
			setMessages([]);
			clearFiles();
			setEditing(null);
			palace.setDraftTokens(0);
			onChat();
			await refreshHistory();
		} catch (err) {
			setHistoryError(err.message);
		} finally {
			busyRef.current = false;
			setLoading(false);
		}
	};

	const historyNavigation = useRef(0);
	useEffect(() => {
		if (!tabActive) historyNavigation.current++;
		return () => {
			historyNavigation.current++;
		};
	}, [tabActive]);
	const loadChat = async (id, options = {}) => {
		if (onNavigateChat) {
			const request = ++historyNavigation.current;
			if (id === palace.sessionId) {
				onChat();
				return;
			}
			try {
				const session = await loadDisplaySession(id);
				if (request !== historyNavigation.current) return;
				if (!session) {
					await refreshHistory().catch(() => {});
					throw new Error("This chat no longer exists.");
				}
				const targetProject = projects.find((project) => project.id === session.project_id) ?? null;
				const mode = resolveChatPermissionMode({
					sessionId: id,
					currentSessionId: palace.sessionId,
					tabMode: tabPermissionMode,
					sessionMode: permissionBySession[id],
					project: targetProject,
				});
				onNavigateChat(session, mode, { newTab: !!options.newTab });
			} catch (error) {
				if (request === historyNavigation.current) setHistoryError(error.message);
			}
			return;
		}
		if (busyRef.current) return;
		busyRef.current = true;
		setIndexing(null);
		setLoading(true);
		setHistoryError("");
		try {
			const session = await loadDisplaySession(id);
			// The row disappeared between the history listing and this click (for
			// example another tab deleted it). Refresh the list instead of binding
			// the tab to a dead session.
			if (!session) {
				await refreshHistory().catch(() => {});
				throw new Error("This chat no longer exists.");
			}
			pendingAgent.current = null;
			pendingSend.current = null;
			setPromptQueue([]);
			// Resolve the mode while the tab still points at the outgoing
			// session, so the tab's stored mode only applies when it is the
			// same chat being reloaded (never a stale mode leaking sideways).
			const targetProject = session.project_id
				? (projects.find((candidate) => candidate.id === session.project_id) ?? null)
				: null;
			const nextPermissionMode = resolveChatPermissionMode({
				sessionId: id,
				currentSessionId: palace.sessionId,
				tabMode: tabPermissionMode,
				sessionMode: permissionBySession[id],
				project: targetProject,
			});
			palace.setSessionId(id);
			// The row was just loaded, so the restored tab may safely rehydrate it
			// on the next launch even if this tab started as a blank draft.
			onTabSaved?.(id);
			onTabUpdate?.({
				title: session.title || "Untitled chat",
				modelId: session.model_id || selectedModel,
				projectId: session.project_id ?? null,
				permissionMode: nextPermissionMode,
			});
			setMessages((previous) => reconcileMessageSnapshot(previous, displayMessages(session)));
			onChat();
			clearFiles();
			setEditing(null);
			palace.setDraftTokens(0);
		} catch (err) {
			setHistoryError(err.message);
		} finally {
			busyRef.current = false;
			setLoading(false);
		}
	};
	const startProjectChat = async (projectId, text, initialPermissionMode, initialCodeMode = false) => {
		if (busyRef.current || agentLoading)
			throw new Error("Wait for the current chat operation to finish.");
		if (!chatAvailable || !selectedModel)
			throw new Error("Start a model before creating a project chat.");
		busyRef.current = true;
		setLoading(true);
		try {
			const id = crypto.randomUUID();
			await palace.api.getOrCreateSession(id, selectedModel, projectId);
			if (initialCodeMode) await window.api.saveSessionMemorySettings(id, selectedModel, { codeModeEnabled: true });
			if (initialPermissionMode) {
				await window.memoryPalace?.setPermissionMode?.(id, initialPermissionMode);
				setPermissionBySession((current) => ({ ...current, [id]: initialPermissionMode }));
			}
			// Attachments are staged against the composer's current session.
			// Draft grants are conversation-scoped, so move them onto the new
			// conversation before the session switch or the send is rejected.
			if (selectedFiles.length) {
				if (!window.api?.retargetAttachments)
					throw new Error("Attachment support requires the updated desktop application.");
				const moved = await window.api.retargetAttachments({
					fromSessionId: palace.sessionId,
					toSessionId: id,
					attachments: selectedFiles,
				});
				setSelectedFiles(moved);
			}
			// Persist the submitted prompt as a draft until generation accepts it.
			try {
				localStorage.setItem(`chat_draft_${id}`, text);
			} catch {
				/* Draft storage is optional. */
			}
			pendingAgent.current = null;
			setPromptQueue([]);
			pendingSend.current = { edit: null, retry: false, submittedText: text, draftSessionId: id };
			setAgentLoading(true);
			palace.setSessionId(id);
			onTabSaved?.(id);
			onTabUpdate?.({
				projectId,
				title: "New chat",
				permissionMode:
					initialPermissionMode ??
					defaultPermissionMode(projects.find((candidate) => candidate.id === projectId) ?? null),
			});
			setMessages([]);
			setEditing(null);
			palace.setDraftTokens(0);
			onChat();
			await refreshHistory();
		} finally {
			busyRef.current = false;
			setLoading(false);
		}
	};
	const handleMessageAction = async (kind, messageId) => {
		if (busyRef.current || !palace.api) return;
		busyRef.current = true;
		setIndexing(null);
		setLoading(true);
		setHistoryError("");
		try {
			if (kind === "delete") {
				const retained = await palace.api.deleteMessage(palace.sessionId, messageId);
				setMessages(retained);
				if (editing === messageId) setEditing(null);
				await palace.refresh();
			} else {
				const { sessionId } = await palace.api.branchChat(palace.sessionId, messageId);
				const session = await loadDisplaySession(sessionId);
				if (!session) throw new Error("The branched chat could not be loaded.");
				pendingAgent.current = null;
				pendingSend.current = null;
				setPromptQueue([]);
				palace.setSessionId(sessionId);
				onTabSaved?.(sessionId);
				setMessages((previous) => reconcileMessageSnapshot(previous, displayMessages(session)));
				clearFiles();
				setEditing(null);
				palace.setDraftTokens(0);
			}
			await refreshHistory();
		} catch (error) {
			setHistoryError(error.message);
		} finally {
			busyRef.current = false;
			setLoading(false);
		}
	};
	const [agents, setAgents] = useState([]);
	const [sessionAgent, setSessionAgent] = useState(null);
	const pendingAgent = useRef(null);
	const pendingSend = useRef(null);
	const [agentLoading, setAgentLoading] = useState(true);
	const [tuningVersion, setTuningVersion] = useState(0);
	const refreshAgents = useCallback(async () => {
		if (window.api?.listAgents) setAgents(await window.api.listAgents());
	}, []);
	useEffect(() => {
		refreshAgents().catch((error) => setHistoryError(error.message));
		const refresh = () => refreshAgents().catch(error => setHistoryError(error.message));
		window.addEventListener('personas-changed', refresh);
		return () => window.removeEventListener('personas-changed', refresh);
	}, [refreshAgents]);
	useEffect(() => {
		let active = true;
		setAgentLoading(true);
		setSessionAgent(pendingAgent.current?.profile || null);
		(async () => {
			try {
				if (!palace.sessionId) return;
				const pending = pendingAgent.current;
				let profile;
				if (pending) {
					const result = await window.api.applyAgent({
						sessionId: palace.sessionId,
						agentId: pending.agentId,
						modelId: selectedModel,
					});
					profile = result.agent;
					if (pending.prompt !== undefined)
						profile = await window.api.saveSessionPrompt(
							palace.sessionId,
							pending.prompt,
							selectedModel,
						);
					if (active && pendingAgent.current === pending) pendingAgent.current = null;
				} else profile = await window.api?.getSessionAgent(palace.sessionId);
				if (active) setSessionAgent(profile || null);
			} catch (error) {
				if (active) setHistoryError(error.message);
			} finally {
				if (active) setAgentLoading(false);
			}
		})();
		return () => {
			active = false;
		};
	}, [palace.sessionId]);
	const selectAgent = async ({ agentId, sessionId: activeSessionId = palace.sessionId }) => {
		if (busyRef.current || agentLoading) return;
		busyRef.current = true;
		setIndexing(null);
		setLoading(true);
		setHistoryError("");
		try {
			const preset = agents.find((agent) => agent.id === agentId);
			if (preset?.model_id && !models.some((model) => model.id === preset.model_id)) {
				throw new Error(
					"This agent’s default model is not scanned. Scan it or edit the agent’s model first.",
				);
			}
			const result = await window.api.applyAgent({
				sessionId: activeSessionId || null,
				agentId,
				modelId: selectedModel,
			});
			pendingAgent.current = result.pending
				? { agentId: result.agentId, profile: result.agent || preset || null }
				: null;
			setSessionAgent(result.agent || null);
			if (result.agent?.model_id) onSelectModel(result.agent.model_id);
			setTuningVersion((version) => version + 1);
			await refreshHistory();
			return result;
		} catch (error) {
			setHistoryError(error.message);
			return false;
		} finally {
			busyRef.current = false;
			setLoading(false);
		}
	};
	const savePrompt = async (prompt) => {
		if (busyRef.current) return false;
		busyRef.current = true;
		setIndexing(null);
		setLoading(true);
		setHistoryError("");
		try {
			if (!palace.sessionId) {
				const profile = {
					...(sessionAgent || { id: null, name: "Assistant" }),
					system_prompt: prompt,
				};
				pendingAgent.current = { agentId: sessionAgent?.id || null, profile, prompt };
				setSessionAgent(profile);
				return true;
			}
			const profile = await window.api.saveSessionPrompt(palace.sessionId, prompt, selectedModel);
			setSessionAgent(profile);
			await refreshHistory();
			return true;
		} catch (error) {
			setHistoryError(error.message);
			return false;
		} finally {
			busyRef.current = false;
			setLoading(false);
		}
	};
	const messagesRef = useRef(null);
	// Progressive transcript rendering: only the newest slice of the canonical
	// conversation is mounted; older messages are revealed on scroll. The full
	// `messages` collection stays untouched for inference, persistence, export,
	// search, editing and regeneration (see lib/transcriptWindow.mjs).
	const transcript = useTranscriptWindow({
		messages,
		sessionId: palace.sessionId,
		scrollRef: messagesRef,
		// Phase 8: the virtualized mounted-row hook anchors the scroll position
		// (using prefix sums), so this window hook must not anchor as well.
		anchoring: false,
	});
	// Phase 8: bound the mounted rows to the viewport plus overscan. The logical
	// window above still grows by older pages; virtualization only decides which
	// slice of it is mounted. `focusedRowId`/`editing` are pinned so a control the
	// user is interacting with is never unmounted mid-interaction.
	const [focusedRowId, setFocusedRowId] = useState(null);
	const pinnedIds = useMemo(() => {
		const set = new Set();
		if (editing != null) set.add(String(editing));
		if (focusedRowId != null) set.add(String(focusedRowId));
		return set.size ? set : null;
	}, [editing, focusedRowId]);
	const virtual = useTranscriptVirtual({
		active: presentationActive,
		messages: transcript.visibleMessages,
		sessionId: palace.sessionId,
		scrollRef: messagesRef,
		pinnedIds,
	});
    const restoreScroll = useRef(hibernation?.values.get('scrollAnchor'));
    useLayoutEffect(()=>{
      const anchor=restoreScroll.current;
      if (!anchor || !messages.length || resolvedHistorySessionId !== palace.sessionId) return;
      const target=messages.find(message=>String(message.id)===String(anchor.id))?.id;
      if(target==null){restoreScroll.current=null;return;}
      isUserScrolledUp.current=true;
      if (!transcript.containsMessage(target)) { if (!transcript.showTarget(target)) restoreScroll.current=null; return; }
      if (virtual.scrollToKey(anchor.id,{align:'start'})) {
        const node=messagesRef.current;
        const row=node?.querySelector(`[data-message-id="${CSS.escape(String(anchor.id))}"]`);
        if(row){node.scrollTop+=row.getBoundingClientRect().top-node.getBoundingClientRect().top-anchor.offset;restoreScroll.current=null;}
      }
    },[messages,resolvedHistorySessionId,transcript.visibleMessages,virtual.first,virtual.last]);
	// Open the find bar on Ctrl/Cmd+F, pre-filling the transcript selection.
	// Capture phase on window: fires before any in-page bubble handler, so the
	// shortcut works no matter which element has focus (chat text, whitespace
	// gutters, composer, sidebar). `code` is matched alongside `key` so
	// non-Latin keyboard layouts still trigger on the physical F key.
	useEffect(() => {
		const onFindKey = (event) => {
            if ([...document.querySelectorAll('[data-file-editor]')].some(node => node.getClientRects().length)) return;
			if (event.target.closest?.('[data-file-editor], [aria-label="File preview"]')) return;
			if (event.key === "Escape" && findOpen) {
				closeFindRef.current?.();
				return;
			}
			if (event.target.closest?.('dialog[open], [role="dialog"], [aria-modal="true"]')) return;
			if (!(event.ctrlKey || event.metaKey)) return;
			if (event.key.toLowerCase() !== "f" && event.code !== "KeyF") return;
			event.preventDefault();
			let selected = "";
			try {
				selected = extractScopedSelectionText(messagesRef.current, window.getSelection?.() ?? null);
			} catch {
				selected = "";
			}
			if (selected) setFindQuery(selected.slice(0, 200));
			setFindOpen(true);
		};
		window.addEventListener("keydown", onFindKey, { capture: true });
		return () => window.removeEventListener("keydown", onFindKey, { capture: true });
	}, [findOpen]);
	const spotlightNavigationRef = useRef(null);
	useEffect(() => {
		if (!tabActive || !navigationTarget || loadedSessionRef.current !== palace.sessionId) return;
		if (spotlightNavigationRef.current?.nonce === navigationTarget.nonce) return;
		if (!messages.some((message) => message.id === navigationTarget.messageId)) return;
		isUserScrolledUp.current = true;
		transcript.showTarget(navigationTarget.messageId);
		virtual.resetToStart();
		spotlightNavigationRef.current = { nonce: navigationTarget.nonce, pending: true };
	}, [
		navigationTarget,
		tabActive,
		messages,
		palace.sessionId,
		transcript.showTarget,
		virtual.resetToStart,
	]);
	useLayoutEffect(() => {
		if (
			!navigationTarget ||
			spotlightNavigationRef.current?.nonce !== navigationTarget.nonce ||
			!spotlightNavigationRef.current?.pending
		)
			return;
		if (!transcript.containsMessage(navigationTarget.messageId)) return;
		if (virtual.scrollToKey(navigationTarget.messageId, { align: "center" })) {
			spotlightNavigationRef.current.pending = false;
		}
	}, [navigationTarget, transcript.visibleMessages, virtual.first, virtual.last, virtual.scrollToKey]);
	// Track which transcript row holds focus so virtualization never unmounts the
	// row the user is typing in or tabbing through (Phase 8).
	useEffect(() => {
		const node = messagesRef.current;
		if (!node) return;
		const onFocusIn = (event) => {
			const row = event.target?.closest?.("[data-message-id]");
			setFocusedRowId(row ? row.getAttribute("data-message-id") : null);
		};
		const onFocusOut = () => setFocusedRowId(null);
		node.addEventListener("focusin", onFocusIn, true);
		node.addEventListener("focusout", onFocusOut, true);
		return () => {
			node.removeEventListener("focusin", onFocusIn, true);
			node.removeEventListener("focusout", onFocusOut, true);
		};
	}, [palace.sessionId]);
	// Canonical matches for the current query. Memoized on the canonical array
	// and query, so unrelated renders (scroll, sidebar, layout) never rescan the
	// conversation. Streaming/edits replace `messages`, which correctly recomputes.
	useEffect(() => {
		if ((!findOpen && !navigationTarget) || !hasBackendOlder) return;
		let active = true;
		const id = palace.sessionId;
		palace.api.loadDisplaySession(id).then(session => {
			if (!active || sessionIdRef.current !== id) return;
			setMessages(previous => reconcileMessageSnapshot(previous, session ? displayMessages(session) : []));
			historyCursor.current = { sessionId: id, next: null };
			setHasBackendOlder(false);
		}).catch(console.error);
		return () => { active = false; };
	}, [findOpen, navigationTarget, hasBackendOlder, palace.sessionId]);
	const findMatches = useMemo(
		() => (!findOpen || !findQuery.trim() ? [] : findMessageMatches(messages, findQuery)),
		[findOpen, findQuery, messages],
	);
	const findMatchesRef = useRef(findMatches);
	findMatchesRef.current = findMatches;
	// Reset tracking when the query, find visibility, or conversation changes.
	// Guarded and idempotent, so a target from another query/session can never be
	// applied and the first commit for a new query already knows to scroll.
	const findKey = `${palace.sessionId}\u0000${findOpen}\u0000${findQuery}`;
	if (findKeyRef.current !== findKey) {
		findKeyRef.current = findKey;
		findTargetRef.current = null;
		findActiveRef.current = 0;
		findRevealedRef.current = null;
		pendingFindScrollRef.current = findOpen && findQuery.trim().length > 0;
	}
	// Resolve the active result by stable identity. If the tracked result is
	// gone (edited/deleted/regenerated), fall back to the clamped index so the
	// bar never points at a stale message.
	const activeIndex = resolveActiveMatchIndex(findMatches, findTargetRef.current, findActiveRef.current);
	const activeMatch = findMatches[activeIndex] ?? null;
	findActiveRef.current = activeIndex;
	if (activeMatch)
		findTargetRef.current = { messageId: activeMatch.messageId, occurrence: activeMatch.occurrence };
	// Bring the active result into the rendered window with a bounded target
	// window (never mounting every message between it and the newest reply).
	// Runs on navigation and when a data change moves the active result, but not
	// merely because the result is off-window: streaming output and an explicit
	// "jump to latest" must never yank the viewport back to an old hit.
	useEffect(() => {
		if (!findOpen || !activeMatch) return;
		// A conversation switch changes the session id a commit before the new
		// history loads; never navigate using the previous session's messages.
		if (loadedSessionRef.current !== palace.sessionId) return;
		const revealed = findRevealedRef.current;
		const changed =
			!revealed ||
			revealed.messageId !== activeMatch.messageId ||
			revealed.occurrence !== activeMatch.occurrence;
		if (!pendingFindScrollRef.current && !changed) return;
		findRevealedRef.current = {
			messageId: activeMatch.messageId,
			occurrence: activeMatch.occurrence,
		};
		pendingFindScrollRef.current = true;
		if (!transcript.containsMessage(activeMatch.messageId)) {
			transcript.showTarget(activeMatch.messageId);
			// The bounded target window replaces the suffix window; anchor the
			// virtual range to its top so the target row is mounted.
			virtual.resetToStart();
		} else {
			// Already in the window: make sure the virtual range includes it.
			virtual.scrollToKey(activeMatch.messageId, { align: "center" });
		}
	}, [
		findOpen,
		activeMatch,
		transcript.containsMessage,
		transcript.showTarget,
		transcript.visibleMessages,
		virtual.resetToStart,
		virtual.scrollToKey,
	]);
	// Paint highlights over the rendered window and scroll to the active match.
	useLayoutEffect(() => {
		const scope = messagesRef.current;
		if (!findOpen || !findQuery.trim()) {
			if (scope) clearFindMarks(scope);
			findMarksRef.current = [];
			setFindPosition({ active: 0, total: 0 });
			return;
		}
		if (!scope) return;
		const marks = applyFindMarks(scope, findQuery);
		findMarksRef.current = marks;
		let markIndex = -1;
		let row = null;
		if (activeMatch && activeMatch.messageId != null) {
			markIndex = markIndexForMessage(scope, marks, activeMatch.messageId, activeMatch.occurrence);
			// The exact segment may be hidden (e.g. collapsed content); still show
			// the owning row so the result is visible.
			if (markIndex === -1)
				row = scope.querySelector(`[data-message-id="${CSS.escape(String(activeMatch.messageId))}"]`);
		}
		setActiveFindMark(marks, markIndex);
		setFindPosition({ active: activeIndex, total: findMatches.length });
		if (pendingFindScrollRef.current) {
			const target = markIndex >= 0 ? marks[markIndex] : row;
			if (target) {
				pendingFindScrollRef.current = false;
				// Stop auto-follow so the jump is never yanked back to bottom.
				isUserScrolledUp.current = true;
				scrollMarkIntoView(scope, target);
			}
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [
		findOpen,
		findQuery,
		findMatches,
		activeIndex,
		transcript.visibleMessages,
		virtual.first,
		virtual.last,
		streaming,
	]);
	const closeFind = useCallback(() => {
		if (messagesRef.current) clearFindMarks(messagesRef.current);
		findMarksRef.current = [];
		findActiveRef.current = 0;
		findTargetRef.current = null;
		pendingFindScrollRef.current = false;
		setFindPosition({ active: 0, total: 0 });
		setFindOpen(false);
	}, []);
	useEffect(() => {
		closeFindRef.current = closeFind;
	}, [closeFind]);
	const stepFind = useCallback((direction) => {
		const list = findMatchesRef.current;
		const total = list.length;
		if (!total) return;
		const next = (findActiveRef.current + direction + total) % total;
		const match = list[next];
		findTargetRef.current = match ? { messageId: match.messageId, occurrence: match.occurrence } : null;
		findActiveRef.current = next;
		pendingFindScrollRef.current = true;
		setFindTick((tick) => tick + 1);
	}, []);
	// Leave a search-navigation window for the newest messages.
	const jumpToLatest = useCallback(() => {
		pendingJumpBottomRef.current = true;
		isUserScrolledUp.current = false;
		hibernation?.values.set("scrollAnchor",null);
		setShowScrollToBottom(false);
		messagesRef.current?.scrollTo({ top: messagesRef.current.scrollHeight, behavior: "auto" });
		transcript.followLatest();
		virtual.resetToEnd();
	}, [transcript.followLatest, virtual.resetToEnd]);
	const chatVisibleRef = useRef(false);
	chatVisibleRef.current = tabActive && view === "chat";
	const onStreamFrame = useCallback(() => {
		if (chatVisibleRef.current && !document.hidden && !isUserScrolledUp.current && messagesRef.current)
			messagesRef.current.scrollTo({ top: messagesRef.current.scrollHeight, behavior: "auto" });
	}, []);
	const abortRef = useRef(null);
	useEffect(() => () => abortRef.current?.abort({ code: "chat-closed" }), []);
	const sessionIdRef = useRef(palace.sessionId);
	useEffect(() => {
		sessionIdRef.current = palace.sessionId;
	}, [palace.sessionId]);

	const handleScroll = (event) => {
		// Hiding a pane can emit synthetic geometry scrolls. Preserve the
		// reader's follow position until this chat becomes visible again.
		if (!tabActive || view !== "chat") return;
		// Ignore scroll events bubbling from code blocks inside a message.
		if (event.target !== event.currentTarget) return;
		const node = event.currentTarget;
		const { scrollTop, scrollHeight, clientHeight } = node;
		const distanceToBottom = scrollHeight - (scrollTop + clientHeight);
        if (hibernation) {
          const top = node.getBoundingClientRect().top;
          const row = [...node.querySelectorAll('[data-message-id]')].find(row=>row.getBoundingClientRect().bottom > top);
          hibernation.values.set('scrollAnchor',distanceToBottom > 50 && row ? {id:row.dataset.messageId,offset:row.getBoundingClientRect().top-top} : null);
        }
		isUserScrolledUp.current = distanceToBottom > 50;
		setShowScrollToBottom(distanceToBottom > 300);
		// Approaching the top reveals the next page of older messages. Capture the
		// visible anchor first so prepended rows never shift the reader's view.
		// Duplicate triggers within one expansion are ignored inside loadOlder.
		if (scrollTop <= OLDER_SCROLL_THRESHOLD_PX && (transcript.hasOlder || hasBackendOlder)) {
			// Capture the visible anchor before the window grows so prepended rows
			// never shift the reader's view. Duplicate triggers within one
			// expansion are ignored inside loadOlder.
			virtual.beginHold();
			if (transcript.hasOlder) transcript.loadOlder();
			else void fetchOlderMessages();
		} else if (transcript.hasNewer && distanceToBottom <= OLDER_SCROLL_THRESHOLD_PX) {
			virtual.beginHold();
			transcript.loadNewer();
		}
		// Keep the mounted virtual range in step with the scroll position. This
		// only re-renders when the range actually changes.
		virtual.onScroll(node);
	};
	useLayoutEffect(() => {
		isUserScrolledUp.current = !!hibernation?.values.get("scrollAnchor");
		setShowScrollToBottom(false);
		// Row UI state (expanded blocks) is session-scoped; never carry one
		// conversation's toggles into another (Phase 8).
		clearRowUiState();
	}, [palace.sessionId]);
	const hasStreamingMessage = messages.some((message) => message.streaming);
	const previousStreamingSession = useRef(null);
	useLayoutEffect(() => {
		const wasStreamingHere = previousStreamingSession.current === palace.sessionId;
		previousStreamingSession.current = hasStreamingMessage ? palace.sessionId : null;
		if (wasStreamingHere && !hasStreamingMessage && chatVisibleRef.current && !document.hidden) {
			const node = messagesRef.current;
			if (!node) return;
			const distanceToBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
			// Finish at the live bottom unless the reader is at least 100vh above it.
			// The following layout effect also follows any final row height changes.
			isUserScrolledUp.current = distanceToBottom >= window.innerHeight;
			if (!isUserScrolledUp.current && distanceToBottom > 1) {
				node.scrollTo({ top: node.scrollHeight, behavior: "auto" });
			}
			setShowScrollToBottom(isUserScrolledUp.current && distanceToBottom > 300);
		}
	}, [hasStreamingMessage, palace.sessionId]);
	// Follow before paint so growing Markdown does not briefly move the viewport.
	// Direct scrolling affects only the chat pane and never queues animations.
	// Re-runs when the mounted tail grows or rows change height so the newest
	// message stays pinned while following.
	useLayoutEffect(() => {
		if (tabActive && view === "chat" && !isUserScrolledUp.current && messagesRef.current) {
			const node = messagesRef.current;
			if (node.scrollHeight - node.scrollTop - node.clientHeight > 1) node.scrollTo({ top: node.scrollHeight, behavior: "auto" });
		}
	}, [messages, virtual.last, virtual.heightsVersion, tabActive, view]);
	// After leaving a search-navigation window, land on the newest messages.
	useLayoutEffect(() => {
		if (!pendingJumpBottomRef.current) return;
		const node = messagesRef.current;
		if (!node) return;
		pendingJumpBottomRef.current = false;
		isUserScrolledUp.current = false;
		node.scrollTo({ top: node.scrollHeight, behavior: "auto" });
	}, [transcript.visibleMessages, virtual.last]);
	const addAttachments = async (files) => {
		if (busyRef.current) {
			setHistoryError("Wait for the current send to finish before attaching files.");
			return;
		}
		files = files.filter(Boolean);
		if (!files.length) return;
		const next = [...selectedFiles, ...files];
		if (
			next.length > 10 ||
			next.some((file) => file.size > 20 * 1024 * 1024) ||
			next.reduce((sum, file) => sum + file.size, 0) > 50 * 1024 * 1024
		) {
			setHistoryError("Choose up to 10 files, at most 20 MB each and 50 MB total.");
			return;
		}
		busyRef.current = true;
		try {
			const policy = window.api?.getAttachmentPolicy
				? await window.api.getAttachmentPolicy(attachmentTarget)
				: uploadPolicy;
			assertAttachmentNames(
				files.map((file) => composerFileName(file)),
				policy,
			);
			setUploadPolicy(policy);
		} catch (error) {
			busyRef.current = false;
			setHistoryError(error.message);
			return;
		}

		setHistoryError("");
		busyRef.current = true;
		setIndexing(null);
		setLoading(true);
		const controller = new AbortController();
		abortRef.current = controller;
		try {
			// Original encoded bytes are the attachment; previews never replace them.
			if (!window.api?.stageAttachments)
				throw new Error("Attachment references require the updated desktop application.");
			const originals = await window.api.stageAttachments(files, attachmentTarget);
			const documents = originals.filter((file) => /\.pdf$/i.test(file.name));
			if (documents.length) {
				const uploaded = documents;
				await indexDesktopDocuments(uploaded, {
					sessionId: palace.sessionId,
					signal: controller.signal,
					onProgress: setIndexing,
				});
			}
			controller.signal.throwIfAborted();
			setSelectedFiles((current) => [...current, ...originals]);
			return true;
		} catch (error) {
			if (error.name !== "AbortError") setHistoryError(error.message);
		} finally {
			busyRef.current = false;
			setLoading(false);
			setIndexing(null);
			abortRef.current = null;
		}
	};
	const sendMessage = useCallback(
		async (
			edit = null,
			retry = false,
			submittedText = "",
			draftSessionId = palace.sessionId,
			queued = false,
            recoveryContinuation = false,
            resumeMessageId = null,
            responseSurface = "main",
		) => {
			// A quoted transcript selection travels as context above fresh prompts
			// (never on edits, retries, or queued sends, which bake it in at
			// queue time instead).
			const text = retry
				? ""
				: edit
					? editText.trim()
					: combineQuotedMessage(!queued ? quotedSelection : "", [!queued ? choiceText : "", submittedText].filter(Boolean).join("\n\n"));
			if (
				(!retry && !text && (edit || !selectedFiles.length)) ||
				agentLoading ||
				busyRef.current ||
				!chatAvailable ||
				!selectedModel ||
				!palace.api
			)
				return;
			if (!palace.sessionId) {
				pendingSend.current = { edit, retry, submittedText, draftSessionId, queued };
				setAgentLoading(true);
				palace.setSessionId(crypto.randomUUID());
				return;
			}
			if (pendingAgent.current) return; // A failed pending apply must be retried before generation.

			busyRef.current = true;
            try {
			setIndexing(null);
			setHistoryError("");
			setSummarizeNotice("");
			const identity = Object.freeze({
				displayName: (sessionAgent?.id ? sessionAgent.name : null) || resolveDisplayName(
					avatarSettings,
					currentModelPath,
					activeModelName || selectedModel,
				),
				modelName: activeModelName || selectedModel,
				modelId: selectedModel,
				agentName: sessionAgent?.name || null,
				agentAvatarUrl: sessionAgent?.avatar_url ?? null,
			});
			const resumedMessage = resumeMessageId == null ? null : messages.find(message => message.id === resumeMessageId);
			const assistantMsg = {
                ...(resumedMessage ?? {}),
                status: "in_progress", stopReason: null, stop_reason: null, interruptionReason: null,
                variants: undefined, active_variant_index: 0,
				id: resumeMessageId ?? crypto.randomUUID(),
				role: "assistant",
				content: resumedMessage?.content ?? "",
				streaming: true,
				...identity,
			};
			if (edit) {
				setEditing(null);
				setMessages((previous) => {
					const index = previous.findIndex(message => message.id === edit.id);
					if (index < 0) return previous;
					return [...previous.slice(0, index), { ...previous[index], content: text }, assistantMsg];
				});
			}
			setStreaming(true);
			const controller = new AbortController();
			abortRef.current = controller;
			let persistedMessageId = resumeMessageId;
			let assistantText = "";
			let completedText = null;
            let terminalReply = null;
			activeStreamMessageIdRef.current = assistantMsg.id;
			let lastDraftTokenUpdate = 0;
			streamBuffer.start((text) => {
				const now = performance.now();
				if (now - lastDraftTokenUpdate >= 1000) {
					lastDraftTokenUpdate = now;
					palace.setDraftTokens(Math.ceil(text.length / 4));
				}
			});
			let assistantStats = null;
			let executionSteps = resumedMessage?.executionSteps ?? [];
			let prepared = false;
			let failed = false;
			try {
				if (!queued && !edit && !retry && selectedFiles.length) {
					const policy = await window.api.getAttachmentPolicy({
						modelId: selectedModel,
						activeChatProvider,
					});
					assertAttachmentNames(
						selectedFiles.map((file) => file.name),
						policy,
					);
				}
				// Create/bind the session row before generation so the backend
				// resolves the same project context (and therefore permission
				// normalization) as the selector shown in the composer.
				await palace.api.getOrCreateSession(palace.sessionId, selectedModel, chatProjectId);
                await commitDraftToolProfile(palace.sessionId);
				// Only now does the row exist, so the tab is a restorable chat.
				// Flagging it before creation left a `saved` tab with no row if
				// the turn failed early, which surfaced as "Session not found."
				// on the next launch.
				onTabSaved?.(palace.sessionId);
				let attachments = [];
				if (!queued && !edit && !retry && selectedFiles.length) {
					if (!window.api?.stageAttachments)
						throw new Error("File uploads are available in the desktop app.");
					attachments = selectedFiles;
				}
				controller.signal.throwIfAborted();
				const requestMessages = edit
					? undefined
					: recoveryContinuation ? [] : await palace.prepareMessages(text, retry, attachments);

				prepared = true;
				if (!queued && !edit && !retry) {
					composerRef.current?.clearSubmitted(submittedText, draftSessionId);
					clearFiles();
					setQuotedSelection("");
					setChoiceSelections({});
				}
				const saved = edit ? null : await loadDisplaySession(palace.sessionId);
				if (!edit && !retry && saved?.messages?.length === 1 && saved.title && sessionIdRef.current === palace.sessionId)
					onTabUpdate?.({ title: saved.title });
				if (!edit) setMessages((previous) => [
					...reconcileMessageSnapshot(previous, saved ? displayMessages(saved) : []).filter(message => message.id !== resumeMessageId),
					assistantMsg,
				]);
				await refreshHistory();
				// The backend checks the persisted opening message and claims naming once.
				// Await naming before starting the main response on the same engine.
				if (!edit && !retry && !recoveryContinuation) {
					try {
						const result = await window.memoryPalace?.generateSessionTitle?.({
							sessionId: palace.sessionId, prompt: text.trim(),
							modelId: selectedModel, activeChatProvider,
						});
						if (result?.applied && sessionIdRef.current === palace.sessionId)
							onTabUpdate?.({ title: result.title });
					} catch (error) {
						console.warn("Chat title generation failed:", error);
					}
				}
				controller.signal.throwIfAborted();
				setProviderRecovery(null);
				const result = await runDesktopChat({
					activeChatProvider,
                    recoveryContinuation, resumeMessageId, responseSurface,
					permissionMode,
					sessionId: palace.sessionId,
					onIndexing: setIndexing,
					modelId: selectedModel,
					messages: requestMessages,
					...(edit ? { branchMessageId: edit.id, newContent: text } : {}),
					messageId: assistantMsg.id,
					modelName: identity.modelName,
					onMessageCreated: (id) => {
						persistedMessageId = id;
						setMessages((previous) =>
							previous.map((message) =>
								message.id === assistantMsg.id
									? { ...message, persistedMessageId: id }
									: message,
							),
						);
					},
					displayName: identity.displayName,
					onExecutionSteps: (steps) => {
						executionSteps = steps;
						setMessages((prev) =>
							prev.map((message) =>
								message.id === assistantMsg.id
									? {
											...message,
											executionSteps: compactStepsForDisplay(
												steps,
												message.executionSteps,
											),
										}
									: message,
							),
						);
					},
					signal: controller.signal,
					onLiveCost: setLiveResponseCost,
					onStats: (stats) => {
						assistantStats = stats;
						setMessages((prev) =>
							prev.map((message) =>
								message.id === assistantMsg.id ? { ...message, stats } : message,
							),
						);
					},
					onRecovery: setProviderRecovery,
					onPhase: (event) => {
						if (!controller.signal.aborted && event.runId === activeRunIdRef.current)
							palace.noteLivePhase?.(event);
					},
					onText: (delta) => {
						streamBuffer.push(delta);
					},
				});
				// The completed backend response is authoritative, even when empty
				// or when the final streamed events did not reach this renderer.
				terminalReply = result?.message ?? null;
                completedText = typeof result?.text === "string" ? result.text : null;
				if (result?.runId) {
					setMessages((prev) =>
						prev.map((message) =>
							message.id === assistantMsg.id ? { ...message, run_id: result.runId } : message,
						),
					);
				}
			} catch (err) {
				failed = true;
				if (err.name !== "AbortError" && !controller.signal.aborted) {
					if (err.message?.includes('Cannot prepare attachment input:')) terminalReply = { status: 'interrupted', stopReason: 'attachment-input' };
					if (!persistedMessageId) setHistoryError(err.message);
					mascotRequestFailure(palace.sessionId, assistantMsg.id, err.message);
				}
			} finally {
				const streamedText = streamBuffer.flush();
				assistantText = completedText ?? (streamedText || resumedMessage?.content || "");
				palace.setDraftTokens(Math.ceil(assistantText.length / 4));
				if (prepared && (persistedMessageId || !failed || assistantText || executionSteps.length)) {
					executionSteps = executionSteps.map((step) =>
						step.type === "tool_call" && ["pending", "running"].includes(step.status)
							? {
									...step,
									status: "error",
									error: controller.signal.aborted
										? "Tool execution cancelled."
										: "Execution interrupted.",
								}
							: step,
					);
					if (assistantStats) assistantStats = { ...assistantStats, finishedAtMs: Date.now() };
					// Publish the completed reply before awaiting persistence. Stats belong
					// to this request, so they do not depend on a React state update flushing.
					setMessages((prev) =>
						prev.map((message) =>
							message.id === assistantMsg.id
								? {
										...message,
										content: assistantText,
										displayName: identity.displayName,
										stats: assistantStats,
                                        status: terminalReply?.status ?? (failed || controller.signal.aborted ? "interrupted" : "completed"),
                                        stopReason: terminalReply?.stopReason ?? (controller.signal.aborted ? controller.signal.reason?.code ?? null : null),
										executionSteps: compactStepsForDisplay(executionSteps),
										streaming: false,
									}
								: message,
						),
					);
					try {
						const saved = await palace.finishMessage(
							assistantText,
							assistantStats,
							null,
							null,
							identity,
							executionSteps,
							persistedMessageId,
						);
						if (saved)
							setMessages((prev) =>
								prev.map((message) =>
									message.id === assistantMsg.id
										? { ...compactMessageForDisplay(saved), renderKey: message.renderKey ?? message.id, streaming: false }
										: message,
								),
							);
						else setMessages((prev) => prev.filter((message) => message.id !== assistantMsg.id));
					} catch (error) {
						const notice = summarizeNoticeFor({ message: error?.message, isWorkspaceChat });
						if (notice) setSummarizeNotice(notice);
						else setHistoryError(`Could not save reply: ${error.message}`);
						setMessages((prev) => prev.filter((message) => message.id !== assistantMsg.id));
					}
				} else {
					setMessages((prev) => prev.filter((message) => message.id !== assistantMsg.id));
					palace.setDraftTokens(0);
				}
				setMessages((prev) =>
					prev.map((message) => (message.streaming ? { ...message, streaming: false } : message)),
				);
				// Turn over: persisted telemetry (via finishMessage's refresh)
				// supersedes live per-request updates from this point on.
				palace.clearLiveTelemetry?.();
                setProviderRecovery(null);
				await refreshHistory().catch((err) => setHistoryError(err.message));
				if (edit) {
					try {
						const session = await loadDisplaySession(palace.sessionId);
						if (session)
							setMessages((previous) =>
								reconcileMessageSnapshot(previous, displayMessages(session)),
							);
					} catch (error) {
						setHistoryError(error.message);
					}
				}
				setStreaming(false);
				activeStreamMessageIdRef.current = null;
				activeRunIdRef.current = null;
				setActiveRunId(null);
				setIndexing(null);
				busyRef.current = false;

				abortRef.current = null;
			}
            } catch (error) {
                setHistoryError(error.message);
            } finally {
                busyRef.current = false;
                setStreaming(false);
                setIndexing(null);
                abortRef.current = null;
            }
		},
		[
			editText,
			selectedFiles,
			quotedSelection,
			choiceText,
			clearFiles,
			selectedModel,
			permissionMode,
			chatProjectId,
			activeChatProvider,
			activeModelName,
			currentModelPath,
			avatarSettings,
            messages,
			sessionAgent,
			agentLoading,
			chatAvailable,
			palace,
			refreshHistory,
			onTabSaved,
			onTabUpdate,
		],
	);
	useEffect(() => {
		if (agentLoading || loading || !palace.sessionId || pendingAgent.current || !pendingSend.current)
			return;
		const { edit, retry, submittedText, draftSessionId, queued } = pendingSend.current;
		pendingSend.current = null;
		void sendMessage(edit, retry, submittedText, draftSessionId, queued);
	}, [agentLoading, loading, palace.sessionId, sendMessage]);
    const [restartErrorId, setRestartErrorId] = useState(null);
    const recoveredRuns = useRef(new Set());
    useEffect(() => {
      const row = messages.at(-1);
      if (!tabActive || streaming || loading || agentLoading || busyRef.current ||
          !restartRecoveryState(row).automatic ||
          row.status !== 'interrupted' || recoveredRuns.current.has(row.id)) return;
      recoveredRuns.current.add(row.id);
      const controller = new AbortController();
      void (async () => {
        try {
          if (activeChatProvider.type === 'local') await prepareRecoveryModel(selectedModel, {
            api: window.terminalAPI, load: id => modelControls.onLoadModel(id, { throwOnError: true }),
            signal: controller.signal,
          });
          controller.signal.throwIfAborted();
          setPromptQueue(previous => [{ id: Date.now(), text: 'Continue', recoveryContinuation: true,
            resumeMessageId: row.id }, ...previous]);
        } catch (error) {
          if (controller.signal.aborted) recoveredRuns.current.delete(row.id);
          else { setRestartErrorId(row.id); setHistoryError(error.message); }
        }
      })();
      return () => controller.abort();
    }, [tabActive, palace.sessionId, selectedModel, messages.at(-1)?.id, loading, agentLoading]);
	const isGenerating = streaming || loading || agentLoading;
    useEffect(()=>{
      let cancelled=false,preparing=false;
      const controller=new AbortController();
      const resumeCrew=async event=>{
        if(event.defaultPrevented||event.detail?.sessionId!==palace.sessionId||!tabActive)return;
        event.preventDefault();
        if(isGenerating||busyRef.current||preparing){setHistoryError('Wait for the current request before resuming Crew.');return;}
        preparing=true;
        try{
          if(activeChatProvider.type==='local')await prepareRecoveryModel(selectedModel,{api:window.terminalAPI,load:id=>modelControls.onLoadModel(id,{throwOnError:true}),signal:controller.signal});
          if(cancelled)return;
          const row=messages.at(-1),resumeId=row?.id===event.detail.resumeMessageId&&row?.status==='interrupted'?row.id:null;
          const text=resumeId?'@crew Continue the interrupted Crew work using retained assignments. Do not replay completed operations or reset budgets.':'@crew Resume the interrupted Crew assignments using the saved main plan and retained private copies. Inspect recovery_call and resume existing assignments; preserve consumed budgets and do not renew exhausted work automatically. Reconcile overall progress with actual verification evidence.';
          setPromptQueue(previous=>previous.some(item=>item.crewResume)?previous:[...previous,{id:Date.now(),text,crewResume:true,recoveryContinuation:Boolean(resumeId),resumeMessageId:resumeId}]);
        }catch(error){if(!cancelled)setHistoryError(error.message);}finally{preparing=false;}
      };
      window.addEventListener('continuum:resume-crew',resumeCrew);
      return()=>{cancelled=true;controller.abort();window.removeEventListener('continuum:resume-crew',resumeCrew);};
    },[palace.sessionId,tabActive,isGenerating,selectedModel,activeChatProvider.type,messages.at(-1)?.id]);
	useEffect(() => {
		if (
			isGenerating ||
			busyRef.current ||
			pendingSend.current ||
			pendingAgent.current ||
			!chatAvailable ||
			!selectedModel ||
			!palace.api ||
			promptQueue.length === 0
		)
			return;
		const nextPrompt = promptQueue[0];
		// sendMessage acquires the busy ref synchronously, including during effect replay.
		void sendMessage(null, false, nextPrompt.text, palace.sessionId, true, nextPrompt.recoveryContinuation === true, nextPrompt.resumeMessageId ?? null);
		setPromptQueue((previous) => previous.slice(1));
	}, [isGenerating, promptQueue, chatAvailable, selectedModel, palace.api, palace.sessionId, sendMessage]);

	const regenerateReply = async (message) => {
		if (busyRef.current || !chatAvailable || !selectedModel) return;
		busyRef.current = true;
		setIndexing(null);
		setStreaming(true);
		setHistoryError("");
		const controller = new AbortController();
		abortRef.current = controller;
		const previousVariants = message.variants?.length
			? message.variants
			: [
					{
						content: message.content,
						run_id: message.run_id,
						status: message.status,
						thinking: message.thinkingText,
						thinking_duration: message.thinkingDuration,
						stats: message.stats,
						tool_calls: message.toolCalls,
						displayName: message.displayName,
						model_name: message.modelName,
						model_id: message.modelId,
						agent_name: message.agentName,
						agent_avatar_url: assistantAvatarUrl(message),
					},
				];
		const index = previousVariants.length;
		let draft = {
			status: "in_progress",
			run_id: null,
			content: "",
			executionSteps: [],
			stats: null,
			displayName: (sessionAgent?.id ? sessionAgent.name : null) || resolveDisplayName(
				avatarSettings,
				currentModelPath,
				activeModelName || selectedModel,
			),
			model_name: activeModelName || selectedModel,
			model_id: selectedModel,
			agent_name: sessionAgent?.name ?? null,
			agent_avatar_url: sessionAgent?.avatar_url ?? null,
			created_at: new Date().toISOString(),
		};
		const updateDraft = (patch) => {
			draft = { ...draft, ...patch };
			const snapshot = draft;
			setMessages((previous) =>
				previous.map((row) =>
					row.id === message.id
						? {
								...row,
								content: snapshot.content,
								variants: [...previousVariants, snapshot],
								active_variant_index: index,
								streaming: true,
							}
						: row,
				),
			);
		};
		activeStreamMessageIdRef.current = message.id;
		streamBuffer.start();
		updateDraft({});
		try {
			const result = await runDesktopChat({
				activeChatProvider,
				permissionMode,
				regenerate: true,
				onRunStarted: (runId) => { setProviderRecovery(null); updateDraft({ run_id: runId }); },
                onRecovery: setProviderRecovery,
				sessionId: palace.sessionId,
				modelId: selectedModel,
				modelName: draft.model_name,
				displayName: draft.displayName,
				memoryEnabled: palace.enabled,
				signal: controller.signal,
				onIndexing: setIndexing,
				onText: (delta) => streamBuffer.push(delta),
				messageId: message.id,
				onExecutionSteps: (executionSteps) => updateDraft({ executionSteps }),
				onLiveCost: setLiveResponseCost,
				onStats: (stats) => updateDraft({ stats }),
			});
			setMessages((previous) =>
				previous.map((row) =>
					row.id === message.id ? compactMessageForDisplay(result.message) : row,
				),
			);
			await palace.refresh();
			await refreshHistory();
		} catch (error) {
			setMessages((previous) => previous.map((row) => (row.id === message.id ? message : row)));
			if (error.name !== "AbortError") setHistoryError(error.message);
		} finally {
			streamBuffer.flush();
			activeStreamMessageIdRef.current = null;
			busyRef.current = false;
			setStreaming(false);
			setIndexing(null);
			abortRef.current = null;
		}
	};
	const selectReplyVariant = useCallback(
		async (message, index) => {
			if (busyRef.current) return;
			busyRef.current = true;
			setIndexing(null);
			setLoading(true);
			setHistoryError("");
			setMessages((previous) =>
				previous.map((row) =>
					row.id === message.id
						? { ...row, active_variant_index: index, content: row.variants[index].content }
						: row,
				),
			);
			try {
				const saved = await palace.api.setActiveVariant(palace.sessionId, message.id, index);
				setMessages((previous) =>
					previous.map((row) => (row.id === message.id ? compactMessageForDisplay(saved) : row)),
				);
				await palace.refresh();
			} catch (error) {
				setMessages((previous) => previous.map((row) => (row.id === message.id ? message : row)));
				setHistoryError(error.message);
			} finally {
				busyRef.current = false;
				setLoading(false);
			}
		},
		[palace.api, palace.sessionId, palace.refresh],
	);
	const answerQuestion = useCallback(
		(request, answer) => window.chatAPI.respondToAskUser(request.requestId, request.questionId, answer),
		[],
	);
	const selectMessageBranch = async (message, offset) => {
		if (busyRef.current || !palace.api) return;
		const siblings = message.siblings || [];
		const targetId = siblings[siblings.indexOf(message.id) + offset];
		if (!targetId) return;
		busyRef.current = true;
		setLoading(true);
		try {
			setMessages(
				(await palace.api.selectMessageBranch(palace.sessionId, targetId)).map(
					compactMessageForDisplay,
				),
			);
			await palace.refresh();
		} catch (error) {
			setHistoryError(error.message);
		} finally {
			busyRef.current = false;
			setLoading(false);
		}
	};
	const lastReply = messages.at(-1);
	const retryAttachment = lastReply?.status === 'interrupted' &&
		(attachmentFailure(lastReply) || attachmentFailure(lastReply.variants?.[lastReply.active_variant_index ?? 0]));
	const hasUnrepliedMessage = messages.at(-1)?.role === "user" && !streaming;
	const generateReply = useCallback(() => {
		if (hasUnrepliedMessage && !loading) sendMessage(null, true);
	}, [hasUnrepliedMessage, loading, sendMessage]);
	useEffect(() => {
		const handleGenerateShortcut = (event) => {
			if (event.target.closest?.('dialog[open], [role="dialog"], [aria-modal="true"]')) return;
			if (view === "chat" && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r") {
				event.preventDefault();
				if (!event.repeat) generateReply();
			}
		};
		window.addEventListener("keydown", handleGenerateShortcut);
		return () => window.removeEventListener("keydown", handleGenerateShortcut);
	}, [generateReply, view]);
	const handleStop = () => {
		if (abortRef.current) {
			abortRef.current.abort({ code: "user-cancelled" });
		}
	};
    const companionDraft = useCompanionOwner({
        companion, streamBuffer, activeStreamMessageIdRef, avatarSettings, activeModelName, id:palace.sessionId, title:sessionRow?.title || companionTitle, chatProjectId, project,
        streaming, loading, agentLoading, historyPending, activeRunId, selectedModel, models, modelControls,
        onSelectModel, chatAvailable, messages, selectedFiles, setSelectedFiles, addAttachments, composerRef,
        pendingQuestions, toolApprovals, answerQuestion, steeringForRun, steeringItems, steeringError, steeringBusy,
        historyError, sendMessage, submitSteering, withdrawSteering, handleStop, busyRef, compactionActivity,
        quotedSelection, choiceText, pausedLoop, toolLimit
    });
	// Stage a transcript excerpt as a quoted block above the composer (the
	// Selection chip). The user reviews it, optionally types alongside it, and
	// submits manually; sendMessage prepends the quote to fresh sends and
	// clears the chip on submit.
	const askAboutSelection = useCallback((selectedText) => {
		const excerpt = String(selectedText ?? "").trim();
		if (!excerpt) return;
		setQuotedSelection(excerpt);
		try {
			composerRef.current?.focusInput?.();
		} catch {
			/* Focusing the composer is optional. */
		}
	}, []);
	if (hibernation) hibernation.isBusy = () => busyRef.current || streaming || agentLoading || loading;
	return (
		<WorkspacePreviewContext.Provider value={isWorkspaceChat ? openWorkspacePreview : null}>
			<div
				data-chat-mode={isWorkspaceChat ? "workspace" : "casual"}
				data-file-preview={Boolean(tabActive && view === "chat" && isWorkspaceChat && selectedWorkspaceFile)}
				className="relative flex h-full min-h-0 flex-1 overflow-hidden"
			>
                {presentationActive && <ToolApprovalQueue approvals={toolApprovals} deferred={approvalQueue.deferred} sessionId={palace.sessionId}
                    onDismiss={id => setApprovalQueue(current => ({ ...current, deferred: current.deferred.filter(item => item.approvalId !== id) }))} />}
				{toolLimit && (
					<ToolLimitToast
						key={toolLimit.requestId + ":" + toolLimit.currentCount}
						limit={toolLimit}
						onError={setHistoryError}
					/>
				)}
				{pausedLoop && (
					<div
						role="status"
						className="absolute top-3 left-1/2 z-50 -translate-x-1/2 ui-radius-surface border border-[var(--warning)]/40 bg-[var(--surface-raised)] p-4 text-[var(--text-primary)] shadow-lg"
					>
						<p>Agent reached max autonomous turns.</p>
						<div className="mt-2 flex gap-3">
							<button
								type="button"
								className="ui-radius-control bg-[var(--accent)] text-[var(--on-accent)] px-3 py-1"
								onClick={() =>
									window.chatAPI
										.respondToLoop(pausedLoop.requestId, "continue")
										.catch((error) => setHistoryError(error.message))
								}
							>
								Continue
							</button>
							<button
								type="button"
								className="ui-radius-control border px-3 py-1"
								onClick={() =>
									window.chatAPI
										.respondToLoop(pausedLoop.requestId, "stop")
										.catch((error) => setHistoryError(error.message))
								}
							>
								Stop
							</button>
						</div>
					</div>
				)}
				<LeftSidebarState isSidebarOpen={isSidebarOpen}>
					{(isSidebarOpen) => (
						<ResizableSidebar open={isLeftSidebarVisible({ tabActive, pageVisible, view, open: isSidebarOpen })}>
							<ViewActivity active={isLeftSidebarVisible({ tabActive, pageVisible, view, open: isSidebarOpen })}><Sidebar
                                workspaceNavigation={workspaceNavigation}
								projects={projects}
								view={view}
								activeProjectId={activeProjectId}
								onProjects={onProjects}
								onProject={onProject}
								onCreateProject={onCreateProject}
								onChat={onChat}
								onTasks={onTasks}
								tasksActive={view === "tasks"}
								isWorkspace={getSidebarMode(sidebarProjectId) === "workspace"}
								chatProjectId={sidebarProjectId}
								selectedFilePath={selectedWorkspaceFile}
								onSelectFile={selectWorkspaceFile}
								explorerActive={isLeftSidebarVisible({ tabActive, pageVisible, view, open: isSidebarOpen })}
								onNewWorkspaceChat={() => newWorkspaceChat(sidebarProjectId)}
								canStartChat={!!chatAvailable && !!selectedModel}
								isOpen={isSidebarOpen}
								groups={groups}
								activeId={palace.sessionId}
								disabled={streaming || loading}
								onLoad={loadChat}
								onNew={newChat}
								onAction={async (kind, id, value) => {
									if (busyRef.current)
										throw new Error("Wait for the current operation to finish.");
									busyRef.current = true;
									setIndexing(null);
									setLoading(true);
									try {
										if (kind === "New Folder") await palace.api.createFolder(value);
                                        else if (kind === "Pin" || kind === "Unpin") await palace.api.setSessionPinned(id, kind === "Pin");
                                        else if (kind === "Rename Folder") await palace.api.renameFolder(id, value);
                                        else if (kind === "Delete Folder") await palace.api.deleteFolder(id);
										else if (kind === "Rename") {
											await palace.api.renameSession(id, value);
											// A manual rename is the locked title — reflect it in the
											// open tab instead of waiting for the session to reload.
											if (id === palace.sessionId)
												onTabUpdate?.({ title: value.trim() });
										} else if (kind === "Move to Folder")
											await palace.api.moveSession(id, value);
										else {
											await palace.api.deleteSession(id);
											if (id === palace.sessionId) {
												onTabUpdate?.({
													title: "New chat",
													status: "idle",
													permissionMode: defaultPermissionMode(activeProject),
													// The replacement session has no row yet.
													saved: false,
												});
												pendingAgent.current = null;
												pendingSend.current = null;
												setPromptQueue([]);
												palace.setSessionId(crypto.randomUUID());
												setMessages([]);
												clearFiles();
												setEditing(null);
												palace.setDraftTokens(0);
											}
										}
										await refreshHistory();
									} finally {
										busyRef.current = false;
										setLoading(false);
									}
								}}
							/>
						</ViewActivity>
						</ResizableSidebar>
					)}
				</LeftSidebarState>
				{renderWorkspace?.({
					groups,
					loadChat,
					startProjectChat,
					busy: streaming || loading || agentLoading,
					canStartChat: !!chatAvailable && !!selectedModel,
					chatComposer: {
                        modelControls,
						modelId: selectedModel,
						activeChatProvider,
						onAttach: () => fileInputRef.current?.click(),
						onPasteFiles: addAttachments,
						attachDisabled: !window.api?.stageAttachments,
						attachmentTooltip: uploadPolicy.tooltip,
						hasAttachments: selectedFiles.length > 0,
						attachments: (
							<>
								{selectedFiles.length > 0 && (
									<div
										className="flex gap-2 overflow-auto py-2"
										aria-label="Selected attachments"
									>
										{selectedFiles.map((file, index) => (
											<SelectedFilePreview
												key={`${file.name}-${index}`}
												file={file}
												onChange={(result) =>
													setSelectedFiles((files) =>
														files.map((f, i) => (i === index ? result : f)),
													)
												}
												disabled={streaming || loading}
												onRemove={(revoke = true) => {
													if (revoke && file.draft_token)
														window.api
															.recoverAttachment({
																sessionId:
																	file.session_id ?? palace.sessionId,
																attachment: file,
																action: "omit",
															})
															.catch((error) => setHistoryError(error.message));
													setSelectedFiles((files) =>
														files.filter((_, i) => i !== index),
													);
												}}
											/>
										))}
									</div>
								)}
							</>
						),
					},
				})}
				<ViewActivity active={presentationActive}><WorkspaceSplit
					visible={view === "chat"}
					preview={
						isWorkspaceChat && selectedWorkspaceFile ? (
							<WorkspaceFilePreview
								searchLocation={
									workspaceSearchLocation?.path === selectedWorkspaceFile
										? workspaceSearchLocation
										: null
								}
								onAddToChat={askAboutSelection}
								onSelectFile={selectWorkspaceFile}
								sessionId={palace.sessionId}
								running={streaming || loading || agentLoading}
								projectId={chatProjectId}
								path={selectedWorkspaceFile}
								onClose={closeWorkspaceFile}
							/>
						) : null
					}
				>
					<div
						style={view === "chat" ? undefined : { display: "none" }}
						data-chat-empty={chatEmpty || undefined}
						data-workspace-empty={chatEmpty && isWorkspaceChat || undefined}
						className="chat-conversation-body relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden transition-all duration-300 ease-in-out motion-reduce:transition-none"
					>
						{/* bg-[var(--bg-secondary)]!  */}

						{findOpen && view === "chat" && (
							<ChatFindBar
								query={findQuery}
								onQueryChange={setFindQuery}
								active={findPosition.active}
								total={findPosition.total}
								onPrev={() => stepFind(-1)}
								onNext={() => stepFind(1)}
								onClose={closeFind}
							/>
						)}

						<div
							className="chat-transcript-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-auto px-4 py-6 max-[450px]:px-3 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:ui-radius-small [&::-webkit-scrollbar-thumb]:bg-[var(--scrollbar-thumb)]"
							ref={messagesRef}
							aria-busy={historyPending || undefined}
							onScroll={handleScroll}
						>
							<div
								data-transcript-list=""
								data-window-count={transcript.visibleMessages.length}
								data-window-first-id={transcript.visibleMessages[0]?.id ?? ""}
								data-window-last-id={transcript.visibleMessages.at(-1)?.id ?? ""}
								data-vt-first={virtual.first}
								data-vt-last={virtual.last}
								data-vt-mounted={virtual.mountedCount}
								className={`mx-auto flex min-h-full w-full flex-col gap-7 ${
									isWorkspaceChat ? "max-w-[800px] pb-10" : "max-w-[680px]"
								}`}
							>
								{messages.length === 0 ? null : isWorkspaceChat ? (
									<>
										{virtual.topSpacer > 0 && (
											<div
												aria-hidden="true"
												style={{ height: virtual.topSpacer }}
											/>
										)}
										{virtual.mountedMessages.map((msg, i) => (
											<RichResponseContext.Provider key={msg?.id ?? `ws-${virtual.first + i}`} value={{ workspace: true, messageId: msg.id, selections: choiceSelections, disabled: streaming || loading, onChange: (key, value) => setChoiceSelections(previous => ({ ...previous, [key]: value })) }}>
<WorkspaceMessage
												compactionActivity={compactionActivity}
												key={msg?.id ?? `ws-${virtual.first + i}`}
												message={msg}
												index={virtual.first + i}
												lastMessageId={messages.at(-1)?.id ?? null}
												streamBuffer={streamBuffer}
												activeStreamMessageId={activeStreamMessageIdRef.current}
												onStreamFrame={onStreamFrame}
												projectId={chatProjectId}
												sessionId={palace.sessionId}
												pendingQuestions={pendingQuestions}
												disabled={streaming || loading}
												onSelectReplyVariant={selectReplyVariant}
												activeModelName={activeModelName}
												selectedModel={selectedModel}
												sessionAgent={sessionAgent}
												avatarSettings={avatarSettings}
												onDelete={(id) => handleMessageAction("delete", id)}
												onBranch={(id) => handleMessageAction("branch", id)}
												onRegenerate={regenerateReply}
												onStartEdit={(messageToEdit) => {
													setEditing(messageToEdit.id);
													setEditText(messageToEdit.content);
												}}
												onError={setHistoryError}
												editing={editing}
												editText={editText}
												onEditChange={setEditText}
												onCancelEdit={() => setEditing(null)}
												onSubmitEdit={(messageToEdit) => sendMessage(messageToEdit)}
												registerRow={virtual.getMeasureRef}
												approvalReviews={approvalReviewsForMessage(approvalQueue.reviews, msg, messages)}
												steeringPrompts={additionalPromptsFor(msg)}
												steeringInteractions={turnInteractionsFor(msg)}
											/></RichResponseContext.Provider>
										))}
										{virtual.bottomSpacer > 0 && (
											<div
												aria-hidden="true"
												style={{ height: virtual.bottomSpacer }}
											/>
										)}
									</>
								) : (
									<>
										{virtual.topSpacer > 0 && (
											<div
												aria-hidden="true"
												style={{ height: virtual.topSpacer }}
											/>
										)}
										{virtual.mountedMessages.map((msg, i) => {
											const windowIndex = virtual.first + i;
											const isEditing = editing === msg.id && msg.id;
											return (
												<div
													key={msg.renderKey ?? msg.id ?? `message-${windowIndex}`}
													ref={virtual.getMeasureRef(
														msg.id != null
															? String(msg.id)
															: `__vt_${msg.role ?? "m"}_${windowIndex}`,
													)}
													data-message-id={msg.id}
													className={`group flex min-w-0 flex-col transition-[opacity,transform] duration-300 starting:opacity-0 starting:translate-y-1 motion-reduce:transition-none ${
														msg.role === "user"
														? `${isEditing ? "w-full max-w-full" : isWorkspaceChat ? "max-w-[85%]" : "max-w-[75%]"} self-end items-end`
															: "w-full self-start items-start"
													}`}
												>
													{/** Avatar / Name Header **/}
													{msg.role === "assistant" && (
														<span className="mb-2 flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
															<AssistantAvatar
																sessionAvatarUrl={assistantAvatarUrl(msg)}
																settings={avatarSettings}
																modelId={msg.modelId || selectedModel}
															/>
															{assistantLabel(msg, activeModelName)}
														</span>
													)}
													{/** EDITING STATE **/}
													{isEditing ? (
														<div className="flex w-full flex-col gap-2.5">
															<form
																className="flex w-full min-w-0 flex-col gap-3"
																onSubmit={(event) => {
																	event.preventDefault();
																	sendMessage(msg);
																}}
															>
																<TextAreaField
																	variant="composer" className="w-full" inputClassName="max-h-[300px] min-h-[150px] resize-y select-text"
																	aria-label="Edit message"
																	autoFocus
																	value={editText}
																	disabled={streaming || loading}
																	onChange={(event) =>
																		setEditText(event.target.value)
																	}
																	onKeyDown={(e) => {
																		if (
																			e.key === "Enter" &&
																			(e.ctrlKey || e.metaKey)
																		) {
																			e.preventDefault();
																			if (
																				editText.trim() &&
																				chatAvailable &&
																				selectedModel
																			) {
																				sendMessage(msg);
																			}
																		} else if (e.key === "Escape") {
																			setEditing(null);
																		}
																	}}
																/>
																{/** Attachments Tray during edit mode **/}
																{msg.attachments?.length > 0 && (
																	<div className="mt-1">
																		<AttachmentPreview
																			attachments={msg.attachments}
																		/>
																	</div>
																)}
																{/** Save / Discard Actions Outside Main Box **/}
																<div className="flex items-center justify-end gap-2 mt-1">
																	<button
																		type="button"
																		className="cursor-pointer ui-radius-control px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-50"
																		disabled={streaming || loading}
																		onClick={() => setEditing(null)}
																	>
																		Cancel (Esc)
																	</button>
																	<button
																		type="submit"
																		className="ui-radius-control text-[var(--on-accent)] cursor-pointer transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-3.5 py-1.5 text-[11px] font-medium shadow-[0_4px_20px_var(--window-shadow)] hover:opacity-90"
																		disabled={
																			streaming ||
																			loading ||
																			!editText.trim() ||
																			!chatAvailable ||
																			!selectedModel
																		}
																	>
																		Save (Ctrl + Enter)
																	</button>
																</div>
															</form>
														</div>
													) : (
														/** NORMAL DISPLAY STATE **/
														<>
                                    {msg.role === "user" && msg.attachments?.some(isImageAttachment) && (
                                        <div className="mb-2 max-w-full">
                                            <AttachmentPreview attachments={msg.attachments.filter(isImageAttachment)} />
                                        </div>
                                    )}
															<div
																className={`min-w-0 max-w-full break-words whitespace-pre-wrap select-text text-[var(--text-primary)] ${
																	msg.role === "user"
																		? "material-chat-user ui-radius-surface ui-radius-tail px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]"
																		: "w-full text-sm leading-[1.7] [overflow-wrap:anywhere]"
																}`}
															>
																{msg.role === "assistant" ? (
																	<RichResponseContext.Provider value={{ workspace: !!chatProjectId, messageId: msg.id, selections: choiceSelections, disabled: streaming || loading, onChange: (key, value) => setChoiceSelections(previous => ({ ...previous, [key]: value })) }}>
<ChatMessage
																		compactionActivity={
																			compactionActivity
																		}
																		message={msg}
																		streamBuffer={
																			msg.streaming &&
																			activeStreamMessageIdRef.current ===
																				msg.id
																				? streamBuffer
																				: undefined
																		}
																		onStreamFrame={onStreamFrame}
																		// Skill proposals register against the chat's own
																		// project (session row, else the tab binding) —
																		// never the currently selected tab's project.
																		projectId={chatProjectId}
																		sessionId={palace.sessionId}
																		pendingQuestions={pendingQuestions}
																		onAnswerQuestion={answerQuestion}
																		showHeader={false}
																		disabled={streaming || loading}
																		onSelectReplyVariant={
																			selectReplyVariant
																		}
																		mode="casual"
																		interactive={false}
																		// Resolved questions/skills render inside the reply's
																		// Additional prompts footer, so the inline footer is
																		// suppressed here.
																		showTurnOutcomes={false}
																	/></RichResponseContext.Provider>
																) : (
																	msg.content ||
																	(msg.streaming || msg.attachments?.length
																		? ""
																		: "...")
																)}
																{/** Attachments inside bubble during view mode **/}
																{msg.attachments?.some((file) => msg.role !== "user" || !isImageAttachment(file)) && (
																	<div className="mt-2">
																		<AttachmentPreview
																			attachments={msg.role === "user" ? msg.attachments.filter((file) => !isImageAttachment(file)) : msg.attachments}
																		/>
																	</div>
																)}
															</div>
															{msg.role !== "assistant" && (
																<MessageContextStatus message={msg} />
															)}
															{/** Steering instructions and resolved interactions from this run. **/}
															{msg.role === "assistant" && !msg.streaming && (
																<AdditionalPrompts
																	reviews={approvalReviewsForMessage(approvalQueue.reviews, msg, messages)}
																	prompts={additionalPromptsFor(msg)}
																	interactions={turnInteractionsFor(msg)}
																/>
															)}
															{/** Actions toolbar **/}
															{["user", "assistant"].includes(msg.role) && (
																<MessageActions
																	message={msg}
																	disabled={
																		streaming || loading || !palace.api
																	}
																	onDelete={(id) =>
																		handleMessageAction("delete", id)
																	}
																	onBranch={(id) =>
																		handleMessageAction("branch", id)
																	}
																	onRegenerate={() => regenerateReply(msg)}
																	onSelectReplyVariant={selectReplyVariant}
																	onSelectPromptVersion={(offset) =>
																		selectMessageBranch(msg, offset)
																	}
																	isLast={
																		windowIndex ===
																		transcript.visibleMessages.length - 1
																	}
																	onEdit={(messageToEdit) => {
																		setEditing(messageToEdit.id);
																		setEditText(messageToEdit.content);
																	}}
																	onError={setHistoryError}
																/>
															)}
														</>
													)}
												</div>
											);
										})}
										{virtual.bottomSpacer > 0 && (
											<div
												aria-hidden="true"
												style={{ height: virtual.bottomSpacer }}
											/>
										)}
									</>
								)}
								<BrowserLiveCard sessionId={palace.sessionId} running={streaming || loading} active={tabActive} />
							</div>
						</div>
						{(showScrollToBottom || transcript.hasNewer) && (
							<div className={`pointer-events-none relative z-[55] mx-auto h-0 w-[calc(100%-2rem)] ${isWorkspaceChat ? "max-w-[840px]" : "max-w-[720px]"} shrink-0 max-[450px]:w-[calc(100%-1.5rem)]`}>
								<button
									type="button"
									aria-label="Scroll to bottom"
									onClick={jumpToLatest}
									className="material-orb sk-icon-button material-fill sk-fill pointer-events-auto absolute bottom-3 right-3 flex size-9 cursor-pointer items-center justify-center text-[var(--text-secondary)] shadow-lg hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
								>
									<FiArrowDown
										aria-hidden="true"
										className="size-4"
									/>
								</button>
							</div>
						)}
						{/* Pending questions and skill approvals stay anchored above the
				composer, independent of conversation scroll. The transcript
				below keeps only the resolved outcome at the step's position. */}
						{/* Transcript text-selection menu (Copy / Ask question). Scoped to
				the transcript scroll container, so it appears only for chat
				transcript selections in both Casual and Workspace modes. */}
						<TextSelectionMenu
							scopeRef={messagesRef}
							onAskQuestion={askAboutSelection}
						/>
                        {!streaming && restartRecoveryState(messages.at(-1)).automatic &&
                          restartErrorId !== messages.at(-1)?.id &&
                          <p role="status" className="px-4 py-2 text-sm text-[var(--text-muted)]">Restoring saved run…</p>}
                        {!streaming && messages.at(-1)?.status === 'interrupted' &&
                          restartRecoveryState(messages.at(-1)).available &&
                          (!restartRecoveryState(messages.at(-1)).automatic || restartErrorId === messages.at(-1).id) &&
                          <div className="my-3 border-y border-[var(--subtle-border)] py-3">
                            <p>This run stopped before it finished. Saved work is available. Verify any tool action interrupted by shutdown before repeating it.</p>
                            <button className="mt-2 rounded border px-3 py-1" onClick={async () => {
                              try {
                                if (activeChatProvider.type === 'local') await prepareRecoveryModel(selectedModel, {
                                  api: window.terminalAPI, load: id => modelControls.onLoadModel(id, { throwOnError: true }),
                                });
                                setPromptQueue(previous => previous.some(item => item.resumeMessageId === messages.at(-1).id) ? previous : [{ id: Date.now(), text: 'Continue', recoveryContinuation: true,
                                  resumeMessageId: messages.at(-1).id }, ...previous]);
                              } catch (error) { setHistoryError(error.message); }
                            }}>Resume saved run</button>
                          </div>}
                        {!streaming && messages.at(-1)?.status === 'interrupted' &&
                          (retryAttachment || /\[System: Task incomplete: (output-truncated|context-overflow|incomplete-tool-call|provider-error)\.\]/.test(messages.at(-1)?.content ?? '')) &&
                          <button type="button" className="mb-2 inline-flex w-fit shrink-0 cursor-pointer items-center gap-1.5 self-center rounded-md px-2.5 py-1.5 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2"
                            onClick={async () => {
                              try {
                                if (activeChatProvider.type === 'local') await prepareRecoveryModel(selectedModel, {
                                  api: window.terminalAPI, load: id => modelControls.onLoadModel(id, { throwOnError: true }),
                                });
                                setPromptQueue(previous => previous.some(item => item.resumeMessageId === messages.at(-1).id) ? previous : [{ id: Date.now(), text: 'Continue', recoveryContinuation: true,
                                  resumeMessageId: messages.at(-1).id }, ...previous]);
                              } catch (error) { setHistoryError(error.message); }
                            }}>
                            {retryAttachment && <FiRefreshCw aria-hidden="true" />}
                            {retryAttachment ? "Retry request" : "Continue"}
                          </button>}
                        {streaming && providerRecovery?.state === 'decision' && (
                          <div className="px-4 py-2 text-sm text-[var(--text-muted)]">
                            <p role="status">{providerRecovery.canRetry ? 'The provider is still unavailable. Your run is paused.' :
                              providerRecovery.reason === 'content-policy' ? 'The provider blocked this response under its content policy.' :
                              providerRecovery.reason === 'context-or-size' ? 'The provider could not fit this request.' :
                              `The provider rejected this request (HTTP ${providerRecovery.status}).`}</p>
                            {['retry', 'stop'].filter(action => action === 'stop' || providerRecovery.canRetry).map(action => (
                              <button key={action} type="button" className="mr-2 mt-2 rounded border px-3 py-1"
                                onClick={() => window.chatAPI.respondToRecovery(providerRecovery.requestId, providerRecovery.decisionId, action)
                                  .catch(error => setHistoryError(error.message))}>
                                {action === 'retry' ? 'Keep trying' : 'Stop'}
                              </button>
                            ))}
                            <RecoveryModelSwitch controls={modelControls} currentModel={selectedModel}
                              onSwitch={async modelId => {
                                await window.chatAPI.respondToRecovery(providerRecovery.requestId, providerRecovery.decisionId, 'switch', modelId);
                                (modelControls?.onSelectModel || onSelectModel)(modelId);
                              }} />
                          </div>
                        )}
                        {streaming && providerRecovery?.state === 'waiting'  && <div role="status" className="px-4 py-2 text-sm text-[var(--text-muted)]">
                          Connection unavailable · retry {providerRecovery.attempt} of {providerRecovery.maxRetries} in about {Math.ceil(providerRecovery.delayMs / 1000)}s. Your run is preserved. Use Stop to cancel.
                        </div>}
						<PendingInteractions
							pendingQuestions={pendingQuestions}
							skillProposals={skillProposals}
							onAnswerQuestion={answerQuestion}
							onDecision={() => bumpSkillDecisions((version) => version + 1)}
							projectId={chatProjectId}
						/>
						{chatEmpty && <ChatWelcome workspace={isWorkspaceChat} />}
						{indexing && (
							<div
								role="status"
								className="flex items-center gap-2 border-t border-[var(--border)] px-3 py-2 text-xs"
							>
								<span>
									{indexing.stage} {indexing.fileName}{" "}
									{indexing.total > 0
										? `(${indexing.completed}/${indexing.total} chunks)`
										: "…"}
								</span>
								<button
									type="button"
									className="ui-radius-control border border-[var(--border)] px-2 py-1"
									onClick={handleStop}
								>
									Cancel
								</button>
							</div>
						)}

						{steeringForRun.length > 0 && (
							<div
								aria-label="Steering instructions"
								className={`mx-auto mb-2 w-[calc(100%-2rem)] ${isWorkspaceChat ? "max-w-[840px]" : "max-w-[720px]"} max-[450px]:w-[calc(100%-1.5rem)]`}
							>
								<div className="flex items-center justify-between gap-2 px-1 pb-1 text-[11px] text-[var(--text-muted)]">
									<button
										type="button"
										aria-expanded={steeringExpanded}
										onClick={() => setSteeringExpanded((value) => !value)}
										className="inline-flex cursor-pointer items-center gap-1 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
									>
										<FiMessageSquare aria-hidden="true" />
										Steering
										{steeringForRun.some((item) => item.state === "queued") && (
											<span>
												(
												{
													steeringForRun.filter((item) => item.state === "queued")
														.length
												}{" "}
												queued)
											</span>
										)}
										<FiChevronDown
											aria-hidden="true"
											className={`size-3 transition-transform duration-200 ${
												steeringExpanded ? "" : "-rotate-90"
											}`}
										/>
									</button>
									{activeRunId && (
										<span>Delivered at the next safe model-request boundary</span>
									)}
								</div>
								{steeringExpanded && steeringForRun.length > 0 && (
									<ul className="flex flex-col gap-1">
										{steeringForRun.map((item) => {
											const label = STEERING_STATE_LABELS[item.state] ?? item.state;
											const terminal = [
												"delivered",
												"undelivered",
												"cancelled",
											].includes(item.state);
											return (
												<li
													key={item.id}
													className="flex items-start gap-2 ui-radius-control border border-[var(--border)] bg-[var(--surface-raised)] px-2 py-1.5 text-xs text-[var(--text-secondary)]"
												>
													<Tooltip content={item.failureReason || undefined}>
														<span
															className={`shrink-0 ui-radius-control px-1.5 py-0.5 text-[10px] font-medium ${
																item.state === "delivered"
																	? "bg-[var(--accent)]/15 text-[var(--accent)]"
																	: item.state === "undelivered"
																		? "bg-[var(--error)]/15 text-[var(--error)]"
																		: "bg-[var(--surface-hover)] text-[var(--text-muted)]"
															}`}
														>
															{label}
														</span>
													</Tooltip>
													<span className="min-w-0 flex-1 whitespace-pre-wrap break-words line-clamp-3">
														{item.content}
													</span>
													{item.state === "queued" && activeRunId && (
														<button
															type="button"
															onClick={() => withdrawSteering(item)}
															className="shrink-0 cursor-pointer text-[11px] text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
														>
															Withdraw
														</button>
													)}
													{terminal &&
														item.state === "undelivered" &&
														item.failureReason && (
															<span className="shrink-0 text-[11px] text-[var(--text-muted)]">
																{item.failureReason}
															</span>
														)}
												</li>
											);
										})}
									</ul>
								)}
							</div>
						)}

						<div
							onDragEnter={(event) => {
								event.preventDefault();
								if (loading || streaming) return;
								if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
								dragDepth.current += 1;
								setDragActive(true);
							}}
							onDragOver={(event) => {
								event.preventDefault();
								event.dataTransfer.dropEffect = loading || streaming ? "none" : "copy";
							}}
							onDragLeave={(event) => {
								event.preventDefault();
								dragDepth.current = Math.max(0, dragDepth.current - 1);
								if (dragDepth.current === 0) setDragActive(false);
							}}
							onDrop={(event) => {
								event.preventDefault();
								dragDepth.current = 0;
								setDragActive(false);
								if (!busyRef.current) addAttachments(Array.from(event.dataTransfer.files));
							}}
							onClick={focusComposerOnClick}
							data-generating={streaming || undefined}
							data-dragging={dragActive}
							className={`modern-composer material-chat-composer sk-composer mx-auto relative mb-3 flex w-[calc(100%-2rem)] flex-col gap-2 px-3.5 py-2.5 max-[450px]:w-[calc(100%-1.5rem)] max-[450px]:px-2.5 max-[450px]:py-[7px] ${isWorkspaceChat ? "max-w-[840px]" : "max-w-[720px]"}`}
						>
						{selectedFiles.length > 0 && (
							<div
								aria-label="Selected attachments"
								className="composer-attachments flex min-w-0 shrink-0 gap-2 overflow-x-auto py-1"
							>
								{selectedFiles.map((file, index) => (
									<SelectedFilePreview
										key={`${file.name}-${file.lastModified}-${index}`}
										file={file}
										onChange={(result) =>
											setSelectedFiles((files) =>
												files.map((f, i) => (i === index ? result : f)),
											)
										}
										disabled={streaming || loading}
										onRemove={(revoke = true) => {
											if (revoke && file.draft_token)
												window.api
													.recoverAttachment({
														sessionId: file.session_id ?? palace.sessionId,
														attachment: file,
														action: "omit",
													})
													.catch((error) => setHistoryError(error.message));
											setSelectedFiles((files) => files.filter((_, i) => i !== index));
										}}
									/>
								))}
							</div>
						)}

							{dragActive && (
								<div
									aria-hidden="true"
									className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center ui-radius-surface border-2 border-dashed border-[var(--accent)] bg-[var(--accent)]/10 text-sm font-medium text-[var(--accent)]"
								>
									Drop files to attach
								</div>
							)}
							{promptQueue.length > 0 && (
								<div
									aria-label="Queued prompts"
									className="modern-composer-queue flex max-h-28 flex-wrap gap-1 overflow-y-auto"
								>
									{promptQueue.map((item, index) => (
										<Tooltip
											key={`${item.id}-${index}`}
											content={item.text}
										>
											<button
												type="button"
												aria-label={`Remove queued prompt: ${item.text}`}
												onClick={() =>
													setPromptQueue((previous) =>
														previous.filter((entry) => entry !== item),
													)
												}
												className="max-w-full truncate ui-radius-control border border-[var(--border)] bg-[var(--surface-raised)] px-2 py-1 text-xs text-[var(--text-secondary)] shadow-sm hover:text-[var(--text-primary)]"
											>
												<IoIosHourglass /> Queued ({promptQueue.length}): &quot;
												{item.text.slice(0, 30)}
												{item.text.length > 30 ? "..." : ""}&quot; (click to remove)
											</button>
										</Tooltip>
									))}
								</div>
							)}
							{hasUnrepliedMessage && promptQueue.length === 0 && (
								<div className="absolute -top-10 left-0 right-0 flex justify-center pointer-events-none">
									<button
										type="button"
										onClick={generateReply}
										disabled={loading || !chatAvailable || !selectedModel || !palace.api}
										className="pointer-events-auto ui-radius-pill sk-button sk-primary text-[var(--on-accent)] cursor-pointer transition-all duration-300 disabled:opacity-40 disabled:cursor-not-allowed bg-[var(--accent)] hover:bg-[var(--accent-hover)] px-4 py-1.5 text-xs backdrop-blur-sm shadow-[0_4px_20px_var(--window-shadow)]"
									>
										Generate a reply (Ctrl + R)
									</button>
								</div>
							)}
							<input
								ref={fileInputRef}
								type="file"
								multiple
								accept={uploadPolicy.accept}
								className="hidden"
								aria-label="Choose attachments"
								disabled={streaming || loading}
								onChange={(event) => {
									const files = Array.from(event.target.files || []);
									event.target.value = "";
									addAttachments(files);
								}}
							/>

							{choiceText && <div className="rich-choice-staged" role="status"><span>Selected answers will be included with your next message.</span><button type="button" onClick={() => setChoiceSelections({})}>Clear selections</button></div>}
{quotedSelection ? (
								<div
									aria-label="Quoted selection"
									className="min-w-0 ui-radius-control border border-[var(--control-border)] bg-[var(--input)] px-2.5 py-2"
								>
									<p className="line-clamp-3 min-w-0 break-words whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)] select-text">
										{quotedSelection}
									</p>
									<div className="mt-1.5 flex items-center justify-between gap-2">
										<span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
											<FiMessageSquare aria-hidden="true" />
											Selection
										</span>
										<button
											type="button"
											aria-label="Remove quoted selection"
											onClick={() => setQuotedSelection("")}
											className="flex size-5 cursor-pointer items-center justify-center ui-radius-round text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
										>
											<LuX className="size-3" />
										</button>
									</div>
								</div>
							) : null}

							<ChatInput
                                toolProfileChatType={isWorkspaceChat ? "workspace" : "casual"}
                                toolProfileProjectId={isWorkspaceChat ? project?.id : null}
                                modelControls={modelControls}
								gitProjectId={isWorkspaceChat ? chatProjectId : null}
								gitActive={presentationActive}
								onComposingChange={handleComposingChange}
								modernComposer
                                onDraftChange={companionDraft}
                                onOpenCompanion={window.desktopCompanion && (() => window.desktopCompanion.open(palace.sessionId))}
                                beforeSend={<ContextUsage palace={palace} />}
								modelId={selectedModel}
								permissionMode={permissionMode}
								permissionModes={availablePermissionModes(project)}
								allowMidRunQuestions={isWorkspaceChat ? true : allowMidRunQuestions}
								onMidRunQuestionsChange={changeMidRunQuestions}
								midRunQuestionsBusy={midRunQuestionsBusy}
								midRunQuestionsError=""
								midRunQuestionsLocked={isWorkspaceChat}
								codeModeEnabled={codeModeEnabled}
								onCodeModeChange={changeCodeMode}
								codeModeBusy={codeModeBusy || midRunQuestionsBusy}
								codeModeError={codeModeError}
								onPermissionModeChange={changePermissionMode}
								ref={composerRef}
								sessionId={palace.sessionId}
								hasQuote={!!quotedSelection || !!choiceText}
								onQueue={(text) => {
									// Bake the quote in now: the queued send must not pick up
									// a different (or dismissed) quote when it later runs.
									queuePrompt(combineQuotedMessage(quotedSelection, [choiceText, text].filter(Boolean).join("\n\n")));
									setChoiceSelections({});
									setQuotedSelection("");
								}}
								onSubmit={(text) => sendMessage(null, false, text)}
								onSteer={submitSteering}
								steeringEnabled={streaming}
								steeringBusy={steeringBusy}
								onStop={handleStop}
								onAttach={() => fileInputRef.current?.click()}
								onPasteFiles={(files) => addAttachments(files)}
								canSubmit={
									!!chatAvailable && !!selectedModel && !!palace.api && !agentLoading
								}
								hasAttachments={selectedFiles.length > 0}
								streaming={streaming}
								loading={loading}
								attachDisabled={!window.api?.stageAttachments}
								attachmentTooltip={`${uploadPolicy.tooltip} You can also paste (Ctrl+V) or drag & drop files onto the composer.`}
								sendTitle={
									chatAvailable ? "Send" : "Select a cloud model or load a local model"
								}
								activeChatProvider={activeChatProvider}
							/>
						</div>
						{casualEmpty && <CasualSuggestions
							active={tabActive && view === "chat"}
							sessionId={palace.sessionId}
							groups={groups}
							projects={projects}
							onWorkspace={onProject}
							onContinue={loadChat}
							onTask={onTasks}
							disabled={loading || streaming || agentLoading}
							onStage={(prompt) => {
								composerRef.current?.setDraft(prompt);
								composerRef.current?.focusInput();
							}}
						/>}
					</div>
				</WorkspaceSplit></ViewActivity>
				<RightSidebarState
					isRightSidebarOpen={isRightSidebarOpen}
					onClose={onCloseRightSidebar}
				>
					{(isRightSidebarOpen, onClose) => (
						<ViewActivity active={presentationActive && isRightSidebarOpen}><RightSidebar
							open={view === "chat" && isRightSidebarOpen}
							onClose={onClose}
							sessionId={palace.sessionId}
							modelId={selectedModel}
							contextMeasurement={palace.measured}
							contextLiveTelemetry={palace.liveTelemetry}
							contextRunTelemetry={palace.turnTelemetry}
							agents={agents}
							sessionAgent={sessionAgent}
							disabled={streaming || loading || agentLoading || !window.api?.applyAgent}
							onSelectAgent={selectAgent}
							onSavePrompt={savePrompt}
							tuningVersion={tuningVersion}
							isWorkspace={isWorkspaceChat}
							projectName={project?.name ?? null}
                                projectId={project?.id ?? null}
							modelName={activeModelName || selectedModel}
							cloudChat={activeChatProvider.type === "cloud"}
							runtime={{
								liveResponseCost,
								streaming,
								loading,
								agentLoading,
								toolApprovals,
								pendingQuestions,
								toolLimit,
								pausedLoop,
								messages,
								indexing,
							}}
						/></ViewActivity>
					)}
				</RightSidebarState>
			</div>
		</WorkspacePreviewContext.Provider>
	);
}
