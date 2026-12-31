import WorkerControls, {controlStatus} from './WorkerControls.jsx';
import { childRunStopMessage } from "../../lib/runStopDisplay.mjs";
import { useActiveEffect } from "../../context/ViewActivity.jsx";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FiX } from "react-icons/fi";
import { RiRobot2Line } from "react-icons/ri";

import { subagentLimitNotice } from "../../lib/subagentDisplay.mjs";

import { WorkspaceMessage } from "./WorkspaceTimeline.jsx";
import { subagentMessages } from "../../lib/subagentTranscript.mjs";

const STATUS_TONE = {
	partial: "bg-[var(--warning)]/10 text-[var(--warning)]",
	running: "bg-[var(--warning)]/10 text-[var(--warning)]",
	waiting: "bg-[var(--warning)]/10 text-[var(--warning)]",
	created: "bg-[var(--warning)]/10 text-[var(--warning)]",
	completed: "bg-[var(--success)]/10 text-[var(--success)]",
	failed: "bg-[var(--error)]/10 text-[var(--error)]",
	interrupted: "bg-[var(--surface-hover)] text-[var(--text-muted)]",
	cancelled: "bg-[var(--surface-hover)] text-[var(--text-muted)]",
};

const LIVE_STATUSES = new Set(["created", "waiting", "running"]);

// Minimal Phase 1.5 child controls. Interrupt stops the active turn at a safe
// boundary and keeps the child resumable; Continue re-drives an interrupted
// child through the existing Phase 1.3C control surface. A continuation that
// requires an authorized budget renewal is surfaced as a note here rather than
// performed as a one-click action. Everything is feature-detected so a host
// without the subagent control bridge simply renders nothing.
function ChildControls({ childSessionId, transcript }) {
	const api = typeof window !== "undefined" ? window.api : null;
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState("");
	const status = transcript?.status;
	const parentSessionId = transcript?.parentSessionId;
	const canInterrupt = typeof api?.interruptChild === "function" && LIVE_STATUSES.has(status);
	const canContinue =
		status === "interrupted" &&
		typeof api?.getContinuationStatus === "function" &&
		typeof api?.continueChild === "function";
	if (!canInterrupt && !canContinue) return null;
	const run = async (action) => {
		setBusy(true);
		setNote("");
		try {
			const result = await action();
			if (result && result.continued === false) setNote(result.detail ?? result.reason ?? "Not continued.");
			else if (result && result.interrupted === false) setNote("There was no active work to interrupt.");
			else setNote("Requested.");
		} catch (cause) {
			setNote(cause?.message ?? String(cause));
		} finally {
			setBusy(false);
		}
	};
	const buttonClass =
		"ui-secondary-button material-control sk-button inline-flex min-h-9 cursor-pointer items-center justify-center px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:opacity-50";
	return (
		<section aria-label="Sub-agent controls" className="flex flex-wrap items-center gap-2 text-[11px]">
			{canInterrupt && (
				<button type="button" disabled={busy} className={buttonClass}
					onClick={() => run(() => api.interruptChild(childSessionId, { parentSessionId }))}>
					Interrupt
				</button>
			)}
			{canContinue && (
				<button type="button" disabled={busy} className={buttonClass} onClick={() => run(async () => {
					const status = await api.getContinuationStatus(childSessionId, parentSessionId);
					if (status?.eligibility?.requiresRenewal) {
						return { continued: false, detail: "This child stopped at a configured budget; an authorized renewal is required before it can continue." };
					}
					return api.continueChild(childSessionId, { parentSessionId });
				})}>
					Continue
				</button>
			)}
			{note && <span role="status" className="text-[var(--text-muted)]">{note}</span>}
		</section>
	);
}

