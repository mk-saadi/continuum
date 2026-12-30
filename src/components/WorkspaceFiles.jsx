import { useActiveEffect } from "../context/ViewActivity.jsx";
import "./workspaceTextSearch.css";
import { TextField, SelectField } from "./FormControls.jsx";
import WorkspaceFileEditor from "./WorkspaceFileEditor.jsx";
import Tooltip from "./Tooltip.jsx";
import WorkspaceChanges, { WORKSPACE_CHANGES } from "./WorkspaceChanges.jsx";
import React, { useEffect, useRef, useState, useMemo } from "react";
import DiffReviewModal from "./chat/DiffReviewModal.jsx";
import {
	FiMoreVertical,
	FiChevronDown,
	FiChevronRight,
	FiFile,
	FiFolder,
	FiRefreshCw,
	FiSearch,
	FiGitBranch,
	FiEdit2,
	FiX,
	FiCornerDownLeft,
} from "react-icons/fi";

function fileLanguage(path) {
	const name = path.split("/").pop().toLowerCase();
	const extension = name.split(".").pop();
	if (/^(dockerfile|containerfile)(\.|$)/.test(name)) return "docker";
	if ([".bashrc", ".zshrc", ".profile"].includes(name)) return "bash";

	return (
		{
			js: "javascript",
			mjs: "javascript",
			cjs: "javascript",
			jsx: "jsx",
			ts: "typescript",
			mts: "typescript",
			cts: "typescript",
			tsx: "tsx",
			json: "json",
			jsonc: "json",
			css: "css",
			scss: "scss",
			less: "less",
			html: "markup",
			htm: "markup",
			xml: "markup",
			svg: "markup",
			md: "markdown",
			mdx: "markdown",
			py: "python",
			pyw: "python",
			sh: "bash",
			bash: "bash",
			zsh: "bash",
			yml: "yaml",
			yaml: "yaml",
			toml: "toml",
			sql: "sql",
			rs: "rust",
			go: "go",
			java: "java",
			c: "c",
			h: "c",
			cpp: "cpp",
			hpp: "cpp",
			cs: "csharp",
			rb: "ruby",
			php: "php",
			swift: "swift",
			kt: "kotlin",
			diff: "diff",
			patch: "diff",
			ini: "ini",
			conf: "ini",
			ps1: "powershell",
			r: "r",
			lua: "lua",
		}[extension] || "text"
	);
}

