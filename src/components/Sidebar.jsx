import React, { useState, useEffect } from "react";
import { WorkspaceFiles } from "./WorkspaceFiles.jsx";
import { FiFolder, FiGrid, FiMessageSquare, FiStar, FiSettings, FiHome } from "react-icons/fi";
import { useModalActions } from "../context/UIStateContext.jsx";
import ChatHistory from "./ChatHistory";
import { mapSessionGroups, sessionsForProject, sessionsWithoutProject } from "../lib/sidebarHistory.mjs";
import "./projects.css";

export default function Sidebar({
	projects = [],
    workspaceNavigation,
	view = "chat",
	activeProjectId,
	onProjects,
	onProject,
	onCreateProject,
	onChat,
	onTasks = null,
	tasksActive = false,
	isWorkspace = false,
	chatProjectId = null,
	onNewWorkspaceChat = null,
	canStartChat = false,
	selectedFilePath = null,
	onSelectFile = null,
	explorerActive = true,
	...history
}) {
	const modals = useModalActions();
    const settings = <button type="button" className="sidebar-settings-button" aria-label="Open settings" onClick={() => modals?.openSettings()}><FiSettings aria-hidden="true" /> Settings</button>;
    const workspaceControls = workspaceNavigation && (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border)] p-2">
            <button type="button" className="titlebar-panel-button" aria-label="Workspace Home" title="Workspace Home" onClick={workspaceNavigation.onOpenHome}><FiHome /></button>
            {workspaceNavigation.name && <button type="button" className="min-w-0 truncate text-xs" onClick={workspaceNavigation.onOpenWorkspace} aria-label="Open workspace">{workspaceNavigation.name}</button>}
        </div>
    );
	const [section, setSection] = useState("chats");
	useEffect(() => setSection("chats"), [chatProjectId]);
	const globalGroups = mapSessionGroups(history.groups, sessionsWithoutProject).map(group => ({ ...group, totalCount: group.countsByProject?.[""] ?? group.sessions.length }));
	const workspaceProject = chatProjectId
		? (projects.find((project) => project.id === chatProjectId) ?? null)
		: null;
	// Workspace mode renders only the current workspace's conversations. Groups
	// left empty by the filter are pruned so global folder names (e.g. casual
	// folders with no workspace chats) never appear as empty rows.
	const workspaceGroups = mapSessionGroups(history.groups, (list) =>
		sessionsForProject(list, chatProjectId),
	).map(group => ({ ...group, totalCount: group.countsByProject?.[chatProjectId] ?? group.sessions.length })).filter((group) => group.totalCount > 0);
	const workspaceChatCount = workspaceGroups.reduce((count, group) => count + group.totalCount, 0);
	if (!isWorkspace) {
		return (
			<aside
				aria-label="Chat navigation"
				className="app-navigation flex h-full w-full shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]"
			>
				<div className="min-h-0 flex-1">
					<ChatHistory
						{...history}
						embedded
						mode="casual"
						showRecents
						onTasks={onTasks}
						tasksActive={tasksActive}
						groups={globalGroups}
						activeId={view === "chat" ? history.activeId : null}
					/>
				</div>
				<details className="sidebar-project-switcher relative shrink-0 border-t border-[var(--border)]">
					<summary className="sk-hover-surface flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]">
						<FiGrid className="shrink-0" />
						<span className="min-w-0 flex-1 truncate text-left">
							Projects ({projects.length})
						</span>
					</summary>
					<div className="sidebar-project-menu absolute bottom-full inset-x-2 z-40 mb-2 max-h-64 min-h-0 overflow-y-auto p-2">
						{projects.some((project) => project.is_pinned) && (
							<section aria-label="Pinned projects">
								{projects
									.filter((project) => project.is_pinned)
									.map((project) => (
										<button
											key={project.id}
											className="sk-hover-surface material-list-item sk-list-row project-nav-link w-full"
											onClick={() => onProject(project.id)}
										>
											<FiStar className="shrink-0" />
											<span>{project.name}</span>
										</button>
									))}
							</section>
						)}
						<button
							className="sk-hover-surface material-list-item sk-list-row project-nav-link w-full"
							onClick={onProjects}
						>
							<FiGrid />
							<span>All projects</span>
						</button>
					</div>
				</details>
                {settings}
			</aside>
		);
	}
	// Workspace mode is a single hierarchy: the workspace card (name, count,
	// creation) plus its folder-grouped conversations. The all-projects tree is
	// intentionally absent here so the same conversations are never listed
	// twice, and global casual history is never passed down.
	return (
		<aside
			aria-label="Workspace navigation"
			className="app-navigation flex h-full w-full shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]"
		>
			{workspaceControls}
			<div className="ui-tab-strip left-sidebar-tabs flex shrink-0 gap-1 p-2" aria-label="Workspace sidebar views">
                {[['chats', 'Chats', FiMessageSquare], ['files', 'Files', FiFolder]].map(([id, label, Icon]) =>
                    <button key={id} type="button" aria-label={label} title={label} aria-pressed={section === id} onClick={() => setSection(id)}
                        className={`flex flex-1 cursor-pointer items-center justify-center gap-2 ui-radius-control px-3 py-2 text-xs ${section === id ? 'bg-[var(--surface-hover)] text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}><Icon aria-hidden="true" /><span className="sr-only">{label}</span></button>)}
            </div>
            {section === "files" ? <div className="min-h-0 flex-1"><WorkspaceFiles active={explorerActive} projectId={chatProjectId} projectName={workspaceProject?.name} selectedPath={selectedFilePath} onSelect={onSelectFile} /></div> : <>

			<div className="min-h-0 flex-1">
				<ChatHistory
					{...history}
					embedded
					mode="workspace"
					workspaceName={workspaceProject?.name ?? null}
					workspaceId={chatProjectId}
					workspaceChatCount={workspaceChatCount}
					onNewWorkspaceChat={onNewWorkspaceChat}
					canCreateWorkspaceChat={canStartChat && chatProjectId != null}
					groups={workspaceGroups}
					activeId={view === "chat" ? history.activeId : null}
				/>
			</div>
            </>}
            {settings}
		</aside>
	);
}