// Read-only activity view for one spawned child: the prompt it was given,
// every committed turn (tool calls with short args, truncated outputs), and
// the final answer or error. Polls while open so running children update
// live; the runtime is in-memory, so unknown ids render as unavailable
// instead of throwing.
export default function SubagentTranscriptModal({ childSessionId, task, onClose, memberName = null, memberWaiting = false }) {
	const dialogRef = useRef(null);
	const [transcript, setTranscript] = useState(null);
	const [error, setError] = useState("");
	const viewport = useRef(null);
	const following = useRef(true);

	useEffect(() => {
		const element = dialogRef.current;
		if (element && !element.open) {
			try {
				element.showModal();
			} catch {
				/* Already open or unsupported; content still renders. */
			}
		}
		return () => {
			if (element?.open) element.close();
		};
	}, []);

	useActiveEffect(() => {
		let active = true;
		let pending = false;
 let timer;
		setTranscript(null);
		setError("");
		const load = async () => {
			if (pending) return;
			pending = true;
			try {
				const result = await window.api.getChildTranscript(childSessionId);
				if (active) {
					setTranscript(result);
					setError("");
 if (memberName || !result?.found || LIVE_STATUSES.has(result.status)) timer = setTimeout(load, 1000);
				}
			} catch (cause) {
				if (active) { setError(cause?.message ?? String(cause)); timer = setTimeout(load, 2000); }
			} finally {
				pending = false;
			}
		};
		load();
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [childSessionId, memberName]);

	const live = transcript?.found && LIVE_STATUSES.has(transcript.status);
	const stopNotice = transcript?.found ? subagentLimitNotice(transcript) || childRunStopMessage(transcript) : null;

	const messages = useMemo(() => {
    const rows = subagentMessages(transcript, task, childSessionId);
    return memberName ? rows.map(row => row.role === 'assistant' ? { ...row, agent_name: memberName } : row) : rows;
  }, [transcript, task, childSessionId, memberName]);
	useLayoutEffect(() => {
		if (following.current && viewport.current) viewport.current.scrollTop = viewport.current.scrollHeight;
	}, [transcript, childSessionId]);

	return (
		<dialog
			ref={dialogRef}
			aria-label={memberName ? `Crew member: ${memberName}` : 'Sub-agent activity'}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
			onClick={(event) => {
				if (event.target === dialogRef.current) onClose();
			}}
			className="subagent-transcript-modal sk-surface-floating material-dialog sk-window sk-dialog fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-24px)] max-w-[1040px] overflow-hidden p-0 text-[var(--text-primary)]"
		>
			<div className="subagent-transcript-layout flex max-h-[88dvh] flex-col">
				<header className="subagent-transcript-header flex shrink-0 flex-wrap items-center gap-3 px-5 py-4">
					<RiRobot2Line
						aria-hidden="true"
						className="size-5 shrink-0 text-[var(--accent)]"
					/>
					<div className="min-w-0 flex-1"><h2 className="text-base font-semibold">{memberName ? `Crew member · ${memberName}` : 'Sub-agent activity'}</h2><p className="mt-0.5 text-xs text-[var(--text-muted)]">{transcript?.found ? transcript.profile === 'workspace_worker' ? 'Workspace Worker · follows main agent permissions' : transcript.profile === 'reviewer' ? 'Reviewer · follows main agent permissions' : 'Research · read-only investigation' : 'Loading or unavailable worker history'}</p></div>
					{transcript?.found && (
						<span
							className={`shrink-0 ui-radius-control px-2 py-1 text-[11px] font-medium capitalize ${STATUS_TONE[memberWaiting ? 'waiting' : transcript.status] ?? STATUS_TONE.cancelled}`}
						>
							{memberWaiting ? 'Waiting for message' : transcript.status}
							{live ? " · live" : ""}
						</span>
					)}
					<button
						type="button"
						aria-label="Close sub-agent activity"
						onClick={onClose}
						className="subagent-transcript-close ui-secondary-button material-control sk-button ui-radius-round flex size-8 shrink-0 cursor-pointer items-center justify-center focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
					>
						<FiX aria-hidden="true" />
					</button>
				</header>
				<div ref={viewport} aria-label="Sub-agent conversation" tabIndex={0}
					onScroll={event => {
						const element = event.currentTarget;
						following.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 32;
					}}
					className="subagent-transcript-body min-h-0 flex-1 overflow-auto overscroll-contain px-5 py-6 sm:px-8">
					<div className="mx-auto flex max-w-[860px] flex-col gap-6">
						{error && <p role="alert" className="text-sm text-[var(--error)]">Could not load activity: {error}</p>}
						{!transcript && !error && <p className="text-sm text-[var(--text-muted)]">Loading activity…</p>}
						{transcript && !transcript.found && <p className="text-sm text-[var(--text-muted)]">No live or saved transcript was found for this sub-agent.</p>}
						{(transcript?.found || task) && messages.map((message, index) => (
							<WorkspaceMessage key={message.id} message={message} index={index} disabled
								activeModelName={transcript?.model ?? ""} />
						))}
						{stopNotice &&
							<p role="status" className="text-sm text-[var(--warning)]">{stopNotice}</p>}
						{transcript?.error && !stopNotice && transcript.error !== (typeof transcript.result === 'string' ? transcript.result : transcript.result?.text) && <p role="alert" className="whitespace-pre-wrap break-words text-sm text-[var(--error)]">{transcript.error}</p>}
						 {transcript?.controls?.messages?.filter(row=>row.status==='Queued' || row.status==='Undelivered' || !transcript.turns?.some(t=>t.role==='user' && t.text?.text==='[User steering]\n'+row.text)).map(row=><div key={row.id} className="text-sm whitespace-pre-wrap break-words">
              <span className="text-xs text-[var(--text-muted)]">Your instruction · {row.status==='Appended'?'Queued':row.status}</span>
              <p>{row.text}</p>
            </div>)}
            {live && <p role="status"  className="text-xs text-[var(--text-muted)]">{controlStatus(transcript.controls) || (transcript.liveProgress?.type === "thinking" ? "Thinking…" : transcript.liveProgress?.type === "responding" ? "Writing response…" : "Working…")}</p>}
					</div>
				</div>
				{transcript?.found && (LIVE_STATUSES.has(transcript.status) || transcript.status === "interrupted") ? <footer className="subagent-transcript-footer flex flex-wrap shrink-0 items-center justify-end gap-3 px-5 py-2">
					 {live && <WorkerControls key={childSessionId} controls={transcript.controls} parentSessionId={transcript.parentSessionId} childSessionId={childSessionId}/>}
                    <ChildControls childSessionId={childSessionId} transcript={transcript} />
				</footer> : null}
			</div>
		</dialog>
	);
}
