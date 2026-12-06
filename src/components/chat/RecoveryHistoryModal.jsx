import "./recoveryHistoryModal.css";
import { TextField, CheckboxField } from "../FormControls.jsx";
import Tooltip from "../Tooltip.jsx";
import React, { useEffect, useRef, useState } from "react";
import { FiChevronDown } from "react-icons/fi";
import { LuHistory, LuPin, LuX, LuFileText } from "react-icons/lu";
import { safetyVerdictInfo, restoreOutcomeMessage } from "../../lib/recoverySafety.mjs";

const KIND_TONE = {
	op: "bg-[var(--accent)]/15 text-[var(--accent-bright)]",
	shell: "bg-[var(--accent)]/15 text-[var(--accent-bright)]",
	mcp: "bg-[var(--accent)]/15 text-[var(--accent-bright)]",
	manual: "bg-[var(--accent)]/15 text-[var(--accent-bright)]",
	"pre-restore": "bg-[var(--surface-hover)] text-[var(--text-secondary)]",
};

const STATUS_TONE = {
	modified: "text-[var(--warning)]",
	created: "text-[var(--accent-bright)]",
	deleted: "text-[var(--error)]",
	renamed: "text-[var(--accent-bright)]",
	unchanged: "text-[var(--text-muted)]",
	conflict: "text-[var(--error)] font-medium",
	unavailable: "text-[var(--text-muted)]",
	unverifiable: "text-[var(--text-muted)]",
};

function formatTime(value) {
	try {
		return new Date(`${String(value).replace(" ", "T")}Z`).toLocaleString();
	} catch {
		return String(value ?? "");
	}
}

function checkpointLabel(entry) {
	if (entry.kind === "pre-restore") return "Before a restore";
	if (entry.kind === "pre-rollback") return "Before a rollback";
	const labels = { write_project_file: "Before writing files", edit_project_files: "Before editing files", apply_patch: "Before applying a patch", delete_project_file: "Before deleting a file", move_project_file: "Before moving files", execute_command: "Before a command", run_tests: "Before running tests" };
	return labels[entry.tool] ?? ({ shell: "Before a command", mcp: "Before an external tool", manual: "Saved restore point", op: "Before a file change" }[entry.kind] ?? "Saved restore point");
}

function changeSummary(entry) {
	if (!entry.changedKinds) return checkpointLabel(entry);
	const kinds = entry.changedKinds;
	const bits = [
		kinds.modified ? `${kinds.modified} modified` : "",
		kinds.created ? `${kinds.created} created` : "",
		kinds.deleted ? `${kinds.deleted} deleted` : "",
		kinds.renamed ? `${kinds.renamed} renamed` : "",
	].filter(Boolean);
	return bits.length ? bits.join(" · ") : checkpointLabel(entry);
}

