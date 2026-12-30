# Scheduled tasks

The task editor accepts [custom permission modes](tools-and-permissions.md#custom-permission-modes). Each run uses the current rules. **Ask every time** defers that action during unattended runs. Deleting a mode makes its tasks use **Read Only**.

## Create a task properly

1. Open **Tasks → Create task**.
2. Set **Task name** and **Instructions**. State the goal, files/sources, desired output, and completion criteria. A task needs actionable instructions, not just a title.
3. Choose **Chat for each run**: a new chat per run or the same chat for this task.
4. Select **Trigger**, dates/times, and **Timezone** where applicable. Review the upcoming-run preview.
5. Choose the primary model and optional fallback. The fallback is used when the primary cannot be prepared, not a guarantee to rerun every failed task with another model.
6. Choose **Permission mode**. Under **Advanced options**, choose **Workspace** if the task needs project files/instructions.
7. Review **If a run is missed or interrupted**, **Maximum run time (minutes)**, and **Task is enabled**, then choose **Create task** (or **Save changes** when editing).
8. Use **Run now** if you want a manual check; it executes real instructions and may have side effects under the selected permissions. Review run results rather than assuming scheduling proves execution.

Example instructions: “Review the notes in this workspace, identify unfinished items, and produce a short summary with file references. Do not edit files.” Adapt instructions to the user's actual goal.

## Trigger options

| Trigger | Important details |
| --- | --- |
| One time | Date/time in the selected timezone. |
| Daily / every N days | Calendar recurrence; optionally specify multiple times. |
| Selected weekdays / every N weeks | Choose weekdays and the week interval where offered. |
| Monthly | Day of month, Last day of month, or Weekday of month. Missing dates such as the 31st are skipped in shorter months. |
| Minute/hour interval | Enter minutes (60 = one hour). Fixed elapsed intervals keep their anchor; Wait after each run finishes is completion-relative. |
| After another task | Choose predecessor and Success only, Failure only, or Success or failure. Optionally include its result/failure details. |
| Workspace file change | Choose workspace and relative file/folder. Polls every 30 seconds and waits for a stable check. Hidden/build folders and symlinks are excluded; bounded to 5,000 entries. |

**More schedule options** includes **Multiple times per day (optional)**, **End date (optional)**, and **Stop after occurrences (optional)** where applicable. Multiple times replaces Time of day when filled. Occurrence counts include missed/skipped scheduled slots, not just successful executions. Calendar schedules follow the chosen timezone; interval schedules follow elapsed time. Spring-forward missing times shift to a valid instant; repeated fall-back times run once.

## Chat mode

New chat each run isolates runs. Same chat for this task retains task-owned conversation context; it does not share one conversation with other tasks. A deleted shared chat is replaced, and a workspace change starts a separate chat. Switching modes preserves a prior shared chat when still compatible. Every execution keeps its own run record.

## Missed runs and runtime

The editor offers four policies:

- **Run the latest missed or interrupted task when the app opens:** latest-run-only retry until the next occurrence.
- **Run once if still within the grace period:** run a qualifying recent occurrence, rather than all missed occurrences.
- **Skip missed runs:** leave missed occurrences unexecuted.
- **Catch up on every missed run:** queue eligible missed occurrences, subject to overdue bounds and execution rules.

Grace period and maximum-overdue controls appear where applicable. Latest-run retry follows the displayed policy until the next scheduled occurrence. Retrying can repeat earlier actions, so avoid assuming interrupted side effects are automatically rolled back.

**Maximum run time (minutes)**: 0 means no time ceiling; a positive number stops the run when reached. This does not disable permissions, provider limits, or other execution safeguards. Eligible approvals can use optional automatic review; actions still needing a human are deferred while independent permitted work continues. Unresolved actions belong in the run’s final report. User-input questions and other execution limits can still stop a run. The positive wall-clock limit includes approval waiting. See [approval behavior](tools-and-permissions.md#approval-queue-and-unattended-runs).

## Keep the app available

Tasks run on this PC while Continuum is running and the PC is awake. **Settings → General → Startup & background** offers tray operation and start-at-login. Both are opt-in; login startup needs an installed desktop build. Closing hides the window only when tray operation is available/enabled. **Quit Continuum** stops the app and scheduling. Sleep/shutdown delays execution; missed-run policy determines what happens on return. This is not a cloud scheduler.

## Manage and troubleshoot

Task menus offer details, Run now, pause/resume, edit, skip next, snooze, archive, and delete. Archived tasks offer restore/delete. Pause leaves active work running but stops automatic queued work. Archive cancels pending/active work and preserves history; restore leaves the task paused. Skip advances the recurrence; snooze delays the occurrence. Deleting a definition preserves run history.

If it didn't run, check enabled/archive state, timezone/next-run time, app availability, model preparation, queue/waiting status, predecessor/file-change conditions, missed-run policy, permissions, and run errors. Runs use a serial queue, so due does not mean immediately executing.

Agents have native task-management tools, subject to permission and model restrictions. Current agent tools support local-model task creation; UI cloud-model selection does not imply identical tool support. Unattended runs cannot modify task definitions.

Sources: src/components/scheduled-tasks/TaskEditor.jsx; src/components/scheduled-tasks/TaskModelSelect.jsx; docs/local-task-management.md; README.md.
