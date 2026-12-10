import ChatListEmpty from "./ChatListEmpty.jsx";
import { useAppToast, useToastMessage } from "../hooks/useAppToast.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	FiActivity,
	FiCheck,
	FiChevronDown,
	FiChevronRight,
	FiClock,
	FiEdit2,
	FiDownload,
	FiFolder,
	FiFolderPlus,
	FiLoader,
	FiMessageSquare,
	FiMoreHorizontal,
	FiPlus,
	FiStar,
	FiSearch,
	FiTrash2,
} from "react-icons/fi";

import { getRecentSessions } from "../lib/sidebarHistory.mjs";
import { LuX } from "react-icons/lu";
import Tooltip from "./Tooltip";
import { SelectField, TextField, RadioField } from "./FormControls";

const UNASSIGNED = "Uncategorized";
const DRAG_TYPE = "application/x-chat-session";
const FOLDER_DRAG_TYPE = "application/x-chat-folder";
const buttonStyle =
	"material-list-item sk-list-row flex items-center gap-2 ui-radius-control px-3 py-1 cursor-pointer text-sm disabled:cursor-default disabled:opacity-40";
const tokenFormatter = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function ActionDialog({ action, folders, busy, disabled, error, onClose, onSubmit }) {
	const dialog = useRef(null);
	const [value, setValue] = useState(
		action.kind === "Export Chat..."
			? "json"
			: action.kind === "Rename Folder" ? action.folderName : action.kind === "Rename"
				? action.session.title || ""
				: action.kind === "Move to Folder"
					? action.session.folder_name || UNASSIGNED
					: "",
	);
	useEffect(() => {
		const element = dialog.current;
		element.showModal();
		return () => element.close();
	}, []);

	return createPortal(
		<dialog
			ref={dialog}
			aria-labelledby="chat-action-title"
			className="chat-action-modal material-dialog sk-window sk-dialog m-auto w-[min(420px,calc(100vw-32px))] max-h-[85dvh] overflow-auto p-5"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) onClose();
			}}
		>
			<form
				className="grid gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					onSubmit(value.trim());
				}}
			>
				<div className="flex items-center justify-between gap-3 mb-2!">
					<h2
						id="chat-action-title"
						className="text-sm font-semibold"
					>
						{action.kind}
					</h2>
					<button
						type="button"
						className="chat-action-close ui-secondary-button material-control sk-button flex size-7 shrink-0 items-center justify-center cursor-pointer"
						aria-label="Close dialog"
						disabled={busy}
						onClick={onClose}
					>
						<LuX />
					</button>
				</div>
				{action.kind === "Export Chat..." ? (
					<fieldset
						disabled={busy || disabled}
						className="space-y-2"
					>
						<legend className="mb-2 text-sm">
							Export “{action.session.title || "Untitled chat"}”
						</legend>
						<p className="mb-3 text-xs text-[var(--text-muted)]">
							Includes all saved messages, metadata, and regenerated replies.
						</p>
						{[
							["json", "JSON"],
							["markdown", "Markdown"],
							["text", "Plain Text"],
						].map(([format, label]) => (
							<RadioField key={format} label={label} name="export-format" value={format}
								checked={value === format} disabled={busy || disabled} onChange={() => setValue(format)} />
						))}
					</fieldset>
				) : action.kind === "Delete Folder" ? (
                    <p className="text-sm text-[var(--text-secondary)]">Permanently delete folder “{action.folderName}” and all chats within it? All messages and chat data in this folder will also be deleted. This cannot be undone.</p>
                ) : action.kind === "Delete" ? (
					<p className="text-sm text-[var(--text-secondary)]">
						Delete “{action.session.title || "Untitled chat"}” and all its messages?
					</p>
				) : action.kind === "Move to Folder" ? (
					<fieldset
						disabled={busy || disabled}
						className="max-h-72 space-y-1 overflow-y-auto"
					>
						<legend className="mb-2 text-xs text-[var(--text-muted)]">
							Choose a destination for “{action.session.title || "Untitled chat"}”
						</legend>
						{[...folders, UNASSIGNED].map((name) => (
							<RadioField key={name} label={name === UNASSIGNED ? "Chats (unassigned)" : name}
								icon={name === UNASSIGNED ? <FiMessageSquare /> : <FiFolder />}
								name="destination" value={name} checked={value === name} disabled={busy || disabled}
								onChange={() => setValue(name)} />
						))}
					</fieldset>
				) : (
					<input
						autoFocus
						required
						aria-label={(action.kind === "New Folder" || action.kind === "Rename Folder") ? "Folder name" : "Chat name"}
						value={value}
						disabled={busy || disabled}
						onChange={(event) => setValue(event.target.value)}
						placeholder={(action.kind === "New Folder" || action.kind === "Rename Folder") ? "Folder name" : "Chat name"}
						className="chat-action-input material-well sk-well w-full px-3 py-2 text-xs"
					/>
				)}

				<div className="flex justify-end gap-2">
					<button
						type="button"
						className="ui-secondary-button material-control sk-button cursor-pointer px-3 py-1.5 text-xs font-medium"
						disabled={busy}
						onClick={onClose}
					>
						Cancel
					</button>
					<button
						className={`${(action.kind === "Delete" || action.kind === "Delete Folder") ? "ui-secondary-button material-control sk-button material-control--danger" : "material-primary sk-button sk-primary"} px-3 py-1.5 text-xs font-medium cursor-pointer`}
						disabled={busy || disabled || (!["Delete", "Delete Folder"].includes(action.kind) && !value.trim())}
					>
						{busy
							? "Saving…"
							: action.kind === "Export Chat..."
								? "Export"
								: action.kind === "Move to Folder"
									? "Move chat"
									: action.kind === "New Folder"
										? "Create folder"
										: action.kind === "Delete Folder" ? "Delete folder and chats" : action.kind === "Delete"
											? "Delete chat"
											: "Save"}
					</button>
				</div>
			</form>
		</dialog>,
		document.body,
	);
}

