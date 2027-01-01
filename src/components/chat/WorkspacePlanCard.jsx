import { useActiveEffect } from "../../context/ViewActivity.jsx";
import { useToastMessage } from "../../hooks/useAppToast.jsx";
import React, { memo, useCallback, useRef, useState } from "react";
import { TbReload } from "react-icons/tb";

// Read-only presentation of the durable Workspace task plan.
//
// The plan is owned by the main process (src/main/workspacePlan.js); this card
// never edits it. It loads on mount/session change and then stays current from
// the `session:plan-updated` push. Every event is filtered by sessionId before
// any state is touched, so an update for one task does not render unrelated
// tabs. A later load for a different session invalidates an in-flight earlier
// one, so a slow response can never show a stale plan after a tab/session
// switch.

const STATUS_META = {
	skipped: {
		label: "Skipped",
		dotClass: "bg-[var(--text-muted)]",
		textClass: "text-[var(--text-muted)]",
	},
	incomplete: {
		label: "Incomplete",
		dotClass: "bg-[var(--warning)]",
		textClass: "text-[var(--warning)]",
	},
	pending: {
		label: "Pending",
		dotClass: "bg-[var(--text-muted)]",
		textClass: "text-[var(--text-muted)]",
	},
	in_progress: {
		label: "In progress",
		dotClass: "bg-[var(--accent)] animate-pulse",
		textClass: "text-[var(--accent)]",
	},
	completed: {
		label: "Completed",
		dotClass: "bg-[var(--success)]",
		textClass: "text-[var(--text-muted)]",
	},
	blocked: {
		label: "Blocked",
		dotClass: "bg-[var(--warning)]",
		textClass: "text-[var(--warning)]",
	},
};

function statusMeta(status) {
	return STATUS_META[status] ?? STATUS_META.pending;
}

function PlanStep({ step }) {
	const meta = statusMeta(step.status);
	const completed = step.status === "completed";
	return (
		<li
			data-step-id={step.id}
			data-step-status={step.status}
			aria-current={step.status === "in_progress" ? "step" : undefined}
			className={completed ? "opacity-70" : undefined}
		>
			<div className="flex items-start gap-2">
				<span
					aria-hidden="true"
					className={`mt-1 size-2 shrink-0 ui-radius-round ${meta.dotClass}`}
				/>
				<div className="min-w-0 flex-1">
					<p
						className={`text-[11px] leading-snug ${completed ? "line-through" : ""}`}
					>
						{step.description}
					</p>
					<p className={`mt-0.5 text-[10px] ${meta.textClass}`}>
						{meta.label}
						{Number.isSafeInteger(step.position) ? ` · step ${step.position}` : ""}
					</p>
                    {step.crew?.total > 0 && (
                      <p data-step-crew="" className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                        Crew: {step.crew.completed}/{step.crew.total} assignments verified
                        {step.crew.awaiting_review > 0 ? ` · ${step.crew.awaiting_review} awaiting lead verification` : ''}
                        {step.crew.blocked > 0 ? ` · ${step.crew.blocked} blocked` : ''}
                      </p>
                    )}
					{step.note ? (
						<p
							data-step-note=""
							className={`mt-0.5 whitespace-pre-wrap text-[10px] ${
								step.status === "blocked" ? "text-[var(--warning)]" : "text-[var(--text-muted)]"
							}`}
						>
							{step.note}
						</p>
					) : null}
				</div>
			</div>
		</li>
	);
}

