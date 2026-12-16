import "./toolCalls.css";
import { ToolContentActionContext } from "./ToolContentActions.jsx";
import { editPreviews, searchGroups, webToolView } from "../../lib/toolPresentation.mjs";
import { ScheduledTaskConfirmation, EditPreview, SearchPreview, WrittenFilePreview, ToolOutputText, WebToolPreview } from "./ToolResultViews.jsx";
import { readableToolResult } from "../../lib/readableToolResult.mjs";
import Tooltip from "../Tooltip.jsx";
import { validateToolImageSource } from "../../lib/imageValidation.mjs";
import SavedToolRule from '../SavedToolRule';
import ToolImagePreview from './ToolImagePreview.jsx';
import React, { useMemo, useState, useId, useEffect, useRef } from "react";
import { useRowUiState } from "../../hooks/useRowUiState.js";
import { FiActivity, FiCheck, FiChevronRight, FiClock, FiCopy, FiTool, FiX } from "react-icons/fi";
import { PiWarning } from "react-icons/pi";
import { TOOL_DISPLAY_LIMIT, subagentSummaryPreview, fileReadDisplay, fileReadResult } from "../../lib/toolDisplay.mjs";
import {
	classifyStep,
	commandOutcome,
	fileEditStats,
	failureDetail,
	isBlockedStep,
	isCancelledStep,
	isTestCommand,
	languageOfPath,
	parseTestSummary,
	resultLineCount,
	summarizeStep,
	toolKind,
	toolVerb,
} from "../../lib/executionEvents.mjs";
import FileBrowserWidget from "../FileBrowserWidget";
import { isDirectoryTool, parseDirectoryListing } from "../../lib/directoryListing.mjs";
import SubagentTranscriptModal from "./SubagentTranscriptModal.jsx";
import CrewModal from './CrewModal.jsx';
import SubagentLimitBadge from "./SubagentLimitBadge.jsx";
import { mediaSource, isVideoSource } from "../../lib/markdownMedia.mjs";
import { MediaGalleryProvider, useRegisterMedia } from "./MediaGallery.jsx";

function subagentTaskText(step) {
	const args = step?.args;
	if (!args || typeof args !== "object") return "";
	return args.task ?? args.task_description ?? args.query ?? "";
}

function StatusIcon({ tone }) {
	if (tone === "failed")
		return (
			<FiX
				aria-hidden="true"
				className="shrink-0 text-[var(--error)]"
			/>
		);
	if (tone === "blocked")
		return (
			<PiWarning
				aria-hidden="true"
				className="shrink-0 text-amber-500"
			/>
		);
	if (tone === "success")
		return (
			<FiCheck
				aria-hidden="true"
				className="shrink-0 text-emerald-500"
			/>
		);
	if (tone === "running")
		return (
			<FiClock
				aria-hidden="true"
				className="shrink-0 animate-pulse"
			/>
		);
	return (
		<FiTool
			aria-hidden="true"
			className="shrink-0 text-[var(--accent)]"
		/>
	);
}

function rawToolData(value) {
 if (typeof value === 'string') return value;
 try { return JSON.stringify(value, null, 2) ?? ''; } catch { return String(value); }
}

function formatBody(value) {
	if (value === undefined) return "No result";
	if (typeof value === "string") {
		return value.length > TOOL_DISPLAY_LIMIT
			? `${value.slice(0, TOOL_DISPLAY_LIMIT)}\n… [truncated in chat]`
			: value || "(empty)";
	}
	try {
		const text = JSON.stringify(value, null, 2) ?? String(value);
		return text.length > TOOL_DISPLAY_LIMIT
			? `${text.slice(0, TOOL_DISPLAY_LIMIT)}\n… [truncated in chat]`
			: text;
	} catch {
		return String(value);
	}
}

function mediaUrls(value, acc = []) {
	if (typeof value === "string") {
		for (const match of value.matchAll(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g))
			acc.push(match[0].slice(0, 8_000_000));
		return acc;
	}
	if (Array.isArray(value)) {
		for (const item of value) mediaUrls(item, acc);
		return acc;
	}
	if (value && typeof value === "object") {
		if (value.type === "image_url" && typeof value.image_url?.url === "string")
			acc.push(value.image_url.url);
		for (const item of Object.values(value)) mediaUrls(item, acc);
	}
	return acc;
}

