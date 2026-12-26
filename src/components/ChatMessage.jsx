import { interruptedReplyDisplay } from "../lib/runStopDisplay.mjs";
import { useActiveSubscription } from "../context/ViewActivity.jsx";
import InteractionRecord from "./chat/InteractionRecord.jsx";
import { recoverInterruptedStats } from "../lib/completionStats.mjs";
import { activityForReply } from '../lib/compactionActivity.mjs';
import { useToastMessage } from "../hooks/useAppToast.jsx";
import { useWorkspacePreview } from "../context/WorkspacePreviewContext.jsx";
import { openBrowser } from "../lib/browserRequests.mjs";
import { isHtmlLanguage } from "../lib/htmlPreview.mjs";
import PromptProcessingGate from "./chat/PromptProcessingGate.jsx";
import { finalAssistantResponse } from "../lib/assistantResponse.mjs";
import { formatDuration, formatLatency } from "../lib/durationFormat.mjs";
import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRowUiState } from "../hooks/useRowUiState.js";
import ThoughtBlock from "./ThoughtBlock";
import CompactionActivity from "./chat/CompactionActivity.jsx";
import CasualActivity from "./chat/CasualActivity.jsx";
import ToolCallBlock from "./ToolCallBlock";
import ToolEventCard from "./chat/ToolEventCard.jsx";
import LinkPopover from "./chat/LinkPopover.jsx";
import TurnOutcomes from "./chat/TurnOutcomes.jsx";
import { readSkillDecision } from "./chat/PendingInteractions.jsx";
import { activeReplyVariant, assistantLabel } from "../lib/messageIdentity.mjs";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useMemo } from "react";
import { normalizeLatexArrows } from "../lib/latexArrows.mjs";
import { protectLocalPaths, remarkLocalPaths } from "../lib/remarkLocalPaths.mjs";
import { classifyChatHref } from "../lib/chatLinks.mjs";
import { costChipText, formatSignedUsd, formatUsd } from "../lib/costFormat.mjs";
import { hasMultipleRequests } from "../lib/requestAccounting.mjs";
import { progressTextOffset, toolDisplayName } from "../lib/executionEvents.mjs";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import InteractiveChart from "./InteractiveChart";
import { RichBlock } from "./RichBlocks.jsx";
import { MediaGalleryProvider, useRegisterMedia } from "./chat/MediaGallery.jsx";
import { textBlock, withColorSwatches } from "./ColorSwatch.jsx";
import Tooltip from "./Tooltip.jsx";
import {
	mediaSource,
	isVideoSource,
	mediaUrlTransform,
	rehypeMediaSources,
	mediaSchema,
} from "../lib/markdownMedia.mjs";

// MIME hints for local video containers so Chromium selects the right demuxer.
const VIDEO_MIME_TYPES = {
	mp4: "video/mp4",
	webm: "video/webm",
	mov: "video/quicktime",
	mkv: "video/x-matroska",
	avi: "video/x-msvideo",
	ts: "video/mp2t",
	m2ts: "video/mp2t",
	mts: "video/mp2t",
	mpeg: "video/mpeg",
	mpg: "video/mpeg",
	m4v: "video/mp4",
	ogv: "video/ogg",
	ogg: "video/ogg",
	"3gp": "video/3gpp",
	"3g2": "video/3gpp2",
};

function videoMimeType(source) {
	try {
		const ext = decodeURIComponent(new URL(source).pathname).split(".").pop().toLowerCase();
		return VIDEO_MIME_TYPES[ext] || undefined;
	} catch {
		return undefined;
	}
}
import { PrismAsync as SyntaxHighlighter } from "react-syntax-highlighter";
import {
	FiCheck,
	FiChevronDown,
	FiClock,
	FiCopy,
	FiPlay,
	FiDollarSign,
	FiFileText,
	FiTool,
	FiZap,
} from "react-icons/fi";
import { GiStarSwirl } from "react-icons/gi";
import { PiWarning } from "react-icons/pi";
import { RiRobot2Line } from "react-icons/ri";
import { LuRepeat, LuZap } from "react-icons/lu";

import { syntaxTheme } from "../lib/syntaxTheme.mjs";

