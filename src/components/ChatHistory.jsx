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
	FiMessageSquare,
	FiMoreHorizontal,
	FiPlus,
	FiSearch,
	FiTrash2,
} from "react-icons/fi";

import { getRecentSessions } from "../lib/sidebarHistory.mjs";
import { LuX } from "react-icons/lu";
import Tooltip from "./Tooltip";
import { SelectField, TextField } from "./FormControls";

const UNASSIGNED = "Uncategorized";
const DRAG_TYPE = "application/x-chat-session";
const buttonStyle =
	"material-list-item sk-list-row flex items-center gap-2 ui-radius-control px-3 py-1 cursor-pointer text-sm disabled:cursor-default disabled:opacity-40";
const tokenFormatter = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function ActionDialog({ action, folders, busy, disabled, error, onClose, onSubmit }) {
	const dialog = useRef(null);
	const [value, setValue] = useState(
		action.kind === "Export Chat..."
			? "json"
			: action.kind === "Rename"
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
			className="material-dialog sk-window sk-dialog m-auto w-[min(420px,calc(100vw-32px))] p-5"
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
						className="font-semibold"
					>
						{action.kind}
					</h2>
					<button
						type="button"
						className="material-orb sk-icon-button material-fill sk-fill flex size-7 shrink-0 items-center justify-center cursor-pointer"
						aria-label="Close settings"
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
							<label
								key={format}
								className={`${buttonStyle} cursor-pointer`}
							>
								<input
									type="radio"
									name="export-format"
									value={format}
									checked={value === format}
									onChange={() => setValue(format)}
									className="accent-[var(--accent)]"
								/>
								{label}
							</label>
						))}
					</fieldset>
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
							<label
								key={name}
								className={`${buttonStyle} cursor-pointer ${value === name ? "bg-[var(--active-chat)]" : ""}`}
							>
								<input
									type="radio"
									name="destination"
									value={name}
									checked={value === name}
									onChange={() => setValue(name)}
									className="accent-[var(--accent)]"
								/>
								{name === UNASSIGNED ? (
									<FiMessageSquare className="shrink-0" />
								) : (
									<FiFolder className="shrink-0" />
								)}
								<span className="min-w-0 flex-1 break-words">
									{name === UNASSIGNED ? "Chats (unassigned)" : name}
								</span>
								{value === name && <FiCheck className="shrink-0" />}
							</label>
						))}
					</fieldset>
				) : (
					<input
						autoFocus
						required
						aria-label={action.kind === "New Folder" ? "Folder name" : "Chat name"}
						value={value}
						disabled={busy || disabled}
						onChange={(event) => setValue(event.target.value)}
						placeholder={action.kind === "New Folder" ? "Folder name" : "Chat name"}
						className="material-well sk-well material-fill sk-fill w-full px-3 py-2 text-sm"
					/>
				)}

				<div className="flex justify-end gap-2">
					<button
						type="button"
						className={buttonStyle}
						disabled={busy}
						onClick={onClose}
					>
						Cancel
					</button>
					<button
						className={`${action.kind === "Delete" ? "material-control sk-button material-control--danger" : "material-primary sk-button sk-primary"} material-fill sk-fill px-3 py-1.5 text-sm cursor-pointer`}
						disabled={busy || disabled || (action.kind !== "Delete" && !value.trim())}
					>
						{busy
							? "Saving…"
							: action.kind === "Export Chat..."
								? "Export"
								: action.kind === "Move to Folder"
									? "Move chat"
									: action.kind === "New Folder"
										? "Create folder"
										: action.kind === "Delete"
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
			className="history-chat-row material-list-item sk-list-row group relative flex items-center ui-radius-control py-1"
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
					className="shrink-0 block group-hover:invisible group-focus-within:invisible text-[12px] tabular-nums text-[var(--text-muted)] duration-300 pr-1.5"
				>
					{tokenFormatter.format(session.total_tokens || 0)} tokens
				</span>
			</Tooltip>
			<SelectField
				className="history-action-select absolute right-1 inset-y-0 w-5 flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
				aria-label={`Actions for ${session.title || "Untitled chat"}`}
				iconOnly hideChevron bareTrigger icon={<FiMoreHorizontal />} placeholder="Chat actions" value=""
				menuMinWidth={180} disabled={locked}
				items={[[FiEdit2,"Rename"],[FiFolder,"Move to Folder"],[FiDownload,"Export Chat..."],[FiTrash2,"Delete"]].map(([Icon,kind])=>({value:kind,label:kind,icon:<Icon className={kind === "Delete" ? "text-[var(--error)]" : ""} />}))}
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
	const [collapsed, setCollapsed] = useState(new Set());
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
			[...new Set(groups.map((group) => group.folder_name).filter((name) => name !== UNASSIGNED))].sort(
				(a, b) => a.localeCompare(b),
			),
		[groups],
	);
	const orderedGroups = [...folders, UNASSIGNED].map((name) => ({
		folder_name: name,
		sessions: groups.find((group) => group.folder_name === name)?.sessions || [],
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
			if (kind === "Move to Folder" || kind === "New Folder")
				setCollapsed((current) => {
					const next = new Set(current);
					next.delete(value);
					return next;
				});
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
		const session = groups.flatMap((group) => group.sessions).find((item) => item.id === id);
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
							className={`history-folder history-section ui-card material-panel sk-panel mt-3 p-2 ${dropTarget === group.folder_name ? "ring-1 ring-[var(--accent)]" : ""}`}
							onDragOver={(event) => {
								if (!locked && [...event.dataTransfer.types].includes(DRAG_TYPE)) {
									event.preventDefault();
									event.dataTransfer.dropEffect = "move";
									setDropTarget(group.folder_name);
								}
							}}
							onDragLeave={(event) => {
								if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null);
							}}
							onDrop={(event) => drop(event, group.folder_name)}
						>
							<button
								className={`${buttonStyle} w-full text-xs font-medium text-[var(--text-muted)]`}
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
								<span>{group.sessions.length}</span>
							</button>
							{expanded && (
								<div className="material-flat sk-list mt-1 space-y-0.5 p-1">
									{!group.sessions.length && (
										<p className="px-8 py-2 text-xs text-[var(--text-muted)]">
											{query
												? "No matching chats"
												: group.folder_name === UNASSIGNED
													? "No chats yet"
													: "Drop chats here"}
										</p>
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
					onSubmit={(value) => perform(action.kind, action.session?.id, value)}
				/>
			)}
		</aside>
	);
}
