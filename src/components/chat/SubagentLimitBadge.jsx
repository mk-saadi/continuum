import { useActiveEffect } from "../../context/ViewActivity.jsx";
import Tooltip from "../Tooltip.jsx";
import React, { useState } from "react";
import { subagentLimitNotice } from "../../lib/subagentDisplay.mjs";

// Small amber label beside "Show sub-agent activity" when the child stopped
// on a tool-call, model-request, or parent-run limit. Fetches the saved
// transcript once; renders nothing while loading or when no limit was hit.
export default function SubagentLimitBadge({ childSessionId }) {

	const [notice, setNotice] = useState(null);
	useActiveEffect(() => {
		if (typeof childSessionId !== "string" || !childSessionId) return;
		let active = true;
		window.api?.getChildTranscript?.(childSessionId, { summaryOnly: true })
			.then((transcript) => {
				if (active) setNotice(subagentLimitNotice(transcript));
			})
			.catch(() => {
				if (active) setNotice(null);
			});
		return () => {
			active = false;
		};
	}, [childSessionId]);
	if (!notice) return null;
	return (
		<Tooltip content={notice}>
			<span
				className="shrink-0 ui-radius-control bg-[var(--warning)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--warning)]"
			>
				Limit hit — raise in Settings › Agents &amp; Skills › Custom hard limits
			</span>
		</Tooltip>
	);
}
