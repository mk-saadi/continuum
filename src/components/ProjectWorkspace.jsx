import { usePermissionCatalog } from './usePermissionCatalog.js';
import ChatListEmpty from "./ChatListEmpty.jsx";
import { focusComposerOnClick } from "../lib/composerFocus.mjs";
import Tooltip from "./Tooltip.jsx";
import React, { useEffect, useRef, useState } from "react";
import { useModalActions } from "../context/UIStateContext.jsx";
import {
	FiArrowLeft,
	FiFileText,
	FiFolder,
	FiMessageSquare,
	FiStar,
	FiTrash2,
	FiUpload,
} from "react-icons/fi";
import { LuMessageSquare, LuFiles, LuShield, LuSparkles, LuChevronRight } from "react-icons/lu";

import ProjectSkillsCard from "./project/ProjectSkillsCard";
import {
	PERMISSION_MODE_LABELS,
	availablePermissionModes, BUILTIN_MODES,
	defaultPermissionMode,
} from "../lib/permissionModes.mjs";
import ChatInput from "./ChatInput";
import { TextField, TextAreaField, SelectField } from "./FormControls";
import "./projects.css";

export default function ProjectWorkspace({
	projectId,
	sessions,
	onBack,
	onUpdated,
	onLoadChat,
	chatDisabled,
	canStartChat,
	chatComposer = {},
	onStartChat,
}) {
	const { openModelSelector } = useModalActions();
	const [search, setSearch] = useState("");
	const [filesExpanded, setFilesExpanded] = useState(false);
	const [project, setProject] = useState(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const [editing, setEditing] = useState(false);
	const [name, setName] = useState("");
	const [goal, setGoal] = useState("");
	const [instructions, setInstructions] = useState("");
	const [chatPage, setChatPage] = useState(1);
	const [dragging, setDragging] = useState(false);
	const [version, setVersion] = useState(0);
	const composerRef = useRef(null);
	usePermissionCatalog();
	const [permissionMode, setPermissionMode] = useState(null);
	const [codeModeEnabled, setCodeModeEnabled] = useState(false);
	useEffect(() => setCodeModeEnabled(false), [projectId]);
	const input = useRef(null);
	const lock = useRef(false);
	useEffect(() => {
		let active = true;
		setLoading(true);
		setError("");
		window.api
			.getProject(projectId)
			.then((value) => {
				if (!active) return;
				setProject(value);
				setName(value.name);
				setGoal(value.description || "");
				setInstructions(value.custom_instructions || "");
			})
			.catch((err) => {
				if (active) setError(err.message);
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, [projectId, version]);
	async function perform(task) {
		if (lock.current) return;
		lock.current = true;
		setBusy(true);
		setError("");
		try {
			await task();
		} catch (err) {
			setError(err.message);
		} finally {
			lock.current = false;
			setBusy(false);
		}
	}
	async function save(patch) {
		const updated = await window.api.updateProject(projectId, patch);
		setProject(updated);
		onUpdated(updated);
	}
	async function changeFolder() {
		await perform(async () => {
			try {
				const selectedPath = await window.api.selectDirectory();
				if (!selectedPath) return;
				const previousPath = project.root_path;
				setProject((previous) => ({ ...previous, root_path: selectedPath }));
				try {
					await save({ root_path: selectedPath });
				} catch (error) {
					setProject((previous) => ({ ...previous, root_path: previousPath }));
					throw error;
				}
			} catch (error) {
				console.error("Failed to change project root directory:", error);
				throw error;
			}
		});
	}
	async function upload(files) {
		if (!files.length) return;
		await perform(async () => {
			await window.api.importProjectFiles(projectId, files);
			const updated = await window.api.getProject(projectId);
			setProject(updated);
			onUpdated(updated);
		});
	}
	const [chatResult, setChatResult] = useState({ sessions: [], total: 0, page: 1, pageSize: 20 });
	const [chatsLoading, setChatsLoading] = useState(true);
	const [chatsError, setChatsError] = useState('');
	useEffect(() => {
		let active = true;
		setChatsLoading(true);
		setChatsError('');
		const timer = setTimeout(() => {
			window.api.getProjectChats({ projectId, query: search, page: chatPage })
				.then(result => { if (active) { setChatResult(result); setChatPage(result.page); } })
				.catch(error => { if (active) setChatsError(error.message); })
				.finally(() => { if (active) setChatsLoading(false); });
		}, search ? 200 : 0);
		return () => { active = false; clearTimeout(timer); };
	}, [projectId, search, chatPage, sessions]);
	const { sessions: visibleChats, total: chatTotal, pageSize } = chatResult;
	const pageCount = Math.max(1, Math.ceil(chatTotal / pageSize));
	const currentPage = chatResult.page;

	return (
		<main
			className="material-stage sk-app projects-page project-workspace"
			aria-label="Project workspace"
		>
			<div className="projects-content">
				<button
					className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 min-h-7 px-2.5 py-1.5 cursor-pointer text-[11px] font-medium workspace-back"
					onClick={onBack}
				>
					<FiArrowLeft /> All Projects
				</button>
				{error && (
					<p
						className="project-error"
						role="alert"
					>
						{error}{" "}
						{!project && (
							<button
								className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 min-h-7 px-2.5 py-1.5 cursor-pointer text-[11px] font-medium"
								onClick={() => setVersion((value) => value + 1)}
							>
								Retry
							</button>
						)}
					</p>
				)}
				{loading ? (
					<p role="status">Loading project…</p>
				) : (
					project && (
						<>
							<header className="projects-heading">
								<div className="flex min-w-0 items-center gap-3">
									<span className="project-heading-icon">
										<FiFolder
											size={18}
											aria-hidden="true"
										/>
									</span>
									<div className="min-w-0">

										<h1 className="break-words">{project.name}</h1>
										<Tooltip content={project.description || "Add a project goal"}><button className="workspace-goal" aria-label={project.description || "Add a project goal"} onClick={() => setEditing(true)}>{project.description || "Add a goal…"}</button></Tooltip>
									</div>
								</div>
								<Tooltip content={project.is_pinned ? "Unpin project" : "Pin project"}>
									<button
										className="material-orb sk-icon-button material-fill sk-fill workspace-pin cursor-pointer text-[11px] font-medium"
										aria-pressed={!!project.is_pinned}
										aria-label={project.is_pinned ? "Unpin project" : "Pin project"}
										disabled={busy}
										onClick={() =>
											perform(async () => {
												const updated = await window.api.setProjectPinned(
													projectId,
													!project.is_pinned,
												);
												setProject(updated);
												onUpdated(updated);
											})
										}
									>
										<FiStar aria-hidden="true" fill={project.is_pinned ? "currentColor" : "none"} />
									</button>
								</Tooltip>
							</header>
							<div className="project-hub">
								<div className="project-stack">
									<section className="material-panel sk-panel project-panel">
										<h2>
											<LuMessageSquare aria-hidden="true" />
											Start a new chat
										</h2>
										<div
											onClick={focusComposerOnClick}
											className="material-chat-composer modern-composer sk-composer material-well sk-well material-fill sk-fill project-composer"
											onDragOver={(event) => event.preventDefault()}
											onDrop={(event) => {
												event.preventDefault();
												if (!busy && !chatDisabled)
													chatComposer.onPasteFiles?.(
														Array.from(event.dataTransfer.files),
													);
											}}
										>
											{chatComposer.attachments}
											<ChatInput
												{...chatComposer}
												modernComposer
												ref={composerRef}
												sessionId={`project-${projectId}`}
												settingsSessionId={null}
												permissionMode={
													permissionMode ?? defaultPermissionMode(project)
												}
												permissionModes={availablePermissionModes(project)}
												onPermissionModeChange={setPermissionMode}
												allowMidRunQuestions
												midRunQuestionsLocked
												codeModeEnabled={codeModeEnabled}
												onCodeModeChange={setCodeModeEnabled}
												attachDisabled={
													busy || chatDisabled || chatComposer.attachDisabled
												}
												loading={busy || chatDisabled}
												canSubmit={canStartChat && !busy && !chatDisabled}
												onSubmit={(text) =>
													perform(async () => {
														// Starting the chat unmounts this composer before the promise resolves.
														const submittedComposer = composerRef.current;
														await onStartChat(
															projectId,
															text,
															permissionMode ?? defaultPermissionMode(project),
														codeModeEnabled,
														);
														submittedComposer?.clearSubmitted(
															text,
															`project-${projectId}`,
														);
													})
												}
											/>
										</div>
										{!canStartChat && (
											<div className="workspace-model-action"><span className="projects-muted">Load a model to start chatting.</span><button className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium cursor-pointer" disabled={busy || chatDisabled} onClick={openModelSelector}>Load model</button></div>
										)}
									</section>
									<section className="material-panel sk-panel project-panel">
										<div className="workspace-chat-heading"><h2>
											<LuMessageSquare aria-hidden="true" />
											Recent chats{" "}
											<span className="projects-muted">({chatTotal})</span>
										</h2><TextField className="workspace-chat-search" type="search" aria-label="Search chats" placeholder="Search chats…" maxLength={1000} value={search} onChange={event => { setSearch(event.target.value); setChatPage(1); }} /></div>
										<div className="material-flat sk-list px-2 pt-2">
											{chatsLoading ? <p role="status" className="projects-muted p-3">Loading chats…</p> : chatsError ? <p role="alert" className="p-3">{chatsError}</p> : visibleChats.length ? (
												visibleChats.map((chat) => (
													<button
														className="material-list-item sk-list-row sk-hover-surface project-chat disabled:opacity-40"
														disabled={chatDisabled || busy}
														key={chat.id}
														onClick={() => onLoadChat(chat.id)}
													>
														<FiMessageSquare />
														<Tooltip content={chat.title || "Untitled chat"}><span>{chat.title || "Untitled chat"}</span></Tooltip>
														<time className="projects-muted" dateTime={chat.last_active_at}>
															{chat.last_active_at ? new Date(chat.last_active_at).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—"}
														</time>
													</button>
												))
											) : (
												<ChatListEmpty searching={Boolean(search.trim())} />
											)}
											{!chatsLoading && !chatsError && chatTotal > pageSize && (
												<nav
													className="project-pagination mb-2"
													aria-label="Chat list pagination"
												>
													<span
														className="projects-muted"
														role="status"
													>
														{(currentPage - 1) * pageSize + 1}–
														{Math.min(currentPage * pageSize, chatTotal)} of{" "}
														{chatTotal} chats
													</span>
													<button
														className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 min-h-7 px-2.5 py-1.5 cursor-pointer text-[11px] font-medium"
														disabled={currentPage === 1}
														onClick={() => setChatPage(currentPage - 1)}
													>
														Previous
													</button>
													<span className="projects-muted">
														Page {currentPage} of {pageCount}
													</span>
													<button
														className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 min-h-7 px-2.5 py-1.5 cursor-pointer text-[11px] font-medium"
														disabled={currentPage === pageCount}
														onClick={() => setChatPage(currentPage + 1)}
													>
														Next
													</button>
												</nav>
											)}
										</div>
									</section>
								</div>
								<aside
									className="project-stack"
									aria-label="Project controls"
								>
									<details
										className="material-panel sk-panel project-panel group"
										open={editing}
										onToggle={event => setEditing(event.currentTarget.open)}
									>
										<summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 transition-colors hover:text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
											<LuSparkles
												className="inline mr-2"
												aria-hidden="true"
											/>
											Instructions
											<LuChevronRight
												size={12}
												aria-hidden="true"
												className="transition-transform duration-200 group-open:rotate-90"
											/>
										</summary>
										<form
											onSubmit={(event) => {
												event.preventDefault();
												perform(() => save({ name, description: goal, custom_instructions: instructions }));
											}}
										>
											<TextField label="Project title" value={name} disabled={busy} required onChange={event => setName(event.target.value)} />
											<TextAreaField label="Project goal" rows={2} value={goal} disabled={busy} onChange={event => setGoal(event.target.value)} placeholder="What are you working toward?" />
											<TextAreaField
												hint="Applied to every chat in this project."
												label="Custom instructions"
												aria-label="Custom Instructions"
												rows={5}
												value={instructions}
												disabled={busy}
												onChange={(event) => setInstructions(event.target.value)}
												placeholder="How should the assistant approach this work?"
											/>
											<div className="project-actions">
												<button
													className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 min-h-7 px-2.5 py-1.5 cursor-pointer text-[11px] font-medium"
													disabled={
														busy ||
														(instructions === (project.custom_instructions || "") && goal === (project.description || "") && name === project.name)
													}
												>
													Save Instructions
												</button>
											</div>
										</form>
									</details>
									<section className="material-panel sk-panel project-panel workspace-files" onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true); }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }} onDrop={event => { event.preventDefault(); setDragging(false); if (!busy) upload(Array.from(event.dataTransfer.files)); }}>
										<div className="workspace-chat-heading"><h2>
											<LuFiles aria-hidden="true" />
											Context files{" "}
											<span className="projects-muted">({project.files.length})</span>
										</h2><div className="flex gap-2"><button className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium cursor-pointer" disabled={busy} onClick={() => input.current.click()}>+ Add</button><button className="workspace-context-toggle" aria-label="Toggle file drop zone" aria-expanded={filesExpanded} onClick={() => setFilesExpanded(!filesExpanded)}><LuChevronRight /></button></div></div>
										<div
											className="material-empty sk-empty material-fill sk-fill project-drop"
											data-dragging={dragging}
											hidden={!filesExpanded && !dragging}
										>
											<FiUpload className="mx-auto mb-2" />
											<p className="projects-muted">Drop reference files here</p>
											<button
												className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 min-h-7 px-2.5 py-1.5 cursor-pointer text-[11px] font-medium mt-3"
												disabled={busy}
												onClick={() => input.current.click()}
											>
												Choose Files
											</button>
											<p className="projects-muted mt-2!">
												Text, Markdown, code, or PDF · up to 20 MB each
											</p>

										</div>
										<input
											ref={input}
											type="file"
											multiple
											className="hidden"
											aria-label="Upload project context files"
											accept=".txt,.md,.pdf,.csv,.json,.js,.jsx,.ts,.tsx,.py,.html,.css,.xml,.yaml,.yml,.toml,.ini,.sql,.log,.mjs,.cjs,.sh,.tsv,.c,.h,.cpp,.java,.go,.rs,.rb,.php"
											onChange={(event) => {
												const files = Array.from(event.target.files);
												event.target.value = "";
												upload(files);
											}}
										/>
										{project.files.map((file) => (
											<div
												className="project-file"
												key={file.id}
											>
												<FiFileText />
												<Tooltip content={file.file_path}><span>{file.file_name}</span></Tooltip>
												<button
													className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 min-h-7 px-2.5 py-1.5 cursor-pointer text-[11px] font-medium"
													aria-label={`Remove ${file.file_name}`}
													disabled={busy}
													onClick={() =>
														perform(async () => {
															await window.api.removeProjectFile(file.id);
															setProject((previous) => ({
																...previous,
																files: previous.files.filter(
																	(item) => item.id !== file.id,
																),
															}));
														})
													}
												>
													<FiTrash2 />
												</button>
											</div>
										))}
									</section>
									<ProjectSkillsCard
										project={project}
										onUpdated={(updated) => {
											setProject(updated);
											onUpdated(updated);
										}}
									/>
									<details className="material-panel sk-panel project-panel workspace-settings"><summary><FiFolder /><span className="workspace-settings-label">Project settings<Tooltip content={project.root_path || ""}><span className="workspace-folder-summary">{project.root_path || "No folder connected"}</span></Tooltip></span><LuChevronRight /></summary><div className="workspace-settings-content">
										<h2 className="flex items-center gap-2">
											<FiFolder /> Root Directory
										</h2>
										<Tooltip content={project.root_path || ""}>
											<span
												className="project-path sk-path"
											>
												{project.root_path || "No folder connected"}
											</span>
										</Tooltip>
										<p className="projects-muted mt-2!">
											Connect your working folder to include repository guidelines and
											workspace context.
										</p>
										<button
											className="ui-secondary-button material-control sk-button inline-flex items-center justify-center gap-1.5 min-h-7 px-2.5 py-1.5 cursor-pointer text-[11px] font-medium mt-4"
											disabled={busy}
											onClick={changeFolder}
										>
											{project.root_path ? "Change Folder" : "Connect Folder"}
										</button>
										<h2 className="mt-4">
											<LuShield aria-hidden="true" />
											Default permission mode
										</h2>
										<SelectField
											hint="Applied to every new chat started in this project."
											aria-label="Default permission mode"
											value={defaultPermissionMode(project)}
											disabled={busy}
											onChange={(event) =>
												perform(() => save({ permissionMode: event.target.value }))
											}
										>
											{availablePermissionModes(project).filter(mode => BUILTIN_MODES.includes(mode)).map((mode) => (
												<option
													key={mode}
													value={mode}
												>
													{PERMISSION_MODE_LABELS[mode]}
												</option>
											))}
										</SelectField>
										{!project.root_path && (
											<p className="projects-muted mt-2!">
												Connect a root folder to make Workspace Write available.
											</p>
										)}
									</div></details>
								</aside>
							</div>
						</>
					)
				)}
			</div>
		</main>
	);
}