export function WorkspacePlanCard({ sessionId, running }) {
	const api = typeof window !== "undefined" ? window.memoryPalace : null;
	const [loading, setLoading] = useState(true);
	const [plan, setPlan] = useState(null);
	const [error, setError] = useState("");
  useToastMessage(error);
	const requestRef = useRef(0);

	const load = useCallback(async () => {
		if (!sessionId || typeof api?.getPlan !== "function") {
			setLoading(false);
			setPlan(null);
			setError("");
			return;
		}
		const request = ++requestRef.current;
		setLoading(true);
		setError("");
		try {
			const current = await api.getPlan(sessionId);
			if (requestRef.current !== request) return;
			setPlan(current ?? null);
			setLoading(false);
		} catch (failure) {
			if (requestRef.current !== request) return;
			setError(failure?.message || "Could not load the task plan.");
			setLoading(false);
		}
	}, [api, sessionId]);

	useActiveEffect(() => {
		// Reset immediately on session change so the previous task's plan is
		// never shown under the new tab while the fresh read is in flight.
		requestRef.current += 1;
		setPlan(null);
		setError("");
		setLoading(true);
		load();
	}, [load]);

	useActiveEffect(() => {
		if (typeof api?.onPlanUpdated !== "function") return undefined;
		const unsubscribe = api.onPlanUpdated((payload) => {
			if (!payload || payload.sessionId !== sessionId) return;
			// A push is newer than any in-flight read for this session.
			requestRef.current += 1;
			setPlan(payload.plan ?? null);
			setError("");
			setLoading(false);
		});
		return typeof unsubscribe === "function" ? unsubscribe : undefined;
	}, [api, sessionId]);

	// Preserve the durable plan for resumption without implying a live run.
	const steps = (plan?.steps ?? []).map(step => {
		if (!running && ["pending", "in_progress"].includes(step.status))
			return { ...step, status: "incomplete" };
		// Older agents had no skipped state for explicit user holds.
		if (step.status === "blocked" && !step.completion_blocker &&
			/^user (?:asked|requested) (?:to )?(?:hold off on|skip|defer|not to|not)\b/i.test(step.note))
			return { ...step, status: "skipped" };
		return step;
	});
	const skipped = steps.filter(step => step.status === "skipped").length;
	const incomplete = steps.filter(step => step.status === "incomplete").length;
	const total = steps.length;
	const completed = steps.filter((step) => step.status === "completed").length;
	const complete = total > 0 && completed === total && plan?.coverage?.complete !== false;
	const inProgress = steps.filter((step) => step.status === "in_progress").length;
	const blocked = steps.filter((step) => step.status === "blocked").length;
	const pending = steps.filter((step) => step.status === "pending").length;
	// SQLite timestamps are UTC and lack an explicit timezone suffix.
	const updatedDate = plan?.updatedAt ? new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(plan.updatedAt)
		? plan.updatedAt : `${plan.updatedAt.replace(" ", "T")}Z`) : null;
	const updatedLabel = updatedDate && Number.isFinite(updatedDate.getTime())
		? updatedDate.toLocaleString() : null;
	const headingId = `workspace-plan-heading-${sessionId ?? "none"}`;

	if (!plan && !error && !loading) return null;
	return (
		<section
			aria-labelledby={headingId}
			aria-busy={loading}
            data-plan-session={sessionId ?? ""}
			data-plan-revision={plan?.revision ?? ""}
			className="ui-card material-panel sk-panel min-w-0 p-3 [overflow-wrap:anywhere]"
		>
			<div className="flex items-center justify-between gap-2">
				<h3 id={headingId} className="text-xs font-semibold">
					Task plan
				</h3>
				<div className="flex items-center gap-2">
					{plan ? (
						<span
							data-plan-revision-badge=""
							className="text-[10px] text-[var(--text-muted)]"
						>
							Rev {plan.revision}
						</span>
					) : null}
						<button
							type="button"
							onClick={load}
							aria-label="Refresh task plan"
							disabled={loading}
                            aria-busy={loading}
                            className="ui-secondary-button material-control sk-button cursor-pointer p-2 text-[11px] ui-radius-round! disabled:cursor-default disabled:opacity-50"
						>
							<TbReload />
						</button>
				</div>
			</div>

			{loading && !plan ? (
				<p role="status" className="mt-2 text-[11px] text-[var(--text-muted)]">
					Loading plan…
				</p>
			) : error && !plan ? (
				<div className="mt-2">

					<button
						type="button"
						onClick={load}
						className="material-control sk-button material-fill sk-fill mt-1 cursor-pointer px-2 py-0.5 text-[10px]"
					>
						Retry
					</button>
				</div>
			) : !plan ? (
				<p className="mt-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
					No plan yet. The agent creates one for a multi-step task; it
					stays available across turns and compaction.
				</p>
			) : (
				<>
					{plan.objective ? (
						<p
							data-plan-objective=""
							className="mt-2 text-[11px] leading-relaxed text-[var(--text-secondary)]"
						>
							{plan.objective}
						</p>
					) : null}
					{updatedLabel ? (
						<p data-plan-updated="" className="mt-2 text-[10px] text-[var(--text-muted)]">
							Plan last updated <time dateTime={updatedDate.toISOString()}>{updatedLabel}</time>
						</p>
					) : null}
					<p data-plan-progress="" className={complete ? "mt-2 text-[11px] text-[var(--success)]" : "mt-2 text-[11px] text-[var(--text-muted)]"}>
						{completed} of {total} complete{complete ? " · All steps completed." : ""}
						{skipped ? ` · ${skipped} skipped` : ""}
						{incomplete ? ` · ${incomplete} incomplete` : ""}
						{inProgress ? ` · ${inProgress} in progress` : ""}
						{blocked ? ` · ${blocked} blocked` : ""}
						{pending ? ` · ${pending} pending` : ""}
					</p>
					{plan.coverage?.total > 0 && (
                      <details data-plan-requirements="" className="mt-2 text-[10px] text-[var(--text-muted)]">
                        <summary className={plan.coverage.complete ? "cursor-pointer text-[var(--success)]" : "cursor-pointer"}>Requirements: {plan.coverage.verified} verified · {plan.coverage.reported} reported{!plan.coverage.complete ? ` · ${plan.coverage.unmet.length} unfinished` : ''}</summary>
                        <ul className="mt-1 space-y-1">
                          {plan.requirements.map(item => <li key={item.id} data-requirement-status={item.status} className={['verified','reported'].includes(item.status) ? 'text-[var(--success)]' : ['blocked','not_exercised'].includes(item.status) ? 'text-[var(--warning)]' : ''}>{item.id} · {item.status.replaceAll('_',' ')}: {item.text}{item.note ? ` — ${item.note}` : ''}</li>)}
                        </ul>
                      </details>
                    )}
                    {total > 0 ? (
						<div
							role="progressbar"
							aria-label="Plan progress"
							aria-valuemin={0}
							aria-valuemax={total}
							aria-valuenow={completed}
							className="material-track sk-track mt-1.5 h-1"
						>
							<div
								className="material-track__fill sk-track-fill h-full transition-[width] duration-300 motion-reduce:transition-none"
								style={{ background: complete ? "var(--success)" : undefined, width: `${Math.round((completed / total) * 100)}%` }}
							/>
						</div>
					) : null}
					{total === 0 ? (
						<p className="mt-2 text-[11px] text-[var(--text-muted)]">
							No steps recorded.
						</p>
					) : (
						<ul className="material-flat sk-list mt-2 space-y-2 p-2">
							{steps.map((step) => (
								<PlanStep key={step.id} step={step} />
							))}
						</ul>
					)}
				</>
			)}
		</section>
	);
}

export default memo(WorkspacePlanCard);
