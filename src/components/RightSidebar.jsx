import { ViewActivity, useActiveEffect } from "../context/ViewActivity.jsx";
import { useModalActions } from "../context/UIStateContext.jsx";
import Tooltip from "./Tooltip.jsx";
import React, { useEffect, useRef, useState } from "react";
import { formatUsd } from "../lib/costFormat.mjs";
import { activeReplyVariant } from "../lib/messageIdentity.mjs";
import {
	LuActivity,
	LuBot,
	LuBrain,
	LuCheck,
	LuHistory,
	LuInfo,
	LuRotateCcw,
	LuSave,
	LuSettings2,
	LuSlidersHorizontal,
	LuSparkles,
	LuUsers,
	LuX,
} from "react-icons/lu";
import { CheckboxField, SelectField, TextAreaField } from "./FormControls";
import SubagentModelSelect from "./SubagentModelSelect";
import ContextPanel from "./ContextPanel";
import BackgroundCommandCard from "./chat/BackgroundCommandCard";
import WorkspacePlanCard from "./chat/WorkspacePlanCard";
import RecoveryCard from "./chat/RecoveryCard";
import RecoveryHistoryModal from "./chat/RecoveryHistoryModal";
import {
	extractSubagentRuns,
	formatSessionDuration,
	getNextTabIndex,
	isPromptDirty,
	summarizeActivity,
} from "../lib/sidebarControls.mjs";
import ChatTuning from "./ChatTuning";
import RememberedToolApprovals from "./settings/RememberedToolApprovals";

const MEMORY_OPTIONS = [
	{
		key: "memoryEnabled",
		label: "Enable Memory (Facts & Past Chats)",
		hint: "Saved facts and past-chat search. Existing messages in this chat remain visible to the AI.",
	},
	{
		key: "compactionEnabled",
		label: "Auto-Compress Long Chats",
		hint: "Summarize long chats automatically. Existing summaries remain in use.",
	},
];

const CASUAL_SECTIONS = [
	{ id: "persona", label: "Persona", Icon: LuUsers },
	{ id: "generation", label: "Generation", Icon: LuSlidersHorizontal },
	{ id: "memory", label: "Memory", Icon: LuBrain },
	{ id: "permissions", label: "Permissions", Icon: LuSettings2 },
];

const WORKSPACE_SECTIONS = [
	{ id: "activity", label: "Activity", Icon: LuActivity },
	{ id: "agents", label: "Agents", Icon: LuBot },
	{ id: "context", label: "Context", Icon: LuHistory },
	{ id: "controls", label: "Controls", Icon: LuSlidersHorizontal },
];

const SUB_AGENT_LABELS = {
	spawn_sub_agent: "Subagent",
	delegate_task: "Delegated task",
	extract_web_page_data: "Web extraction",
};

// Fixed subagent capabilities the main agent can call. There is no
// per-session enablement backend: availability follows the chat provider
// Delegation and extraction share the provider-aware child runtime.
const AGENT_CAPABILITIES = [
	{
		toolName: "spawn_sub_agent",
		label: "Subagent worker",
		description: "Isolated research or file analysis; returns a concise answer.",
		localOnly: false,
	},
	{
		toolName: "delegate_task",
		label: "Task delegation",
		description: "Legacy background task runner.",
		localOnly: false,
	},
	{
		toolName: "extract_web_page_data",
		label: "Page extraction",
		description: "Structured extraction from a fetched page.",
		localOnly: false,
	},
];

const STATUS_DOT = {
	generating: "bg-[var(--accent)] animate-pulse",
	working: "bg-[var(--accent)] animate-pulse",
	awaiting_approval: "bg-[var(--warning)]",
	paused: "bg-[var(--warning)]",
	idle: "bg-[var(--text-muted)]",
};

const TOOL_STATUS_STYLE = {
	complete: "text-[var(--text-muted)]",
	error: "text-[var(--error)] font-medium",
	cancelled: "text-[var(--warning)]",
	running: "text-[var(--accent)]",
	pending: "text-[var(--text-secondary)]",
	preparing: "text-[var(--text-secondary)]",
	unknown: "text-[var(--text-muted)]",
};

export default function RightSidebar(props) {
  return <ViewActivity active={props.open}><RightSidebarContent {...props} /></ViewActivity>;
}