function CodeBlock({ code, language, sessionId }) {
	const [copied, setCopied] = useState(false);
	async function copy() {
		try {
			await navigator.clipboard.writeText(code.replace(/\n$/, ""));
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		} catch {
			setCopied(false);
		}
	}
	return (
		<div data-sticky-header={code.replace(/\n$/, "").split("\n").length > 20 ? "true" : undefined} className="chat-code-block my-3 min-w-0 ui-radius-control border border-[var(--border)] bg-[var(--code-bg)] text-[var(--code-text)]">
			<div className="chat-code-header flex items-center justify-between border-b border-[var(--border)] px-3 py-1.5 text-[11px] text-[var(--code-muted)]">
				<span>{language || "text"}</span>
				<div className="flex items-center gap-1">
				{isHtmlLanguage(language) && <Tooltip content="Run HTML"><button type="button" onClick={() => openBrowser({ html: code, sessionId })} aria-label="Run HTML" className="sk-button sk-icon-button flex size-7 cursor-pointer items-center justify-center ui-radius-control text-[var(--code-text)] hover:bg-[var(--code-button-hover)]"><FiPlay aria-hidden="true" /></button></Tooltip>}
				<Tooltip content={copied ? "Copied" : "Copy code"}>
				<button
					type="button"
					onClick={copy}
					aria-label="Copy code"
					className="sk-button sk-icon-button flex size-7 cursor-pointer items-center justify-center ui-radius-control text-[var(--code-text)] hover:bg-[var(--code-button-hover)]"
				>
					{copied ? <FiCheck aria-hidden="true" /> : <FiCopy aria-hidden="true" />}
				</button>
				</Tooltip>
				</div>
			</div>
			<SyntaxHighlighter
				language={language || "text"}
				showLineNumbers
				style={syntaxTheme}
				customStyle={{
					margin: 0,
					padding: "12px 16px",
					background: "transparent",
					maxWidth: "100%",
					overflowX: "auto",
					fontSize: "12px",
					lineHeight: 1.55,
					fontFamily: "var(--font-mono)",
				}}
			>
				{code.replace(/\n$/, "")}
			</SyntaxHighlighter>
		</div>
	);
}

function ChartCodeBlock({ code }) {
	try {
		return <InteractiveChart data={JSON.parse(code)} />;
	} catch {
		return (
			<div
				role="alert"
				className="my-3 ui-radius-control border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--text-muted)]"
			>
				Unable to render chart: invalid JSON schema
			</div>
		);
	}
}

function setDefaultVideoVolume(element) {
	if (element) element.volume = 0.1;
}

// Markdown destinations arrive percent-encoded (React serializes hrefs that
// way). The file manager needs the literal filesystem path back.
function localPathFromHref(href) {
	try {
		return decodeURI(href);
	} catch {
		return href;
	}
}

function MarkdownMedia({ src, alt = "", children, width, height, linked = false }) {
	const source = mediaSource(src);
	const [failedSource, setFailedSource] = useState(null);
	const childCount = React.Children.count(children);
	const childSource =
		!source && childCount > 0
			? React.Children.toArray(children)
					.map((child) => child?.props?.src)
					.find(Boolean)
			: null;
	const gallerySource = source || mediaSource(childSource || "");
	const video = source ? isVideoSource(source) : childCount > 0;
	const registration = useRegisterMedia(
		gallerySource && failedSource !== source
			? { src: gallerySource, video, title: alt || (video ? "Video" : "Image") }
			: null,
	);

	// Extract parent folder path for local files
	const folderPath = (() => {
		try {
			const url = new URL(source);
			if (url.protocol === 'media:' && url.host === 'files') {
				// url.pathname is like '/home/user/folder/file.jpg'
				const decodedPath = decodeURIComponent(url.pathname);
				const pathParts = decodedPath.split('/').filter(Boolean);
				if (pathParts.length > 1) {
					// Reconstruct parent directory path
					pathParts.pop();
					return '/' + pathParts.join('/');
				}
			}
		} catch {}
		return null;
	})();

	if ((!source && !children) || failedSource === source) {
		return (
			<span
				role="status"
				className="text-[var(--text-muted)]"
			>
				{alt || "Media"} — Unable to load media. The file may be inaccessible or its format/codec
				unsupported.
			</span>
		);
	}
	// Videos may be local files served by the app or remote https URLs.
	if (video) {
		const element = (
			<video
				ref={setDefaultVideoVolume}
				src={source || undefined}
				type={source ? videoMimeType(source) : undefined}
				controls
				preload="metadata"
				aria-label={alt || "Video"}
				className="max-w-full ui-radius-control my-2 max-h-[400px]"
				onError={() => setFailedSource(source)}
			>
				{children}
			</video>
		);
		if (!registration) return element;
		return (
			<span className="markdown-media-video-wrap">
				{element}
				<button
					type="button"
					className="markdown-media-open"
					aria-label={`Open video: ${alt || "Video"}`}
					onClick={() => registration.gallery.open(registration.id)}
				/>
			</span>
		);
	}
	const image = (
		<img
			src={source}
			width={width}
			height={height}
			alt={alt}
			loading="lazy"
			className="max-w-full ui-radius-control my-2 max-h-[500px] object-contain"
			onError={() => setFailedSource(source)}
		/>
	);
	const mediaButton = (
		<button
			type="button"
			className="markdown-media-button"
			aria-label={`Open image: ${alt || "Image"}`}
			onClick={() => registration.gallery.open(registration.id)}
		>
			{image}
		</button>
	);

	const content = registration && !linked ? mediaButton : image;

	// Render folder path link for local media
	if (folderPath) {
		return (
			<span className="markdown-media-wrapper">
				{content}
				<span className="markdown-media-folder">
					<a
						href={folderPath}
						className="text-[var(--link)] underline cursor-pointer text-xs"
						onClick={(e) => {
							e.preventDefault();
							window.api?.openPath?.(folderPath);
						}}
					>
						{folderPath}
					</a>
				</span>
			</span>
		);
	}

	return content;
}