function CrewSummary({ step }) {
  const result = step.result;
  if (!result || typeof result !== 'object') return <p className="text-xs text-[var(--text-muted)]">{isRunning(step) ? 'Coordinating Crew work…' : 'No Crew snapshot was recorded.'}</p>;
  if (result.success === false) return result.next_action ? <p className="text-xs whitespace-pre-wrap">{result.next_action}</p> : null;
  const tasks = Array.isArray(result.tasks) ? result.tasks : [];
  return <div className="space-y-2 text-xs text-[var(--text-secondary)]" aria-label="Recorded Crew progress">
    <p>{tasks.length ? `${tasks.filter(task=>task.status==='completed').length} completed · ${tasks.filter(task=>task.status==='running').length} working · ${tasks.filter(task=>task.status==='blocked').length} blocked` : result.queued_task_id ? 'Assignment queued for its member.' : result.message_id ? 'Message sent to Crew.' : 'Crew updated.'}</p>
    {!!result.members?.length && <p>Members: {result.members.map(member=>member.name).join(', ')}</p>}
    {!!tasks.length && <ul className="space-y-1">{tasks.slice(0,5).map((task,index)=><li key={task.id??index} className="flex gap-2"><span>{task.owner??'Unassigned'}</span><span className="text-[var(--text-muted)]">{task.status==='pending'?'Queued':task.status==='running'?'Working':task.status==='blocked'?'Blocked':task.status==='completed'?'Completed':task.status}</span></li>)}</ul>}
    {result.run && <p className="text-[var(--text-muted)]">Shared tool budget: {result.run.tool_calls} / {result.run.max_tool_calls??'unlimited'}</p>}
    <p className="text-[var(--text-muted)]">Open Crew activity for assignments, messages, and worker details.</p>
  </div>;
}

function SubagentSummary({ step }) {
	let args = step.args ?? {};
	if (typeof args === "string") {
		try {
			args = JSON.parse(args);
		} catch {
			args = {};
		}
	}
	const files = Array.isArray(args?.target_files)
		? args.target_files.filter((file) => typeof file === "string")
		: [];
	const result = typeof step.result === "string" ? step.result : errorText(step) || step.result?.error;
	// The failed/blocked/cancelled alert row above already shows this exact
	// error text with a copy button; repeating it here as the "result" would
	// duplicate the label, so skip it in that case only.
	const errorShownAbove =
		["failed", "blocked", "cancelled"].includes(classifyStep(step).key) &&
		typeof errorText(step) === "string" &&
		!!errorText(step) &&
		result === errorText(step);
	return (
		<div className="tool-subagent-summary max-h-[360px] overflow-y-auto space-y-2 text-xs">
			{typeof args?.task_description === "string" && (
				<p className="whitespace-pre-wrap break-words">{args.task_description}</p>
			)}
			{files.length > 0 && (
				<ul
					aria-label="Research files"
					className="list-disc pl-5"
				>
					{files.map((file, index) => (
						<li
							key={index}
							className="break-all"
						>
							{file}
						</li>
					))}
				</ul>
			)}
			{!errorShownAbove && (
				<p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">
					{isRunning(step)
						? "The main agent is waiting for the research summary."
						: subagentSummaryPreview(result) || "No summary was saved."}
				</p>
			)}
		</div>
	);
}

function errorText(step) {
	if (typeof step?.error === "string" && step.error) return step.error;
	const result = step?.result;
	if (result && typeof result === "object" && typeof result.error === "string") return result.error;
	return "";
}

function isRunning(step) {
	return ["preparing", "pending", "running"].includes(step.status);
}

function CopyButton({ text, getText, label = "Copy" }) {
	const [copied, setCopied] = useState(false);
 const timer = useRef(null);
 const mounted = useRef(false);
 useEffect(() => { mounted.current = true; return () => { mounted.current = false; clearTimeout(timer.current); }; }, []);
	return (
		<button
			type="button"
			aria-label={/^copy\b/i.test(label) ? label : `Copy ${label.toLowerCase()}`}
			onClick={async (event) => {
				event.stopPropagation();
				try {
					await navigator.clipboard.writeText(getText ? getText() : text);
 if (!mounted.current) return;
 clearTimeout(timer.current);
					setCopied(true);
					timer.current = setTimeout(() => setCopied(false), 1500);
				} catch {
					if (mounted.current) setCopied(false);
				}
			}}
			className="sk-button inline-flex shrink-0 cursor-pointer items-center gap-1 ui-radius-control px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
		>
			{copied ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />}
			<span>{copied ? "Copied" : label}</span>
		</button>
	);
}

