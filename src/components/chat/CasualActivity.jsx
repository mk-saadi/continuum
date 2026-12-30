import React from "react";
import { FiChevronDown, FiLoader, FiActivity } from "react-icons/fi";
import { useRowUiState } from "../../hooks/useRowUiState.js";
import { classifyStep, toolDisplayName } from "../../lib/executionEvents.mjs";
import ThoughtBlock from "../ThoughtBlock.jsx";
import ToolEventCard from "./ToolEventCard.jsx";

// Keep the transcript available without letting execution logs dominate a reply.
// Interactive questions and approvals remain outside this disclosure.
export default function CasualActivity({
	stateKey,
	steps,
	toolCalls,
	thinking,
	thinkingDuration,
	streaming,
	interrupted,
	renderStep,
	liveText,
}) {
	const [expanded, setExpanded] = useRowUiState(`casual-activity:${stateKey}`, false);
	// Only retain detail rows while open. Questions and approval blocks always
	// stay reachable, even while a reply is streaming behind the disclosure.
	const { activity, interactive, count, failed, latest, running, hasActivity } = React.useMemo(() => {
		const activity = [], interactive = [];
		let count = 0, failed = 0, latest, running = false;
		function visit(step) {
			const tool = step.type === "tool_call";
			const status = tool ? classifyStep(step).key : null;
			if (tool && (["ask_user", "propose_skill"].includes(step.toolName) || status === "blocked")) {
				interactive.push(step);
				return;
			}
			if (tool) count++;
			if (status === "failed") failed++;
			latest = step;
			running = status === "running";
			if (expanded) activity.push(step);
		}
		if (steps?.length) steps.forEach(visit);
		else {
			if (thinking) visit({type:"thought", content:thinking,
				durationMs: thinkingDuration == null ? undefined : thinkingDuration * 1000});
			for (const call of toolCalls || []) {
				visit({...call, type:"tool_call", toolName:call.toolName || call.function?.name});
			}
		}
		return {activity, interactive, count, failed, latest, running, hasActivity: !!latest};
	}, [steps, toolCalls, thinking, thinkingDuration, expanded]);
	const label = streaming
		? running
			? `${toolDisplayName(latest)}…`
			: "Working…"
		: interrupted
			? "Activity interrupted"
			: "Activity";
	return (
		<>
			{(hasActivity || liveText) && (
				<details
					open={expanded}
					onToggle={(event) => setExpanded(event.currentTarget.open)}
					className="group/casual-activity mb-3 min-w-0"
					aria-label="Reply activity"
				>
					<summary className="text-xs text-[var(--text-muted)] flex w-fit max-w-full cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 ui-radius-control py-1.5 focus-visible:outline-2 focus-visible:outline-[var(--accent)] hover:text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
						{streaming ? (
							<FiLoader
								aria-hidden="true"
								className="shrink-0 animate-spin motion-reduce:animate-none"
							/>
						) : (
							<FiActivity
								aria-hidden="true"
								className="shrink-0"
							/>
						)}
						<span role="status">{label}</span>
						{count > 0 && (
							<span>
								· {count} {count === 1 ? "action" : "actions"}
							</span>
						)}
						{failed > 0 && <span>· {failed} failed</span>}

						<FiChevronDown
							aria-hidden="true"
							className="shrink-0 -rotate-90 transition-transform group-open/casual-activity:rotate-0"
						/>
					</summary>
					{expanded && (
						<div
							className="mt-2 flex min-w-0 flex-col gap-2 border-l border-[var(--subtle-border)] pl-3 pr-1"
							aria-label="Activity details"
						>
							{activity.map((step, index) =>
								step.type === "model_switch" ? (
                  <div key={step.id ?? index} className="my-3 w-full border-y border-[var(--subtle-border)] py-3 text-sm">
                    Switched model · {step.fromModel} → {step.toModel}
                  </div>
                ) : step.type === "text" ? renderStep(step, index) : step.type === "thought" ? (
									<ThoughtBlock
										key={step.id ?? index}
										content={step.content}
										durationMs={step.durationMs}
										compact
									/>
								) : (
									<ToolEventCard
										key={step.id ?? index}
										step={step}
										compact
									/>
								),
							)}
							{liveText && <div aria-label="Live activity text">{liveText}</div>}
						</div>
					)}
				</details>
			)}
			{interactive.length > 0 && (
				<div className="mb-3 space-y-2">{interactive.map(renderStep)}</div>
			)}
		</>
	);
}