function Directory({ projectId, path = ".", depth = 0, selectedPath, onSelect, refresh, modified, modifiedFolders, onAction }) {
	const [state, setState] = useState({ loading: true });
	const [expanded, setExpanded] = useState({});

	useActiveEffect(() => {
		let cancelled = false;
		setState({ loading: true });
		Promise.resolve()
			.then(() => {
				if (!window.api?.listWorkspaceDirectory)
					throw new Error("File browsing requires the desktop app.");
				return window.api.listWorkspaceDirectory(projectId, path);
			})
			.then(
				(result) => {
					if (!cancelled) setState(result);
				},
				(error) => {
					if (!cancelled) setState({ error: error.message });
				},
			);
		return () => {
			cancelled = true;
		};
	}, [projectId, path, refresh]);

	if (state.loading || state.error)
		return (
			<p
				role={state.error ? "alert" : "status"}
				className="px-3 py-2 text-xs text-[var(--text-muted)]"
			>
				{state.error || "Loading files…"}
			</p>
		);

	return (
		<ul aria-label={path === "." ? "Workspace files" : path}>
			{state.items.map((item) => (
				<li key={item.path}>
                    <div className="tree-entry relative flex items-center" onContextMenu={event => {
                        event.preventDefault(); event.stopPropagation();
                        const trigger = event.currentTarget.querySelector('[aria-haspopup="listbox"]');
                        if (trigger?.getAttribute('aria-expanded') !== 'true') trigger?.click();
                    }}>
					<Tooltip content={item.path}>
						<button
							type="button"
							aria-label={item.path}
							aria-expanded={item.directory ? !!expanded[item.path] : undefined}
							aria-current={!item.directory && selectedPath === item.path ? "true" : undefined}
							onClick={() =>
								item.directory
									? setExpanded((old) => ({ ...old, [item.path]: !old[item.path] }))
									: onSelect(item.path)
							}
							style={{ paddingLeft: 5 + depth * 14 }}
							className={`workspace-file-row sk-hover-surface flex min-w-0 flex-1 cursor-pointer ui-radius-control items-center gap-2 py-1 pr-8 text-left text-xs hover:bg-[var(--surface-hover)] ${selectedPath === item.path ? "bg-[var(--surface-hover)] text-[var(--accent)]" : ""}`}
						>
							{item.directory ? (
								<>
									{expanded[item.path] ? (
										<FiChevronDown className="shrink-0" />
									) : (
										<FiChevronRight className="shrink-0" />
									)}
									<FiFolder className="shrink-0" />
								</>
							) : (
								<FiFile className="ml-5 shrink-0" />
							)}
							{item.directory && modifiedFolders.has(item.path) && <span className="tree-marker text-[var(--warning)]" aria-label="Contains modifications">•</span>}
                            {!item.directory && modified.has(item.path) && (
								<span
									aria-label="Modified"
									className="tree-marker font-semibold text-[var(--warning)]"
								>
									M
								</span>
							)}
							<span
								className={`truncate ${!item.directory && modified.has(item.path) ? "text-[var(--warning)]" : ""}`}
							>
								{item.name}
							</span>
						</button>
					</Tooltip>
                    <SelectField aria-label={`Actions for ${item.path}`} value="" placeholder="Actions"
                        className="tree-actions absolute right-0 w-7" iconOnly hideChevron bareTrigger icon={<FiMoreVertical />}
                        items={[{ value: "rename", label: "Rename" }, { value: "delete", label: "Delete" }]}
                        onChange={event => onAction(item, event.target.value)} />
                    </div>
					{item.directory && expanded[item.path] && (
						<Directory
							{...{ projectId, selectedPath, onSelect, refresh, modified, modifiedFolders, onAction }}
							path={item.path}
							depth={depth + 1}
						/>
					)}
				</li>
			))}
			{!state.items.length && (
				<li className="px-3 py-2 text-xs text-[var(--text-muted)]">Empty folder</li>
			)}
			{state.truncated && (
				<li className="px-3 py-2 text-xs text-[var(--text-muted)]">
					Showing the first 2,000 entries.
				</li>
			)}
		</ul>
	);
}