function SessionRow({ choose, session, locked, activeId, closeMenu, openMenu, menu, onLoad, setDropTarget }) {
	return (
		<div
			key={session.id}
			data-session-id={session.id}
			draggable={!locked}
			onDragStart={(event) => {
				if (locked) {
					event.preventDefault();
					return;
				}
				closeMenu();
				event.dataTransfer.setData(DRAG_TYPE, session.id);
				event.dataTransfer.effectAllowed = "move";
			}}
			onDragEnd={() => setDropTarget(null)}
			onContextMenu={(event) =>
				openMenu(event, session, event.currentTarget.querySelector('button[aria-haspopup="listbox"]'))
			}
			aria-current={activeId === session.id ? "true" : undefined}
			className="history-chat-row sk-hover-surface material-list-item sk-list-row group relative flex items-center ui-radius-control py-1"
		>
			<Tooltip content={session.title || "Untitled chat"}>
				<button
					className="min-w-0 flex-1 truncate ui-radius-control py-0 pl-3 pr-1 text-left text-[12px]! focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:opacity-50 cursor-pointer"
					aria-current={activeId === session.id ? "page" : undefined}
					aria-label={session.title || "Untitled chat"}
					onMouseDown={(event) => {
						if (event.button === 1) event.preventDefault();
					}}
					onAuxClick={(event) => {
						if (event.button !== 1) return;
						event.preventDefault();
						closeMenu();
						onLoad(session.id, { newTab: true });
					}}
					onClick={() => {
						closeMenu();
						onLoad(session.id);
					}}
				>
					{session.title || "Untitled chat"}
				</button>
			</Tooltip>
			<Tooltip content={`${(session.total_tokens || 0).toLocaleString()} estimated tokens in saved messages`}>
				<span
					className="history-token-count shrink-0 block group-hover:invisible group-focus-within:invisible text-[12px] tabular-nums text-[var(--text-muted)] pr-1.5"
				>
					{tokenFormatter.format(session.total_tokens || 0)} tokens
				</span>
			</Tooltip>
			<SelectField
				className="history-action-select absolute right-1 inset-y-0 w-5 flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
				aria-label={`Actions for ${session.title || "Untitled chat"}`}
				iconOnly hideChevron bareTrigger icon={<FiMoreHorizontal />} placeholder="Chat actions" value=""
				menuMinWidth={180} disabled={locked}
				items={[[FiStar,session.is_pinned ? "Unpin" : "Pin"],[FiEdit2,"Rename"],[FiFolder,"Move to Folder"],[FiDownload,"Export Chat..."],[FiTrash2,"Delete"]].map(([Icon,kind])=>({value:kind,label:kind,icon:<Icon className={kind === "Delete" ? "text-[var(--error)]" : ""} />}))}
				onChange={event => choose(event.target.value, session)}
			/>
		</div>
	);
}