// A chat link's destination is resolved by the main process against the
// session's base directory, so the components map is built per session.
function makeComponents(isStreaming, sessionId = null) {
	return {
		img: ({ src, alt, width, height, node }) => (
			<MarkdownMedia
				src={src}
				alt={alt}
				width={width}
				height={height}
				linked={node?.properties?.dataLinkedImage === "true"}
			/>
		),
		video: ({ src, title, children }) => (
			<MarkdownMedia
				src={src}
				alt={title}
				video
			>
				{children}
			</MarkdownMedia>
		),
		source: ({ src, type }) => {
			const source = mediaSource(src);
			return (
				<source
					src={source || undefined}
					type={type || videoMimeType(source)}
				/>
			);
		},
		pre: ({ children }) => <>{children}</>,
		p: textBlock("p"),
		li: textBlock("li"),
		h1: textBlock("h1"),
		h2: textBlock("h2"),
		h3: textBlock("h3"),
		td: textBlock("td"),
		th: textBlock("th"),
		table: ({ node, ...props }) => (
			<div className="assistant-table-scroll">
				<table
					{...props}
					className="assistant-table"
				/>
			</div>
		),
		code({ className, children, node, ...props }) {
			const code = String(children);
			const language = /language-([^\s]+)/.exec(className || "")?.[1];
			if (language === "json:chart" || language === "chart") return <ChartCodeBlock code={code} />;
			const m = /language-json:(cards|flow|timeline|callout|choices|choice)/.exec(className ?? "");
			if (m) {
				return (
					<RichBlock
						kind={m[1]}
						raw={code.trim()}
						streaming={isStreaming}
						fallback={
							<CodeBlock
								code={code}
								language={language}
								sessionId={sessionId}
							/>
						}
					/>
				);
			}
			if (language || code.endsWith("\n"))
				return (
					<CodeBlock
						code={code}
						language={language}
						sessionId={sessionId}
					/>
				);
			return (
				<code
					{...props}
					className={`${className || ""} chat-inline-code ui-radius-control bg-[var(--inline-code-bg)] font-mono text-xs text-[color:var(--inline-code-text,var(--text-primary))]`}
				>
					{withColorSwatches(children)}
				</code>
			);
		},
		a: ({ node, href, title, ...props }) => {
			const kind = classifyChatHref(href);
			// Absolute local path -> hand the decoded path to the OS. React
			// serializes hrefs percent-encoded, but shell.openPath needs the
			// literal path, so decode it here.
            if (kind === "local-absolute" || /^file:/i.test(href || '')) {
                return <LocalFileAnchor {...props} title={title} href={href} sessionId={sessionId} absolute />;
            }
			// Web URLs require an explicit action before opening the browser.
			if (kind === "web") {
				return (
					<LinkPopover
						sessionId={sessionId}
						title={title}
						{...props}
						href={href}
					/>
				);
			}
			// A relative path is a file reference into the chat's own base
			// directory (project root in Workspace, the agent's cwd in Casual).
			// The main process owns that mapping, so hand it the raw href and
			// let it resolve and open. Without this the link fell through to
			// target="_blank" below, where Electron denies the navigation and
			// the click silently did nothing.
            if (kind === "local-relative") {
                return <LocalFileAnchor {...props} title={title} href={href} sessionId={sessionId} />;
            }
			// Keep other supported schemes on the existing external-link path.
			return (
				<Tooltip content={title}>
					<a
						{...props}
						href={href}
						target="_blank"
						rel="noopener noreferrer"
						className="text-[var(--link)] underline"
					/>
				</Tooltip>
			);
		},
	};
}

function StreamingText({ buffer, onFrame, offset = 0, sessionId = null }) {
	const text = useSyncExternalStore(useActiveSubscription(buffer.subscribe), buffer.getSnapshot, buffer.getSnapshot).slice(offset);
	useLayoutEffect(() => {
		onFrame?.();
	}, [text, offset, onFrame]);
	return <MarkdownContent text={text} sessionId={sessionId} streaming />;
}

function LocalFileAnchor({ href, sessionId, absolute, title, ...props }) {
 const openPreview = useWorkspacePreview();
 return <Tooltip content={title || href}>
   <a {...props} href={href} className="text-[var(--link)] underline cursor-pointer"
  onClick={async event => {
   event.preventDefault();
   try { if (openPreview && await openPreview(href)) return; } catch {}
   if (absolute) window.api?.openPath?.(localPathFromHref(href));
   else window.api?.openChatPath?.({ path: href, sessionId })?.catch?.(() => {});
  }} />
 </Tooltip>;
}