function FileSearch({ projectId, selectedPath, onSelect, refresh, onClose, active, onQueryActive }) {
	const [query, setQuery] = useState("");
	const searchInput = useRef(null);
	const [result, setResult] = useState(null);
	const [mode, setMode] = useState("files");
	const [matchCase, setMatchCase] = useState(false);
	const needle = mode === "text" ? query : query.trim();
	const requestKey = JSON.stringify([projectId, needle, refresh, mode, matchCase]);
	const state = result?.key === requestKey ? result : { loading: true, items: [] };
	useEffect(() => {
		if (!needle || !active) return;
		let cancelled = false;
        const requestId = crypto.randomUUID();
        const unsubscribe = window.api?.onWorkspaceSearchProgress?.((data) => {
            if (!cancelled && data.requestId === requestId)
                setResult({ ...data, key: requestKey, loading: true });
        });
		const timer = setTimeout(async () => {
			try {
				const data = await (mode === "text" ? window.api.searchWorkspaceText(projectId, needle, matchCase, requestId) : window.api.searchWorkspaceFiles(projectId, needle, requestId));
				if (!cancelled) setResult({ key: requestKey, ...data });
			} catch (error) {
				if (!cancelled) setResult({ key: requestKey, error: error.message });
			}
		}, 500);
		return () => {
			cancelled = true;
			clearTimeout(timer);
            unsubscribe?.();
		};
	}, [projectId, needle, refresh, active, mode, matchCase]);
	return (
		<>
			<div className="workspace-search-controls border-b border-[var(--border)] px-3 py-2">
                <div className="mb-2 flex items-center gap-1" role="group" aria-label="Search mode">
                    {[["files", "Files"], ["text", "Text"]].map(([value, label]) => <button key={value} type="button" aria-pressed={mode === value} className="material-control sk-button material-fill sk-fill ui-radius-control px-2 py-1 text-xs" onClick={() => setMode(value)}>{label}</button>)}
                    {mode === "text" && <button type="button" aria-label="Match case" title="Match case" aria-pressed={matchCase} className="material-control sk-button material-fill sk-fill ui-radius-control ml-auto px-2 py-1 text-xs" onClick={() => setMatchCase(value => !value)}>Aa</button>}
                </div>
				<TextField
					autoFocus
					type="text"
                    ref={searchInput}
                    className="workspace-search-field"
                    trailingAdornment={query ? <button type="button" aria-label="Clear workspace search" className="mr-2 flex shrink-0 items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]" onClick={() => { setQuery(""); onQueryActive(false); searchInput.current?.focus(); }}><FiX aria-hidden="true" /></button> : null}
					aria-label={mode === "text" ? "Search workspace text" : "Search workspace files"}
					placeholder={mode === "text" ? "Search text in workspace…" : "Search files by name or path…"}
					maxLength={256}
					value={query}
					onChange={(event) => {
						setQuery(event.target.value);
						onQueryActive(!!event.target.value);
					}}
					onKeyDown={(event) => {
						if (event.key === "Escape") {
							event.preventDefault();
							onClose();
						}
					}}
					inputClassName="text-xs"
				/>
			</div>
			{needle && (
				<div
					className="workspace-search-results min-h-0 flex-1 overflow-auto py-1"
					aria-label={mode === "text" ? "Text search results" : "File search results"}
				>
					{state.error ? (
						<p
							role={state.error ? "alert" : "status"}
							className="px-3 py-2 text-xs text-[var(--text-muted)]"
						>
							{state.error || "Searching…"}
						</p>
					) : (
						<>
                            {state.loading && <p role="status" className="px-3 py-2 text-xs text-[var(--text-muted)]">Searching…</p>}
							{mode === "text" && <p role="status" className="px-3 py-1 text-xs text-[var(--text-muted)]">
                                {state.items.reduce((total, item) => total + item.matches.length, 0)} {state.items.reduce((total, item) => total + item.matches.length, 0) === 1 ? "match" : "matches"} in {state.items.length} {state.items.length === 1 ? "file" : "files"}{state.truncated ? " · Limit reached" : ""}
                            </p>}
                            {mode === "text" ? state.items.map(item => (
                                <details key={item.path} open className="workspace-text-group text-xs">
                                    <summary className="workspace-text-file sk-hover-surface">
                                        <FiChevronRight aria-hidden="true" className="workspace-text-chevron" />
                                        <span className="min-w-0 break-all">{item.path}</span>
                                        <span className="shrink-0 text-[var(--text-muted)]">({item.matches.length})</span>
                                    </summary>
                                    {item.matches.map(match => <button type="button" key={`${match.line}:${match.column}`} aria-label={`${item.path}:${match.line}:${match.column}`} className="workspace-text-match sk-hover-surface block w-full truncate text-left font-mono hover:bg-[var(--surface-hover)]" onClick={() => onSelect(item.path, { ...match, query, matchCase })}>
                                        <span className="mr-2 text-[var(--text-muted)]">{match.line}</span>{match.text.slice(0, match.start)}<mark>{match.text.slice(match.start, match.start + match.length)}</mark>{match.text.slice(match.start + match.length)}
                                    </button>)}
                                </details>
                            )) : state.items.map((item) => (
								<button
									key={item.path}
									type="button"
									aria-label={item.path}
									aria-current={selectedPath === item.path ? "true" : undefined}
									onClick={() => onSelect(item.path)}
									className={`workspace-file-row sk-hover-surface flex w-full items-start gap-2 px-3 py-2 text-left text-xs hover:bg-[var(--surface-hover)] ${selectedPath === item.path ? "bg-[var(--surface-hover)] text-[var(--accent)]" : ""}`}
								>
									<FiFile className="mt-0.5 shrink-0" />
									<span className="min-w-0">
										<span className="block truncate">{item.name}</span>
										<span className="block break-all text-[10px] text-[var(--text-muted)]">
											{item.path}
										</span>
									</span>
								</button>
							))}
							<div className="workspace-search-footer">
                            {!state.loading && (mode !== "text" || state.truncated) && <p
								role="status"
								className="px-3 py-2 text-xs text-[var(--text-muted)]"
							>
								{state.truncated
									? (mode === "text" ? "Showing the first 500 matches. Refine your search to see more." : "Search limit reached. Refine your search.")
									: state.items.length
										? `${state.items.length} files found`
										: "No matches."}
							</p>}
							<p className="px-3 pb-2 text-[10px] text-[var(--text-muted)]">
								Dependencies, build folders and symlinks are excluded.
                                {mode === "text" && <> UTF-8 text files up to 8 MB are searched. {state.skipped || 0} files or folders skipped.</>}
							</p>
                            </div>
						</>
					)}
				</div>
			)}
		</>
	);
}