// Main recovery interface: checkpoint history, per-path detail with compare
// excerpts, preview-then-confirm restoration. Read-only until the user
// confirms; restoration refuses while its run is active.
export default function RecoveryHistoryModal({ sessionId, projectName, running = false, onClose }) {
	const dialogRef = useRef(null);
	const [history, setHistory] = useState(null);
	const [historyCollapsed, setHistoryCollapsed] = useState(() => window.innerWidth < 1100);
	const [selectedId, setSelectedId] = useState(null);
	const [detail, setDetail] = useState(null);
	const [preview, setPreview] = useState(null);
	const [restoreScope, setRestoreScope] = useState('checkpoint');
	const [selectedPaths, setSelectedPaths] = useState([]);
	const restorePaths = restoreScope === 'selected' ? selectedPaths : null;
	const emptyFileSelection = restoreScope === 'selected' && selectedPaths.length === 0;
	const changeSelection = (paths, scope = 'selected') => {
		if (busyRef.current) return;
		setRestoreScope(scope); setSelectedPaths(paths);
		setPreview(null); setConfirming(false); setRiskyConfirmed(false); setNotice('');
	};
	const [force, setForce] = useState(false);
	const [fileQuery, setFileQuery] = useState("");
	const [showUnchanged, setShowUnchanged] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	// Explicit user authorization for a risky-content restore. Never set
	// programmatically: only the checkbox below flips it, and any new basis
	// (selection, flags, preview) clears it.
	const [riskyConfirmed, setRiskyConfirmed] = useState(false);
	// Re-entrancy guard: `busy` state lags rapid double clicks, so the ref
	// is the actual single-flight gate for preview/restore dispatches.
	const busyRef = useRef(false);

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

	const loadHistory = async () => {
		setError("");
		try {
			const value = await window.api.getRecoveryHistory(sessionId, 100);
			setHistory(value);
			if (value.mine.length && !selectedId) setSelectedId(value.mine[0].id);
			else if (!value.mine.length && value.other.length && !selectedId)
				setSelectedId(value.other[0].id);
		} catch (cause) {
			setError(cause?.message ?? String(cause));
		}
	};

	useEffect(() => {
		setHistory(null);
		setSelectedId(null);
		setDetail(null);
		setSelectedPaths([]);
		setRestoreScope('checkpoint');
		setPreview(null);
		setConfirming(false);
		setRiskyConfirmed(false);
		setNotice("");
		loadHistory();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [sessionId]);

	useEffect(() => {
		if (selectedId == null) {
			setDetail(null);
			setPreview(null);
			setConfirming(false);
			setRiskyConfirmed(false);
			return;
		}
		let active = true;
		setDetail(null);
		setSelectedPaths([]);
		setRestoreScope('checkpoint');
		setPreview(null);
		setConfirming(false);
		setRiskyConfirmed(false);
		setError("");
		window.api.getRecoveryDetail(sessionId, selectedId).then(
			(value) => {
				if (active) setDetail(value);
			},
			(cause) => {
				if (active) setError(cause?.message ?? String(cause));
			},
		);
		return () => {
			active = false;
		};
	}, [sessionId, selectedId]);

	const runPreviewWith = async (forceValue) => {
		if (selectedId == null || busyRef.current || emptyFileSelection) return;
		busyRef.current = true;
		setBusy(true);
		setError("");
		setNotice("");
		try {
			setPreview(await window.api.previewRecoveryRestore(sessionId, selectedId, { force: forceValue, paths: restorePaths }));
			// A fresh preview is a new basis: prior authorization lapses.
			setRiskyConfirmed(false);
			setConfirming(false);
		} catch (cause) {
			setError(cause?.message ?? String(cause));
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	const runPreview = async () => runPreviewWith(force);

	const runRestore = async () => {
		if (selectedId == null || busyRef.current || running || emptyFileSelection) return;
		busyRef.current = true;
		setBusy(true);
		setError("");
		setNotice("");
		try {
			// Revalidate before applying: the workspace or the checkpoint may
			// have changed since the preview was taken. Never apply a stale
			// verdict, and never infer consent from an older preview.
			let fresh;
			try {
				fresh = await window.api.previewRecoveryRestore(sessionId, selectedId, { force, paths: restorePaths });
			} catch (cause) {
				setPreview(null);
				setConfirming(false);
				setRiskyConfirmed(false);
				setError(`This checkpoint is no longer available: ${cause?.message ?? String(cause)}`);
				return;
			}
			const freshVerdict = fresh?.safety?.verdict ?? "safe";
			const shownVerdict = preview?.safety?.verdict ?? "safe";
			if (freshVerdict !== shownVerdict) {
				setPreview(fresh);
				setConfirming(false);
				setRiskyConfirmed(false);
				setNotice(
					"The workspace changed since this preview was taken — review the updated preview before confirming. Nothing was restored.",
				);
				return;
			}
			const authorized =
				freshVerdict === "safe" ||
				(freshVerdict === "authorization-required" && riskyConfirmed) ||
				(freshVerdict === "refused" && riskyConfirmed && force);
			if (!authorized) {
				setPreview(fresh);
				setNotice(
					freshVerdict === "safe"
						? "Preview refreshed — review it before confirming. Nothing was restored."
						: "This restore still needs your explicit confirmation below. Nothing was restored.",
				);
				return;
			}
			const result = await window.api.restoreRecoveryCheckpoint(sessionId, selectedId, {
				force,
				allowRisky: riskyConfirmed,
				paths: restorePaths,
			});
			if (result.strategy === "refused" || result.strategy === "authorization-required") {
				// Lost a race between validation and application (or the flags
				// were insufficient): surface the refusal, change nothing else.
				setPreview({ ...(fresh ?? {}), safety: result.safety, strategy: result.strategy });
				setConfirming(false);
				const info = safetyVerdictInfo(result.safety);
				setNotice(
					info != null
						? `${info.title}. ${info.footer}`
						: "Restore was not applied: authorization is still required. No files were changed.",
				);
				return;
			}
			const outcome = restoreOutcomeMessage(result);
			setNotice(outcome.text);
			setConfirming(false);
			setPreview(null);
			setRiskyConfirmed(false);
			await loadHistory();
			if (selectedId != null) {
				try {
					setDetail(await window.api.getRecoveryDetail(sessionId, selectedId));
				} catch {
					/* History refresh is the source of truth. */
				}
			}
		} catch (cause) {
			setError(`Restore failed: ${cause?.message ?? String(cause)}`);
			setConfirming(false);
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	const togglePin = async (entry) => {
		if (busy) return;
		setBusy(true);
		setError("");
		try {
			await window.api.pinRecoveryCheckpoint(sessionId, entry.id, !entry.pinned);
			setDetail(current => current?.id === entry.id ? { ...current, pinned: !entry.pinned } : current);
			await loadHistory();
		} catch (cause) {
			setError(cause?.message ?? String(cause));
		} finally {
			setBusy(false);
		}
	};

	const renderEntry = (entry, other) => (
		<li key={entry.id}>
			<button
				type="button"
				onClick={() => setSelectedId(entry.id)}
				aria-pressed={selectedId === entry.id}
				className="recovery-entry sk-hover-surface flex w-full cursor-pointer items-center gap-2 px-2.5 py-2 text-left"
				aria-current={selectedId === entry.id ? "true" : undefined}
			>
				<span
					className={`shrink-0 ui-radius-control px-1.5 py-0.5 font-mono text-[10px] ${KIND_TONE[entry.kind] ?? KIND_TONE.op}`}
				>
					{entry.kind === "pre-restore" ? "undo" : entry.kind === "op" ? "file" : entry.kind}
				</span>
				<span className="min-w-0 flex-1">
					<span className="block truncate text-xs text-[var(--text-secondary)]">
						{changeSummary(entry)}
					</span>
					<span className="block text-[10px] text-[var(--text-muted)] tabular-nums">
						#{entry.id} · {formatTime(entry.createdAt)}
						{other ? ` · from ${entry.originChat}` : ""}
						{!entry.coverageComplete ? " · partial" : ""}
						{entry.emptyFileCount ? ` · ${entry.emptyFileCount} empty` : ""}
					</span>
				</span>
				{entry.pinned && (
					<LuPin
						aria-label="Pinned checkpoint"
						className="shrink-0 text-[var(--accent)]"
					/>
				)}
			</button>
		</li>
	);

	const visiblePaths = (detail?.paths ?? []).filter(item =>
		(showUnchanged || item.status !== "unchanged") && item.path.toLowerCase().includes(fileQuery.toLowerCase().trim())
	).sort((a, b) => Number(a.status === "unchanged") - Number(b.status === "unchanged") || a.path.localeCompare(b.path));
	const differentCount = (detail?.paths ?? []).filter(item => item.status !== "unchanged").length;
	const previewPaths = (list) => (list ?? []).slice(0, 100).map((item) => item.path ?? item);
	const previewChanged = (preview?.restored ?? []).filter((r) => r.action !== "unchanged");
	const previewUnchanged = (preview?.restored ?? []).length - previewChanged.length;
	const invalidSelection = detail === null && error !== "";
	const restoreBlocked = running || busy || selectedId == null || emptyFileSelection;
	// Safety verdict for the currently displayed preview. Null means safe:
	// the normal flow. Authorization (risky content) and conflict overwrite
	// (force) stay independent decisions — a refused verdict needs both.
	const safetyInfo = safetyVerdictInfo(preview?.safety);
	const confirmRiskyReady = safetyInfo == null || riskyConfirmed;
	const confirmForceReady = safetyInfo?.needsForce ? force : true;
	const confirmBlocked =
		busy || running || selectedId == null || emptyFileSelection || invalidSelection || !confirmRiskyReady || !confirmForceReady;
	const confirmScopePaths = [
		...previewPaths(previewChanged),
		...previewPaths(preview?.removed ?? []),
	].slice(0, 12);
	const confirmScopeExtra =
		previewChanged.length + (preview?.removed ?? []).length - confirmScopePaths.length;

	return (
		<dialog
			ref={dialogRef}
			aria-label="Workspace Recovery history"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) onClose();
			}}
			onClick={(event) => {
				if (event.target === dialogRef.current && !busy) onClose();
			}}
			className="recovery-modal material-dialog sk-surface-floating fixed inset-0 m-auto h-[92dvh] max-h-[92dvh] w-[calc(100%-24px)] max-w-[1480px] overflow-hidden p-0"
		>
			<div className="flex h-full min-h-0 flex-col">
				<header className="recovery-header flex shrink-0 items-center gap-2 px-4 py-3">
					<LuHistory
						aria-hidden="true"
						className="shrink-0 text-[var(--accent)]"
					/>
					<h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
						Workspace Recovery
						{projectName ? (
							<span className="font-normal text-[var(--text-muted)]"> · {projectName}</span>
						) : null}
					</h2>
					<button
						type="button"
						className="recovery-close ui-secondary-button material-control sk-button flex size-7 shrink-0 items-center justify-center cursor-pointer"
						aria-label="Close recovery"
						disabled={busy}
						onClick={() => {
							if (!busy) onClose();
						}}
						autoFocus
					>
						<LuX />
					</button>
				</header>
				<div className="recovery-body flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4 text-xs">
					<details className="recovery-help sk-surface-inset shrink-0 px-3 py-2 text-[var(--text-secondary)]">
						<summary className="cursor-pointer font-medium">How to recover a file</summary>
						<p className="mt-2 leading-relaxed">1. Choose a checkpoint from before the edit or deletion. 2. Find the file and review its saved state. 3. Preview restore, review the affected paths, then confirm.</p>
						<p className="mt-2 leading-relaxed">Checkpoints save the state before an operation. A checkpoint before file creation records that the file did not exist; restoring it removes that file. “Before a restore” saves the state you can return to if you undo that restore.</p>
						<p className="mt-2 leading-relaxed">The list compares saved state with files now. Missing files can be recovered; paths not in the saved state will be removed. Stop the agent before restoring. Newer edits are kept unless you enable overwrite. A restore saves an undo checkpoint first; review any skipped paths afterward.</p>
					</details>
					{error && (
						<p
							role="alert"
							className="text-[var(--error)]"
						>
							{error}
						</p>
					)}
					{notice && (
						<p
							role="status"
							className="ui-radius-control bg-[var(--accent)]/10 px-2.5 py-2 text-[var(--accent-bright)]"
						>
							{notice}
						</p>
					)}
					<button type="button" className="recovery-history-toggle ui-secondary-button material-control sk-button" aria-expanded={!historyCollapsed} onClick={() => setHistoryCollapsed(value => !value)}>{historyCollapsed ? 'Show checkpoint history' : 'Hide checkpoint history'}</button>
                    <div className="recovery-layout" data-history-collapsed={historyCollapsed}>
						<aside
							hidden={historyCollapsed}
							aria-label="Checkpoint history"
							className="recovery-history sk-surface-inset min-h-0 space-y-3 overflow-y-auto p-3"
						>
							{!history ? (
								<p className="text-[var(--text-muted)]">Loading recovery history…</p>
							) : history.mine.length === 0 && history.other.length === 0 ? (
								<p className="text-[var(--text-muted)]">
									No recovery checkpoints yet. They appear automatically once the agent
									changes files in this workspace.
								</p>
							) : (
								<>
									<section aria-label="This chat's checkpoints">
										<h3 className="mb-2 text-xs font-semibold">
											This chat ({history.mine.length})
										</h3>
										{history.mine.length === 0 ? (
											<p className="text-[11px] text-[var(--text-muted)]">
												Nothing captured for this chat yet.
											</p>
										) : (
											<ul className="space-y-1.5">
												{history.mine.map((entry) => renderEntry(entry, false))}
											</ul>
										)}
									</section>
									{history.other.length > 0 && (
										<details
											className="sk-surface-inset px-3 py-2"
											aria-label="Other chats in this workspace"
										>
											<summary className="flex min-h-8 cursor-pointer items-center gap-2 font-medium">
												<FiChevronDown aria-hidden="true" />
												Other chats in this workspace
												<span className="ml-auto text-[var(--text-muted)]">
													{history.other.length}
												</span>
											</summary>
											<ul className="mt-2 space-y-1.5">
												{history.other.map((entry) => renderEntry(entry, true))}
											</ul>
											<p className="mt-2 text-[11px] text-[var(--text-muted)]">
												Restoring these still conflict-checks against current files,
												but they describe another chat's work.
											</p>
										</details>
									)}
								</>
							)}
						</aside>
						{!detail && (
							<p className="p-3 text-[var(--text-muted)]">
								{selectedId == null
									? "Select a checkpoint to review its files."
									: error
										? "Checkpoint details unavailable."
										: "Loading checkpoint details…"}
							</p>
						)}
						{detail && (
							<section
								aria-label="Checkpoint details"
								className="recovery-details sk-surface-panel flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-3"
							>
								<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)] tabular-nums">
									<span>
										Checkpoint #{detail.id} · {checkpointLabel(detail)} ·{" "}
										{formatTime(detail.createdAt)}
									</span>
									{detail.originChat && <span>from {detail.originChat}</span>}
									<Tooltip content="Pins prevent age-based cleanup, but the storage limit can still remove them."><button
										type="button"
										onClick={() => togglePin({ id: detail.id, pinned: detail.pinned })}
										disabled={busy}
										className="ui-secondary-button material-control sk-button px-1.5 py-0.5 font-medium"
									>
										{detail.pinned
											? "Unpin checkpoint"
											: "Pin checkpoint"}
									</button></Tooltip>
								</div>
								{!detail.coverage.complete && (
									<p className="text-[11px] font-medium text-[var(--warning)]">
										Partial capture: {(detail.coverage.skipped ?? []).length} path(s)
										skipped
										{(detail.coverage.excluded ?? []).length
											? `, ${(detail.coverage.excluded ?? []).length} excluded by policy`
											: ""}
										. This checkpoint cannot fully roll back the workspace.
									</p>
								)}
								{(detail.coverage.emptyFiles ?? []).length > 0 && (
									<p className="text-[11px] text-[var(--text-muted)] tabular-nums">
										{(detail.coverage.emptyFiles ?? []).length} recorded file(s){" "}
										{(detail.coverage.emptyFiles ?? []).length === 1 ? "is" : "are"} empty
										{detail.coverage.allEmptyFiles
											? " (every recorded file — treat this checkpoint with suspicion)"
											: ""}
										.
									</p>
								)}
								<p className="text-[11px] text-[var(--text-muted)] tabular-nums">
									{detail.totalPaths} path{detail.totalPaths === 1 ? "" : "s"} recorded
									{detail.truncated ? " (project file list truncated for display)" : ""}.
									{detail.hiddenPaths > 0 &&
										` ${detail.hiddenPaths} generated or dependency paths hidden. Showing project files only.`}
								</p>
								<div className="flex flex-wrap items-center gap-3">
									<TextField type="search" aria-label="Search checkpoint files" placeholder="Find a file…" value={fileQuery} onChange={event => setFileQuery(event.target.value)} className="min-w-40 flex-1" />
									<CheckboxField compact label="Show unchanged paths" checked={showUnchanged} onChange={event => setShowUnchanged(event.target.checked)} />
								</div>
								<p className="text-[11px] text-[var(--text-muted)]">{differentCount} listed paths differ from this saved state. Filters affect the list only; restore scope controls what changes.</p>
								<div className="recovery-selection-controls" aria-label="Restore scope">
 <label><input type="radio" name="recovery-scope" checked={restoreScope === 'checkpoint'} disabled={busy} onChange={() => changeSelection([], 'checkpoint')}/> Entire checkpoint</label>
 <label><input type="radio" name="recovery-scope" checked={restoreScope === 'selected'} disabled={busy} onChange={() => changeSelection([])}/> Selected files only</label>
 {restoreScope === 'selected' && <><span role="status">{selectedPaths.length} selected</span><button type="button" disabled={busy} onClick={() => changeSelection([...new Set([...selectedPaths,...visiblePaths.filter(item => ['file','dir','absent'].includes(item.recorded)).map(item => item.path)])].slice(0,500))}>Select listed files</button><button type="button" disabled={busy || !selectedPaths.length} onClick={() => changeSelection([])}>Clear selection</button><small title="Selections stay selected when filtered out. Up to 500 paths.">Hidden selections are kept · limit 500</small></>}
</div>
<ul className="recovery-paths sk-surface-output min-h-0 flex-1 space-y-2 overflow-auto p-2">
									{visiblePaths.length === 0 && (
										<li className="p-3 text-[var(--text-muted)]">
											No matching differences. Show unchanged paths or clear the search to see more.
										</li>
									)}
									{visiblePaths.map(item => <RecoveryFileEntry key={item.path} item={item} selectable={restoreScope === 'selected'} selected={selectedPaths.includes(item.path)} disabled={busy || (!selectedPaths.includes(item.path) && selectedPaths.length >= 500) || !['file','dir','absent'].includes(item.recorded)} onSelect={checked => changeSelection(checked ? [...selectedPaths,item.path] : selectedPaths.filter(path => path !== item.path))} />)}
								</ul>
								{preview && (
									<div
										className="sk-surface-inset space-y-1 p-2.5 text-[11px]"
										aria-label="Restore preview"
									>
										<p className="font-medium">
											{preview.strategy === "refused"
												? "Preview: restore refused"
												: preview.strategy === "authorization-required"
													? "Preview: restore needs confirmation"
													: preview.complete
														? "Preview: complete restore"
														: "Preview: partial restore"}
											{preview.strategy === "preview" ? " (no changes made)" : ""}
										</p>
										{previewChanged.length > 0 && (
											<p className="text-[var(--text-secondary)]">
												Would restore: {previewPaths(previewChanged).join(", ")}
											</p>
										)}
										{previewUnchanged > 0 && (
											<p className="text-[var(--text-muted)]">
												{previewUnchanged} already matching — no change needed.
											</p>
										)}
										{previewPaths(preview.removed).length > 0 && (
											<p className="text-[var(--text-secondary)]">
												Would remove: {previewPaths(preview.removed).join(", ")}
											</p>
										)}
										{preview.skipped.length > 0 && (
											<p className="text-[var(--warning)]">
												Would skip:{" "}
												{preview.skipped
													.map((s) => `${s.path} (${s.reason})`)
													.join(", ")}
											</p>
										)}
										{safetyInfo && (
											<div
												className={`space-y-1 ui-radius-control border p-2 ${safetyInfo.tone === "refused" ? "border-[var(--error)]/50" : "border-[var(--warning)]/50"}`}
												aria-label="Restore safety verdict"
											>
												<p
													className={`font-medium ${safetyInfo.tone === "refused" ? "text-[var(--error)]" : "text-[var(--warning)]"}`}
												>
													{safetyInfo.title}
												</p>
												<p className="text-[var(--text-secondary)]">
													{safetyInfo.explanation}
												</p>
												{safetyInfo.lines.length > 0 && (
													<ul className="list-disc pl-4 font-mono text-[var(--text-secondary)]">
														{safetyInfo.lines.slice(0, 12).map((line) => (
															<li key={line}>{line}</li>
														))}
													</ul>
												)}
												{safetyInfo.lines.length > 12 && (
													<p className="text-[var(--text-muted)]">
														…and {safetyInfo.lines.length - 12} more.
													</p>
												)}
												<p className="text-[var(--text-muted)]">
													{safetyInfo.footer}
												</p>
												<CheckboxField compact label={<>I authorize exactly this content change{safetyInfo.filesWouldEmpty > 0 && ` (${safetyInfo.filesWouldEmpty} file${safetyInfo.filesWouldEmpty === 1 ? "" : "s"} would become empty)`}. This does not change the overwrite checkbox above.</>} checked={riskyConfirmed}
														onChange={(event) =>
															setRiskyConfirmed(event.target.checked)
														}
														/>
												{safetyInfo.needsForce && (
													<p className="text-[var(--text-secondary)]">
														A refused restore additionally requires the overwrite
														checkbox above — both confirmations are needed.
													</p>
												)}
											</div>
										)}
									</div>
								)}
								{invalidSelection && (
									<p className="text-[11px] text-[var(--error)]">
										This checkpoint cannot be loaded, so restoration is unavailable.
									</p>
								)}
								{running && (
									<p className="text-[11px] text-[var(--text-muted)]">
										Stop the run to enable restoration.
									</p>
								)}
								<div className="recovery-actions">
<CheckboxField compact label={"Overwrite later edits (leave off to keep newer work)"} checked={force}
										onChange={(event) => {
											const next = event.target.checked;
											setForce(next);
											setPreview(null);
											setConfirming(false);
											setRiskyConfirmed(false);
											// The safety verdict depends on the flags: refresh the
											// preview so the panel always describes the current
											// basis instead of vanishing until the next click.
											if (selectedId != null) runPreviewWith(next);
										}}
										/>

									<button
										type="button"
										onClick={runPreview}
										disabled={busy || running || emptyFileSelection}
										className="ui-secondary-button material-control sk-button px-2.5 py-1 text-[11px] font-medium"
									>
										{restoreScope === 'selected' ? 'Preview selected files' : 'Preview restore'}
									</button>

								{!confirming ? (
									<button
										type="button"
										onClick={() => setConfirming(true)}
										disabled={restoreBlocked || invalidSelection}
										className="material-primary sk-button sk-primary px-3 py-1.5 text-[11px] font-semibold"
									>
										{restoreScope === 'selected' ? `Restore ${selectedPaths.length} selected file${selectedPaths.length === 1 ? '' : 's'}…` : 'Restore this checkpoint…'}
									</button>
								) : (
									<div
										className="space-y-2 ui-radius-control border border-[var(--error)]/40 p-2.5"
										role="alertdialog"
										aria-label="Confirm restoration"
									>
										<p className="text-[11px] text-[var(--text-secondary)]">
											Restore{" "}
											{confirmScopePaths.length
												? confirmScopePaths.join(", ")
												: "the selected paths"}
											{confirmScopeExtra > 0 && ` (and ${confirmScopeExtra} more)`} to
											checkpoint #{detail.id}? Current versions are saved as a
											pre-restore point first, but review the preview above — restores
											overwrite files.
										</p>
										<p className="text-[11px] text-[var(--text-muted)] tabular-nums">
											Overwrite conflicts: {force ? "on" : "off"} · Risky content
											authorized:{" "}
											{riskyConfirmed
												? "yes"
												: safetyInfo == null
													? "not needed"
													: "no"}
										</p>
										{safetyInfo && !confirmRiskyReady && (
											<p className="text-[11px] font-medium text-[var(--warning)]">
												Check the authorization box in the preview above first.
											</p>
										)}
										{safetyInfo?.needsForce && !force && (
											<p className="text-[11px] font-medium text-[var(--warning)]">
												This refused restore also needs the overwrite checkbox above.
											</p>
										)}
										<div className="flex gap-2">
											<button
												type="button"
												onClick={() => setConfirming(false)}
												disabled={busy}
												className="ui-secondary-button material-control sk-button px-3 py-1.5 text-[11px] font-medium"
											>
												Cancel
											</button>
											<button
												type="button"
												onClick={runRestore}
												disabled={confirmBlocked}
												className="material-primary sk-button sk-primary px-3 py-1.5 text-[11px] font-semibold"
											>
												{busy ? "Restoring…" : "Confirm restore"}
											</button>
										</div>
									</div>
								)}
                </div>
							</section>
						)}
					</div>
				</div>
			</div>
		</dialog>
	);
}