export default function ChatHistory({
	groups,
	activeId,
	disabled,
	isOpen = true,
	onLoad,
	onNew,
	onAction,
	mode = "casual",
	embedded = false,
	workspaceName = null,
	workspaceId = null,
	workspaceChatCount = null,
	onNewWorkspaceChat = null,
	canCreateWorkspaceChat = false,
	showRecents = false,
	onTasks = null,
	tasksActive = false,
}) {
	const [search, setSearch] = useState("");
    const [pages, setPages] = useState({});
    const [pageBusy, setPageBusy] = useState(null);
    const [searchGroups, setSearchGroups] = useState(null);
    const scopeKey = `${mode}:${workspaceId ?? ""}:${search.trim()}`;
    const liveScope = useRef(scopeKey); liveScope.current = scopeKey;
    const initialPageKey = JSON.stringify(groups.map(group => [group.folder_name, group.totalCount,
        group.sessions.map(row => [row.id, row.title, row.last_active_at, row.sidebarPinned, row.is_pinned])]));
    useEffect(() => { setPages({}); }, [initialPageKey, scopeKey]);
    useEffect(() => {
        let active = true;
        setSearchGroups(null);
        if (!search.trim() || !window.memoryPalace?.getSidebarSessions) return;
        const timer = setTimeout(() => {
            window.memoryPalace.getSidebarSessions({ query: search.trim() }).then(result => {
                if (active) setSearchGroups(result.map(group => ({ ...group,
                    sessions: group.sessions.filter(row => mode === "workspace" ? row.project_id === workspaceId : !row.project_id),
                    totalCount: group.countsByProject?.[mode === "workspace" ? workspaceId : ""] ?? 0,
                })));
            }).catch(error => { if (active) setError(error.message); });
        }, 150);
        return () => { active = false; clearTimeout(timer); };
    }, [scopeKey]);
    const listing = searchGroups ?? groups;
    async function loadMore(group) {
        if (pageBusy) return;
        if (!window.memoryPalace?.getFolderPage) {
            setError("Chat pagination is unavailable. Restart Continuum to load the updated desktop bridge.");
            return;
        }
        const scope = scopeKey;
        const last = group.sessions.at(-1);
        setPageBusy(group.folder_name);
        try {
            const result = await window.memoryPalace.getFolderPage({ folderName: group.folder_name,
                projectId: mode === "workspace" ? workspaceId : null, query: search.trim(),
                cursor: last ? { id: last.id, lastActiveAt: last.last_active_at } : null });
            if (liveScope.current === scope) setPages(current => ({ ...current, [group.folder_name]: {
                sessions: [...(current[group.folder_name]?.sessions ?? []), ...result.sessions], hasMore: result.hasMore,
            }}));
        } catch (error) { if (liveScope.current === scope) setError(error.message); }
        finally { setPageBusy(null); }
    }

	const [collapsed, setCollapsed] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem("chat-folder-collapsed") || "[]");
            return new Set(Array.isArray(saved) ? saved.filter(name => typeof name === "string") : []);
        } catch { return new Set(); }
    });
    useEffect(() => {
        try { localStorage.setItem("chat-folder-collapsed", JSON.stringify([...collapsed])); } catch { /* Storage may be unavailable. */ }
    }, [collapsed]);
    const [folderOrder, setFolderOrder] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem("chat-folder-order") || "[]");
            return Array.isArray(saved) ? saved.filter(name => typeof name === "string") : [];
        } catch { return []; }
    });
    useEffect(() => {
        try { localStorage.setItem("chat-folder-order", JSON.stringify(folderOrder)); } catch { /* Storage may be unavailable. */ }
    }, [folderOrder]);
    const [folderDrop, setFolderDrop] = useState(null);
    const draggingFolder = useRef(false);
	const [menu, setMenu] = useState(null);
	const [action, setAction] = useState(null);
	const [error, setError] = useState("");
	useToastMessage(error);
	const [busy, setBusy] = useState(false);
	const notify = useAppToast();
	const [dropTarget, setDropTarget] = useState(null);
	const menuRef = useRef(null);
	const menuTrigger = useRef(null);
	const locked = disabled || busy;
	const folders = useMemo(
		() =>
			[...new Set(listing.map((group) => group.folder_name).filter((name) => name !== UNASSIGNED))].sort(
				(a, b) => a.localeCompare(b),
			),
		[listing],
	);
	const folderNames = [...new Set([...folderOrder.filter(name => [...folders, UNASSIGNED].includes(name)), ...folders, UNASSIGNED])];
    const orderedGroups = folderNames.map((name) => ({
		folder_name: name,
		sessions: [...new Map([...(listing.find(group => group.folder_name === name)?.sessions ?? []).filter(row => !row.sidebarPinned), ...(pages[name]?.sessions ?? [])].map(row => [row.id, row])).values()].sort((a,b) => (a.last_active_at === b.last_active_at ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.last_active_at < b.last_active_at ? 1 : -1)),
        totalCount: listing.find(group => group.folder_name === name)?.totalCount ?? listing.find(group => group.folder_name === name)?.sessions.length ?? 0,
        hasMore: pages[name]?.hasMore,
	}));
	const query = search.trim().toLocaleLowerCase();
	const visibleGroups = orderedGroups
		.map((group) => ({
			...group,
			sessions: group.folder_name.toLocaleLowerCase().includes(query)
				? group.sessions
				: group.sessions.filter((session) =>
						(session.title || "Untitled chat").toLocaleLowerCase().includes(query),
					),
		}))
		.filter(
			(group) =>
				!query || group.sessions.length || group.folder_name.toLocaleLowerCase().includes(query),
		);
    const pinnedSessions = [...new Map([...listing.flatMap(group => group.sessions), ...Object.values(pages).flatMap(page => page.sessions)]
        .filter(session => session.is_pinned && (mode === "workspace" ? session.project_id === workspaceId : !session.project_id))
        .map(session => [session.id, session])).values()]
        .filter(session => !query || (session.title || "Untitled chat").toLocaleLowerCase().includes(query))
        .sort((a, b) => String(b.last_active_at || "").localeCompare(String(a.last_active_at || "")));
	const recentSessions = useMemo(() => {
		if (!showRecents) return [];
		return getRecentSessions(
			groups.flatMap((group) => group.sessions),
			6,
		);
	}, [groups, showRecents]);

	function closeMenu(restoreFocus = false) {
		setMenu(null);
		if (restoreFocus) menuTrigger.current?.focus();
	}
	useEffect(() => {
		if (!isOpen) {
			setMenu(null);
			setAction(null);
		}
		if (disabled) setMenu(null);
	}, [isOpen, disabled]);
	useEffect(() => {
		if (!menu) return;
		menuRef.current?.querySelector("button")?.focus();
		const outside = (event) => {
			if (!menuRef.current?.contains(event.target) && !menuTrigger.current?.contains(event.target))
				setMenu(null);
		};
		const dismiss = () => setMenu(null);
		document.addEventListener("pointerdown", outside);
		window.addEventListener("resize", dismiss);
		document.addEventListener("scroll", dismiss, true);
		return () => {
			document.removeEventListener("pointerdown", outside);
			window.removeEventListener("resize", dismiss);
			document.removeEventListener("scroll", dismiss, true);
		};
	}, [menu]);

	function openMenu(event, session, trigger = event.currentTarget) {
		event.preventDefault();
		if (locked) return;
		trigger?.click();
	}
	function choose(kind, session) {
        if (kind === "Pin" || kind === "Unpin") { closeMenu(); void perform(kind, session.id); return; }
		setAction({ kind, session });
		setError("");
		closeMenu();
	}
	async function perform(kind, id, value) {
		if (locked) return;
		setBusy(true);
		setError("");
		if (kind === "Export Chat...") setToast(null);
		try {
			if (kind === "Export Chat...") {
				if (!window.api?.exportChat) throw new Error("Chat export is available in the desktop app.");
				const result = await window.api.exportChat(id, value);
				if (!result?.canceled) {
					if (!result?.success) throw new Error(result?.error || "Could not export chat.");
					notify("Chat exported successfully.", "success");
				}
			} else await onAction(kind, id, value);
			if (kind === "New Folder")
				setCollapsed((current) => {
					const next = new Set(current);
					next.delete(value);
					return next;
				});
            if (kind === "Rename Folder" || kind === "Delete Folder") {
                setFolderOrder(current => current.flatMap(name => name === id ? kind === "Rename Folder" ? [value] : [] : [name]));
                setCollapsed(current => {
                    const next = new Set(current);
                    const wasClosed = next.delete(id);
                    if (kind === "Rename Folder" && wasClosed) next.add(value);
                    return next;
                });
            }
			setAction(null);
		} catch (err) {
			setError(err.message);
			if (kind === "Export Chat...") notify(err.message);
		} finally {
			setBusy(false);
		}
	}
	function drop(event, folder) {
		event.preventDefault();
		setDropTarget(null);
		if (locked) return;
		const id = event.dataTransfer.getData(DRAG_TYPE);
		const session = orderedGroups.flatMap((group) => group.sessions).find((item) => item.id === id);
		if (session && session.folder_name !== folder) perform("Move to Folder", id, folder);
	}

	return (
		<aside
			aria-label="Chat history"
			className={`chat-history flex h-full min-h-0 shrink-0 flex-col bg-[var(--bg-secondary)] text-[var(--text-primary)] ${embedded ? "w-full" : "w-[272px] max-[650px]:w-[220px]"}`}
		>
			<div className="history-search-controls sidebar-action-row shrink-0">
				<div className="ui-control-tray flex min-w-0 items-center">
					<button type="button" className="history-search-button ui-secondary-button material-control sk-button flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-xs cursor-pointer" onClick={() => window.dispatchEvent(new CustomEvent('continuum:search-chats', { detail: { projectId: mode === 'workspace' ? workspaceId : null } }))}>
						<FiSearch aria-hidden="true" className="shrink-0" /><span className="truncate">Search chats</span><kbd className="ml-auto shrink-0 text-[9px] text-[var(--text-muted)]">Ctrl + K</kbd>
					</button>
					<Tooltip content="New folder"><button type="button" className="history-folder-button ui-secondary-button material-control sk-button material-fill sk-fill grid size-8 shrink-0 place-items-center cursor-pointer" aria-label="New Folder" disabled={locked} onClick={() => { setAction({kind: 'New Folder'}); setError(''); }}><FiFolderPlus aria-hidden="true" /></button></Tooltip>
					<Tooltip content="New chat"><button type="button" className="material-primary sk-button sk-primary grid size-8 shrink-0 place-items-center cursor-pointer" aria-label={mode === "workspace" ? "New workspace chat" : "New chat"} disabled={locked || (mode === "workspace" && !canCreateWorkspaceChat)} onClick={() => mode === "workspace" ? onNewWorkspaceChat?.() : onNew?.()}><FiPlus aria-hidden="true" /></button></Tooltip>
				</div>
			</div>
			<nav
				aria-label="Saved chats"
				className="min-h-0 flex-1 overflow-y-auto px-2 pb-4"
			>
                {pinnedSessions.length > 0 && <section aria-label="Pinned chats" className="history-folder history-section ui-card material-panel sk-panel mt-3 p-2">
                    <div className="history-folder-heading flex items-center">
                    <button type="button" className={`${buttonStyle} sk-hover-surface min-w-0 flex-1 text-xs font-medium text-[var(--text-muted)]`}
                        aria-expanded={!collapsed.has(`pinned:${mode}:${workspaceId ?? ""}`)}
                        onClick={() => setCollapsed(current => {
                            const next = new Set(current); const key = `pinned:${mode}:${workspaceId ?? ""}`;
                            if (next.has(key)) next.delete(key); else next.add(key); return next;
                        })}>
                        {collapsed.has(`pinned:${mode}:${workspaceId ?? ""}`) ? <FiChevronRight /> : <FiChevronDown />}
                        <FiStar size={13} aria-hidden="true" /><span className="min-w-0 flex-1 text-left">Pinned</span><span>{pinnedSessions.length}</span>
                    </button>
                    </div>
                    {!collapsed.has(`pinned:${mode}:${workspaceId ?? ""}`) && <div className="material-flat sk-list mt-1 space-y-0.5 p-1">
                        {pinnedSessions.map(session => <SessionRow key={session.id} {...{session, choose, locked, activeId, closeMenu, openMenu, menu, onLoad, setDropTarget}} />)}
                    </div>}
                </section>}
				{showRecents && !query && recentSessions.length > 0 && (
					<section
						aria-label="Recent chats"
						className="history-section ui-card material-panel sk-panel mt-3 p-2"
					>
						<div className="mb-1 flex items-center gap-2 px-1">
							<FiClock
								size={16}
								className="shrink-0 text-[var(--accent)]"
								aria-hidden="true"
							/>
							<h3 className="history-section-label text-xs font-semibold">Recent</h3>
						</div>
						<div className="material-flat sk-list mt-1 space-y-0.5 p-1">
							{recentSessions.map((session) => (
								<SessionRow choose={choose}
									{...{
										choose,
										locked,
										activeId,
										closeMenu,
										openMenu,
										menu,
										onLoad,
										setDropTarget,
									}}
									key={`recent-${session.id}`}
									session={session}
								/>
							))}
						</div>
					</section>
				)}
				{visibleGroups.map((group) => {
					const expanded = !!query || !collapsed.has(group.folder_name);
					return (
						<section
							key={group.folder_name}
							aria-label={group.folder_name === UNASSIGNED ? "Chats" : group.folder_name}
							className={`group/folder history-folder history-section ui-card material-panel sk-panel mt-3 p-2 ${dropTarget === group.folder_name ? "ring-1 ring-[var(--accent)]" : ""}`}
							onDragOver={(event) => {
                                if (!locked && [...event.dataTransfer.types].includes(FOLDER_DRAG_TYPE)) {
                                    event.preventDefault(); event.dataTransfer.dropEffect = "move";
                                    const rect = event.currentTarget.getBoundingClientRect();
                                    setFolderDrop({ name: group.folder_name, after: event.clientY >= rect.top + rect.height / 2 });
                                    return;
                                }
								if (!locked && [...event.dataTransfer.types].includes(DRAG_TYPE)) {
									event.preventDefault();
									event.dataTransfer.dropEffect = "move";
									setDropTarget(group.folder_name);
								}
							}}
							onDragLeave={(event) => {
								if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null);
							}}
							onDrop={event => {
                                if ([...event.dataTransfer.types].includes(FOLDER_DRAG_TYPE)) {
                                    event.preventDefault(); event.stopPropagation();
                                    const source = event.dataTransfer.getData(FOLDER_DRAG_TYPE);
                                    const rect = event.currentTarget.getBoundingClientRect();
                                    const after = event.clientY >= rect.top + rect.height / 2;
                                    if (!locked && source !== group.folder_name && folderNames.includes(source)) {
                                        setFolderOrder(current => {
                                            const order = [...new Set([...current, ...folderNames])].filter(name => name !== source);
                                            const index = order.indexOf(group.folder_name);
                                            order.splice(index + (after ? 1 : 0), 0, source);
                                            return order;
                                        });
                                    }
                                    setFolderDrop(null); return;
                                }
                                drop(event, group.folder_name);
                            }}
                            style={folderDrop?.name === group.folder_name ? { [folderDrop.after ? "borderBottom" : "borderTop"]: "2px solid var(--accent)" } : undefined}
						>
                            <div className="history-folder-heading flex items-center cursor-grab active:cursor-grabbing"
                              draggable={!locked && !query}
                              title="Drag to reorder folder"
                              onDragStart={event => {
                                if (event.target.closest('[aria-haspopup="listbox"]')) { event.preventDefault(); return; }
                                draggingFolder.current = true;
                                event.dataTransfer.setData(FOLDER_DRAG_TYPE, group.folder_name);
                                event.dataTransfer.effectAllowed = "move";
                              }}
                              onDragEnd={() => { setFolderDrop(null); setTimeout(() => { draggingFolder.current = false; }, 0); }}
                              onClickCapture={event => { if (draggingFolder.current) { event.preventDefault(); event.stopPropagation(); } }}>

							<button
								className={`${buttonStyle} sk-hover-surface min-w-0 flex-1 text-xs font-medium text-[var(--text-muted)]`}
								aria-expanded={expanded}
								onClick={() =>
									setCollapsed((current) => {
										const next = new Set(current);
										if (next.has(group.folder_name)) next.delete(group.folder_name);
										else next.add(group.folder_name);
										return next;
									})
								}
							>
								{expanded ? (
									<FiChevronDown className="shrink-0 text-[var(--text-muted)]" />
								) : (
									<FiChevronRight className="shrink-0 text-[var(--text-muted)]" />
								)}
								{group.folder_name !== UNASSIGNED ? (
									<FiFolder
										size={13}
										className="shrink-0 text-[var(--text-muted)]"
										aria-hidden="true"
									/>
								) : (
									<FiMessageSquare
										size={13}
										className="shrink-0 text-[var(--text-muted)]"
										aria-hidden="true"
									/>
								)}
								<Tooltip content={group.folder_name}>
									<span
										className="min-w-0 flex-1 truncate text-left"
									>
										{group.folder_name === UNASSIGNED ? "Chats" : group.folder_name}
									</span>
								</Tooltip>
								<span>{group.totalCount}</span>
							</button>
                            {group.folder_name !== UNASSIGNED && <SelectField
                              className="w-5 shrink-0 opacity-0 group-hover/folder:opacity-100 focus-within:opacity-100"
                              aria-label={`Actions for folder ${group.folder_name}`} iconOnly hideChevron bareTrigger
                              icon={<FiMoreHorizontal />} placeholder="Folder actions" value="" menuMinWidth={180} disabled={locked}
                              items={[{ value: "Rename Folder", label: "Rename", icon: <FiEdit2 /> }, { value: "Delete Folder", label: "Delete", icon: <FiTrash2 className="text-[var(--error)]" /> }]}
                              onChange={event => { setAction({ kind: event.target.value, folderName: group.folder_name }); setError(""); }} />}
                            </div>
							{expanded && (
								<div className="material-flat sk-list mt-1 space-y-0.5 p-1">
									{!group.sessions.length && (
										<ChatListEmpty compact searching={Boolean(query)} folder={group.folder_name !== UNASSIGNED} />
									)}
									{group.sessions.map((session) => (
										<SessionRow choose={choose}
											{...{
												locked,
												activeId,
												closeMenu,
												openMenu,
												menu,
												onLoad,
												setDropTarget,
											}}
											key={session.id}
											session={session}
										/>
									))}
                                    {(group.hasMore ?? group.sessions.length < group.totalCount) && <button
                                      type="button" className="ui-secondary-button material-control sk-button flex w-full cursor-pointer items-center justify-center gap-2 px-3 py-2 text-xs"
                                      aria-busy={pageBusy === group.folder_name}
                                      disabled={locked || pageBusy !== null} onClick={() => loadMore(group)}>
                                      {pageBusy === group.folder_name ? <><FiLoader className="animate-spin" aria-hidden="true" />Loading…</> : "Load more"}
                                    </button>}
								</div>
							)}
						</section>
					);
				})}
				{!visibleGroups.length && (
					<p className="px-3 py-6 text-center text-sm text-[var(--text-muted)]">
						No matching chats or folders
					</p>
				)}
			</nav>


			{action && (
				<ActionDialog
					action={action}
					folders={folders}
					busy={busy}
					disabled={disabled}
					error=""
					onClose={() => setAction(null)}
					onSubmit={(value) => perform(action.kind, action.folderName ?? action.session?.id, value)}
				/>
			)}
		</aside>
	);
}