export const WorkspaceFiles = React.memo(function WorkspaceFiles({
	projectId,
	projectName,
	selectedPath,
	onSelect,
	active = true,
}) {
	const [refresh, setRefresh] = useState(0);
	const [action, setAction] = useState(null);
    const [name, setName] = useState("");
    const [actionError, setActionError] = useState("");
    const [busy, setBusy] = useState(false);
    const onAction = (item, kind) => { setAction({ item, kind }); setName(item.name); setActionError(""); };
    async function applyAction(event) {
        event.preventDefault();
        if (busy) return;
        setBusy(true); setActionError("");
        try {
            const { item, kind } = action;
            const result = kind === "rename"
                ? await window.api.renameWorkspaceEntry(projectId, item.path, name)
                : await window.api.deleteWorkspaceEntry(projectId, item.path);
            window.dispatchEvent(new CustomEvent("workspace-entry-changed", { detail: { projectId, oldPath: item.path, newPath: kind === "rename" ? result.path : null } }));
            setRefresh(value => value + 1); setAction(null);
        } catch (error) { setActionError(error.message); }
        finally { setBusy(false); }
    }
	const [searchOpen, setSearchOpen] = useState(false);
	const [searching, setSearching] = useState(false);
	const searchToggle = useRef(null);
	const [modified, setModified] = useState(new Set());
	const [gitSummary, setGitSummary] = useState("");
    const modifiedFolders = useMemo(() => {
        const folders = new Set();
        for (const file of modified) {
            for (let i = file.indexOf("/"); i >= 0; i = file.indexOf("/", i + 1)) {
                folders.add(file.slice(0, i));
            }
        }
        return folders;
    }, [modified]);
    const [hasRepository, setHasRepository] = useState(false);
	useEffect(() => { setGitSummary(""); setModified(new Set()); setSearching(false); setAction(null); setActionError(""); }, [projectId]);
	useActiveEffect(() => {
		let cancelled = false;
		setHasRepository(false);
		window.api.getWorkspaceRepository(projectId).then(
			(result) => {
				if (!cancelled) setHasRepository(result.available);
			},
			() => {},
		);
		return () => {
			cancelled = true;
		};
	}, [projectId, refresh]);

	useActiveEffect(() => {
		let cancelled = false;
		let pending = false;
		if (!active) return;

		async function loadStatus() {
			if (cancelled || document.hidden || pending || !window.api?.getWorkspaceGitStatus) return;
			pending = true;
			try {
				const result = await window.api.getWorkspaceGitStatus(projectId);
				if (!cancelled) {
					setGitSummary(result.connected && result.branch ? `${result.branch} · ${result.changed} changed` : "");
                    const next = new Set(result.connected ? result.modified : []);
					setModified((previous) =>
						previous.size === next.size && [...next].every((path) => previous.has(path))
							? previous
							: next,
					);
				}
			} catch {
				if (!cancelled) { setModified(new Set()); setGitSummary(""); }
			} finally {
				pending = false;
			}
		}

		loadStatus();

		const timer = setInterval(loadStatus, 10000);
		window.addEventListener("focus", loadStatus);
		document.addEventListener("visibilitychange", loadStatus);

		return () => {
			cancelled = true;
			clearInterval(timer);
			window.removeEventListener("focus", loadStatus);
			document.removeEventListener("visibilitychange", loadStatus);
		};
	}, [projectId, refresh, active]);

	return (
		<section
			className="flex h-full min-h-0 flex-col"
			aria-label="File explorer"
		>
			<div className="sidebar-action-row workspace-file-controls shrink-0">
			<div className="flex min-w-0 items-center gap-1 text-xs font-medium">
                <span className="min-w-0 flex-1 truncate text-[var(--text-muted)]" title={gitSummary || projectName}>{gitSummary || projectName || "Files"}</span>
				<div
					role="group"
					aria-label="File actions"
					className="flex shrink-0 items-center gap-1"
				>
					{hasRepository && (
						<Tooltip content="Review all uncommitted changes">
							<button
								type="button"
								onClick={() => onSelect(WORKSPACE_CHANGES)}
								className="ui-secondary-button material-control sk-button flex size-8 shrink-0 cursor-pointer items-center justify-center ui-radius-control"
								aria-label="Review all uncommitted changes"
							>
								<FiGitBranch aria-hidden="true" />
							</button>
						</Tooltip>
					)}
					<Tooltip content="Refresh files">
						<button
							type="button"
							aria-label="Refresh files"
							onClick={() => setRefresh((value) => value + 1)}
							className="ui-secondary-button material-control sk-button flex size-8 shrink-0 cursor-pointer items-center justify-center ui-radius-control"
						>
							<FiRefreshCw />
						</button>
					</Tooltip>
					<Tooltip content="Search files">
						<button
							ref={searchToggle}
							type="button"
							aria-label="Toggle file search"
							aria-expanded={searchOpen}
							aria-pressed={searchOpen}
							onClick={() => {
								setSearchOpen((value) => !value);
								setSearching(false);
							}}
							className="ui-secondary-button material-control sk-button flex size-8 shrink-0 cursor-pointer items-center justify-center ui-radius-control"
						>
							<FiSearch />
						</button>
					</Tooltip>
				</div>
			</div>
			</div>
			{action && <form onSubmit={applyAction} className="border-b border-[var(--border)] p-3 space-y-2 text-xs">
                <p className="break-all">{action.kind === "rename" ? "Rename" : "Move to trash:"} {action.item.path}{action.kind === "delete" && action.item.directory ? " and all its contents?" : ""}</p>
                {action.kind === "rename" && <TextField autoFocus aria-label="New name" value={name} onChange={event => setName(event.target.value)} onKeyDown={event => { if (event.key === "Escape" && !busy) setAction(null); }} />}
                {actionError && <p role="alert">{actionError}</p>}
                <div className="flex gap-2"><button disabled={busy} type="submit" className="material-control sk-button px-2 py-1">{busy ? "Working…" : action.kind === "rename" ? "Rename" : "Move to trash"}</button><button disabled={busy} type="button" onClick={() => setAction(null)}>Cancel</button></div>
            </form>}
            {searchOpen && (
				<FileSearch
					key={projectId}
					projectId={projectId}
					selectedPath={selectedPath}
					onSelect={onSelect}
					refresh={refresh}
					active={active}
					onQueryActive={setSearching}
					onClose={() => {
						setSearchOpen(false);
						setSearching(false);
						searchToggle.current?.focus();
					}}
				/>
			)}

			<div
				className="sidebar-tree min-h-0 flex-1 overflow-auto py-1"
				style={searchOpen && searching ? { display: "none" } : undefined}
			>
				<Directory
					key={projectId}
					{...{ projectId, selectedPath, onSelect, refresh, modified, modifiedFolders, onAction }}
				/>
			</div>
		</section>
	);
});