const ChatMessage = React.memo(
	function ChatMessage({
		message,
        compactionActivity = [],
		streamBuffer,
		onStreamFrame,
		projectId,
		// Link destinations resolve against this chat's base directory in main;
		// fall back to the message's own session when the prop is absent.
		sessionId = null,
		pendingQuestions = {},
		onAnswerQuestion,
		showHeader = true,
		// Casual Chat groups execution details behind one disclosure; Workspace renders the full timeline separately and
		// passes hideSteps. Interactive questions/skill approvals live above
		// the composer (PendingInteractions), so non-interactive transcripts
		// show static outcome records at the step's position instead.
		mode = "casual",
		interactive = true,
		hideSteps = false,
		// Resolved ask_user / skill outcomes render after the complete response.
		// The Workspace timeline suppresses this and renders its own copy at
		// the very bottom of the turn (below the message actions).
		showTurnOutcomes = true,
	}) {
		const index = message.active_variant_index ?? 0;
		const activeVariant = activeReplyVariant(message);
		// Read the identity captured with this reply, never current branding settings.
		const displayName = assistantLabel(message);
		const thinking = activeVariant.thinking ?? activeVariant.thinkingText;
		const thinkingDuration = activeVariant.thinking_duration ?? activeVariant.thinkingDuration;
		const toolCalls = activeVariant.tool_calls ?? activeVariant.toolCalls;
		const steps = hideSteps ? [] : activeVariant.executionSteps;
		const textOffset = progressTextOffset(activeVariant.executionSteps);
		const interruption = activeVariant.status === "interrupted" ? interruptedReplyDisplay(activeVariant) : null;
		const remainingText = (interruption?.content ?? activeVariant.content ?? "").slice(textOffset);
		const responseText = mode === "casual" && !interruption ? finalAssistantResponse(message) : remainingText;
		const chatSessionId = sessionId ?? message.session_id ?? null;
		const renderStep = (step, idx) => {
			if (step.type === "text")
				return (
					<ProgressText
						key={step.id ?? idx}
						text={step.content}
						sessionId={chatSessionId}
					/>
				);
			if (step.type === "thought") {
				return (
					<ThoughtBlock
						key={step.id ?? idx}
						content={step.content}
						durationMs={step.durationMs}
					/>
				);
			}
			if (step.type === "tool_call") {
				if (step.toolName === "ask_user")
					return <AskUserRecord key={step.id ?? idx} step={step} request={pendingQuestions[step.id]} />;
				if (step.toolName === "propose_skill")
					return <SkillProposalRecord key={step.id ?? idx} step={step} />;
				if (step.toolName === "delegate_task")
					return (
						<SubAgentBadge
							key={step.id ?? idx}
							step={step}
						/>
					);
				// Casual Chat keeps tool activity to a compact,
				// expandable summary instead of full argument/result
				// dumps. Workspace renders the full timeline
				// separately (hideSteps) so this path is casual-only.
				if (!interactive && mode === "casual")
					return (
						<ToolEventCard
							key={step.id ?? idx}
							step={step}
							compact
						/>
					);
				return (
					<ToolEventCard
						key={step.id ?? idx}
						step={step}
						compact
					/>
				);
			}
			return null;
		};
		const casualActivity = mode === "casual" && !hideSteps;
		return (
			<div className="min-w-0 w-full whitespace-normal">
				{showHeader && message.role !== "assistant" && <MessageContextStatus message={message} />}
				{showHeader && <div className="mb-2 text-xs text-[var(--text-muted)]">{displayName}</div>}
                {casualActivity && activityForReply(compactionActivity, message).map(event => <CompactionActivity key={event.id} event={event} compact />)}
				<PromptProcessingGate message={message} buffer={streamBuffer}>
				{casualActivity ? (
					<CasualActivity
						key={`${message.id ?? "message"}:${index}`}
						stateKey={`${message.id ?? "message"}:${index}`}
						steps={steps}
						toolCalls={toolCalls}
						thinking={thinking}
						thinkingDuration={thinkingDuration}
						streaming={!!message.streaming}
						interrupted={activeVariant.status === "interrupted"}
						renderStep={renderStep}
						liveText={!message.streaming && !responseText && remainingText ? <ProgressText text={remainingText} sessionId={chatSessionId} /> : null}
					/>
				) : (
					steps?.length > 0 && (
						<div
							key={`${message.id ?? "message"}:${index}`}
							className="message-execution-timeline mb-3 space-y-2"
						>
							{steps.map(renderStep)}
						</div>
					)
				)}
				{!casualActivity && !steps && toolCalls?.length > 0 && (
					<ToolCallBadge toolCalls={toolCalls} />
				)}
				{!casualActivity && thinking && (
					<ThinkingAccordion
						text={thinking}
						duration={thinkingDuration}
						stateKey={message.id ?? null}
					/>
				)}
				{(!casualActivity || message.streaming || !!responseText) && <div className="assistant-markdown max-w-none text-inherit">
					{message.streaming ? (
						streamBuffer ? (
							<StreamingText
								buffer={streamBuffer}
								sessionId={chatSessionId}
								offset={textOffset}
								onFrame={onStreamFrame}
							/>
						) : (
							<ProgressText text={remainingText} sessionId={chatSessionId} />
						)
					) : (
						<MarkdownContent text={responseText || (interruption || steps?.length || toolCalls?.length || thinking ? "" : "...")} sessionId={chatSessionId} />
					)}
				</div>}
				{interruption && (
					<div
						role="status"
						className="flex gap-1.5 items-center mt-3 text-xs text-[var(--text-muted)]"
					>
						<PiWarning aria-hidden="true" /> {interruption.message}
					</div>
				)}
				{/* {message.streaming && (
				<span
					role="status"
					className="text-xs text-[var(--text-muted)]"
				>
					Generating…
				</span>
			)} */}
				{message.role === "assistant" &&
					!message.streaming &&
					(activeVariant.stats || message.created_at) && (
						<div
							aria-label="Reply metadata"
							className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]"
						>
							{activeVariant.stats && (
								<StatsFooter
									stats={activeVariant.stats}
									mode={mode}
									inline
								/>
							)}
							<MessageContextStatus
								message={message}
								inline
							/>
						</div>
					)}
				{showTurnOutcomes && !message.streaming && (
					<TurnOutcomes
						steps={activeVariant.executionSteps}
						pendingQuestions={pendingQuestions}
					/>
				)}
				</PromptProcessingGate>
			</div>
		);
	},
	(previous, next) =>
		previous.message === next.message &&
		previous.streamBuffer === next.streamBuffer &&
		previous.onStreamFrame === next.onStreamFrame &&
		previous.projectId === next.projectId &&
		previous.sessionId === next.sessionId &&
		previous.pendingQuestions === next.pendingQuestions &&
		previous.onAnswerQuestion === next.onAnswerQuestion &&
		previous.showHeader === next.showHeader &&
		previous.mode === next.mode &&
		previous.interactive === next.interactive &&
		previous.hideSteps === next.hideSteps &&
		previous.showTurnOutcomes === next.showTurnOutcomes,
);

