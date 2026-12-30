import { usePermissionCatalog } from '../usePermissionCatalog.js';
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LuChevronDown, LuCalendarClock, LuCpu, LuFileText, LuSave, LuPlus, LuSlidersHorizontal, LuX } from "react-icons/lu";
import { CheckboxField, NumberField, SearchableSelect, SelectField, TextAreaField, TextField } from "../FormControls";
import { PERMISSION_MODES, PERMISSION_MODE_LABELS } from "../../lib/permissionModes.mjs";
import {
	MISSED_POLICY_LABELS,
	WEEKDAY_LONG,
	buildTaskPayload,
	scheduleFromDraft,
	draftFromTask,
	timezoneOptions,
	timezoneOffsetLabel,
} from "../../lib/scheduledTasks.mjs";
import SchedulePreview from "./SchedulePreview.jsx";
import TaskModelSelect from "./TaskModelSelect.jsx";
import "./tasks.css";

const SCHEDULE_TYPES = [
	{ value: "file_change", label: "When local files change" },
	{ value: "interval", label: "Every N minutes or hours" },
	{ value: "weekly", label: "Every N weeks" },
	{ value: "monthly", label: "Every month" },
	{ value: "after_task", label: "After another task finishes" },
	{ value: "once", label: "One time" },
	{ value: "daily", label: "Every day" },
	{ value: "every_n_days", label: "Every N days" },
	{ value: "weekdays", label: "Selected weekdays" },
];

const MISSED_OPTIONS = ["until_next", "grace", "skip", "catch_up"].map((value) => ({
	value,
	label: MISSED_POLICY_LABELS[value],
}));