function UnsupportedFile({ projectId, path }) {
	const [error, setError] = useState("");
	return (
		<div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-[var(--text-muted)]">
			<p>File format not supported</p>
			<button
				type="button"
				className="material-control sk-button material-fill sk-fill ui-radius-control px-4 py-2 cursor-pointer"
				onClick={() =>
					window.api.revealWorkspaceFile(projectId, path).catch((error) => setError(error.message))
				}
			>
				Show in file manager
			</button>
			{error && <p role="alert">{error}</p>}
		</div>
	);
}

function MediaPreview({ state, projectId, path }) {
	const [failed, setFailed] = useState(false);
	if (failed)
		return (
			<UnsupportedFile
				projectId={projectId}
				path={path}
			/>
		);
	return (
		<div className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden p-4">
			{state.kind === "image" ? (
				<img
					src={state.src}
					alt={path}
					onError={() => setFailed(true)}
					className="max-h-full max-w-full object-contain"
				/>
			) : (
				<video
					src={state.src}
					controls
					preload="metadata"
					onError={() => setFailed(true)}
					className="max-h-full max-w-full"
				/>
			)}
		</div>
	);
}

export const WorkspaceFilePreview = React.memo(function WorkspaceFilePreview({
	projectId,
	sessionId,
	running = false,
	path,
	onClose,
	onSelectFile,
	searchLocation,
	onAddToChat,
}) {
	const drafts = useRef({});
    useEffect(() => {
        const changed = ({ detail }) => {
            if (detail.projectId !== projectId) return;
            const remap = old => old === detail.oldPath || old.startsWith(detail.oldPath + "/");
            for (const key of Object.keys(drafts.current)) {
                const [id, file] = JSON.parse(key);
                if (id !== projectId || !remap(file)) continue;
                if (detail.newPath) drafts.current[JSON.stringify([id, detail.newPath + file.slice(detail.oldPath.length)])] = drafts.current[key];
                delete drafts.current[key];
            }
            if (remap(path)) {
                if (detail.newPath) onSelectFile?.(detail.newPath + path.slice(detail.oldPath.length));
                else onClose();
            }
        };
        window.addEventListener("workspace-entry-changed", changed);
        return () => window.removeEventListener("workspace-entry-changed", changed);
    }, [projectId, path, onSelectFile, onClose]);
	const [refresh, setRefresh] = useState(0);
	const requestKey = JSON.stringify([projectId, path, refresh]);
	const [loadedFile, setLoadedFile] = useState(null);
	// Props change before effects run. Never mount an editor for the new path
	// with the previous file's content, which would cache a draft under that path.
	const state = loadedFile?.key === requestKey ? loadedFile.result : { loading: true };
	const [showDiff, setShowDiff] = useState(false);
	const [editMode, setEditMode] = useState(false);
	const [markdownPreview, setMarkdownPreview] = useState(false);
	useEffect(() => setMarkdownPreview(false), [projectId, path, searchLocation]);
	useEffect(() => setEditMode(false), [projectId, path]);
	useEffect(() => { if (searchLocation) setShowDiff(false); }, [searchLocation]);
	const allChanges = path === WORKSPACE_CHANGES;
	const [wrap, setWrap] = useState(false);
	const [repository, setRepository] = useState(null);

	useActiveEffect(() => {
		let cancelled = false;
		setRepository(null);
		Promise.resolve()
			.then(() => window.api.getWorkspaceRepository(projectId))
			.then(
				(result) => {
					if (!cancelled) {
						setRepository({ projectId, available: result.available });
						if (!result.available) setShowDiff(false);
					}
				},
				() => {
					if (!cancelled) {
						setRepository(null);
						setShowDiff(false);
					}
				},
			);
		return () => {
			cancelled = true;
		};
	}, [projectId, refresh]);

	const gitAvailable = repository?.projectId === projectId && repository.available;

	useEffect(() => setShowDiff(false), [projectId, path]);

	useActiveEffect(() => {
		let cancelled = false;
		setLoadedFile({ key: requestKey, result: { loading: true } });
		Promise.resolve()
			.then(() =>
				path === WORKSPACE_CHANGES
					? { loading: true }
					: window.api.readWorkspaceFile(projectId, path),
			)
			.then(
				(result) => {
					if (!cancelled) setLoadedFile({ key: requestKey, result });
				},
				(error) => {
					if (!cancelled) setLoadedFile({ key: requestKey, result: { error: error.message } });
				},
			);
		return () => {
			cancelled = true;
		};
	}, [projectId, path, refresh]);

	const diffPreview = useMemo(
		() => (
			<DiffReviewModal
				key={`${sessionId}:${path}:${refresh}`}
				embedded
				wrap={wrap}
				sessionId={sessionId}
				filePath={path}
				running={running}
				onClose={() => setShowDiff(false)}
			/>
		),
		[sessionId, path, refresh, running, wrap],
	);

	return (
		<section
			aria-label="File preview"
			className="workspace-file-preview flex h-full min-h-0 min-w-0 flex-col text-[var(--text-primary)]"
		>
			<div className={`file-preview-toolbar-anchor shrink-0 flow-root ${editMode && !showDiff && !allChanges && !state.kind && !state.binary && !state.loading && !state.error ? "" : "has-preview-fade"}`}>
			<header className="ui-control-tray file-preview-toolbar shrink-0 items-center text-xs">
				<FiFile className="shrink-0" />
				<Tooltip content={path === WORKSPACE_CHANGES ? "Uncommitted changes" : path}>
					<span className="min-w-0 flex-1 truncate">
						{allChanges ? "Uncommitted changes" : path}
					</span>
				</Tooltip>
				{gitAvailable && !allChanges && (
					<div
						role="group"
						aria-label="Preview mode"
						className="flex shrink-0 items-center gap-1"
					>
						{[
							["File", false],
							["Git diff", true],
						].map(([label, active]) => (
							<button
								key={label}
								type="button"
								aria-pressed={showDiff === active}
								onClick={() => setShowDiff(active)}
								className="ui-secondary-button material-control sk-button flex h-8 cursor-pointer items-center justify-center ui-radius-control px-2.5 text-[11px]"
							>
								{label}
							</button>
						))}
					</div>
				)}
				{!allChanges && /\.(md|markdown|mdown)$/i.test(path || "") && !state.kind && !state.binary && !state.loading && !state.error && (
					<button type="button" aria-label="Preview Markdown" aria-pressed={markdownPreview && !showDiff}
						onClick={() => { setMarkdownPreview(value => showDiff || !value); setEditMode(false); setShowDiff(false); }}
						className="ui-secondary-button material-control sk-button flex h-8 shrink-0 items-center justify-center gap-1 ui-radius-control px-2.5 text-[11px] cursor-pointer">
						{markdownPreview && !showDiff ? "Source" : "Preview"}
					</button>
				)}
				{!allChanges && !state.kind && !state.binary && !state.loading && !state.error && !state.truncated && (
					<button type="button" aria-label="Edit file" aria-pressed={editMode && !showDiff}
						onClick={() => { setEditMode(value => showDiff || !value); setShowDiff(false); setMarkdownPreview(false); }}
						className="ui-secondary-button material-control sk-button flex h-8 shrink-0 items-center justify-center gap-1 ui-radius-control px-2.5 text-[11px] cursor-pointer">
						<FiEdit2 aria-hidden="true" /> Edit
					</button>
				)}

				<div
					role="group"
					aria-label="Preview actions"
					className="flex shrink-0 items-center gap-1"
				>
					<Tooltip content={wrap ? "Disable line wrap" : "Enable line wrap"}>
						<button
							type="button"
							disabled={
								!allChanges &&
								!showDiff &&
								(state.kind || state.binary || state.loading || !!state.error)
							}
							aria-label="Toggle line wrap"
							aria-pressed={wrap}
							onClick={() => setWrap((value) => !value)}
							className="ui-secondary-button material-control sk-button flex size-8 shrink-0 cursor-pointer items-center justify-center ui-radius-control"
						>
							<FiCornerDownLeft />
						</button>
					</Tooltip>
					<button
						type="button"
						aria-label="Refresh preview"
						onClick={() => {
							const key = JSON.stringify([projectId, path]);
							if (
								drafts.current[key]?.dirty &&
								!window.confirm("Discard unsaved edits and reload this file?")
							)
								return;
							delete drafts.current[key];
							setRefresh((value) => value + 1);
						}}
						className="ui-secondary-button material-control sk-button flex size-8 shrink-0 cursor-pointer items-center justify-center ui-radius-control"
					>
						<FiRefreshCw />
					</button>
				</div>
				<button
					type="button"
					aria-label="Close file preview"
					onClick={() => {
						if (
							Object.values(drafts.current).some((draft) => draft.dirty) &&
							!window.confirm("Discard unsaved file edits?")
						)
							return;
						onClose();
					}}
					className="ui-secondary-button material-control sk-button sk-icon-button ui-radius-round file-preview-close flex size-8 shrink-0 cursor-pointer items-center justify-center"
				>
					<FiX />
				</button>
			</header>
			</div>
			{allChanges && gitAvailable ? (
				<WorkspaceChanges
					key={`${sessionId}:${refresh}`}
					sessionId={sessionId}
					refresh={refresh}
					wrap={wrap}
					onOpenFile={onSelectFile || (() => {})}
				/>
			) : showDiff && gitAvailable ? (
				<div className="min-h-0 flex-1">{diffPreview}</div>
			) : state.kind ? (
				<MediaPreview
					key={`${projectId}:${path}:${refresh}`}
					state={state}
					projectId={projectId}
					path={path}
				/>
			) : state.binary ? (
				<UnsupportedFile
					key={`${projectId}:${path}`}
					projectId={projectId}
					path={path}
				/>
			) : state.loading || state.error ? (
				<p
					role={state.error ? "alert" : "status"}
					className="p-4 text-sm text-[var(--text-muted)]"
				>
					{state.error ||
						(state.loading ? "Loading preview…" : "Preview is unavailable for this binary file.")}
				</p>
			) : (
				<>
					{state.truncated && (
						<p
							role="status"
							className="px-3 py-2 text-xs text-[var(--text-muted)]"
						>
							Showing the first 512 KB.
						</p>
					)}
					<WorkspaceFileEditor
						key={`${projectId}:${path}:${refresh}`}
						projectId={projectId}
						path={path}
						searchLocation={searchLocation}
						content={state.content || ""}
						truncated={state.truncated}
						editMode={editMode}
						markdownPreview={markdownPreview}
						onExitPreview={() => setMarkdownPreview(false)}
						wrap={wrap}
						drafts={drafts}
						language={fileLanguage(path)}
						onAddToChat={onAddToChat}
					/>
				</>
			)}
		</section>
	);
});