function RecoveryFileEntry({ item, selectable, selected, disabled, onSelect }) {
 const parts = item.path.split(/[\\/]/);
 const name = parts.pop();
 const folder = parts.join('/');
 const statuses = { deleted: 'Missing now · can recover', created: 'Not in saved state · will remove', modified: 'Different now', unchanged: 'Matches saved state', conflict: 'Needs review', unavailable: 'Not captured', unverifiable: 'Cannot verify' };
 const metadata = item.recorded === 'file' ? `Saved file${item.recordedSize != null ? ` · ${item.recordedSize.toLocaleString()} bytes` : ''}` : item.recorded === 'absent' ? 'Saved state: this path did not exist' : item.recorded === 'dir' ? 'Saved folder' : `Saved state: ${item.recorded}`;
 return <li className="recovery-file-entry">
  <header className="recovery-file-header">{selectable&&<input type="checkbox" aria-label={`Select ${item.path}`} checked={selected} disabled={disabled} onChange={event => onSelect(event.target.checked)}/>}<LuFileText size={17} aria-hidden="true"/><div className="recovery-file-identity"><Tooltip content={item.path}><strong>{name}</strong></Tooltip>{folder&&<div className="recovery-file-folder">{folder}/</div>}<div className="recovery-file-meta">{metadata}</div></div><span className={`recovery-file-status ${STATUS_TONE[item.status] ?? STATUS_TONE.unverifiable}`}>{statuses[item.status] ?? item.status}</span></header>
  {item.reason&&<p className="recovery-file-reason">{item.reason}</p>}
  {item.diff && !item.diff.identical && <details className="recovery-file-comparison" open><summary>Changed content <span>Saved checkpoint compared with your current file</span></summary>
   {item.diff.truncated ? <p className="recovery-file-reason">Preview too large to display. Changed lines: −{item.diff.hunks[0]?.oldCount ?? '?'} / +{item.diff.hunks[0]?.newCount ?? '?'}</p> : (item.diff.hunks ?? []).map((hunk,index)=><div className="recovery-diff-pair" key={index}>
    <div className="recovery-diff-side"><div className="recovery-diff-label"><span>Saved checkpoint</span><small>Content available to restore</small></div><pre>{hunk.oldLines?.length ? hunk.oldLines.join('\n') : '(No lines in saved version)'}</pre></div>
    <div className="recovery-diff-side"><div className="recovery-diff-label"><span>Current file</span><small>Content on disk now</small></div><pre>{hunk.newLines?.length ? hunk.newLines.join('\n') : '(No lines in current version)'}</pre></div>
   </div>)}
  </details>}
 </li>;
}
