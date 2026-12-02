import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	FiAlertTriangle,
	FiArchive,
	FiSkipForward,
	FiList,
	FiCalendar,
	FiClock,
	FiEdit2,
	FiInfo,
	FiPause,
	FiPlay,
	FiPlus,
	FiRefreshCw,
	FiX,
	FiTrash2,
} from "react-icons/fi";
import { TextField, SelectField } from "../FormControls";
import { StatusChip } from "./TaskDetails.jsx";
import Tooltip from "../Tooltip.jsx";
import TaskEditor from "./TaskEditor.jsx";
import TaskActionDialog from "./TaskActionDialog.jsx";
import TaskResults from "./TaskResults.jsx";
import {
	activeRunFor,
	applyScheduledEvent,
	describeRepeatShort,
	filterTasks,
	isActiveRun,
	modelLabel,
	nextRunSummary,
	taskState,
} from "../../lib/scheduledTasks.mjs";
import { useAppToast } from "../../hooks/useAppToast.jsx";
import "./tasks.css";

const PAGE_SIZE = 10;
const FILTERS = [
	{ value: "all", icon: FiList, label: "All" },
	{ value: "active", icon: FiCalendar, label: "Scheduled" },
	{ value: "running", icon: FiPlay, label: "Active runs" },
	{ value: "paused", icon: FiPause, label: "Paused" },
	{ value: "archived", icon: FiArchive, label: "Archived" },
	{ value: "attention", icon: FiAlertTriangle, label: "Needs attention" },
];

function useNow() {
	// Keeps relative labels fresh without re-rendering on every event burst.
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, []);
	return now;
}

function DeleteDialog({ task, runs, busy, error, onCancel, onConfirm }) {
	const ref = useRef(null);
	useEffect(() => {
		const dialog = ref.current;
		dialog?.showModal();
		return () => dialog?.close();
	}, []);
	const active = runs.some((run) => isActiveRun(run));
	return (
		<dialog
			ref={ref}
			className="material-dialog sk-window sk-dialog m-auto w-[min(460px,calc(100vw-32px))] p-0"
			aria-labelledby="delete-task-title"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) onCancel();
			}}
		>
			<div className="tasks-delete">
				<header className="material-header sk-window-header sk-texture-grain tasks-editor-header">
					<h2
						id="delete-task-title"
						className="text-lg font-semibold"
					>
						Delete “{task.name}”?
					</h2>
				</header>
				<div className="tasks-delete-body">
					<p>
						The task stops running and its schedule is removed. Its execution history is kept
						so past runs stay visible.
					</p>
					{active && (
						<p className="tasks-inline-note">
							<FiAlertTriangle aria-hidden="true" /> An active run will be cancelled.
						</p>
					)}
					{error && (
						<p
							role="alert"
							className="tasks-form-error"
						>
							{error}
						</p>
					)}
				</div>
				<footer className="tasks-editor-footer">
					<button
						type="button"
						className="material-control sk-button tasks-button"
						onClick={onCancel}
						disabled={busy}
						autoFocus
					>
						Cancel
					</button>
					<button
						type="button"
						className="material-primary sk-button sk-primary tasks-button tasks-button--danger"
						onClick={onConfirm}
						disabled={busy}
					>
						{busy ? "Deleting…" : "Delete task"}
					</button>
				</footer>
			</div>
		</dialog>
	);
}

