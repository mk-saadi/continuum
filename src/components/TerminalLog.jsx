import { useViewActive } from "../context/ViewActivity.jsx";
import React, { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { LuTerminal } from "react-icons/lu";
import { formatEngineLogs, engineLogTime } from "../lib/engineLogFormat.mjs";
import "./engineLog.css";
import { terminalLogStore } from "../lib/terminalLogStore.mjs";
import { SettingsButton, SettingsCard, SettingsStatus } from "./settings/SettingsSection";

const noopSubscribe = () => () => {};

// Subscribes to the terminal-log store. Only the component calling this hook
// re-renders when engine output arrives — the state no longer lives in
// AppContent, so unrelated tabs, chats, and the shell are untouched.
export function useTerminalLog(active = true) {
	// An inactive consumer keeps the last known snapshot but is not notified,
	// so a hidden log panel costs nothing while the engine is running.
	active = useViewActive() && active;
	const lines = useSyncExternalStore(
		active ? terminalLogStore.subscribe : noopSubscribe,
		terminalLogStore.getSnapshot,
		terminalLogStore.getSnapshot,
	);
	return { lines, clear: terminalLogStore.clear };
}
export default function TerminalLog({ engineRunning, serverPort, serverError, active = true }) {
	// The log view is the most expensive consumer in the app: the store keeps
	// up to 2,000 lines and a burst of engine output re-renders every one of
	// them. When the panel is not the visible one it must not subscribe at
	// all, or a hidden Usage tab keeps re-rendering the whole modal forever.
	const log = useTerminalLog(active);
	const rows = useMemo(() => formatEngineLogs(log.lines), [log.lines]);
	// The scroll container and the pin state live in refs so output bursts
	// never trigger extra re-renders: we only mutate scrollTop imperatively.
	const scrollRef = useRef(null);
	const pinnedRef = useRef(true);

	useEffect(() => {
		// New output (or first mount) snaps the view to the bottom, but only
		// while the user has not scrolled up to read history.
		const el = scrollRef.current;
		if (el && pinnedRef.current) {
			el.scrollTop = el.scrollHeight;
		}
	}, [log.lines]);

	const handleScroll = () => {
		const el = scrollRef.current;
		if (!el) return;
		// A few pixels of tolerance absorb sub-pixel rounding when the view is
		// exactly at the bottom; anything further up means the user read history.
		pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 4;
	};

	const handleClear = () => {
		// Clearing resets the log, so the view is back at "latest" again.
		pinnedRef.current = true;
		log.clear();
	};
	return (
		<SettingsCard
			icon={LuTerminal}
			title="Engine logs"
			action={
			<SettingsButton
				onClick={handleClear}
			>
					Clear logs
				</SettingsButton>
			}
		>
			<SettingsStatus
				active={engineRunning}
				pulse={engineRunning}
				className="mb-3 text-[var(--text-secondary)]"
			>
				{engineRunning ? (serverPort ? `Engine running on port ${serverPort}` : "Engine running") : "Engine stopped"}
			</SettingsStatus>
			{serverError && (
				<p
					role="alert"
					className="mb-3 text-[11px] font-medium leading-relaxed text-[var(--error)]"
				>
					{serverError}
				</p>
			)}
			<div
				aria-label="Terminal output"
				ref={scrollRef}
				onScroll={handleScroll}
				className="sk-surface-output h-[45vh] select-text overflow-auto ui-radius-control border border-[var(--border)] bg-[var(--terminal)] p-3 font-mono text-[11px] leading-relaxed text-[var(--terminal-text)]"
			>
				{!log.lines.length
					? "No output yet. Load a model to see logs."
					: rows.map((line, index) => (
                <div key={index} className="engine-log-row" data-level={line.level.toLowerCase()}>
                  <time className="engine-log-time" dateTime={Number.isFinite(line.timestamp) ? new Date(line.timestamp).toISOString() : undefined}>{engineLogTime(line.timestamp)}</time>
                  <span className="engine-log-level">[{line.level}]</span>
                  <span className="engine-log-message">{line.text || '\u00a0'}</span>
                </div>
              ))}
			</div>
		</SettingsCard>
	);
}