function Detail({ summary, children }) {
	return (
		<details className="text-xs">
			<summary className="w-fit cursor-pointer text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]">
				{summary}
			</summary>
			<div className="mt-1">{children}</div>
		</details>
	);
}

// Image results render as previews, never as JSON dumps.
function resultImages(step) {
	return [...new Set(mediaUrls(step.result))].slice(0, 4);
}

function ToolMediaImage({ src }) {
	const source = mediaSource(src);
	const video = Boolean(source) && isVideoSource(source);
	const registration = useRegisterMedia(source ? { src: source, video, title: "Tool-generated media" } : null);
	if (!source) return null;
	const media = video ? (
		<video
			src={source}
			muted
			playsInline
			preload="metadata"
			aria-label="Tool-generated media"
			className="max-h-64 max-w-full ui-radius-control object-contain"
		/>
	) : (
		<img
			src={source}
			alt="Tool-generated media"
			loading="lazy"
			className="max-h-64 max-w-full ui-radius-control object-contain"
		/>
	);
	if (!registration) return media;
	return (
		<button
			type="button"
			className="markdown-media-button"
			aria-label={`Open ${video ? "video" : "image"}: Tool-generated media`}
			onClick={() => registration.gallery.open(registration.id)}
		>
			{media}
		</button>
	);
}

function isImageOnlyResult(step) {
	const result = step?.result;
	return (
		!!result &&
		typeof result === "object" &&
		!Array.isArray(result) &&
		(result.type === "image_url" || typeof result.image_url?.url === "string")
	);
}

// Text a collapsed row shows on the right. Grounded in recorded args/result.
function rowMeta(step, kind, classification, outcome, testSummary, editStats) {
	if (classification.key !== 'cancelled' && outcome && typeof outcome.exitCode === "number" && outcome.exitCode !== 0) {
		return { text: `exit ${outcome.exitCode}`, tone: "text-[var(--error)]" };
	}
	if (testSummary && (testSummary.passed != null || testSummary.failed != null)) {
		const parts = [];
		if (testSummary.passed != null) parts.push(`${testSummary.passed} passed`);
		if (testSummary.failed != null) parts.push(`${testSummary.failed} failed`);
		return {
			text: parts.join(" · "),
			tone: testSummary.failed ? "text-[var(--error)]" : "text-[var(--text-muted)]",
		};
	}
	if (kind === "edit" && editStats?.kind === "edit") {
		return { text: `+${editStats.added} −${editStats.removed}`, tone: "text-[var(--text-muted)]" };
	}
	if (kind === "write" && editStats?.kind === "write") {
		return { text: `${editStats.lines} lines`, tone: "text-[var(--text-muted)]" };
	}
	if (
		(kind === "read" || kind === "search") &&
		classification.key === "success" &&
		!isImageOnlyResult(step) && !step.toolImages?.length
	) {
        const fileRead = fileReadDisplay(step);
        if (fileRead) return {
            text: fileRead.label + (fileRead.shortened ? ' · shortened' : ''),
            tone: "text-[var(--text-muted)]",
        };
        const legacyRead = fileReadResult(step);
        const lines = resultLineCount(legacyRead?.content ??
            (step.result && typeof step.result === 'object' ? step.result.content : step.result));
		if (typeof lines === "number")
			return { text: `${lines.toLocaleString()} lines`, tone: "text-[var(--text-muted)]" };
	}
	if (outcome && typeof outcome.exitCode === "number") {
		return { text: `exit ${outcome.exitCode}`, tone: "text-[var(--text-muted)]" };
	}
	return null;
}

// Rich execution card shared by both renderers. Casual passes `compact` to
// keep routine operations to one line; Workspace passes `timeline` for a
// lightweight terminal-style row (no generic bordered card per event) and
// lets failures stand out. No duration, diff, or test data is fabricated:
// each section renders only when the recorded step actually contains it.
export default function ToolEventCard({ step, compact = false, defaultExpanded = null, timeline = false }) {
	return step?.type === "tool_call" ? <ToolEventRow step={step} compact={compact} defaultExpanded={defaultExpanded} timeline={timeline} /> : null;
}