function RightSidebarContent({
	open,
	onClose,
	sessionId,
	modelId,
	agents,
	sessionAgent,
	disabled,
	onSelectAgent,
	onSavePrompt,
	tuningVersion,
	isWorkspace = false,
	projectName = null,
	projectId = null,
	modelName = null,
	cloudChat = false,
	contextMeasurement = null,
	contextLiveTelemetry = null,
	contextRunTelemetry = null,
	runtime = null,
}) {
	const sections = isWorkspace ? WORKSPACE_SECTIONS : CASUAL_SECTIONS;
	const latestResponse = [...(runtime?.messages ?? [])]
		.reverse()
		.find((message) => message.role === "assistant");
	const responseCost = runtime?.streaming
		? runtime?.liveResponseCost
		: latestResponse
			? activeReplyVariant(latestResponse).stats?.cost
			: null;
	const [sessionSpend, setSessionSpend] = useState(null);
	useActiveEffect(() => {
		let active = true;
		if (!open || !sessionId || !window.api?.getSessionCost) return;
		const refresh = () =>
			window.api
				.getSessionCost(sessionId)
				.then((cost) => {
					if (active) setSessionSpend({ sessionId, ...cost });
				})
				.catch(() => {
					if (active) setSessionSpend(null);
				});
		refresh();
		const timer = runtime?.streaming ? setInterval(refresh, 2000) : null;
		return () => {
			active = false;
			if (timer) clearInterval(timer);
		};
	}, [open, sessionId, runtime?.streaming, latestResponse?.stats?.cost?.total]);
	const chatSpend = sessionSpend?.sessionId === sessionId ? sessionSpend : null;
	const tabs = useRef([]);
	const modalActions = useModalActions();
	const [tab, setTab] = useState(isWorkspace ? "activity" : "persona");
	// Agent-run timer: starts when a run begins, ticks each second, and
	// clears as soon as the run ends (idle shows no timer).
	const runActiveNow = Boolean(runtime && (runtime.streaming || runtime.loading || runtime.agentLoading));
	const [runStartedAt, setRunStartedAt] = useState(null);
	const [runNow, setRunNow] = useState(null);
	// Track run boundaries even while hidden; only the visible clock ticks.
	useEffect(() => {
		setRunStartedAt(runActiveNow ? Date.now() : null);
	}, [runActiveNow]);
	useActiveEffect(() => {
		if (!runActiveNow) return;
		setRunNow(Date.now());
		const timer = setInterval(() => setRunNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [runActiveNow]);

	const runDuration =
		runActiveNow && runStartedAt != null && runNow != null
			? formatSessionDuration(runNow - runStartedAt)
			: null;
	useEffect(() => {
		const inspect = (event) => {
			if (isWorkspace && event.detail?.sessionId === sessionId) setTab("context");
		};
		window.addEventListener("continuum:inspect-checkpoint", inspect);
		return () => window.removeEventListener("continuum:inspect-checkpoint", inspect);
	}, [isWorkspace, sessionId]);
	const [prompt, setPrompt] = useState("");
	const [savedPrompt, setSavedPrompt] = useState("");
	const draftState = useRef(null);
	draftState.current = { sessionId, prompt, savedPrompt };
	const [notice, setNotice] = useState("");
	const [saving, setSaving] = useState(false);
	const [effectiveState, setEffectiveState] = useState(null);
	const [settingsRevision, setSettingsRevision] = useState(0);
	const [selecting, setSelecting] = useState(false);
	const selectingPersona = useRef(false);
	const [confirmReapply, setConfirmReapply] = useState(false);
	const [confirmReset, setConfirmReset] = useState(false);
	const [memoryBusyKey, setMemoryBusyKey] = useState(null);
	const [memoryError, setMemoryError] = useState("");
	const [memoryStatus, setMemoryStatus] = useState("");
	const [recoveryOpen, setRecoveryOpen] = useState(false);
	const isDirty = isPromptDirty(prompt, savedPrompt);
	const presetExists = !sessionAgent?.id || agents.some((agent) => agent.id === sessionAgent.id);
	const prevMode = useRef(isWorkspace);
	useActiveEffect(() => {
		if (prevMode.current !== isWorkspace) {
			prevMode.current = isWorkspace;
			tabs.current = [];
			setTab(isWorkspace ? "activity" : "persona");
		} else if (!sections.some((section) => section.id === tab)) {
			setTab(sections[0].id);
		}
	}, [isWorkspace, tab, sections]);

	useActiveEffect(() => {
		let active = true;
		setNotice("");
		setConfirmReapply(false);
		setConfirmReset(false);
		if (window.api?.getEffectiveSettings) {
			window.api
				.getEffectiveSettings(sessionId, modelId)
				.then((result) => {
					if (active && !selectingPersona.current) {
						const pendingPrompt = !sessionId && typeof sessionAgent?.system_prompt === "string";
						const nextPrompt = pendingPrompt
							? sessionAgent.system_prompt
							: (result.effective.systemPrompt ?? "");
						setEffectiveState(pendingPrompt ? { ...result, source: "chat" } : result);
						const draft = draftState.current;
						if (draft?.sessionId !== sessionId || !isPromptDirty(draft.prompt, draft.savedPrompt)) setPrompt(nextPrompt);
						setSavedPrompt(nextPrompt);
					}
				})
				.catch((error) => {
					if (active) setNotice(error.message);
				});
		} else {
			const fallback = sessionAgent?.system_prompt || "";
			setPrompt(fallback);
			setSavedPrompt(fallback);
		}
		return () => {
			active = false;
		};
	}, [sessionId, modelId, sessionAgent, tuningVersion, settingsRevision, open]);
	useActiveEffect(() => {
		const refresh = () => setSettingsRevision((value) => value + 1);
		window.addEventListener("generation-settings-changed", refresh);
		return () => window.removeEventListener("generation-settings-changed", refresh);
	}, []);
	const saveMemorySetting = async (patch) => {
		const key = Object.keys(patch)[0];
		setMemoryBusyKey(key);
		setMemoryError("");
		setMemoryStatus("Saving…");
		try {
			await window.api.saveSessionMemorySettings(sessionId, modelId, patch);
			setMemoryStatus("Saved");
			window.dispatchEvent(new Event("generation-settings-changed"));
		} catch (error) {
			setMemoryError(error.message);
			setMemoryStatus("");
		} finally {
			setMemoryBusyKey(null);
		}
	};
	const resetOverrides = async () => {
		if (isDirty && !confirmReset) {
			setConfirmReset(true);
			setNotice(
				"You have unsaved prompt edits. Click reset again to discard them and reset this chat.",
			);
			return;
		}
		setSelecting(true);
		try {
			const result = await onSelectAgent({ agentId: null, sessionId: sessionId || null });
			if (result === false) return;
			if (sessionId) {
				await window.api.saveSessionMemorySettings(sessionId, modelId, {
					memoryEnabled: null,
					compactionEnabled: null,
				});
				if (window.api?.saveSamplingParams) {
					await window.api.saveSamplingParams(sessionId, modelId, null);
				}
			}
			window.dispatchEvent(new Event("generation-settings-changed"));
			setConfirmReset(false);
			setConfirmReapply(false);
			setSettingsRevision((value) => value + 1);
		} catch (error) {
			setNotice(error.message);
		} finally {
			setSelecting(false);
		}
	};

	const handleAgentChange = async (eventOrId) => {
		const value = typeof eventOrId === "string" ? eventOrId : eventOrId?.target?.value;
		const agentId = !value || value === "default" ? null : value;
		const preset = agents.find((agent) => agent.id === agentId);
		const previousPrompt = prompt;
		setNotice("");
		setConfirmReapply(false);
		setConfirmReset(false);
		setSelecting(true);
		selectingPersona.current = true;
		try {
			const result = await onSelectAgent({ agentId, sessionId: sessionId || null });
			if (result === false) {
				setPrompt(previousPrompt);
			} else {
				// Default inherits the effective model/global prompt; it is not an empty preset.
				const settings = !agentId && window.api?.getEffectiveSettings
					? await window.api.getEffectiveSettings(sessionId, result?.modelId || modelId)
					: null;
				const nextPrompt = agentId
					? (result?.agent?.system_prompt ?? preset?.system_prompt ?? "")
					: (settings?.effective.systemPrompt ?? "");
				if (settings) setEffectiveState(settings);
				setPrompt(nextPrompt);
				setSavedPrompt(nextPrompt);
				setSettingsRevision((value) => value + 1);
			}
		} catch (error) {
			setPrompt(previousPrompt);
			setNotice(error.message);
		} finally {
			selectingPersona.current = false;
			setSelecting(false);
		}
	};

	const handleReapply = async () => {
		if (!sessionAgent?.id) return;
		if (isDirty && !confirmReapply) {
			setConfirmReapply(true);
			setNotice("You have unsaved edits. Click Reapply again to discard them and restore the preset.");
			return;
		}
		setConfirmReapply(false);
		await handleAgentChange(sessionAgent.id);
	};

	const secondaryButton =
		"material-control sk-button material-fill sk-fill flex shrink-0 cursor-pointer items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium";

	const handleSavePrompt = async (e) => {
		e.preventDefault();
		setSaving(true);
		try {
			const saved = await onSavePrompt?.(prompt);
			if (saved === false) {
				setNotice("Could not save instructions — your edits are preserved above.");
			} else {
				setNotice("Saved");
				setSavedPrompt(prompt);
				setConfirmReapply(false);
				setConfirmReset(false);
				setSettingsRevision((value) => value + 1);
			}
		} catch (error) {
			setNotice(error.message);
		} finally {
			setSaving(false);
		}
	};

	const handleTabKey = (event, index) => {
		const next = getNextTabIndex(event.key, index, sections.length);
		if (next === null) return;
		event.preventDefault();
		setTab(sections[next].id);
		tabs.current[next]?.focus();
	};

	const memoryLoading = !effectiveState;
	const memoryDisabled = () => disabled || memoryBusyKey !== null || !sessionId || memoryLoading;
	const renderResetBlock = (compact = false) => (
		<div className={compact ? "sidebar-section ui-card material-panel sk-panel p-3" : "mx-4 mt-3 sidebar-section ui-card material-panel sk-panel p-3"}>
			<button
				type="button"
				disabled={disabled || selecting || saving}
				onClick={resetOverrides}
				aria-describedby="chat-reset-hint"
				className="material-control sk-button material-fill sk-fill w-full cursor-pointer px-2.5 py-1.5 text-xs font-medium"
			>
				{confirmReset ? "Click again to confirm reset" : "Reset chat overrides"}
			</button>
			<p
				id="chat-reset-hint"
				className="mt-2! text-[11px] leading-relaxed text-[var(--text-muted)]"
			>
				Clears this chat&apos;s assistant, custom instructions, sampling overrides, and memory
				settings. Model and global defaults are unchanged.
			</p>
		</div>
	);

	const renderAgentSelect = () => (
		<div className="sidebar-section ui-card material-panel sk-panel p-3">
			<div className="mb-3 flex items-center gap-2">
				<LuUsers
					size={16}
					className="text-[var(--accent)]"
					aria-hidden="true"
				/>
				<h3 className="text-xs font-semibold">Persona</h3>
			</div>

			<SelectField
				label="Persona for this conversation"
				value={sessionAgent?.id || ""}
				disabled={disabled || selecting}
				onChange={handleAgentChange}
			>
				<option value="">Default · Use model/global settings</option>
				{sessionAgent?.id && !presetExists && (
					<option value={sessionAgent.id}>{sessionAgent.name} (saved profile)</option>
				)}
				{agents.map((agent) => (
					<option
						key={agent.id}
						value={agent.id}
					>
						{agent.name}
					</option>
				))}
			</SelectField>

			<div className="mt-3 flex flex-wrap gap-2">
                {modalActions?.openSettings && <button type="button" className={secondaryButton} onClick={() => modalActions.openSettings("personalization")}>Manage personas</button>}
				{sessionAgent?.id && presetExists && (
					<button
						type="button"
						className={secondaryButton}
						disabled={disabled || selecting || saving}
						onClick={handleReapply}
					>
						<LuRotateCcw
							size={14}
							aria-hidden="true"
						/>{" "}
						{confirmReapply ? "Click again to discard edits" : "Reapply persona"}
					</button>
				)}
				{sessionAgent?.id && !presetExists && (
					<p
						role="note"
						className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]"
					>
						<LuInfo
							size={13}
							className="mt-0.5 shrink-0"
							aria-hidden="true"
						/>
						This assistant was removed from the library. Your saved instructions are preserved —
						choose another assistant to replace it.
					</p>
				)}
			</div>
		</div>
	);

	const renderPromptForm = () => (
		<form
			className="sidebar-section ui-card material-panel sk-panel p-3"
			onSubmit={handleSavePrompt}
		>
			<div className="mb-3 flex items-center gap-2">
				<LuSparkles
					size={16}
					className="text-[var(--accent)]"
					aria-hidden="true"
				/>
				<h3 className="text-xs font-semibold">{isWorkspace ? "Chat instructions" : "System prompt"}</h3>
			</div>

			<TextAreaField
				label={isWorkspace ? "Additional instructions for this chat" : "Instructions for this chat"}
				hint={
					<span className="flex items-start gap-1.5 mt-2">
						<LuInfo
							size={13}
							className="mt-0.5 shrink-0"
							aria-hidden="true"
						/>
						Applies to this chat; the library preset stays unchanged.
					</span>
				}
				rows={8}
				maxLength={32000}
				disabled={disabled || saving || selecting}
				value={prompt}
				onChange={(event) => {
					setPrompt(event.target.value);
					setNotice("");
					setConfirmReapply(false);
					setConfirmReset(false);
				}}
				placeholder="Add instructions for this chat…"
				inputClassName="resize-y leading-relaxed"
			/>

			<div className="mt-3 flex items-center justify-between gap-2">
				<span
					role="status"
					className="flex items-center gap-1 text-[11px] text-[var(--accent)]"
				>
					{isDirty && !notice && <span className="text-[var(--text-muted)]">Unsaved changes</span>}
					{notice && (
						<>
							<LuCheck
								size={13}
								aria-hidden="true"
							/>
							{notice}
						</>
					)}
				</span>
				<button
					type="submit"
					className="material-primary sk-button sk-primary inline-flex cursor-pointer items-center gap-2 px-3 py-2 text-xs font-semibold"
					disabled={disabled || saving || selecting}
				>
					<LuSave
						size={14}
						aria-hidden="true"
					/>{" "}
					{saving ? "Saving…" : "Save prompt"}
				</button>
			</div>
		</form>
	);

	const renderSampling = () => (
		<>
			<div className="sidebar-section ui-card material-panel sk-panel p-3">
				<div className="mb-3 flex items-center gap-2">
					<LuSlidersHorizontal
						size={16}
						className="text-[var(--accent)]"
						aria-hidden="true"
					/>
					<h3 className="text-xs font-semibold">Sampling scope</h3>
				</div>

				<p className="text-xs text-[var(--text-muted)]">
					Changes override defaults for this chat only. Configure global and model defaults in
					Models &amp; Generation.
				</p>
			</div>

			<div className="sidebar-section ui-card material-panel sk-panel p-3">
				<ChatTuning
					key={`${sessionId}:${modelId}:${tuningVersion}`}
					disabled={!sessionId || disabled || selecting}
					onChanged={() => setSettingsRevision((value) => value + 1)}
					sessionId={sessionId}
					modelId={modelId}
				/>
			</div>
		</>
	);

	const renderMemory = () => (
		<>
			<div className="sidebar-section ui-card material-panel sk-panel p-3">
				<div className="mb-2 flex items-center gap-2">
					<LuBrain
						size={16}
						className="text-[var(--accent)]"
						aria-hidden="true"
					/>
					<h3 className="text-xs font-semibold">Memory &amp; Context</h3>
				</div>
				<p className="text-xs leading-relaxed text-[var(--text-muted)]">
					Changes apply to this chat. Turning memory off disables saved facts and past-chat search.
					Existing messages in this chat remain visible to the AI.
				</p>
				{!sessionId && (
					<p
						role="status"
						className="mt-2 text-[11px] text-[var(--text-secondary)]"
					>
						Start this chat (send a first message or pick a model) to customize memory per chat.
					</p>
				)}
			</div>

			{memoryLoading ? (
				<p
					role="status"
					className="sidebar-section ui-card material-panel sk-panel p-3 text-xs text-[var(--text-secondary)]"
				>
					Loading memory settings…
				</p>
			) : (
				MEMORY_OPTIONS.map(({ key, label, hint }) => {
					const isOverride = effectiveState?.overrides[key] !== undefined;
					const busy = memoryBusyKey === key;
					return (
						<div
							key={key}
							className="sidebar-section ui-card material-panel sk-panel p-3"
						>
							<CheckboxField
								label={label}
								hint={hint}
								checked={effectiveState?.effective[key] ?? true}
								disabled={memoryDisabled()}
								onChange={(event) => saveMemorySetting({ [key]: event.target.checked })}
							/>
							<div className="mt-2 flex items-center justify-between gap-2">
								<span className="text-[11px] text-[var(--text-muted)]">
									{busy ? "Saving…" : isOverride ? "Chat override" : "Using model default"}
								</span>
								<button
									type="button"
									aria-label={`Use model default for ${label}`}
									disabled={disabled || memoryBusyKey !== null || !isOverride}
									onClick={() => saveMemorySetting({ [key]: null })}
									className="material-control sk-button material-fill sk-fill shrink-0 cursor-pointer px-2.5 py-1.5 text-[11px] font-medium"
								>
									Use model default
								</button>
							</div>
						</div>
					);
				})
			)}

			<p className="text-[11px]! leading-relaxed text-[var(--text-muted)] mb-2!">
				Turning compression off stops future summarization; existing summaries remain in use.
			</p>
			{(memoryStatus || memoryError) && (
				<div className="flex items-center gap-2">
					{memoryStatus && !memoryError && (
						<p
							role="status"
							className="text-[11px] font-medium text-[var(--text-secondary)]"
						>
							{memoryStatus}
						</p>
					)}
					{memoryError && (
						<p
							role="alert"
							className="text-[11px] font-medium text-[var(--error)]"
						>
							{memoryError}
						</p>
					)}
				</div>
			)}
		</>
	);

	const activity = isWorkspace ? summarizeActivity(runtime ?? {}) : null;
	const subagentRuns = isWorkspace ? extractSubagentRuns(runtime?.messages ?? []) : [];
	const panelClass = isWorkspace
		? "min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-4"
		: "min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5";

	const renderActivity = () => (
		<>
			{isWorkspace && <WorkspacePlanCard running={runActiveNow} sessionId={sessionId} />}
			{isWorkspace && <BackgroundCommandCard sessionId={sessionId} />}
			<div className="sidebar-section ui-card material-panel sk-panel p-3">
				<div className="flex items-center gap-2">
					<span
						aria-hidden="true"
						className={`size-2 shrink-0 ui-radius-round ${STATUS_DOT[activity.status] ?? STATUS_DOT.idle}`}
					/>
					<h3 className="text-xs font-semibold">{activity.statusLabel}</h3>
					{runDuration && (
						<Tooltip content="Time since the current agent run started">
							<span
								className="ml-auto text-[11px] font-normal text-[var(--text-muted)]"
							>
								{runDuration}
							</span>
						</Tooltip>
					)}
				</div>
				<p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
					{activity.toolStats.total === 0
						? "No tool calls in this chat yet."
						: `${activity.toolStats.total} tool call${activity.toolStats.total === 1 ? "" : "s"} · ${activity.toolStats.running} running · ${activity.toolStats.complete} done · ${activity.toolStats.error} failed`}
				</p>
				{(activity.approvalCount > 0 || activity.questionCount > 0) && (
					<p
						role="status"
						className="mt-2 text-[11px] font-medium text-[var(--warning)]"
					>
						{activity.approvalCount > 0 &&
							`${activity.approvalCount} approval${activity.approvalCount === 1 ? "" : "s"} pending`}
						{activity.approvalCount > 0 && activity.questionCount > 0 && " · "}
						{activity.questionCount > 0 &&
							`${activity.questionCount} question${activity.questionCount === 1 ? "" : "s"} for you`}
					</p>
				)}
				{(activity.hasLimitPause || activity.hasLoopPause) && (
					<p
						role="status"
						className="mt-2 text-[11px] font-medium text-[var(--warning)]"
					>
						Run paused — respond in the chat to continue or stop it.
					</p>
				)}
				{activity.indexing && (
					<p
						role="status"
						className="mt-2 text-[11px] text-[var(--text-secondary)]"
					>
						Indexing files…
					</p>
				)}
				{!runtime && (
					<p className="mt-2 text-[11px] text-[var(--text-muted)]">
						Live run state is unavailable for this chat.
					</p>
				)}
			</div>

			<RecoveryCard
				sessionId={sessionId}
				disabled={disabled}
				running={Boolean(runtime && (runtime.streaming || runtime.loading || runtime.agentLoading))}
				onOpenHistory={() => setRecoveryOpen(true)}
			/>
			{recoveryOpen && (
				<RecoveryHistoryModal
					sessionId={sessionId}
					projectName={projectName}
					running={Boolean(
						runtime && (runtime.streaming || runtime.loading || runtime.agentLoading),
					)}
					onClose={() => setRecoveryOpen(false)}
				/>
			)}

			<div className="sidebar-section ui-card material-panel sk-panel p-3">
				<h3 className="mb-2 text-xs font-semibold">Recent tool activity</h3>
				{activity.recentTools.length === 0 ? (
					<p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
						Tool calls will appear here as the agent works. Your approvals and questions are
						answered in the chat.
					</p>
				) : (
					<ul className="material-flat sk-list space-y-1.5 p-2">
						{activity.recentTools.map((call) => (
							<li
								key={call.id}
								className="flex min-w-0 items-center justify-between gap-2 text-[11px]"
							>
								<Tooltip content={call.toolName}>
									<span
										className="min-w-0 truncate"
									>
										{call.displayName}
									</span>
								</Tooltip>
								<span
									className={`shrink-0 ${TOOL_STATUS_STYLE[call.status] ?? TOOL_STATUS_STYLE.unknown}`}
								>
									{call.status}
								</span>
							</li>
						))}
					</ul>
				)}
			</div>
		</>
	);

	const renderAgentsPanel = () => (
		<>
			<div className="sidebar-section ui-card material-panel sk-panel p-3">
				<div className="mb-2 flex items-center gap-2">
					<LuBot
						size={16}
						className="text-[var(--accent)]"
						aria-hidden="true"
					/>
					<h3 className="text-xs font-semibold">Main model</h3>
				</div>
				<p className="min-w-0 truncate text-xs font-medium">
					{modelName || modelId || "No model selected"}
				</p>
				<p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
					The LLM handling this conversation. Change it from the model selector in the chat header.
				</p>
			</div>

			{renderAgentSelect()}
			{renderPromptForm()}

			<div className="sidebar-section ui-card material-panel sk-panel p-3">
				<h3 className="mb-1 text-xs font-semibold">Available subagents</h3>
				<p className="mb-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
					Fixed capabilities the main model can call. There is no per-session enablement setting;
					availability follows the chat provider and every child runs read-only.
				</p>
				<ul className="space-y-2">
					{AGENT_CAPABILITIES.map(({ toolName, label, description, localOnly }) => {
						const available = !localOnly || !cloudChat;
						return (
							<li
								key={toolName}
								className="flex min-w-0 items-start justify-between gap-2 text-[11px]"
							>
								<span className="min-w-0">
									<span className="block truncate font-medium mt-2!">{label}</span>
									<span className="block leading-relaxed text-[var(--text-muted)]">
										{description}
										{localOnly && " Local chats only."}
									</span>
								</span>
								<span
									role="status"
									className={`shrink-0 ui-radius-pill border border-[var(--border)] px-2 py-0.5 mt-2! ${available ? "text-[var(--accent)]" : "text-[var(--text-muted)]"}`}
								>
									{available ? "Available" : "Unavailable"}
								</span>
							</li>
						);
					})}
				</ul>
			</div>

			<div className="sidebar-section ui-card material-panel sk-panel p-3">
				<h3 className="mb-1 text-xs font-semibold">Sub-agent model</h3>
				<p className="mb-3! text-[11px] leading-relaxed text-[var(--text-muted)]">
					Global setting — applies to every chat&apos;s future subagents, not just this session.
					Same control as Settings → General.
				</p>
				<SubagentModelSelect disabled={disabled} />
			</div>

			<div className="sidebar-section ui-card material-panel sk-panel p-3">
				<h3 className="mb-2 text-xs font-semibold">
					Running subagents{subagentRuns.length > 0 && ` · ${subagentRuns.length}`}
				</h3>
				{subagentRuns.length === 0 ? (
					<p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
						No subagents spawned in this chat yet.
					</p>
				) : (
					<ul className="material-flat sk-list space-y-1.5 p-2">
						{subagentRuns.slice(0, 10).map((run) => (
							<li
								key={run.id}
								className="flex min-w-0 items-center justify-between gap-2 text-[11px]"
							>
								<span className="min-w-0 truncate">
									{SUB_AGENT_LABELS[run.toolName] ?? run.toolName}
								</span>
								<span
									className={`shrink-0 ${TOOL_STATUS_STYLE[run.status] ?? TOOL_STATUS_STYLE.unknown}`}
								>
									{run.status}
								</span>
							</li>
						))}
					</ul>
				)}
				<p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
					Live subagent progress is reported through tool activity; the app has no separate subagent
					status feed.
				</p>
			</div>
		</>
	);

	// Permission mode, mid-run questions, and thinking budget live in the
	// composer for both modes: a second sidebar copy would show two
	// independent controls for the same setting.
	const renderWorkspaceControls = () => (
		<>
			<ViewActivity active={open && tab === "controls"}>{renderSampling()}</ViewActivity>
			<ViewActivity active={open && tab === "memory"}>{renderMemory()}</ViewActivity>
			{renderResetBlock(true)}
            {open && tab === "controls" && <RememberedToolApprovals key={sessionId} sessionId={sessionId} projectId={projectId} />}
		</>
	);

	return (
		<aside
			id="right-sidebar"
			data-chat-mode={isWorkspace ? "workspace" : "casual"}
			aria-label={isWorkspace ? "Workspace controls" : "Chat controls"}
			aria-hidden={!open}
			inert={open ? undefined : ""}
			className={`relative z-30 h-full shrink-0 max-[900px]:absolute max-[900px]:top-0 max-[900px]:right-0 max-[900px]:z-40 ${open ? "w-80" : "w-0"}`}
		>
			{/*
			 * The aside above is the layout spacer: it owns the transcript's
			 * available width and changes size once per toggle (a single layout),
			 * never animating width itself. Only this inner panel animates, using
			 * translate/opacity, so the transcript is not re-laid-out on every
			 * frame of the transition.
			 */}
			<div
				className={`sidebar-frame absolute inset-y-0 right-0 flex h-full w-80 flex-col overflow-hidden transition-[translate,opacity] duration-300 ease-in-out motion-reduce:transition-none max-[900px]:shadow-xl ${open ? "translate-x-0 opacity-100" : "translate-x-full opacity-0"}`}
			>
				<header className="sidebar-heading material-header sk-window-header sk-texture-grain flex shrink-0 items-center justify-between gap-3 px-4 py-4">
					<div className="flex min-w-0 items-center gap-3">
						<span className="ui-page-heading-icon">
							{isWorkspace ? (
								<LuActivity
									size={18}
									aria-hidden="true"
								/>
							) : (
								<LuSettings2
									size={18}
									aria-hidden="true"
								/>
							)}
						</span>
						<div className="min-w-0">
							<h2 className="truncate text-sm font-semibold">
								{isWorkspace ? "Workspace controls" : "Chat controls"}
							</h2>
							{isWorkspace && projectName && (
                                <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">{projectName}</p>
                            )}
						</div>
					</div>
				</header>

				{(cloudChat || chatSpend?.total > 0 || responseCost?.total > 0) && (
					<div className="sidebar-cost-summary mx-4 mt-3 space-y-1 text-xs" aria-label="Response cost">
						<div className="flex items-center justify-between gap-3" title={runtime?.streaming ? "Estimate while generating; final usage may change the charge." : "USD · Latest response, including tool follow-ups."}>
							<span className="text-[var(--text-secondary)]">{runtime?.streaming ? "Live estimate" : "Latest response"}</span>
							<span className="font-semibold tabular-nums text-[var(--accent)]">{runtime?.liveResponseCost?.partial && runtime?.streaming ? "≥ " : ""}{formatUsd(responseCost?.total)}</span>
						</div>
						<div className="flex items-center justify-between gap-3" title="Recorded USD spend, including agent runs. Kept after compaction.">
							<span className="text-[var(--text-muted)]">Chat total</span>
							<span className="tabular-nums">{chatSpend?.partial && chatSpend.total != null ? "≥ " : ""}{formatUsd(chatSpend?.total)}</span>
						</div>
						{chatSpend?.partial && <p className="text-[11px] text-[var(--text-muted)]">Known subtotal · some costs unavailable.</p>}
					</div>
				)}

				<div className="sidebar-tabs-anchor shrink-0 flow-root">
					<div
						role="tablist"
						aria-label={isWorkspace ? "Workspace sections" : "Chat control sections"}
						className="ui-tab-strip material-tabbar sk-toolbar sk-texture-brushed mt-3 flex shrink-0 gap-1 px-3 pt-2"
					>
						{sections.map(({ id, label, Icon }, index) => (
							<Tooltip key={id} content={label}>
								<button
									ref={(node) => {
										tabs.current[index] = node;
									}}
									type="button"
									role="tab"
									id={`controls-tab-${id}`}
									aria-controls={`controls-${id}`}
									aria-label={label}
									aria-selected={tab === id}
									tabIndex={tab === id ? 0 : -1}
									onClick={() => setTab(id)}
									onKeyDown={(event) => handleTabKey(event, index)}
									className="material-tab sk-tab flex min-w-0 flex-1 cursor-pointer items-center justify-center px-1 py-3"
								>
									<Icon
										size={17}
										aria-hidden="true"
										className="shrink-0"
									/>
								</button>
							</Tooltip>
						))}
					</div>

				</div>

				{!isWorkspace && (
					<>
						<section
							role="tabpanel"
							id="controls-persona"
							aria-labelledby="controls-tab-persona"
							hidden={tab !== "persona"}
							className={`sidebar-content ${panelClass}`}
						>
							<ViewActivity active={open && tab === "persona"}>{renderAgentSelect()}</ViewActivity>
							<ViewActivity active={open && tab === "persona"}>{renderPromptForm()}</ViewActivity>
						</section>

						<section
							role="tabpanel"
							id="controls-generation"
							aria-labelledby="controls-tab-generation"
							hidden={tab !== "generation"}
							className={`sidebar-content ${panelClass}`}
						>
							<ViewActivity active={open && tab === "generation"}>{renderSampling()}</ViewActivity>
						</section>
                        <section role="tabpanel" id="controls-permissions" aria-labelledby="controls-tab-permissions"
                          hidden={tab !== "permissions"} className={`sidebar-content ${panelClass}`}>
                          {open && tab === "permissions" && <RememberedToolApprovals key={sessionId || "new-chat"} sessionId={sessionId} />}
                        </section>
						<section
							role="tabpanel"
							id="controls-memory"
							aria-labelledby="controls-tab-memory"
							hidden={tab !== "memory"}
							className={`sidebar-content ${panelClass}`}
						>
							<ViewActivity active={open && tab === "memory"}>{renderMemory()}</ViewActivity>
						</section>
					</>
				)}

				{isWorkspace && (
					<>
						<section
							role="tabpanel"
							id="controls-activity"
							aria-labelledby="controls-tab-activity"
							hidden={tab !== "activity"}
							className={`sidebar-content ${panelClass}`}
						>
							<ViewActivity active={open && tab === "activity"}>{renderActivity()}</ViewActivity>
						</section>
						<section
							role="tabpanel"
							id="controls-agents"
							aria-labelledby="controls-tab-agents"
							hidden={tab !== "agents"}
							className={`sidebar-content ${panelClass}`}
						>
							<ViewActivity active={open && tab === "agents"}>{renderAgentsPanel()}</ViewActivity>
						</section>
						<section
							role="tabpanel"
							id="controls-controls"
							aria-labelledby="controls-tab-controls"
							hidden={tab !== "controls"}
							className={`sidebar-content ${panelClass}`}
						>
							<ViewActivity active={open && tab === "controls"}>{renderWorkspaceControls()}</ViewActivity>
						</section>
					</>
				)}
				{isWorkspace && (
						<section
							role="tabpanel"
							id="controls-context"
							aria-labelledby="controls-tab-context"
							hidden={tab !== "context"}
							className={`sidebar-content ${panelClass}`}
						>
							<ViewActivity active={open && tab === "context"}><ContextPanel
								measurement={contextMeasurement}
								liveTelemetry={contextLiveTelemetry}
								runTelemetry={contextRunTelemetry}
								sessionId={sessionId}
								modelId={modelId}
								active={open && tab === "context"}
							/></ViewActivity>
						</section>
				)}
			</div>
		</aside>
	);
}