export default ChatMessage;

// Static outcome records for non-interactive transcripts. Pending questions
// and skill approvals themselves render above the composer; the history keeps
// only the resolved (or pending-pointer) state at the step's position.
function AskUserRecord({ step, request }) {
 return <InteractionRecord step={step} request={request} />;
}
function SkillProposalRecord({ step }) {
 return <InteractionRecord step={step} />;
}

function AskUserCard({ step, request, onAnswer }) {
	const [answer, setAnswer] = useState("");
	const [sending, setSending] = useState(false);
	const [error, setError] = useState("");
	useToastMessage(error);
	const question = request?.question || step.args?.question;
	const options = request?.options || step.args?.options || [];
	if (!question) return <ToolCallBlock step={step} />;
	async function submit(value) {
		if (!request || !value.trim() || sending) return;
		setSending(true);
		setError("");
		try {
			await onAnswer(request, value.trim());
		} catch (cause) {
			setError(cause.message);
			setSending(false);
		}
	}
	const pending = !!request && step.status !== "error";
	return (
		<section
			aria-label="Agent question"
			className="agent-question-panel ui-radius-surface border border-[var(--accent)] bg-[var(--surface)] p-4 text-sm"
		>
			<p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--accent)]">
				Agent needs your input
			</p>
			<p className="font-medium">{question}</p>
			{pending ? (
				<>
					{options.length > 0 && (
						<div className="mt-3 flex flex-wrap gap-2">
							{options.map((option) => (
								<button
									key={option}
									type="button"
									className="project-button"
									disabled={sending}
									onClick={() => submit(option)}
								>
									{option}
								</button>
							))}
						</div>
					)}
					<form
						className="mt-3 flex gap-2"
						onSubmit={(event) => {
							event.preventDefault();
							submit(answer);
						}}
					>
						<input
							className="project-input min-w-0 flex-1"
							aria-label="Your answer"
							value={answer}
							maxLength={10000}
							disabled={sending}
							onChange={(event) => setAnswer(event.target.value)}
							placeholder="Type your answer…"
						/>
						<button
							className="project-button primary"
							disabled={sending || !answer.trim()}
						>
							Send answer
						</button>
					</form>
				</>
			) : (
				<p
					className="mt-2 text-xs text-[var(--text-muted)]"
					role="status"
				>
					{step.status === "complete"
						? `Answered: ${typeof step.result === "string" ? step.result : "Response submitted"}`
						: step.status === "error"
							? "Question cancelled."
							: "Resuming…"}
				</p>
			)}

		</section>
	);
}

function SkillProposalCard({ step, projectId }) {
	const proposal = step.args;
	const storageKey = `skill-proposal:${step.id}`;
	const [decision, setDecision] = useState(() => localStorage.getItem(storageKey) || "");
	const [error, setError] = useState("");
	useToastMessage(error);
	const [busy, setBusy] = useState(false);
	if (!proposal || step.status === "preparing" || step.status === "error")
		return <ToolCallBlock step={step} />;
	async function register() {
		setBusy(true);
		setError("");
		try {
			await window.api.saveSkill({ ...proposal, projectId });
			localStorage.setItem(storageKey, "registered");
			setDecision("registered");
		} catch (err) {
			setError(err.message);
		} finally {
			setBusy(false);
		}
	}
	function decline() {
		localStorage.setItem(storageKey, "declined");
		setDecision("declined");
	}
	return (
		<div
			className="agent-question-panel ui-radius-surface border border-[var(--accent)] bg-[var(--surface)] p-4 text-sm"
			role="group"
			aria-label="Skill proposal"
		>
			<p>
				The AI agent suggests saving this workflow as a new Skill: <strong>{proposal.name}</strong>
			</p>
			<p className="mt-2 text-[var(--text-muted)]">{proposal.description}</p>
			<details className="mt-3">
				<summary className="cursor-pointer">Preview instructions</summary>
				<pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap ui-radius-control bg-[var(--input)] p-3 text-xs">
					{proposal.instructions}
				</pre>
			</details>
			{decision ? (
				<p
					className="mt-3"
					role="status"
				>
					{decision === "registered" ? "Skill registered." : "Proposal declined."}
				</p>
			) : (
				<div className="mt-3 flex gap-2">
					<button
						className="project-button primary"
						disabled={busy || step.status !== "complete"}
						onClick={register}
					>
						Register Skill
					</button>
					<button
						className="project-button"
						disabled={busy}
						onClick={decline}
					>
						Decline
					</button>
				</div>
			)}

		</div>
	);
}