export function WorkspaceSplit({ children, preview, visible = true }) {
	const root = useRef(null);
	const [width, setWidth] = useState(45);

	function resize(event) {
		event.preventDefault();
		event.currentTarget.setPointerCapture(event.pointerId);
	}

	return (
		<div
			ref={root}
			style={visible ? undefined : { display: "none" }}
			className="workspace-split flex h-full min-h-0 min-w-0 flex-1 overflow-hidden"
		>
			<div className="order-3 flex min-h-0 min-w-0 flex-1">{children}</div>
			{preview && (
				<>
					<div
						role="separator"
						aria-label="Resize chat and file preview"
						aria-orientation="vertical"
						tabIndex={0}
						aria-valuemin={25}
						aria-valuemax={75}
						aria-valuenow={Math.round(width)}
						onKeyDown={(event) => {
							if (["ArrowLeft", "ArrowRight"].includes(event.key)) {
								event.preventDefault();
								setWidth((value) =>
									Math.max(25, Math.min(75, value + (event.key === "ArrowLeft" ? -5 : 5))),
								);
							}
						}}
						onPointerDown={resize}
						onPointerMove={(event) => {
							if (event.currentTarget.hasPointerCapture(event.pointerId)) {
								const bounds = root.current.getBoundingClientRect();
								setWidth(
									Math.max(
										25,
										Math.min(75, ((event.clientX - bounds.left) / bounds.width) * 100),
									),
								);
							}
						}}
						onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)}
						onGotPointerCapture={event => { event.currentTarget.dataset.resizing = "true"; }}
						onLostPointerCapture={event => { delete event.currentTarget.dataset.resizing; }}
						className="ui-resize-divider relative order-2"
					>
					</div>
					<div
						className="workspace-preview-pane relative z-20 order-1 min-h-0 min-w-0 overflow-hidden"
						style={{ flex: `0 0 ${width}%` }}
					>
						{preview}
					</div>
				</>
			)}
		</div>
	);
}
