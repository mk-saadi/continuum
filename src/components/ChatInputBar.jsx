import React, { forwardRef, memo, useCallback, useImperativeHandle, useLayoutEffect, useRef, useEffect, useState } from "react";
import { GrAttachment } from "react-icons/gr";
import { LuArrowUp } from "react-icons/lu";
import "./modernComposer.css";
import { IoSend } from "react-icons/io5";
import { FaStop, FaShieldAlt, FaPencilAlt, FaQuestionCircle } from "react-icons/fa";
import { PiShieldWarningBold } from "react-icons/pi";
import useSessionDraft from "../hooks/useSessionDraft";
import { SelectField } from "./FormControls";
import { AgentSettingsPopover } from "./AgentSettingsPopover";
import {
	PERMISSION_MODES,
	PERMISSION_MODE_LABELS,
	PERMISSION_MODE_DEFAULTS,
} from "../lib/permissionModes.mjs";
import Tooltip from "./Tooltip";
import ComposerModelSelect from "./ComposerModelSelect.jsx";
import ToolProfileSelector from './ToolProfileSelector.jsx';
import WorkspaceGitIndicator from "./WorkspaceGitIndicator";

const ChatInputBar = memo(
	forwardRef(function ChatInputBar(
		{
			modernComposer = false,
            beforeSend = null,
            onDraftChange, onOpenCompanion,
            draftState = null,
            settingsApi,
            toolProfileChatType = "casual",
            toolProfileProjectId = null,
            messageLabel = "Message",
            modelControls, modelRecovery,
			gitProjectId,
			gitActive = true,
			sessionId,
			settingsSessionId = sessionId,
			onSubmit,
			onComposingChange,
			onQueue,
			onSteer,
			onStop,
			onAttach,
			onPasteFiles,
			canSubmit,
			hasAttachments,
			hasQuote = false,
			streaming,
			loading,
			steeringEnabled = false,
			steeringBusy = false,
			attachDisabled,
			attachmentTooltip = "Attach text files, PDF, or Excel (.xlsx)",
			sendTitle,
			permissionMode = PERMISSION_MODE_DEFAULTS.casual,
			onPermissionModeChange,
			permissionModes = PERMISSION_MODES,
			allowMidRunQuestions = false,
			onMidRunQuestionsChange,
			midRunQuestionsBusy = false,
			midRunQuestionsError = "",
			midRunQuestionsLocked = false,
            codeModeEnabled = false,
            onCodeModeChange,
            codeModeBusy = false,
            codeModeError = "",
			modelId,
			activeChatProvider = { type: "local" },
		},
		ref,
	) {
		// This hook owns the local text and the cancellable 1-second storage debounce.
		const localDraft = useSessionDraft(sessionId, {temporary: !!draftState});
        const { input: draftText, updateDraft, clearSubmitted } = draftState || localDraft;
        useLayoutEffect(() => { onDraftChange?.(draftText); }, [onDraftChange, draftText]);
		const textarea = useRef(null);
        const handoffDraft=useRef(draftText);
        handoffDraft.current=draftText;
        useEffect(()=>{
            const handoff=event=>{
                if(event.detail?.sessionId!==sessionId||typeof event.detail.text!=='string')return;
                updateDraft([handoffDraft.current,event.detail.text].filter(Boolean).join('\n\n'));
                textarea.current?.focus({preventScroll:true});
            };
            window.addEventListener('continuum:side-chat-handoff',handoff);
            return()=>window.removeEventListener('continuum:side-chat-handoff',handoff);
        },[sessionId,updateDraft]);
		const [focused, setFocused] = useState(false);
		const hasDraft = Boolean(draftText.trim());
		useEffect(() => {
			onComposingChange?.(focused && hasDraft);
			return () => onComposingChange?.(false);
		}, [focused, hasDraft, onComposingChange]);

		useImperativeHandle(
			ref,
			() => ({
				clearSubmitted,
				setDraft: updateDraft,
				focusInput: (options) => textarea.current?.focus?.(options ?? { preventScroll: true }),
			}),
			[clearSubmitted, updateDraft],
		);

		const resizeTextarea = useCallback(() => {
			const element = textarea.current;
			if (!element || !element.getClientRects().length) return;
			element.style.height = "auto";
			const borderHeight = element.offsetHeight - element.clientHeight;
			element.style.height = `${element.scrollHeight + borderHeight}px`;
			// Empty/single-line content must never show a scrollbar (subpixel
			// rounding alone can trip overflow-y: auto). Only scroll once the
			// max-height cap actually clips content.
			element.style.overflowY = element.scrollHeight > element.clientHeight + 1 ? "auto" : "hidden";
		}, []);

		useLayoutEffect(() => {
            resizeTextarea();
            textarea.current?.dispatchEvent(new Event('continuum:composer-draft'));
        }, [draftText, resizeTextarea]);
		useLayoutEffect(() => {
			const element = textarea.current;
			let frame;
			let width = -1;
			const scheduleResize = () => {
				cancelAnimationFrame(frame);
				frame = requestAnimationFrame(resizeTextarea);
			};
			// Restored tabs may mount while hidden. Re-measure once visible,
			// and whenever wrapping changes; ignore our own height updates.
			const observer = new ResizeObserver(([entry]) => {
				if (entry.contentRect.width === width) return;
				width = entry.contentRect.width;
				if (width > 0) scheduleResize();
			});
			observer.observe(element);
			window.addEventListener("resize", scheduleResize);
			document.fonts?.addEventListener("loadingdone", scheduleResize);
			let active = true;
			document.fonts?.ready.then(() => { if (active) scheduleResize(); });
			return () => {
				active = false;
				observer.disconnect();
				cancelAnimationFrame(frame);
				window.removeEventListener("resize", scheduleResize);
				document.fonts?.removeEventListener("loadingdone", scheduleResize);
			};
		}, [resizeTextarea]);

		const ready = canSubmit && !streaming && !loading && (draftText.trim() || hasAttachments || hasQuote);
		// Steering is a separate action from Stop: it needs text and an active
		// run, and never clears the draft on its own (the parent clears it only
		// after the main process accepted the instruction).
		const canSteer =
			streaming && steeringEnabled && !loading && !steeringBusy && Boolean(draftText.trim());
		const submit = () => {
			if (streaming) {
				if (canSteer) onSteer?.(draftText);
			} else if (ready) onSubmit(draftText);
		};

		function collectPastedFiles(event) {
			const clipboard = event.clipboardData;
			if (!clipboard) return [];
			// Files first (real file copies, screenshots from most apps).
			const fromFiles = clipboard.files?.length ? Array.from(clipboard.files) : [];
			if (fromFiles.length) return fromFiles;
			// Fallback: clipboard items (e.g. copied web images expose no File).
			const items = Array.from(clipboard.items ?? []);
			return items
				.filter((item) => item.kind === "file")
				.map((item) => item.getAsFile())
				.filter(Boolean);
		}

		return (
			<>
				<textarea
					ref={textarea}
					aria-label={messageLabel}
					className="max-h-[200px] sm:max-h-[350px] min-h-[38px] w-full resize-none overflow-y-hidden ui-radius-control py-[9px] text-sm leading-normal text-[var(--text-primary)] transition-colors duration-300 placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
					value={draftText}
					onChange={(event) => updateDraft(event.target.value)}
					onFocus={() => setFocused(true)}
					onBlur={event => {
						// A window blur leaves the draft as the document's active element.
						const input = event.currentTarget;
						if (input.ownerDocument.activeElement !== input) setFocused(false);
					}}
					onPaste={(event) => {
						if (!onPasteFiles) return;
						const files = collectPastedFiles(event);
						if (!files.length) return;
						event.preventDefault();
						onPasteFiles(files);
					}}
					onKeyDown={(event) => {
						if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229)
							return;
						if ((event.ctrlKey || event.metaKey) && event.shiftKey && onQueue) {
							event.preventDefault();
							if (!event.repeat && draftText.trim()) {
								onQueue(draftText);
								clearSubmitted(draftText, sessionId);
							}
						} else if (!event.shiftKey) {
							event.preventDefault();
							if (!event.repeat) submit();
						}
					}}
					placeholder={modernComposer ? (streaming ? "Add a follow-up or change direction…" : "Message…") : (streaming ? "Steer the running agent..." : "Type a message...")}
					rows={1}
				/>

				<div className={`flex items-center justify-between gap-2 px-1 py-1 ${modernComposer ? "modern-composer-toolbar" : ""}`}>
					{/* Left: Attachment & Permission Controls */}
					<div className="flex min-w-0 flex-1 items-center gap-1.5">
						<Tooltip content={attachmentTooltip}>
							<button
								type="button"
								aria-label="Attach files"
								disabled={streaming || loading || attachDisabled}
								onClick={onAttach}
								className={modernComposer ? "ui-secondary-button material-control sk-button flex size-8 shrink-0 cursor-pointer items-center justify-center" : "ui-secondary-button material-control sk-button flex items-center justify-center size-8 shrink-0 cursor-pointer"}
							>
								<GrAttachment className="size-3.5 text-[var(--text-muted)]" />
							</button>
						</Tooltip>

						<PermissionSelector
							value={permissionMode}
							onChange={onPermissionModeChange}
							disabled={streaming || loading}
							modes={permissionModes}
							compact={modernComposer}
						/>
						{modernComposer && (
						<AgentSettingsPopover
                            onOpenCompanion={onOpenCompanion}
                            profileControl={sessionId && <ToolProfileSelector sessionId={sessionId} chatType={toolProfileChatType} projectId={toolProfileProjectId} />}
                            settingsApi={settingsApi}
							compact={modernComposer}
							sessionId={settingsSessionId}
							modelId={modelId}
							disabled={!modelId || streaming || loading}
							allowMidRunQuestions={allowMidRunQuestions}
							onMidRunQuestionsChange={onMidRunQuestionsChange}
							midRunQuestionsBusy={midRunQuestionsBusy}
							midRunQuestionsLocked={midRunQuestionsLocked}
                            codeModeEnabled={codeModeEnabled}
                            onCodeModeChange={onCodeModeChange}
                            codeModeBusy={codeModeBusy}
                            codeModeError={codeModeError}
							activeChatProvider={activeChatProvider}
						/>
						)}
						{modelControls && <ComposerModelSelect key={modelRecovery?.decisionId || 'normal'} {...modelControls}
							recovery={modelRecovery} disabled={modelRecovery ? !!modelRecovery.action : streaming || loading} />}
                        {modernComposer && gitProjectId && <WorkspaceGitIndicator key={gitProjectId} projectId={gitProjectId} active={gitActive} />}
					</div>


					<div className="flex items-center gap-1.5">
						{!modernComposer && (
						<AgentSettingsPopover
                            onOpenCompanion={onOpenCompanion}
                            profileControl={sessionId && <ToolProfileSelector sessionId={sessionId} chatType={toolProfileChatType} projectId={toolProfileProjectId} />}
                            settingsApi={settingsApi}
							compact={modernComposer}
							sessionId={settingsSessionId}
							modelId={modelId}
							disabled={!modelId || streaming || loading}
							allowMidRunQuestions={allowMidRunQuestions}
							onMidRunQuestionsChange={onMidRunQuestionsChange}
							midRunQuestionsBusy={midRunQuestionsBusy}
							midRunQuestionsLocked={midRunQuestionsLocked}
                            codeModeEnabled={codeModeEnabled}
                            onCodeModeChange={onCodeModeChange}
                            codeModeBusy={codeModeBusy}
                            codeModeError={codeModeError}
							activeChatProvider={activeChatProvider}
						/>
						)}

						{beforeSend}
                        {streaming ? (
							<>
								<Tooltip content={
										steeringBusy
											? "Sending steering instruction..."
											: canSteer
												? "Steer this run (Enter)"
												: "Type an instruction to steer the run"
									}>
									<button
										type="button"
										aria-label="Steer running agent"
										onClick={submit}
										disabled={!canSteer}
										className="material-primary sk-button sk-primary flex size-8 shrink-0 cursor-pointer items-center justify-center"
									>
										{modernComposer ? <LuArrowUp className="size-5" /> : <IoSend className="size-3" /> }
									</button>
								</Tooltip>
								<Tooltip content="Stop">
									<button
										type="button"
										aria-label="Stop"
										onClick={onStop}
										className="ui-secondary-button material-control sk-button flex size-8 shrink-0 cursor-pointer items-center justify-center"
									>
										<FaStop className="size-3 text-[var(--error)]" />
									</button>
								</Tooltip>
							</>
						) : (
							<Tooltip content={sendTitle}>
								<button
									type="button"
									aria-label="Send"
									onClick={submit}
									disabled={!ready}
									className="material-primary sk-button sk-primary flex size-8 shrink-0 cursor-pointer items-center justify-center"
								>
									{modernComposer ? <LuArrowUp className="size-5" /> : <IoSend className="size-3" /> }
								</button>
							</Tooltip>
						)}
					</div>
				</div>
				{midRunQuestionsError && (
					<p
						role="alert"
						className="text-xs text-[var(--error)]"
					>
						{midRunQuestionsError}
					</p>
				)}
			</>
		);
	}),
);

