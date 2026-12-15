import React from "react";
import { FaBars, FaCog, FaSlidersH } from "react-icons/fa";
import { FiSidebar } from "react-icons/fi";
import { LuFolder, LuHouse } from "react-icons/lu";

import { compactTokenCount } from "../../lib/contextDisplay.mjs";
import { useLeftSidebar, useModalActions, useRightSidebar } from "../../context/UIStateContext.jsx";
import Tooltip from "../Tooltip";

export default function Header({
	isSidebarOpen: isSidebarOpenProp,
	onToggleSidebar: onToggleSidebarProp,
	isRightSidebarOpen: isRightSidebarOpenProp,
	onToggleRightSidebar: onToggleRightSidebarProp,
	palace,
	onOpenSettings: onOpenSettingsProp,
	workspace = null,
	pageTitle = "Chat",
	sidebarsDisabled = false,
}) {
	// Chrome state comes from context in the real app; the explicit props remain
	// supported so Header can still be rendered standalone in tests.
	const leftSidebar = useLeftSidebar();
	const rightSidebar = useRightSidebar();
	const modals = useModalActions();
	const isSidebarOpen = !sidebarsDisabled && (isSidebarOpenProp ?? leftSidebar?.open ?? false);
	const onToggleSidebar = onToggleSidebarProp ?? leftSidebar?.toggle;
	const isRightSidebarOpen = !sidebarsDisabled && (isRightSidebarOpenProp ?? rightSidebar?.open ?? false);
	const onToggleRightSidebar = onToggleRightSidebarProp ?? rightSidebar?.toggle;
	const onOpenSettings = onOpenSettingsProp ?? modals?.openSettings;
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

	const button =
		"ui-secondary-button header-icon-button material-control sk-button flex items-center justify-center size-7 cursor-pointer shrink-0";


	return (
		<header className="chat-header material-header relative flex h-9 shrink-0 items-center gap-3 px-3">
			<button
				type="button"
				className={button}
				aria-label="Toggle chat history"
				aria-expanded={isSidebarOpen}
				aria-pressed={isSidebarOpen}
				aria-controls="chat-sidebar"
				disabled={sidebarsDisabled}
                onClick={sidebarsDisabled ? undefined : onToggleSidebar}
			>
				<FaBars />
			</button>

			{workspace ? (
				<div className="flex min-w-0 items-center gap-1.5">
					<Tooltip content="Workspace Home">
						<button
							type="button"
							className="ui-secondary-button header-icon-button material-control sk-button flex items-center justify-center size-7 shrink-0 cursor-pointer"
							aria-label="Workspace Home"
							onClick={workspace.onOpenHome}
						>
							<LuHouse className="size-3.5" />
						</button>
					</Tooltip>
					{workspace.name && (
						<>
							<Tooltip content="Open workspace">
								<button
									type="button"
									className="ui-secondary-button material-control sk-button flex min-h-7 min-w-0 max-w-44 cursor-pointer items-center gap-1.5 px-1.5 py-1 text-xs text-[var(--text-primary)] max-[700px]:max-w-24"
									aria-label="Open workspace"
									onClick={workspace.onOpenWorkspace}
								>
									<LuFolder className="size-3.5 shrink-0" />
									<span className="truncate">{workspace.name}</span>
								</button>
							</Tooltip>
						</>
					)}
				</div>
			) : (
				<span className="truncate text-xs font-medium text-[var(--text-primary)]">{pageTitle}</span>
			)}

			<div className="flex-1" />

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
			<button type="button" className={button} aria-label="Toggle work panel" onClick={() => window.dispatchEvent(new Event("continuum:toggle-browser"))}><FiSidebar /></button>
			<button
				type="button"
				className={button}
				aria-label="Open settings"
				onClick={onOpenSettings}
			>
				<FaCog />
			</button>
			<button
				type="button"
				className={button}
				aria-label="Toggle chat controls"
				aria-expanded={isRightSidebarOpen}
				aria-pressed={isRightSidebarOpen}
				aria-controls="right-sidebar"
				disabled={sidebarsDisabled}
                onClick={sidebarsDisabled ? undefined : onToggleRightSidebar}
			>
				<FaSlidersH />
			</button>
		</header>
	);
}
