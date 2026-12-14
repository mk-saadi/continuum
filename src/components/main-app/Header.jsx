import React, { useState } from "react";
import { FaBars, FaCog, FaEject, FaPlay, FaSlidersH } from "react-icons/fa";
import { FiGlobe, FiChevronDown } from "react-icons/fi";
import { LuFolder, LuHouse } from "react-icons/lu";

import { compactTokenCount } from "../../lib/contextDisplay.mjs";
import { useLeftSidebar, useModalActions, useRightSidebar } from "../../context/UIStateContext.jsx";
import { headerModelName } from "../../lib/headerModelName.mjs";
import ModelLoadProgress from "../ModelLoadProgress.jsx";
import Tooltip from "../Tooltip";

export default function Header({
	isSidebarOpen: isSidebarOpenProp,
	onToggleSidebar: onToggleSidebarProp,
	isRightSidebarOpen: isRightSidebarOpenProp,
	onToggleRightSidebar: onToggleRightSidebarProp,
	modelName,
	modelId,
	isCloud = false,
	engineRunning,
	contextStatus,
	loadWarning = null,
	loadProgress = 0,
	onOpenModels: onOpenModelsProp,
	onUnloadModel,
	onLoadModel,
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
	const onOpenModels = onOpenModelsProp ?? modals?.openModelSelector;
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

	const [ejecting, setEjecting] = useState(false);
	const [starting, setStarting] = useState(false);
	const loading = !isCloud && ["loading", "warming"].includes(contextStatus);
	const canEject = !isCloud && engineRunning && !!modelId && typeof onUnloadModel === "function";
	const canLoad = !isCloud && !engineRunning && !!modelId && typeof onLoadModel === "function";
	const loadModel = async () => {
		if (!canLoad || starting || loading) return;
		setStarting(true);
		try { await onLoadModel(modelId); }
		finally { setStarting(false); }
	};
	const ejectModel = async () => {
		if (!canEject || ejecting) return;
		setEjecting(true);
		try {
			await onUnloadModel(modelId);
		} catch {
			// The App-level handler already reports the failure; the status
			// event remains the source of truth for whether the model unloaded.
		} finally {
			setEjecting(false);
		}
	};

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

			{/* Absolutely centered relative to the whole header, not the remaining flex space */}
			<div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 px-32 max-[600px]:px-20">
				<button
					type="button"
					onClick={onOpenModels}
					className="ui-secondary-button material-control sk-button pointer-events-auto group relative overflow-hidden flex min-w-0 max-w-md items-center gap-2 px-4 py-1 text-xs cursor-pointer"
					aria-label="Select or load model"
					aria-haspopup="dialog"
				>
					<span
						className={`size-2 shrink-0 ui-radius-round ${engineRunning ? "bg-[var(--accent)]" : "bg-[var(--text-muted)]"}`}
					/>
					<span className="truncate">{headerModelName(modelId, modelName)}</span>
					{!isCloud && !engineRunning && !loading && modelName && (
						<span className="shrink-0 text-[10px] text-[var(--text-muted)]">Not loaded</span>
					)}
					{isCloud && (
						<span className="shrink-0 text-[10px] text-[var(--text-secondary)]">Cloud</span>
					)}
					{!isCloud && (engineRunning || loading) && (
						<span
							role="status"
							className="shrink-0 text-[10px] text-[var(--text-secondary)]"
						>
							{contextStatus === "ready"
								? "Ready"
								: contextStatus === "warming"
									? "Warming up context..."
									: contextStatus === "warmup-failed"
										? "Warmup failed"
										: "Loading model..."}
						</span>
					)}
					{!isCloud && engineRunning && loadWarning && (
						<Tooltip content={loadWarning}>
							<span
								role="status"
								aria-label="Partial GPU offload"
								className="shrink-0 text-[10px] font-medium text-[var(--error)]"
							>
								CPU offload
							</span>
						</Tooltip>
					)}
					{loading && <ModelLoadProgress progress={loadProgress} label={contextStatus === "warming" ? "Warming up model" : "Loading model"} className="absolute bottom-0 left-0 right-0" />}
					<span
						aria-hidden="true"
					>
						<FiChevronDown />
					</span>
				</button>
				{canLoad && (
					<Tooltip content={starting || loading ? "Loading model..." : "Load model"}>
						<button type="button" onClick={loadModel} disabled={starting || loading}
							className={`${button} pointer-events-auto disabled:cursor-not-allowed disabled:opacity-40`}
							aria-label="Load model" aria-busy={starting || loading}>
							<FaPlay className="size-3.5" aria-hidden="true" />
						</button>
					</Tooltip>
				)}
				{canEject && (
					<Tooltip content={ejecting ? "Unloading model..." : "Unload model"}>
						<button
							type="button"
							onClick={ejectModel}
							disabled={ejecting}
							className={`${button} pointer-events-auto disabled:cursor-not-allowed disabled:opacity-40`}
							aria-label="Unload model"
						>
							<FaEject className="size-3.5" aria-hidden="true" />
						</button>
					</Tooltip>
				)}
			</div>

			{/* Spacer to keep the right-side group pushed right, now that the center div is absolute */}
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
			<button type="button" className={button} aria-label="Toggle browser" onClick={() => window.dispatchEvent(new Event("continuum:toggle-browser"))}><FiGlobe /></button>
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