function PermissionSelector({
	value = PERMISSION_MODE_DEFAULTS.casual,
	onChange,
	disabled,
	modes = PERMISSION_MODES,
	compact = false,
}) {
	const getIcon = (val) => {
		switch (val) {
			case "read_only":
				return <FaShieldAlt />;
			case "workspace_write":
				return <FaPencilAlt />;
			case "ask_approval":
				return <FaQuestionCircle />;
			case "full_access":
				return <PiShieldWarningBold />;
			default:
				return <FaQuestionCircle />;
		}
	};

	return (
		<div className={compact ? "composer-permission" : "mr-auto w-full max-w-[200px]"}>
			<SelectField
				aria-label="Tool permission mode"
                triggerClassName="ui-secondary-button"
				tooltip={compact ? `Permissions: ${PERMISSION_MODE_LABELS[value]}` : "Permission mode authorizes actions; execution environment determines where commands run."}
				iconOnly={compact}
				hideChevron={compact}
				value={value}
				onChange={(event) => onChange?.(event.target.value)}
				disabled={disabled}
				icon={getIcon(value)}
				openTop={true}
			>
				{modes.map((mode) => (
					<option
						key={mode}
						value={mode}
					>
						{PERMISSION_MODE_LABELS[mode]}
					</option>
				))}
			</SelectField>
		</div>
	);
}

export default ChatInputBar;