export function MessageContextStatus({ message, inline = false }) {
	const timestamp = message.created_at;
	const date = timestamp
		? new Date(/Z$|[+-]\d\d:\d\d$/.test(timestamp) ? timestamp : timestamp.replace(" ", "T") + "Z")
		: null;
	if (!date) return null;

	return (
		<div
			className={`${inline ? "" : "mt-2"} flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]`}
		>
			{date && !Number.isNaN(date.getTime()) && (
				<Tooltip
					content={date.toLocaleString()}
					placement="top"
					delay={350}
				>
					<time
						dateTime={date.toISOString()}
						className="cursor-help"
					>
						{date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
					</time>
				</Tooltip>
			)}
		</div>
	);
}

// Explain the cost chip without implying a precision the estimate lacks. Local
// turns say so explicitly; a provider-reported charge is named as such.
function costTooltip(cost) {
	if (!cost) return "Cloud cost unavailable";
	if (cost.completeness === "not_applicable") {
		return "Cloud cost: not applicable\nThis turn ran on a local model, so there is no cloud provider charge. It is not a $0.00 API cost — no API was billed.";
	}
	const lines = [];
	lines.push(
		cost.providerReported != null
			? `Provider-reported charge: ${formatUsd(cost.providerReported)}`
			: `Estimated cloud cost: ${formatUsd(cost.total)}`,
	);
	if (cost.completeness === "partial")
		lines.push("Partial: at least one token counter or rate was unreported.");
	if (cost.completeness === "unavailable")
		lines.push("No price evidence and no provider-reported charge for this turn.");
	if (cost.savings != null) lines.push(`Cache savings vs. no cache: ${formatSignedUsd(cost.savings)}`);
	if (cost.source) lines.push(`Price source: ${cost.source}`);
	if (cost.currency) lines.push(`Currency: ${cost.currency}`);
	return lines.join("\n");
}

export function StatsFooter({ stats, mode = "casual", inline = false }) {
	stats = recoverInterruptedStats(stats);
	stats = {
		...stats,
		tokensPerSecond: stats.tokens_per_sec ?? stats.tokensPerSecond,
		totalTokens: stats.total_tokens ?? stats.totalTokens,
		promptTokens: stats.prompt_tokens ?? stats.promptTokens,
		completionTokens: stats.completion_tokens ?? stats.completionTokens,
		time: stats.duration ?? stats.time,
	};

	const isMultiPass = hasMultipleRequests(stats);
	const partial = stats.usageCoverage === "partially_measured";
	const suffix = partial ? "+" : "";
	const promptFormatted = stats.promptTokens != null ? stats.promptTokens.toLocaleString() : "—";
	const genFormatted = stats.completionTokens != null ? stats.completionTokens.toLocaleString() : "—";
	const totalFormatted = stats.totalTokens != null ? stats.totalTokens.toLocaleString() : "—";

	const peakLine =
		stats.peakPromptTokens != null
			? `\n• Peak Single Request: ${stats.peakPromptTokens.toLocaleString()}${stats.peakRequestIndex ? ` (request ${stats.peakRequestIndex}${stats.promptRequests ? ` of ${stats.promptRequests}` : ""})` : ""}`
			: "";
	const lastLine =
		stats.lastPromptTokens != null && stats.scope === "all"
			? `\n• Last Request Prompt: ${stats.lastPromptTokens.toLocaleString()}`
			: "";
	// Reasoning is a measured subset of generated output when the provider
	// reports it; the configured budget is never shown as consumed.
	const reasoningLine =
		stats.reasoningTokens != null
			? `\n• Reasoning (measured): ${stats.reasoningTokens.toLocaleString()}${stats.visibleCompletionTokens != null ? `\n• Visible answer: ${stats.visibleCompletionTokens.toLocaleString()}` : ""}`
			: "";
	const coverageNote = partial ? "\nPartial usage: known counts only; one or more requests did not report usage." : "";
	const tokenTooltip = isMultiPass
		? `Cumulative usage across ${stats.promptRequests ?? stats.raw?.length} model requests (not prepared context size):\n• Prompt tokens (including cache reads): ${promptFormatted}\n• Output tokens: ${genFormatted}\n• Total tokens: ${totalFormatted}${reasoningLine}${lastLine}${peakLine}${coverageNote}`
		: `Recorded request usage (prepared context is measured separately):\n• Prompt tokens: ${promptFormatted}\n• Output tokens: ${genFormatted}${reasoningLine}${coverageNote}`;

	const speedTooltip = isMultiPass
		? "Average generation speed for requests with recorded output and generation timing"
		: "Generation speed for this response";
	const timeToFirstToken = stats.time_to_first_token ?? stats.timeToFirstToken;
	const rawPromptMs = Array.isArray(stats.raw)
		? stats.raw.find(
				(entry) =>
					typeof entry?.timings?.prompt_ms === "number" &&
					Number.isFinite(entry.timings.prompt_ms) &&
					entry.timings.prompt_ms >= 0,
			)?.timings.prompt_ms
		: null;
	const engineTimeToFirstToken =
		stats.engine_time_to_first_token ??
		stats.engineTimeToFirstToken ??
		(rawPromptMs != null ? rawPromptMs / 1000 : null);
	const engineTtftLabel =
		engineTimeToFirstToken != null
			? formatLatency(engineTimeToFirstToken)
			: timeToFirstToken != null
				? `${formatLatency(timeToFirstToken)} (not reported by provider; showing system TTFT)`
				: "—";
	const ttftTooltip = [
		`Engine TTFT: ${engineTtftLabel}`,
		"Engine-side time spent processing the prompt before the first token (engine prefill for local models; request-to-first-token for providers without engine timings).",
		`System TTFT: ${formatLatency(timeToFirstToken)}`,
		isMultiPass
			? "End-to-end time from request start to the first streamed token of the first model request in this turn, including request preparation, tokenization, and transport."
			: "End-to-end time from request start to the first streamed token, including request preparation, tokenization, and transport (reasoning and tool-call output count).",
	].join("\n");
	const firstTokenDuration = engineTimeToFirstToken ?? timeToFirstToken;

	return (
		<footer
			aria-label="Generation statistics"
			className={`${inline ? "" : "mt-3"} flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)] tabular-nums`}
		>
			{/* Generation Speed */}
			<Tooltip
				content={speedTooltip}
				placement="top"
				delay={350}
			>
				<span className="inline-flex cursor-help items-center gap-1">
					<FiZap aria-hidden="true" />{" "}
					{stats.tokensPerSecond == null ? "—" : stats.tokensPerSecond.toFixed(1)} tok/sec
				</span>
			</Tooltip>

			{/* Token Breakdown */}
			<Tooltip
				content={<span className="whitespace-pre-line">{tokenTooltip}</span>}
				placement="top"
				delay={350}
			>
				<span className="inline-flex items-center gap-1 cursor-help">
					<FiFileText aria-hidden="true" />{" "}
					{stats.totalTokens == null
						? "Tokens unavailable"
						: `${totalFormatted}${suffix} tokens processed · ${genFormatted}${suffix} output`}
				</span>
			</Tooltip>

			{/* Time to first token */}
			<Tooltip
				content={<span className="whitespace-pre-line">{ttftTooltip}</span>}
				placement="top"
				delay={350}
			>
				<span className="inline-flex cursor-help items-center gap-1">
					<FiPlay aria-hidden="true" /> {formatLatency(firstTokenDuration)}
				</span>
			</Tooltip>

			{/* Duration */}
			<Tooltip
				content={
					isMultiPass ? "Total response time across model requests" : "Response generation time"
				}
				placement="top"
				delay={350}
			>
				<span className="inline-flex cursor-help items-center gap-1">
					<FiClock aria-hidden="true" /> {formatDuration(stats.time)}
				</span>
			</Tooltip>

			{/* Local turns omit the cloud cost chip entirely. */}
			{costChipText(stats.cost) != null && (
				<Tooltip
					content={<span className="whitespace-pre-line">{costTooltip(stats.cost)}</span>}
					placement="top"
					delay={350}
				>
					<span className="inline-flex cursor-help items-center gap-1">
						<FiDollarSign aria-hidden="true" /> {costChipText(stats.cost)}
					</span>
				</Tooltip>
			)}

			{/* Request scope (workspace only; hidden in casual chat) */}
			{mode !== "casual" &&
				(isMultiPass ? (
					<Tooltip
						content={partial ? "Known usage across recorded requests; the interrupted request may have unreported usage." : "Usage sums prompt and output tokens across requests, including cached input; it is separate from prepared context size."}
						placement="top"
						delay={350}
					>
						<span className="inline-flex cursor-help items-center gap-1">
							<LuRepeat className="w-3.5 h-3.5 text-[var(--text-muted)]" />
							{stats.promptRequests ?? stats.raw?.length} model requests
						</span>
					</Tooltip>
				) : (
					<Tooltip
						content="No multiple-request usage recorded. Prepared context is measured separately from response usage."
						placement="top"
						delay={350}
					>
						<span className="inline-flex cursor-help items-center gap-1">
							<LuZap className="w-3.5 h-3.5 text-[var(--text-muted)] opacity-70" />
							{stats.promptRequests === 1 || stats.raw?.length === 1
								? "Single request"
								: "Request count unavailable"}
						</span>
					</Tooltip>
				))}
		</footer>
	);
}

export function SubAgentBadge({ step }) {
	const [expanded, setExpanded] = useRowUiState(step?.id != null ? `subagent:${step.id}` : null, false);
	let args = step.args ?? step.function?.arguments ?? {};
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
	const running = ["pending", "running"].includes(step.status);
	const failed =
		["error", "cancelled"].includes(step.status) ||
		step.result?.success === false ||
		step.result?.isError;
	const label = running
		? `Researching ${files.length} files...`
		: failed
			? "Research failed"
			: `Researched ${files.length} files`;
	const result = typeof step.result === "string" ? step.result : step.error || step.result?.error;

	return (
		<details
			onToggle={(event) => setExpanded(event.currentTarget.open)}
			className="mb-2 ui-radius-control border border-[var(--subtle-border)] bg-[var(--surface)] text-xs"
			aria-label="Sub-agent delegation"
		>
			<summary className="cursor-pointer ui-radius-control px-3 py-2 text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
				<span aria-live="polite">
					[<RiRobot2Line /> Sub-Agent Delegated: {label}]
				</span>
			</summary>
			{expanded && (
				<div className="space-y-3 border-t border-[var(--subtle-border)] p-3">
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
									className="break-all"
									key={index}
								>
									{file}
								</li>
							))}
						</ul>
					)}
					<p
						className={`whitespace-pre-wrap break-words ${failed ? "text-[var(--error)]" : "text-[var(--text-secondary)]"}`}
					>
						{running
							? "The main agent is waiting for the research summary."
							: result || "No summary was saved."}
					</p>
				</div>
			)}
		</details>
	);
}

