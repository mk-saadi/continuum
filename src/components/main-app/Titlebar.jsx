import Tooltip from "../Tooltip.jsx";
import { useEffect, useState } from "react";
import { IoClose } from "react-icons/io5";
import { MdMinimize } from "react-icons/md";
import { RxPanelBottomMinimized } from "react-icons/rx";

export function Titlebar({ children }) {
	const { windowAPI } = window;
	const [fullscreen, setFullscreen] = useState(false);
	const [documentFullscreen, setDocumentFullscreen] = useState(() => !!document.fullscreenElement);
	useEffect(() => {
		let changed = false;
		let disposed = false;
		const unsubscribe = windowAPI?.onFullscreenChanged?.((value) => {
			changed = true;
			setFullscreen(value);
		});
		windowAPI?.isFullscreen?.().then((value) => {
			if (!disposed && !changed) setFullscreen(value);
		}).catch(() => { /* Native state is optional in browser previews. */ });
		const onDocumentFullscreen = () => setDocumentFullscreen(!!document.fullscreenElement);
		document.addEventListener("fullscreenchange", onDocumentFullscreen);
		return () => {
			disposed = true;
			unsubscribe?.();
			document.removeEventListener("fullscreenchange", onDocumentFullscreen);
		};
	}, [windowAPI]);
	const hideWindowControls = fullscreen || documentFullscreen;
	return (
		<div className="material-titlebar app-titlebar sk-toolbar sk-texture-grain sk-drag-region flex h-9 min-h-9 shrink-0 items-center ui-radius-top border-b bg-[var(--surface)]/95 [-webkit-app-region:drag] border-[var(--border)]">
			{children}
			<div className="app-titlebar-drag-space h-full min-w-12 flex-1" aria-hidden="true" />
			<div id="titlebar-right-controls" className="titlebar-panel-controls" />
			<div hidden={hideWindowControls} style={hideWindowControls ? { display: "none" } : undefined} className="app-window-controls flex h-full shrink-0 items-center [-webkit-app-region:no-drag]">
				<Tooltip content="Minimize">
					<button
						className="flex items-center justify-center h-full w-7 ui-radius-control border-0 bg-transparent text-sm leading-normal cursor-pointer transition-colors duration-150 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
						onClick={() => windowAPI?.minimize()}
						aria-label="Minimize"
					>
						<MdMinimize size={18} />
					</button>
				</Tooltip>
				<Tooltip content="Maximize / Restore">
					<button
						className="flex items-center justify-center h-full w-7 ui-radius-control border-0 bg-transparent text-sm leading-normal cursor-pointer transition-colors duration-150 text-[var(--text-secondary)] hover:text-[var(--text-primary)] "
						onClick={() => windowAPI?.maximize()}
						aria-label="Maximize / Restore"
					>
						<RxPanelBottomMinimized />
					</button>
				</Tooltip>
				<Tooltip content="Close">
					<button
						className="flex items-center justify-center h-full w-7 ui-radius-control border-0 bg-transparent text-sm leading-normal cursor-pointer transition-colors duration-150 text-[var(--text-secondary)] hover:text-[var(--on-accent)]"
						onClick={() => windowAPI?.close()}
						aria-label="Close"
					>
						<IoClose />
					</button>
				</Tooltip>
			</div>
		</div>
	);
}