function ToolEventRow({ step, compact, defaultExpanded, timeline }) {
  const [crewOpen, setCrewOpen] = useState(false);
  const crewId = step?.toolName === 'manage_crew' && step.result?.crew_id;
	// Expansion choices survive the row scrolling out of the mounted virtual
	// range and back (Phase 8). Keyed by the step's stable id.
	const webTool = /(web[_-]?search|search[_-]?web|get[_-]?single[_-]?web[_-]?page|fetch[_-]?(?:web[_-]?)?page)/i.test(step.toolName);
	const [requestedDetailTab, setDetailTab] = useState(null);
	const detailId = useId();
	const stepStateKey = step?.id != null ? `tool:${step.id}` : null;
	const [userExpanded, setUserExpanded] = useRowUiState(
		stepStateKey ? `${stepStateKey}:user-expanded` : null,
		null,
	);
  const [imageExpanded, setImageExpanded] = useRowUiState(
    stepStateKey ? `${stepStateKey}:image-expanded` : null, true,
  );
  const imagePreviewId = useId();
	const [transcriptOpen, setTranscriptOpen] = useRowUiState(
		stepStateKey ? `${stepStateKey}:transcript` : null,
		false,
	);
	if (!step || step.type !== "tool_call") return null;
	const classification = classifyStep(step);
	const { summary: defaultSummary, paths } = summarizeStep(step);
  const isCrew = step.toolName === 'manage_crew';
  const crewActions = {inspect:'Check progress',add_member:'Add member',add_task:'Create task',dispatch:'Dispatch worker',wait:'Wait for updates',message:'Send message',read_messages:'Read messages',complete:'Complete task',cancel:'Stop work',claim:'Claim task',release:'Release task',block:'Block task'};
  const summary = isCrew ? [crewActions[step.args?.operation] ?? 'Coordinate work', step.args?.name ?? step.args?.recipient].filter(Boolean).join(' · ') : defaultSummary;
	const kind = toolKind(step);
	const verb = isCrew ? 'Manage Crew' : toolVerb(step);
  const hasReadImage = useMemo(() => kind === "read" && classification.key === "success" &&
    Array.isArray(step.toolImages) && step.toolImages.some(src => validateToolImageSource(src)),
    [kind, classification.key, step.toolImages]);
	const running = classification.key === "running";
	const failed = classification.key === "failed";
	const blocked = classification.key === "blocked";
	const cancelled = classification.key === "cancelled";
	const writeTool = kind === "write";
	const tabs = writeTool
		? [["content", failed || blocked || cancelled ? "Requested content" : "Content"], ["details", "Details"]]
		: webTool ? [["result", "Findings"], ["arguments", "Arguments"]] : [["result", "Result"], ["arguments", "Arguments"], ["raw", "Raw JSON"]];
	const detailTab = tabs.some(([id]) => id === requestedDetailTab) ? requestedDetailTab
		: writeTool ? (failed || blocked || cancelled ? "details" : "content") : "result";

	// Completed and failed calls stay compact; active work and approval blocks open by default.
	const rowOnly = classification.key === "success" && (kind === "read" || isDirectoryTool(step.toolName));
	const expanded = !rowOnly && (userExpanded ?? defaultExpanded ?? (blocked || running));
  const [contentActionHost, setContentActionHost] = useState(null);
	const resultVisible = expanded && !writeTool && detailTab === "result";
 const previews = useMemo(() => resultVisible ? editPreviews(step) : [], [resultVisible, step.args, step.result]);
 const groups = useMemo(() => resultVisible && kind === "search" ? searchGroups(step) : null, [resultVisible, kind, step.result]);
 const webView = useMemo(() => resultVisible ? webToolView(step) : null, [resultVisible, step.toolName, step.result, step.status, step.error]);
 const outcome = useMemo(() => resultVisible ? commandOutcome(step) : null, [resultVisible, step]);
	const testSummary = useMemo(() => outcome && isTestCommand(step) ? parseTestSummary(`${outcome.stdout ?? ""}\n${outcome.stderr ?? ""}`) : null, [outcome, step]);
	const showTest =
		isTestCommand(step) && testSummary && (testSummary.passed != null || testSummary.failed != null);
	const diff = previews.length ? previews[0] : null;
	const editStats = useMemo(() => kind === "write" || resultVisible ? fileEditStats(step) : null, [kind, resultVisible, step.args]);
	const directory = step.status === "complete" && !step.error && isDirectoryTool(step.toolName);
	const listing = expanded && directory ? parseDirectoryListing(step.result, step.args) : null;
	const images = resultVisible ? resultImages(step) : [];
	const imageOnly = resultVisible && isImageOnlyResult(step);
 const compactMeta = useMemo(() => {
  if (kind === "search" && Array.isArray(step.result?.matches)) return { text: `${step.result.matches.length} matches` };
  return rowMeta(step, kind, classification, null, null, editStats);
 }, [step.result, step.args, kind, classification.key, editStats]);
	const isSubagent = ["delegate_task", "spawn_sub_agent", "extract_web_page_data"].includes(step.toolName);
	const meta = failed ? { text: (errorText(step) || "Failed").split("\n")[0].slice(0,80), tone:"text-[var(--error)]" } : previews.length ? { text: `+${previews.reduce((n,f)=>n+f.rows.filter(r=>r.type==='added').length,0)} −${previews.reduce((n,f)=>n+f.rows.filter(r=>r.type==='removed').length,0)}` } : groups ? { text: `${groups.reduce((n,g)=>n+g.matches.length,0)} matches` } : (outcome ? rowMeta(step, kind, classification, outcome, showTest ? testSummary : null, editStats) : compactMeta);
	// Older saved cards may retain a failure banner for a requested stop.
	const readableError = failed || blocked || cancelled ? readableToolResult(step.result) : null;
	const err = cancelled && classification.label === 'Stopped' ? '' : readableError || errorText(step);
	// The banner one-liner is a classified summary ("A tool call failed.");
	// the detail is the recorded error underneath. Copy carries both so a
	// pasted report stands alone.
	const detail = readableError ? "" : failed || blocked || cancelled ? failureDetail(step) : "";

	const Trigger = rowOnly && !hasReadImage ? "div" : "button";

	return (
		<div
			aria-label={isCrew ? "Crew execution" : isSubagent ? "Sub-agent execution" : "Tool execution"}
			data-tool={step.toolName}
			data-status={classification.key}
			data-expanded={expanded}
			className={`tool-call-card min-w-0 ${expanded ? 'is-expanded' : ''}`}
		>
            <SavedToolRule rule={step.savedRule} />
			<Trigger
				type={rowOnly && !hasReadImage ? undefined : "button"}
				aria-expanded={hasReadImage ? imageExpanded : rowOnly ? undefined : expanded}
        aria-controls={hasReadImage ? imagePreviewId : undefined}
				onClick={(event) => {
					if (hasReadImage) { setImageExpanded(!imageExpanded); return; }
					if (rowOnly) return;
					const selection = window.getSelection();
					if (event.detail > 0 && selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return;
					setUserExpanded(!expanded);
				}}
				className={`tool-call-trigger ${rowOnly && !hasReadImage ? "cursor-default" : "cursor-pointer"} focus-visible:outline-2 focus-visible:outline-[var(--accent)]`}
			>
				<StatusIcon tone={classification.tone} />
				<Tooltip content={step.toolName}><strong className="tool-call-title">{verb}</strong></Tooltip>
				<Tooltip content={summary}><span className="tool-call-summary">{summary}</span></Tooltip>
				<span className="tool-call-meta">{meta?.text}{meta && typeof step.durationMs === 'number' ? ' · ' : ''}{typeof step.durationMs === 'number' ? `${(step.durationMs/1000).toFixed(1)}s` : ''}</span>
				{step.serverName && !["native", "playwright-native"].includes(step.serverName) && <span className="tool-call-server">{step.serverName}</span>}
				{(!rowOnly || hasReadImage) && <FiChevronRight aria-hidden="true" className={`tool-call-chevron ${(hasReadImage ? imageExpanded : expanded) ? 'rotate-90' : ''}`} />}
			</Trigger>
			{crewOpen && crewId && <CrewModal crewId={crewId} onClose={() => setCrewOpen(false)} />}
			{hasReadImage ? (
        <div id={imagePreviewId} hidden={!imageExpanded}>
          {imageExpanded && <ToolImagePreview images={step.toolImages} compact />}
        </div>
      ) : resultVisible && <ToolImagePreview images={step.toolImages} />}
			{expanded && (
				<div
					className="tool-call-detail"
				>
          <div className="tool-detail-tabs" role="tablist" aria-label="Tool details">
            {tabs.map(([id,label])=><button key={id} type="button" role="tab" id={`${detailId}-${id}`} aria-controls={`${detailId}-panel`} tabIndex={detailTab===id?0:-1} aria-selected={detailTab===id} onKeyDown={event=>{const ids=tabs.map(([id])=>id);let next;if(event.key==="ArrowRight")next=ids[(ids.indexOf(id)+1)%ids.length];if(event.key==="ArrowLeft")next=ids[(ids.indexOf(id)+ids.length-1)%ids.length];if(event.key==="Home")next=ids[0];if(event.key==="End")next=ids[ids.length-1];if(next){event.preventDefault();setDetailTab(next);document.getElementById(`${detailId}-${next}`)?.focus();}}} onClick={()=>setDetailTab(id)} className="cursor-pointer">{label}</button>)}
            <div className="tool-detail-actions" role="group" aria-label="Tool actions">
              {crewId && <Tooltip content="Show Crew activity"><button type="button" aria-label="Show Crew activity" onClick={()=>setCrewOpen(true)} className="ui-secondary-button material-control sk-button flex h-6 shrink-0 cursor-pointer items-center justify-center gap-1 px-2 ui-radius-control"><FiActivity aria-hidden="true"/>Open</button></Tooltip>}
              {isSubagent && typeof step.childSessionId === "string" && step.childSessionId && (
                <Tooltip content="Show sub-agent activity">
                  <button type="button" aria-label="Show sub-agent activity" onClick={() => setTranscriptOpen(true)}
                    className="ui-secondary-button material-control sk-button flex h-6 shrink-0 cursor-pointer items-center justify-center gap-1 px-2 ui-radius-control focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                    <FiActivity aria-hidden="true" /><span>Open</span>
                  </button>
                </Tooltip>
              )}
              <div className="tool-detail-extra-actions" ref={setContentActionHost} />
              <CopyButton getText={() => writeTool ? detailTab === 'content' ? step.args?.content ?? '' : rawToolData(step.result ?? step.error ?? '') : detailTab === 'arguments' ? rawToolData(step.args) : detailTab === 'raw' ? rawToolData(step.result ?? step.error ?? '') : resultCopyText(step, outcome)} label="Copy" />
            </div>
          </div>
          <ToolContentActionContext.Provider value={contentActionHost}><div className="tool-tab-content sk-surface-output" role="tabpanel" id={`${detailId}-panel`} aria-labelledby={`${detailId}-${detailTab}`}>
          {writeTool ? detailTab === 'content' ? (
            typeof step.args?.content === 'string' ? <WrittenFilePreview step={step} /> : <p className="tool-preview-note p-3">File content was not recorded.</p>
          ) : <div className="tool-detail-result space-y-2.5">
            {(failed || blocked || cancelled) && <p role="alert" className="text-xs text-[var(--error)]">{err || 'File was not saved.'}</p>}
            <h4 className="text-xs font-medium text-[var(--text-secondary)]">Write details</h4>
            <ToolOutputText className="tool-detail-raw tool-result-content">{rawToolData(step.result ?? step.error ?? '')}</ToolOutputText>
          </div> : detailTab !== 'result' && <ToolOutputText className="tool-detail-raw tool-result-content">{rawToolData(detailTab==='arguments'?step.args:step.result ?? step.error ?? '')}</ToolOutputText>}
          {resultVisible && <div className="tool-detail-result space-y-2.5">
            <ScheduledTaskConfirmation result={step.result} />

			{isSubagent && typeof step.childSessionId === "string" && step.childSessionId && (
				<SubagentLimitBadge childSessionId={step.childSessionId} />
			)}
					{typeof step.result?.recoveryWarning === "string" && <p role="status" className="text-xs text-[var(--warning)]">{step.result.recoveryWarning}</p>}
					{(failed || blocked || cancelled) && err && (
						<div
							role={failed || blocked ? "alert" : "status"}
							className={`min-w-0 gap-2 break-words text-xs ${failed || blocked ? "text-[var(--error)]" : "text-[var(--text-muted)]"}`}
						>
							<div className="flex min-w-0 items-start justify-between gap-2">
								<p className="min-w-0 flex-1 whitespace-pre-wrap">{err}</p>

							</div>
							{detail && (
								<ToolOutputText
									aria-label="Error details"
									className="tool-result-content mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words ui-radius-control p-2.5 font-mono text-[11px] text-[var(--error)]"
								>
									{detail}
								</ToolOutputText>
							)}
						</div>
					)}
					{blocked && (
						<p className="text-[11px] text-[var(--text-muted)]">
							Approval is requested in the approval dialog at the top of the chat. Allowing or
							denying it resumes this run.
						</p>
					)}
					{kind === "command" && outcome && (
						<CommandOutcome
							outcome={outcome}
							testSummary={showTest ? testSummary : null}
						/>
					)}
					{showTest && (
						<p className="text-[11px] text-[var(--text-muted)]">
							Counts parsed from recorded output — not a separate test report.
						</p>
					)}
					{webView && <WebToolPreview view={webView} />}
					{groups && <SearchPreview step={step} groups={groups} />}
					{!webView && !groups && (kind === "read" || kind === "search" || kind === "git") &&
						!imageOnly &&
						classification.key === "success" && <ReadOutput step={step} />}
					{imageOnly && images.length > 0 && (
						<MediaGalleryProvider>
							<div
								className="flex flex-wrap gap-2"
								aria-label="Generated media"
							>
								{images.map((src, index) => (
									<ToolMediaImage key={index} src={src} />
								))}
							</div>
						</MediaGalleryProvider>
					)}
					{previews.length > 0 && <EditPreview step={step} files={previews} />}
					{kind === "write" && (
						<WriteSummary
							step={step}
							editStats={editStats}
						/>
					)}
					{isSubagent && <SubagentSummary step={step} />}
          {isCrew && <CrewSummary step={step} />}

					{kind === "media" && !imageOnly && step.result != null && (
						<section aria-label="Tool result">
							<h4 className="tool-result-heading mb-1 font-medium text-[var(--text-secondary)]">Result</h4>
							<ToolOutputText className="tool-result-content max-h-80 overflow-auto whitespace-pre-wrap break-words ui-radius-control p-3 font-mono text-[var(--code-text)]">
								{formatBody(step.result?.file_path ?? step.result)}
							</ToolOutputText>
						</section>
					)}
					{images.length > 0 && !imageOnly && kind !== "media" && (
						<MediaGalleryProvider>
							<div
								className="flex flex-wrap gap-2"
								aria-label="Generated media"
							>
								{images.map((src, index) => (
									<ToolMediaImage key={index} src={src} />
								))}
							</div>
						</MediaGalleryProvider>
					)}
					{listing ? (
						<FileBrowserWidget
							items={listing.items}
							notice={listing.notice}
						/>
					) : (
						kind !== "command" &&
						kind !== "read" &&
						kind !== "search" &&
						kind !== "git" &&
						kind !== "media" &&
						!isSubagent && !isCrew &&
						step.toolName !== "ask_user" &&
						step.toolName !== "propose_skill" &&
						!diff &&
						!webView && !directory && <GenericResult step={step} />
					)}
          </div>}
          </div></ToolContentActionContext.Provider>
				</div>
			)}

			{transcriptOpen && typeof step.childSessionId === "string" && step.childSessionId && (
				<SubagentTranscriptModal
					childSessionId={step.childSessionId}
					task={subagentTaskText(step)}
					onClose={() => setTranscriptOpen(false)}
				/>
			)}
		</div>
	);
}

function resultCopyText(step, outcome) {
  if (outcome && (outcome.stdout || outcome.stderr)) return [outcome.stdout, outcome.stderr].filter(Boolean).join("\n");
  const failure = errorText(step);
  if (failure) { const detail = failureDetail(step); return detail ? `${failure}\n\n${detail}` : failure; }
  const read = fileReadDisplay(step)?.result ?? fileReadResult(step);
  if (read && typeof read === "object") {
    if (typeof read.content === "string") return read.content;
    if (typeof read.output === "string") return read.output;
  }
  return readableToolResult(step.result) || rawToolData(step.result ?? step.error ?? '');
}

function CommandOutcome({ outcome, testSummary }) {

	return (
		<section
			aria-label="Command outcome"
			className="space-y-2"
		>
			<h4 className="flex items-center justify-between gap-2 font-medium text-[var(--text-secondary)]">
				<span>
					{testSummary ? "Test output" : "Output"}
                    {outcome.modelOutputRedacted && " · redacted for model"}
					{typeof outcome.exitCode === "number" && ` · exit ${outcome.exitCode}`}
					{testSummary && (
						<span className="ml-2 font-normal text-[var(--text-muted)]">
							(parsed: {testSummary.passed ?? "?"} passed, {testSummary.failed ?? "?"} failed)
						</span>
					)}
				</span>

			</h4>
			{outcome.stdout && (
				<ToolOutputText className="tool-result-content max-h-64 overflow-auto whitespace-pre-wrap break-words ui-radius-control p-3 font-mono text-[11px] text-[var(--code-text)]">
					{formatBody(outcome.stdout)}
				</ToolOutputText>
			)}
			{outcome.stderr && (
				<ToolOutputText className="tool-result-content max-h-64 overflow-auto whitespace-pre-wrap break-words ui-radius-control p-3 font-mono text-[11px] text-[var(--error)]">
					{formatBody(outcome.stderr)}
				</ToolOutputText>
			)}
			{!outcome.stdout && !outcome.stderr && (
				<p className="text-[11px] text-[var(--text-muted)]">(no output recorded)</p>
			)}
		</section>
	);
}

// Read/search results show the recorded content directly — never a JSON dump
// of the wrapper object. Line counts are labelled as lines, not matches.
// Git results carry the same shape ({ output }) and render the same way.
function ReadOutput({ step }) {
	const fileRead = fileReadDisplay(step);
	const result = fileRead?.result ?? fileReadResult(step) ?? step?.result;
	const content =
		result && typeof result === "object" && !Array.isArray(result) && typeof result.content === "string"
			? result.content
			: result && typeof result === "object" && !Array.isArray(result) && typeof result.output === "string"
				? result.output
				: result;
	const lines = resultLineCount(content);
    const range = fileRead?.label;
    const truncated = fileRead?.shortened || (result && typeof result === 'object' && result.truncated === true);
	return (
		<section
			aria-label="Tool output"
			className="space-y-1.5"
		>
			<h4 className="flex items-center justify-between gap-2 font-medium text-[var(--text-secondary)]">
				<span>
					Output{range ? ` · ${range}` : typeof lines === "number" && ` · ${lines.toLocaleString()} lines`}
					{truncated ? " · shortened" : ""}
				</span>

			</h4>
            {fileRead?.continuation && <p className="text-[11px] text-[var(--text-muted)]">{fileRead.continuation}</p>}
            {result?.display_preview && <p className="text-[11px] text-[var(--text-muted)]">Preview shortened for display; full result saved in session.</p>}
			<ToolOutputText className="tool-result-content max-h-80 overflow-auto whitespace-pre-wrap break-words ui-radius-control p-3 font-mono text-[11px] text-[var(--code-text)]">
				{formatBody(content ?? step.error)}
			</ToolOutputText>
		</section>
	);
}

// Write results are `{ success: true }`; the path and size (already shown in
// the row) are the useful facts. The path appears here exactly once.
function WriteSummary({ step, editStats }) {
	const path = typeof step.args?.relative_path === "string" ? step.args.relative_path : null;
	const ok = step?.result?.success === true && step.status === "complete" && !isFailed(step);
	return (
		<div className="text-xs text-[var(--text-secondary)]">
			{path && <p className="break-all font-mono text-[11px]">{path}</p>}
			<p className="mt-0.5 text-[var(--text-muted)]">
				{editStats?.kind === "write" ? `${editStats.lines} lines written` : "File written"}
				{ok ? " · saved" : " · not confirmed saved"}
			</p>
		</div>
	);
}

function GenericResult({ step }) {
	const result = Object.hasOwn(step, "result") ? step.result : step.error;
	const readable = readableToolResult(result);
	if (readable) {
		const unsuccessful = ["failed", "blocked", "cancelled"].includes(classifyStep(step).key);
		if (unsuccessful) return null;
		return <section aria-label="Tool result" className="space-y-2">
			{<ToolOutputText className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--text-secondary)]">{readable}</ToolOutputText>}
		</section>;
	}
	if (
		result &&
		typeof result === "object" &&
		!Array.isArray(result) &&
		result.success === true &&
		Object.keys(result).length === 1
	) {
		return <p className="text-xs text-[var(--text-muted)]">Completed successfully.</p>;
	}
	// A failed/blocked/cancelled result carrying nothing beyond status flags
	// would only repeat the alert row above (same error text, no copy button
	// needed twice), so omit it; richer results still render below.
	if (
		result &&
		typeof result === "object" &&
		!Array.isArray(result) &&
		["failed", "blocked", "cancelled"].includes(classifyStep(step).key) &&
		Object.keys(result).every((key) => ["success", "isError", "error"].includes(key))
	) {
		return null;
	}
	return (
		<section aria-label="Tool result">
			<h4 className="tool-result-heading mb-1 font-medium text-[var(--text-secondary)]">Result</h4>
			<ToolOutputText json={result !== null && typeof result === "object"} className="max-h-80 overflow-auto whitespace-pre-wrap break-words tool-result-content p-3 font-mono text-[11px] text-[var(--code-text)]">
				{formatBody(result)}
			</ToolOutputText>
		</section>
	);
}

function isFailed(step) {
	return step.status === "error" || step.result?.isError === true || step.result?.success === false;
}