export function ToolCallBadge({ toolCalls }) {
	return (
		<div
			aria-label="Tool executions"
			className="mb-2 space-y-1"
		>
			{toolCalls.map((call, index) =>
				(call.toolName || call.function?.name) === "delegate_task" ? (
					<SubAgentBadge
						key={call.id || index}
						step={call}
					/>
				) : (
					<div
						key={call.id || index}
						role="status"
						className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-muted)]"
					>
						<FiTool
							aria-hidden="true"
							className="shrink-0"
						/>
						<span>
							{call.serverName && call.serverName !== "native" ? `${call.serverName} / ` : ""}
							{toolDisplayName(call) ||
								(typeof call.function?.name === "string" ? call.function.name : "Tool")}
						</span>
						{call.status && (
							<span className="text-[var(--text-secondary)]">
								· {call.status === "pending" ? "Running…" : call.status}
							</span>
						)}
						{call.error && (
							<p className="w-full pl-5 whitespace-pre-wrap text-[var(--error)]">
								{call.error}
							</p>
						)}
					</div>
				),
			)}
		</div>
	);
}

export function ThinkingAccordion({ text, duration, stateKey = null }) {
	// Expansion survives the row leaving the mounted virtual range (Phase 8).
	const [expanded, setExpanded] = useRowUiState(stateKey != null ? `thinking:${stateKey}` : null, false);
	return (
		<details
			open={expanded}
			onToggle={(event) => setExpanded(event.currentTarget.open)}
			className="chat-thought-block group/thinking mb-3 text-xs text-[var(--text-muted)] bg-white/5 py-1 ui-radius-control"
		>
			<summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 py-1 tabular-nums hover:text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
				<FiChevronDown
					aria-hidden="true"
					className="-rotate-90 transition-transform group-open/thinking:rotate-0"
				/>
				<GiStarSwirl /> Thought{duration != null ? ` for ${duration.toFixed(1)}s` : ""}
			</summary>
			{expanded && (
				<div className="chat-thought-content mt-1 border-l-2 border-[var(--subtle-border)] py-1 pl-3 whitespace-pre-wrap break-words leading-relaxed">
					{text}
				</div>
			)}
		</details>
	);
}

