import React from "react";
import { modelDisplayName } from "../lib/modelDisplay.mjs";
import TurnOutcomes from "./chat/TurnOutcomes.jsx";

// Completed task contributions and review records, scoped to this response.
export default function AdditionalPrompts({ prompts = [], interactions = [], reviews = [] }) {
	const hasPrompts = Array.isArray(prompts) && prompts.length > 0;
	const hasInteractions = Array.isArray(interactions) && interactions.some(
		(entry) => entry && typeof entry === "object",
	);
	const hasReviews = reviews.length > 0;
	if (!hasPrompts && !hasInteractions && !hasReviews) return null;
	return (
		<section
			aria-label="Task activity"
			className="additional-prompts material-chat-detail sk-list mt-3 w-full ui-radius-surface px-3 py-2.5 text-xs leading-relaxed"
		>
			<h3 className="font-semibold text-[var(--text-secondary)]">Task activity</h3>
			{hasPrompts && (
				<section className="mt-2" aria-label="Steer messages">
					<h4 className="text-[11px] font-medium text-[var(--text-muted)]">Steer messages</h4>
					<ol className="mt-1 list-decimal space-y-1 pl-4 text-[var(--text-primary)]">
						{prompts.map((prompt) => (
							<li key={prompt.id} className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
								{prompt.content}
							</li>
						))}
					</ol>
				</section>
			)}
			{hasInteractions && [
				['question', 'Agent questions'], ['mcp', 'MCP registration'], ['skill', 'Skill registration'],
			].map(([kind, heading]) => {
				const entries = interactions.filter(entry => entry?.kind === kind);
				return entries.length > 0 && <section key={kind} aria-label={heading} className="mt-2">
					<h4 className="text-[11px] font-medium text-[var(--text-muted)]">{heading}</h4>
					<TurnOutcomes interactions={entries} />
				</section>;
			})}
			{hasReviews && (
				<section className="mt-2" aria-label="Automatic review history">
					<h4 className="text-[11px] font-medium text-[var(--text-muted)]">Automatic review history</h4>
					<ul className="mt-1 space-y-1 text-[var(--text-secondary)]">
						{reviews.map(item => (
							<li key={item.approvalId} title={item.review?.reason} className="break-words [overflow-wrap:anywhere]">
								<span className="text-[var(--text-primary)]">{item.name?.replace(/_/g, ' ')}{typeof item.args?.operation === 'string' ? ` · ${item.args.operation}` : ''}</span>
								<span> · {item.outcome === 'approved_by_reviewer' ? 'Approved' : item.outcome === 'denied_by_reviewer' ? 'Declined' : item.outcome === 'reviewer_failed' ? 'Unavailable' : 'Decided manually'}</span>
								<span className="text-[var(--text-muted)]"> · {modelDisplayName(item.review?.model).replace(/[-_]+/g, ' ')}{item.worker?.name ? ` · ${item.worker.name}` : ''}</span>
							</li>
						))}
					</ul>
				</section>
			)}
		</section>
	);
}