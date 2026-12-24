import React from "react";
import Tooltip from "./Tooltip";
import { compactTokenCount } from "../lib/contextDisplay.mjs";

export default function ContextUsage({ palace }) {
	// Primary figure: tokenizer-measured prepared prompt when available,
	// otherwise the legacy DB estimate. Older palace stubs (tests) only
	// provide totalTokens/pluginTokens, which keep working unchanged.
	const hasContext = palace.contextTokens !== undefined;
	const total = hasContext
		? (palace.contextTokens ?? null)
		: palace.totalTokens === null
			? null
			: palace.totalTokens + (palace.pluginTokens || 0);
	const percent = total !== null && palace.limit ? Math.min(100, (total / palace.limit) * 100) : 0;
	const tooltip = palace.error ? "Context usage unavailable"
		: palace.limit && total !== null
			? `${Math.round(percent)}% context used · ${compactTokenCount(total)} / ${compactTokenCount(palace.limit)} tokens${palace.contextMode ? ` · ${palace.contextMode}` : ""}`
			: "Context usage unavailable";

return (
			<Tooltip content={tooltip}>
				<div
					tabIndex={0}
					role="progressbar"
					aria-label="Context usage"
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={palace.limit && total !== null && !palace.error ? Math.round(percent) : undefined}
					aria-valuetext={tooltip}
					className="relative size-7 shrink-0 ui-radius-round text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
				>
					<svg viewBox="0 0 28 28" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
						<circle cx="14" cy="14" r="12" fill="none" stroke="var(--border)" strokeWidth="2" />
						<circle
							cx="14" cy="14" r="12" fill="none"
							stroke="var(--accent)" strokeWidth="2" strokeLinecap="round"
							pathLength="100" strokeDasharray="100"
							strokeDashoffset={100 - (palace.error ? 0 : percent)}
						/>
					</svg>
				</div>
			</Tooltip>
);
}