function rehypeLinkedImages() {
  return tree => {
    const visit = (node, linked = false) => {
      if (node.tagName === 'img' && linked) node.properties = { ...node.properties, dataLinkedImage: 'true' };
      for (const child of node.children || []) visit(child, linked || node.tagName === 'a');
    };
    visit(tree);
  };
}

// Keep parsing and media DOM independent of message metadata and parent renders.
const MarkdownContent = React.memo(function MarkdownContent({ text, sessionId = null, streaming = false }) {
	// Bare paths are swapped for markers before markdown parses the message, so
	// brackets and underscores inside a path are not eaten as link/emphasis
	// syntax. remarkLocalPaths then turns each marker back into a real link.
	const { text: source, paths } = useMemo(
		() => protectLocalPaths(normalizeLatexArrows(text)),
		[text],
	);
	// Link clicks resolve against the session's base directory in main, so the
	// component map is keyed by session rather than shared module-wide.
	const components = useMemo(() => makeComponents(streaming, sessionId), [streaming, sessionId]);
	return (
		<MediaGalleryProvider>
			<ReactMarkdown
				remarkPlugins={[remarkGfm, [remarkLocalPaths, { paths }]]}
				rehypePlugins={[rehypeRaw, rehypeMediaSources, [rehypeSanitize, mediaSchema], rehypeLinkedImages]}
				urlTransform={mediaUrlTransform}
				components={components}
			>
				{source}
			</ReactMarkdown>
		</MediaGalleryProvider>
	);
});

export const ProgressText = React.memo(function ProgressText({ text, sessionId = null }) {
	return <div className="assistant-markdown max-w-none text-inherit select-text">
		<MarkdownContent text={text} sessionId={sessionId} />
	</div>;
});