export default function TasksView({ models = [], projects = [], onOpenRun, chatBusy = false, initialRun = null }) {
	const api = typeof window !== "undefined" ? window.api?.scheduledTasks ?? null : null;
	const [data, setData] = useState({ tasks: [], runs: [] });
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const notify = useAppToast();
	const [selectedId, setSelectedId] = useState(initialRun?.taskId ?? null);
	const [resultStatus, setResultStatus] = useState("all");
	const [mobileView, setMobileView] = useState(initialRun ? "results" : "tasks");
	const [history, setHistory] = useState({ runs: [], total: 0, offset: 0, loading: false, error: "" });
	const [editor, setEditor] = useState(null);
	const [actionDialog, setActionDialog] = useState(null);
	const [confirmDelete, setConfirmDelete] = useState(null);
	const [deleteBusy, setDeleteBusy] = useState(false);
	const [deleteError, setDeleteError] = useState("");
	const [busy, setBusy] = useState(null);
	const [query, setQuery] = useState("");
	const [filter, setFilter] = useState("all");
	const [refreshKey, setRefreshKey] = useState(0);
	const now = useNow();

	const dataRef = useRef(data);
	dataRef.current = data;
	const selectedRef = useRef(selectedId);
	selectedRef.current = selectedId;
	useEffect(() => {
		if (!initialRun) return;
		setSelectedId(initialRun.taskId);
        if (initialRun.openDetails) { setFilter("all"); setActionDialog({taskId:initialRun.taskId,mode:"details"}); }
		setResultStatus("all");
		setMobileView("results");
	}, [initialRun]);
	const historyTimer = useRef(null);
	const historyRequest = useRef(0);
	const historyOffsetRef = useRef(0);
	historyOffsetRef.current = history.offset;
	const resultStatusRef = useRef(resultStatus);
	resultStatusRef.current = resultStatus;

	const load = useCallback(
		async ({ quiet = false } = {}) => {
			if (!api) {
				setError("Scheduled tasks are not available in this build.");
				setLoading(false);
				return;
			}
			if (!quiet) setLoading(true);
			setError("");
			try {
				const [list, recent] = await Promise.all([
					api.list({ includeArchived: true }),
					api.history({ limit: 50 }),
				]);
				setData({
					tasks: Array.isArray(list) ? list : [],
					runs: Array.isArray(recent?.runs) ? recent.runs : [],
				});
			} catch (err) {
				setError(err?.message || "Could not load scheduled tasks.");
			} finally {
				setLoading(false);
			}
		},
		[api],
	);

	useEffect(() => {
		load();
	}, [load, refreshKey]);

	const loadHistory = useCallback(
		async (taskId, offset = historyOffsetRef.current) => {
			if (!api || taskId !== selectedRef.current || resultStatus !== resultStatusRef.current) return;
			const request = ++historyRequest.current;
			setHistory(current => ({ ...current, loading: true, error: "" }));
			try {
				const result = await api.history({ taskId, status: resultStatus === "all" ? null : resultStatus, limit: PAGE_SIZE, offset });
				if (request !== historyRequest.current) return;
				if (offset > 0 && offset >= (result?.total ?? 0)) {
					return loadHistory(taskId, Math.max(0, Math.ceil((result?.total ?? 0) / PAGE_SIZE) - 1) * PAGE_SIZE);
				}
				setHistory((current) => {
					const rows = result?.runs ?? [];
					const seen = new Set();
					return {
						runs: rows.filter((run) => (seen.has(run.id) ? false : seen.add(run.id))),
						total: result?.total ?? rows.length,
						offset,
						loading: false,
						error: "",
					};
				});
			} catch (err) {
				if (request !== historyRequest.current) return;
				setHistory((current) => ({
					...current,
					loading: false,
					error: err?.message || "Could not load run history.",
				}));
			}
		},
		[api, resultStatus],
	);

	useEffect(() => {
		setHistory({ runs: [], total: 0, offset: 0, loading: true, error: "" });
		loadHistory(selectedId, 0);
		return () => { ++historyRequest.current; };
	}, [selectedId, loadHistory, refreshKey]);

	// Live scheduler events are the source of truth for status changes; the
	// page never fabricates a local task state. The subscription is torn down on
	// unmount so leaving the page cannot leak listeners.
	useEffect(() => {
		if (!api?.onEvent) return undefined;
		const off = api.onEvent((event) => {
			const previous = dataRef.current;
			const next = applyScheduledEvent(previous, event);
			if (next !== previous) {
				dataRef.current = next;
				setData(next);
			}
			const taskId = selectedRef.current;
			if (event?.type?.startsWith("run-")) {
				clearTimeout(historyTimer.current);
				historyTimer.current = setTimeout(() => loadHistory(taskId), 200);
			}
		});
		return () => {
			clearTimeout(historyTimer.current);
			off?.();
		};
	}, [api, loadHistory]);

	const refreshAll = useCallback(async () => {
		const taskId = selectedRef.current;
		await load({ quiet: true });
		await loadHistory(taskId);
	}, [load, loadHistory]);

	const act = useCallback(
		async (key, run, message) => {
			setBusy(key);
			try {
				const result = await run();
				if (message) notify(message, "success");
				await refreshAll();
				return result;
			} catch (err) {
				notify(err?.message || "The action failed.", "error");
				return null;
			} finally {
				setBusy(null);
			}
		},
		[refreshAll, notify],
	);

	const filterCounts = useMemo(
		() => Object.fromEntries(FILTERS.map(({ value }) => [
			value, filterTasks(data.tasks, data.runs, { filter: value }).length,
		])),
		[data],
	);
	const visible = useMemo(
		() => filterTasks(data.tasks, data.runs, { query, filter }),
		[data, query, filter],
	);


	const saveTask = async (payload, task) => {
		if (!api) throw new Error("Scheduled tasks are not available in this build.");
		if (task) await api.update(task.id, { ...payload, expectedRevision: task.revision });
		else await api.create(payload);
		setEditor(null);
		notify(task ? "Task updated." : "Task created.", "success");
		await refreshAll();
	};

	const deleteSelected = async () => {
		if (!confirmDelete || !api) return;
		setDeleteBusy(true);
		setDeleteError("");
		try {
			await api.delete(confirmDelete.id);
			setConfirmDelete(null);
			if (selectedRef.current === confirmDelete.id) setSelectedId(null);
			notify("Task deleted. Its run history is preserved.", "success");
			await refreshAll();
		} catch (err) {
			setDeleteError(err?.message || "The task could not be deleted.");
		} finally {
			setDeleteBusy(false);
		}
	};

	const empty = !loading && !error && !data.tasks.length;

	return (
		<main
			className="material-stage sk-app tasks-page"
			aria-label="Scheduled tasks"
		>
			<div className="tasks-content">
				<header className="tasks-heading">
					<div className="flex min-w-0 items-center gap-3">
						<span
							className="ui-page-heading-icon"
							aria-hidden="true"
						>
							<FiCalendar size={18} />
						</span>
						<div>
							<div className="flex items-center gap-2">
								<h1>Tasks</h1>
								<Tooltip
									placement="bottom"
									content="Tasks run inside Continuum while the app is open. If the app is closed or the computer is asleep at the scheduled time, the run happens after Continuum wakes or starts again — following each task’s missed-run policy."
								>
									<button
										type="button"
										aria-label="How scheduled tasks run"
										className="tasks-runtime-info"
									>
										<FiInfo size={14} aria-hidden="true" />
									</button>
								</Tooltip>
							</div>
							<p className="tasks-muted">
								Scheduled, unattended runs of your assistant.
							</p>
						</div>
					</div>
					<div className="tasks-heading-actions">
						<button
							type="button"
							className="ui-secondary-button material-control sk-button tasks-button"
							onClick={() => setRefreshKey((key) => key + 1)}
							disabled={loading}
						>
							<FiRefreshCw aria-hidden="true" /> Refresh
						</button>
						<button
							type="button"
							className="material-primary sk-button sk-primary tasks-button tasks-button--primary"
							onClick={() => setEditor({ task: null })}
							disabled={!api}
						>
							<FiPlus aria-hidden="true" /> Create task
						</button>
					</div>
				</header>


				{error && (
					<p
						role="alert"
						className="tasks-banner tasks-banner--error"
					>
						<FiAlertTriangle aria-hidden="true" /> {error}
						<button
							type="button"
							className="material-control sk-button tasks-button"
							onClick={() => setRefreshKey((key) => key + 1)}
						>
							Retry
						</button>
					</p>
				)}


				<div className="tasks-mobile-tabs" role="group" aria-label="Tasks page view">
					<button className="material-control sk-button tasks-filter" aria-pressed={mobileView === "tasks"} onClick={() => setMobileView("tasks")}>Scheduled tasks</button>
					<button className="material-control sk-button tasks-filter" aria-pressed={mobileView === "results"} onClick={() => setMobileView("results")}>Results</button>
				</div>
				<div className="tasks-layout tasks-layout--results" data-mobile-view={mobileView}>
					<section
						className="tasks-list-panel"
						aria-label="Task list"
					>
						<h2 className="tasks-panel-title">Scheduled tasks</h2>
						<div className="tasks-toolbar">
							<TextField
								className="tasks-search"
								frameClassName="material-well sk-well flex min-w-0 items-center text-[var(--text-primary)]"
								type="search"
								aria-label="Search tasks"
								placeholder="Search tasks…"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
							/>
							<div
								className="tasks-filters ui-tab-strip"
								role="group"
								aria-label="Filter tasks"
							>
								{FILTERS.map((option) => (
									<Tooltip key={option.value} content={option.label}>
									<button
										type="button"
										className="tasks-filter cursor-pointer"
										aria-label={option.label}
										aria-pressed={filter === option.value}
										onClick={() => setFilter(option.value)}
									>
										<option.icon aria-hidden="true" /> <span className="tasks-filter-count">{filterCounts[option.value]}</span>
									</button>
									</Tooltip>
								))}
							</div>
						</div>

						{loading ? (
							<p
								role="status"
								className="tasks-placeholder"
							>
								Loading scheduled tasks…
							</p>
						) : error ? null : empty ? (
							<div className="material-empty sk-empty tasks-empty">
								<FiCalendar
									className="mx-auto mb-3 size-8"
									aria-hidden="true"
								/>
								<p>No scheduled tasks yet.</p>
								<p className="tasks-muted">
									Create a task to have Continuum run a prompt on a schedule, even when
									you are not in that chat.
								</p>
								<button
									type="button"
									className="material-primary sk-button sk-primary tasks-button tasks-button--primary"
									onClick={() => setEditor({ task: null })}
								>
									<FiPlus aria-hidden="true" /> Create your first task
								</button>
							</div>
						) : !visible.length ? (
							<p className="tasks-placeholder">
								No tasks match this search or filter.
							</p>
						) : (
							<>
								<div className="tasks-table-scroll">
									<table className="tasks-table tasks-list-table">
										<thead>
											<tr>
												<th scope="col">Task</th>
												<th scope="col">Next run</th>
												<th scope="col">Status</th>
												<th scope="col">
													<span className="sr-only">Actions</span>
												</th>
											</tr>
										</thead>
										<tbody>
											{visible.map((task) => {
												const activeRun = activeRunFor(data.runs, task.id);
												const state = taskState(task, activeRun);
												const next = nextRunSummary(task, now);

												return (
													<tr
														key={task.id}
														className="sk-hover-surface"
														data-selected={task.id === selectedId ? "true" : undefined}
													>
														<td>
															<button
																type="button"
																className="tasks-name"
																onClick={() => { setSelectedId(task.id); setMobileView("results"); }}
																aria-current={task.id === selectedId ? "true" : undefined}
															>
																{task.name}
															</button>
															<span className="tasks-muted tasks-block tasks-clamp" title={`${describeRepeatShort(task)} · ${task.timezone} · ${modelLabel(models, task.model)}`}>
																{describeRepeatShort(task)} · {task.timezone} · {modelLabel(models, task.model)}
															</span>
														</td>
														<td>
															<span title={`${next.text} · ${task.timezone}`}>{next.detail || next.text}</span>

														</td>
														<td>
															<StatusChip
																tone={state.tone}
																label={state.label}
															/>
														</td>
														<td>
															<SelectField
																className="tasks-task-actions"
																aria-label={`Actions for ${task.name}`}
																value=""
																triggerLabel="•••"
																hideChevron
																items={[
  { value: 'details', label: 'View details', icon: <FiInfo /> },
  ...(task.archivedAt ? [{ value: 'restore', label: 'Restore', icon: <FiRefreshCw /> }] : [
    { value: 'run', label: 'Run now', icon: <FiPlay />, disabled: Boolean(busy) },
    { value: 'pause', label: task.enabled ? 'Pause' : 'Resume', icon: task.enabled ? <FiPause /> : <FiPlay />, disabled: Boolean(busy) },
    ...(activeRun ? [{ value: 'cancel', label: 'Cancel run', icon: <FiX /> }] : []),
    { value: 'edit', label: 'Edit', icon: <FiEdit2 /> },
    ...(task.enabled && task.nextRunAt != null && !activeRun ? [
      { value: 'skip', label: 'Skip next run', icon: <FiSkipForward /> },
      { value: 'snooze', label: 'Snooze next run…', icon: <FiClock /> },
    ] : []),
    { value: 'archive', label: 'Archive', icon: <FiArchive />, disabled: Boolean(busy) },
  ]),
  { value: 'delete', label: 'Delete', icon: <FiTrash2 /> },
]}
																onChange={({ target: { value } }) => {
																	if (value === 'details') setActionDialog({ taskId: task.id, mode: 'details' });
if (value === 'archive') act(`archive:${task.id}`, () => api.archive(task.id), 'Task archived. Pending and active runs were cancelled.');
if (value === 'restore') act(`restore:${task.id}`, () => api.restore(task.id), 'Task restored, paused.');
if (value === 'skip') act(`skip:${task.id}`, () => api.changeNext(task.id, { action: 'skip' }), 'Next run skipped.');
if (value === 'snooze') setActionDialog({ taskId: task.id, mode: 'snooze' });
if (value === "run") act(`run:${task.id}`, () => api.runNow(task.id), `“${task.name}” was queued and starts as soon as it is this task's turn.`);
																	if (value === "pause") act(`pause:${task.id}`, () => task.enabled ? api.pause(task.id) : api.resume(task.id), task.enabled ? "Task paused." : "Task resumed.");
																	if (value === "cancel" && activeRun) act(`cancel:${task.id}`, () => api.cancel({ runId: activeRun.id }), "Run cancelled.");
																	if (value === "edit") setEditor({ task });
																	if (value === "delete") { setDeleteError(""); setConfirmDelete(task); }
																}}
															/>
														</td>
													</tr>
												);
											})}
										</tbody>
									</table>
								</div>
								<p className="tasks-muted tasks-count">
									{visible.length} of {data.tasks.length} task
									{data.tasks.length === 1 ? "" : "s"}
								</p>
							</>
						)}
					</section>

					<TaskResults initialRunId={initialRun?.id} tasks={data.tasks} selectedId={selectedId} onSelectTask={setSelectedId}
						status={resultStatus} onStatusChange={setResultStatus} history={history}
						pageSize={PAGE_SIZE} onPageChange={page => loadHistory(selectedId, (page - 1) * PAGE_SIZE)}
						onRetry={() => loadHistory(selectedId)} onOpenRun={onOpenRun} chatBusy={chatBusy} now={now} />
				</div>
			</div>

            {actionDialog && data.tasks.find(task => task.id === actionDialog.taskId) && <TaskActionDialog
              task={data.tasks.find(task => task.id === actionDialog.taskId)} mode={actionDialog.mode} models={models}
              onClose={() => setActionDialog(null)} onSnooze={async minutes => { await api.changeNext(actionDialog.taskId, {action:'snooze',minutes}); await refreshAll(); notify('Next run snoozed.', 'success'); }} />}
			{editor && (
				<TaskEditor
					key={editor.task?.id ?? "new"}
					task={editor.task}
					tasks={data.tasks}
					models={models}
					projects={projects}
					onClose={() => setEditor(null)}
					onSave={saveTask}
				/>
			)}
			{confirmDelete && (
				<DeleteDialog
					task={confirmDelete}
					runs={data.runs.filter((run) => run.taskId === confirmDelete.id)}
					busy={deleteBusy}
					error={deleteError}
					onCancel={() => setConfirmDelete(null)}
					onConfirm={deleteSelected}
				/>
			)}
		</main>
	);
}