export default function TaskEditor({ task = null, tasks = [], models = [], projects = [], onClose, onSave }) {
	const dialogRef = useRef(null);
	const [draft, setDraft] = useState(() => draftFromTask(task));
	const zones = useMemo(() => timezoneOptions(draft.timezone).map((zone) => ({
		value: zone,
		label: `${zone} · ${timezoneOffsetLabel(zone)}`,
		description: zone === "Asia/Shanghai" ? "China · Beijing, Shanghai" : undefined,
	})), [draft.timezone]);
	const [errors, setErrors] = useState({});
	const [formError, setFormError] = useState("");
	const [warnings, setWarnings] = useState([]);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		const dialog = dialogRef.current;
		dialog?.showModal();
		return () => dialog?.close();
	}, []);

	// A validation error must never look like a muted hint, so errors are
	// rendered in the warning colour inside the field's hint slot.
	const withError = (field, hint) =>
		errors[field] ? (
			<span
				className="tasks-hint-error"
				role="alert"
			>
				{errors[field]}
			</span>
		) : (
			hint
		);
	const update = (patch) => {
		setDraft((current) => ({ ...current, ...patch }));
		setErrors((current) => {
			const next = { ...current };
			for (const key of Object.keys(patch)) delete next[key];
			return next;
		});
	};
	const updateSchedule = (patch) => update({ ...patch, scheduleTouched: true });

	const projectOptions = useMemo(() => {
		const options = (Array.isArray(projects) ? projects : []).map((project) => ({
			value: project.id,
			label: project.name || project.id,
		}));
		if (draft.projectId && !options.some((option) => option.value === draft.projectId))
			options.unshift({ value: draft.projectId, label: "Saved workspace (unavailable)" });
		return [{ value: "", label: "No workspace (casual context)" }, ...options];
	}, [projects, draft.projectId]);

	usePermissionCatalog();
	const permissionHint = useMemo(() => {
		if (draft.permissionMode === "read_only")
			return "Read-only is the safe default: the task can inspect and answer, but cannot change anything.";
		if (draft.permissionMode === "workspace_write")
			return "The task may edit files inside its workspace without asking.";
		if (draft.permissionMode === "ask_approval")
			return "Unattended tasks cannot answer approval prompts. If one is needed the run stops and is marked as needing attention.";
		if (draft.permissionMode?.startsWith('permission-')) return 'Custom rules apply each run. Actions requiring approval cannot proceed unattended.';
        return "Full access runs without prompts. Only choose this for tasks you fully trust.";
	}, [draft.permissionMode]);

	async function submit(event) {
		event.preventDefault();
		if (busy) return;
		const result = buildTaskPayload(draft, { existing: task });
		setWarnings(result.warnings ?? []);
		if (!result.ok) {
			setErrors(result.errors);
			setFormError("Check the highlighted fields.");
			return;
		}
		setErrors({});
		setFormError("");
		if (result.unchanged) {
			onClose();
			return;
		}
		setBusy(true);
		try {
			await onSave(result.payload, task);
		} catch (error) {
			setFormError(error?.message || "The task could not be saved.");
		} finally {
			setBusy(false);
		}
	}

	const predecessorOptions = [
		{ value: "", label: "Choose a task" },
		...tasks.filter((item) => item.id !== task?.id && !item.archivedAt).map((item) => ({ value: item.id, label: item.name })),
	];
	if (draft.predecessorId && !predecessorOptions.some(item => item.value === draft.predecessorId))
		predecessorOptions.push({ value: draft.predecessorId, label: "Predecessor deleted — choose another task" });
	const isDependency = draft.scheduleType === "after_task";
	const isOnce = draft.scheduleType === "once";
	const isFileChange = draft.scheduleType === "file_change";
	const preview = scheduleFromDraft(draft);
	return createPortal(
		<dialog
			ref={dialogRef}
			className="task-editor-modal model-settings-modal sk-surface-floating material-dialog sk-window sk-dialog fixed inset-0 m-auto h-[85dvh] max-h-[85dvh] w-[calc(100%-24px)] max-w-[1000px] overflow-clip p-0"
			aria-labelledby="task-editor-title"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) onClose();
			}}
		>
			<form
				className="tasks-editor"
				onSubmit={submit}
			>
				<header className="material-header sk-window-header sk-texture-grain tasks-editor-header">
					<div className="flex min-w-0 items-center gap-3">
                        <span className="material-fill sk-fill grid size-9 shrink-0 place-items-center text-[var(--accent)]"><LuCalendarClock size={18} aria-hidden="true" /></span>
                        <div className="min-w-0">
						<h2
							id="task-editor-title"
							className="text-sm font-semibold"
						>
							{task ? "Edit task" : "Create a scheduled task"}
						</h2>
						<p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
							Continuum runs this task in the background while the app is open.
						</p>
                        </div>
					</div>
					<button
						type="button"
						className="task-editor-close model-modal-icon ui-secondary-button material-control sk-button cursor-pointer grid size-7 shrink-0 place-items-center"
						onClick={onClose}
						aria-label="Close editor"
						disabled={busy}
					>
						<LuX size={17} aria-hidden="true" />
					</button>
				</header>

				<div className="tasks-editor-scroll model-settings-body">
				<fieldset
					className="tasks-editor-body"
					disabled={busy}
				>
					<section
						className="tasks-editor-section model-settings-section sk-surface-panel material-fill sk-fill"
						aria-label="Basics"
					>
						<h3 className="flex items-center gap-2 text-xs font-semibold"><LuFileText size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />What should it do?</h3>
						<TextField
							label="Task name"
							required
							maxLength={200}
							autoFocus
							value={draft.name}
							placeholder="e.g. Morning briefing"
							hint={withError('name', undefined)}
							onChange={(event) => update({ name: event.target.value })}
						/>
						<TextAreaField
							label="Instructions"
							required
							rows={5}
							value={draft.prompt}
							placeholder="Summarize yesterday's changes and list anything that needs my attention."
							hint={withError('prompt', "These instructions are sent each time the task runs.")}
							onChange={(event) => update({ prompt: event.target.value })}
						/>
                        <CheckboxField label="Show date in chat title" checked={draft.showChatDate}
                          hint="Minute and hour schedules also show the time. Uses the scheduled run date in the task’s timezone."
                          onChange={event => update({showChatDate: event.target.checked})} />
                        <SelectField label="Chat for each run" value={draft.chatMode}
                          items={[{value:'new',label:'Start a new chat every time'}, {value:'same',label:'Use the same chat for this task'}]}
                          hint={withError('chatMode', draft.chatMode === 'same' ? 'Each run adds these instructions to this task’s chat and continues with its previous conversation. If that chat is deleted, a new one is created.' : 'Each run starts its own chat with no conversation from earlier runs.')}
                          onChange={event=>update({chatMode:event.target.value})} />
					</section>

					<section
						className="tasks-editor-section model-settings-section sk-surface-panel material-fill sk-fill"
						aria-label="Schedule"
					>
						<h3 className="flex items-center gap-2 text-xs font-semibold"><LuCalendarClock size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />When should it run?</h3>
						<div className="tasks-grid-2">
							<SelectField
								label="Trigger"
								items={SCHEDULE_TYPES}
								value={draft.scheduleType}
								hint={withError('scheduleType', undefined)}
								onChange={(event) => updateSchedule({ scheduleType: event.target.value })}
							/>
							{!isDependency && !isFileChange && (
								<SearchableSelect
									label="Timezone"
									items={zones}
									searchPlaceholder="Search timezones (e.g. China, Tokyo, London)…"
									value={draft.timezone}
									required
									hint={withError('timezone', "Dates and times use this timezone. The task runs at the selected local time, even if your computer uses a different timezone.")}
									onChange={(event) => updateSchedule({ timezone: event.target.value })}
								/>
							)}
						</div>
						{isDependency ? (
							<>
								<SelectField
									label="Predecessor task"
									items={predecessorOptions}
									value={draft.predecessorId}
									hint={withError('predecessorId', "Runs once after each success or failure, including manual runs. Cancelled, interrupted, or skipped runs do not trigger it.")}
									onChange={(event) => updateSchedule({ predecessorId: event.target.value })}
								/>
                                <SelectField label="Run after" value={draft.outcome} items={[{value:'either',label:'Success or failure'}, {value:'success',label:'Success only'}, {value:'failure',label:'Failure only'}]} onChange={event => updateSchedule({outcome:event.target.value})} />
								<CheckboxField
									label="Include the previous task’s result and failure details"
									checked={draft.includeResult}
									hint="The new task runs in its own chat. The previous result is included as reference data."
									onChange={(event) => updateSchedule({ includeResult: event.target.checked })}
								/>
							</>
						) : isFileChange ? (
                            <><SelectField label="Workspace to monitor" items={projectOptions} value={draft.projectId} hint={withError('projectId')} onChange={event=>update({projectId:event.target.value})} /><TextField label="File or folder (relative to workspace)" value={draft.watchPath} placeholder="notes" hint={withError('watchPath','Checked locally every 30 seconds. Changes must remain stable for one check. Hidden folders, build output and symbolic links are excluded; choose up to 5000 entries.')} onChange={event=>updateSchedule({watchPath:event.target.value})} /></>
                        ) : isOnce ? (
							<div className="tasks-grid-2">
								<TextField
									label="Date"
									type="date"
									required
									value={draft.onceDate}
									hint={withError('onceDate', undefined)}
									onChange={(event) => updateSchedule({ onceDate: event.target.value })}
								/>
								<TextField
									label="Time"
									type="time"
									required
									value={draft.onceTime}
									hint={withError('onceTime', undefined)}
									onChange={(event) => updateSchedule({ onceTime: event.target.value })}
								/>
							</div>
						) : (
							<>
                                {draft.scheduleType === 'interval' && <SelectField label="Interval timing" value={draft.intervalMode} items={[{value:'fixed',label:'Fixed elapsed intervals'}, {value:'after_completion',label:'Wait after each run finishes'}]} onChange={event=>updateSchedule({intervalMode:event.target.value})} />}
                                {draft.scheduleType === 'interval' && <NumberField label="Repeat every (minutes)" min={1} max={525600} value={draft.intervalMinutes} hint={withError('intervalMinutes', '60 minutes = 1 hour. Fixed intervals follow elapsed time, including across daylight-saving changes.')} onChange={event => updateSchedule({intervalMinutes:event.target.value})} />}
                                {draft.scheduleType === 'weekly' && <NumberField label="Repeat every (weeks)" min={1} max={520} value={draft.intervalWeeks} hint={withError('intervalWeeks')} onChange={event => updateSchedule({intervalWeeks:event.target.value})} />}
                                {draft.scheduleType === 'monthly' && <>
                                  <SelectField label="Monthly pattern" value={draft.monthMode} items={[{value:'date',label:'Day of month'}, {value:'last_day',label:'Last day of month'}, {value:'nth_weekday',label:'Weekday of month'}]} onChange={event => updateSchedule({monthMode:event.target.value})} />
                                  {draft.monthMode === 'date' && <NumberField label="Day of month" min={1} max={31} value={draft.monthDay} hint={withError('monthDay','Months without this date are skipped.')} onChange={event => updateSchedule({monthDay:event.target.value})} />}
                                  {draft.monthMode === 'nth_weekday' && <div className="tasks-grid-2"><SelectField label="Which week" value={draft.ordinal} items={['First','Second','Third','Fourth','Fifth','Last'].map((label,index)=>({value:String(index===5?-1:index+1),label}))} onChange={event=>updateSchedule({ordinal:event.target.value})} /><SelectField label="Weekday" value={draft.monthWeekday} items={WEEKDAY_LONG.map((label,index)=>({value:String(index),label}))} onChange={event=>updateSchedule({monthWeekday:event.target.value})} /></div>}
                                </>}
								<div className="tasks-grid-2">
									<TextField
										label="Start date"
										type="date"
										value={draft.startDate}
										hint={withError('startDate', "Leave empty to start from today.")}
										onChange={(event) => updateSchedule({ startDate: event.target.value })}
									/>
									<TextField
										label={draft.scheduleType === "interval" ? "Anchor time" : "Time of day"}
										type="time"
										required
										value={draft.atTime}
										hint={withError('atTime', draft.scheduleType === "interval" ? "Used with Start date. Without a start date, intervals begin when saved." : undefined)}
										onChange={(event) => updateSchedule({ atTime: event.target.value })}
									/>
								</div>
								{draft.scheduleType === "every_n_days" && (
									<NumberField
										label="Repeat every (days)"
										min={1}
										max={3650}
										value={draft.intervalDays}
										hint={withError('intervalDays', undefined)}
										onChange={(event) => updateSchedule({ intervalDays: event.target.value })}
									/>
								)}
								{["weekdays", "weekly"].includes(draft.scheduleType) && (
									<div className="tasks-weekdays">
										<span className="tasks-field-label">Days</span>
										<div
											className="tasks-weekday-row"
											role="group"
											aria-label="Weekdays"
										>
											{WEEKDAY_LONG.map((label, day) => {
												const active = draft.weekdays.includes(day);
												return (
													<button
														key={label}
														type="button"
														className="ui-secondary-button material-control sk-button cursor-pointer tasks-weekday"
														aria-pressed={active}
														aria-label={label}
														onClick={() =>
															updateSchedule({
																weekdays: active
																	? draft.weekdays.filter((value) => value !== day)
																	: [...draft.weekdays, day].sort((left, right) => left - right),
															})
														}
													>
														{label.slice(0, 3)}
													</button>
												);
											})}
										</div>
										{errors.weekdays && <p className="tasks-field-error">{errors.weekdays}</p>}
									</div>
								)}
							</>
                        )}
                        {!isDependency && !isFileChange && !isOnce && <details className="tasks-editor-advanced"><summary><LuChevronDown aria-hidden="true" /> More schedule options</summary><div className="tasks-editor-advanced-body">
                          {draft.scheduleType !== 'interval' && <TextField label="Multiple times per day (optional)" placeholder="09:00, 18:00" value={draft.extraTimes} hint={withError('extraTimes','Comma-separated 24-hour times. Replaces Time of day when filled.')} onChange={event=>updateSchedule({extraTimes:event.target.value})} />}
                          <div className="tasks-grid-2"><TextField label="End date (optional)" type="date" value={draft.endDate} hint={withError('endDate')} onChange={event=>updateSchedule({endDate:event.target.value})} /><NumberField label="Stop after occurrences (optional)" min={1} max={1000} value={draft.occurrenceCount} hint={withError('occurrenceCount','Counts scheduled times, including missed or skipped ones.')} onChange={event=>updateSchedule({occurrenceCount:event.target.value})} /></div>
                        </div></details>}
                        <SchedulePreview schedule={preview.schedule} timezone={draft.timezone} enabled={draft.enabled} />
                    </section>

                    <section
                        className="tasks-editor-section model-settings-section sk-surface-panel material-fill sk-fill"
                        aria-label="Model and permissions"
					>
						<h3 className="flex items-center gap-2 text-xs font-semibold"><LuCpu size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />Which model, and how much may it do?</h3>
                        <TaskModelSelect models={models} value={draft.modelId}
                            hint={withError('modelId', "Each run uses this provider and model. Local models are loaded before the run starts.")}
                            onChange={modelId => update({ modelId })} />
                        <TaskModelSelect models={models} value={draft.fallbackId} optional
                            hint={withError('fallbackId', "Used when the primary model cannot be prepared for the run.")}
                            onChange={fallbackId => update({ fallbackId })} />
						<SelectField
							label="Permission mode"
							items={PERMISSION_MODES.map((mode) => ({
								value: mode,
								label: PERMISSION_MODE_LABELS[mode] ?? mode,
							}))}
							value={draft.permissionMode}
							hint={permissionHint}
							onChange={(event) => update({ permissionMode: event.target.value })}
						/>
					</section>

					<details className="tasks-editor-advanced model-settings-section sk-surface-panel material-fill sk-fill">
						<summary><LuSlidersHorizontal size={16} className="text-[var(--accent)]" aria-hidden="true" /><LuChevronDown className="tasks-disclosure-icon" aria-hidden="true" />Advanced options</summary>
						<div className="tasks-editor-advanced-body">
							<SelectField
								label="Workspace"
								items={projectOptions}
								value={draft.projectId}
								hint={withError('projectId',"The scheduled chat opens inside this workspace so it can use its instructions and files.")}
								onChange={(event) => update({ projectId: event.target.value })}
							/>
							<SelectField
								label="If a run is missed or interrupted"
								items={MISSED_OPTIONS}
								value={draft.missedPolicy}
								hint="Latest run only retries when the app opens, until the next scheduled occurrence. Retrying follows the selected chat mode and may repeat earlier actions."
								onChange={(event) => update({ missedPolicy: event.target.value })}
							/>
							{draft.missedPolicy !== "until_next" && (
								<div className="tasks-grid-2">
									<NumberField
										label="Grace period (hours)"
										min={0}
										max={8760}
										value={draft.graceHours}
										disabled={draft.missedPolicy !== "grace"}
										hint={withError('graceHours', undefined)}
										onChange={(event) => update({ graceHours: event.target.value })}
									/>
									<NumberField
										label="Maximum overdue (days)"
										min={1}
										max={365}
										value={draft.maxOverdueDays}
										hint={withError('maxOverdueDays', "Older runs expire instead of running very late.")}
										onChange={(event) => update({ maxOverdueDays: event.target.value })}
									/>
								</div>
							)}
							<NumberField
								label="Maximum run time (minutes)"
								min={0}
								max={360}
								placeholder="0 (no time limit)"
								value={draft.maxRunMinutes}
								hint={withError('maxRunMinutes', "Enter a value in minutes. Default: 0 (no time limit). With 0, the agent runs until it finishes or you stop it. A positive limit stops the run when reached.")}
								onChange={(event) => {
									const value = event.target.value;
									if (value === "" || /^\d+$/.test(value)) update({ maxRunMinutes: value });
								}}
							/>
							<CheckboxField
								label="Task is enabled"
								checked={draft.enabled}
								hint="Paused tasks keep their schedule and history but do not run automatically."
								onChange={(event) => update({ enabled: event.target.checked })}
							/>
						</div>
					</details>

					{formError && (
						<p
							role="alert"
							className="tasks-form-error"
						>
							{formError}
						</p>
					)}
					{warnings.map((warning) => (
						<p
							key={warning}
							className="tasks-form-warning"
						>
							{warning}
						</p>
					))}
				</fieldset>
				</div>

				<footer className="material-footer sk-window-footer tasks-editor-footer">
					<button
						type="button"
						className="ui-secondary-button material-control sk-button inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 px-2.5 py-0 text-[11px] font-medium"
                        style={{ height: 40, minHeight: 40, boxSizing: "border-box" }}
						onClick={onClose}
						disabled={busy}
					>
						Cancel
					</button>
					<button
						type="submit"
						className="material-primary sk-button sk-primary inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 px-3 py-0 text-xs font-semibold"
                        style={{ height: 40, minHeight: 40, boxSizing: "border-box" }}
						disabled={busy}
					>
						{task ? <LuSave size={16} aria-hidden="true" /> : <LuPlus size={16} aria-hidden="true" />}
                        {busy ? "Saving…" : task ? "Save changes" : "Create task"}
					</button>
				</footer>
			</form>
		</dialog>,
		document.body,
	);
}
