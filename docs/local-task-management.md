# Local task management

Implemented December 2, 2026. All definitions, run snapshots, revisions and change records are stored in the local SQLite database. The existing Electron scheduler remains the sole execution owner.

## User surfaces

- **Tasks list:** Archived filter; schedule timezone and exact next-run tooltip.
- **Task menu:** details, run now, pause/resume, edit, skip next, custom snooze, archive, delete. Archived tasks offer details, restore and delete.
- **Details dialog:** saved definition, permissions, missed-run behavior, runtime and next scheduled times.
- **Task editor:** once, daily, every N days, selected weekdays, elapsed minute/hour intervals, every N weeks, monthly dates/last day/nth weekday, dependency outcomes, and local workspace file-change triggers. Multiple times and optional end date/count are under More schedule options. The schedule preview uses the main-process calculator.
- **General Settings:** keep running in tray and start at login. These are opt-in. Start at login is available in installed builds; Linux uses the user's autostart directory, Windows/macOS use Electron login items. Quit stops the app. Closing the main window hides it only if a tray was successfully created.
- **Chat:** native scheduled-task tools share the scheduler service; successful task results include an Open task action.

## Chat mode

Each task chooses New chat each run (the default, including existing tasks) or Same chat for this task. Shared mode appends the current run instructions to a persistent task-owned conversation and uses its prior active history through the normal context/compaction pipeline. Different tasks never share that conversation. A deleted shared chat is replaced on the next run, and changing workspace starts a separate chat. Switching to new-chat mode preserves the prior shared chat; switching back resumes it if it still exists in the same workspace. Busy shared chats defer the run before appending instructions. Every run keeps its own run record even when its chat is shared.

## Lifecycle contracts

Archive preserves the definition and history, disables execution, clears its next run, and cancels all its pending and active work. Dependent queued/waiting automatic runs are also cancelled. Restore leaves the task paused with no next run; explicit Resume calculates a future occurrence. Archived tasks cannot be edited, resumed or manually run before restoration.

Pause leaves active work running but cancels automatic queued/model-waiting work. Deleting a task removes its definition and cancels work while preserving run history. New runs store a definition snapshot so later edits/deletion do not erase historical instructions and identity.

Skip-next records a skipped occurrence and advances the original recurrence. Recovery must not retry a user-skipped occurrence. Snooze retains the original occurrence ID and delays it by a chosen number of minutes. Intervening calendar occurrences are combined into that delayed run; following occurrences retain the original anchor. Snoozed runs do not expire merely because the next original occurrence passed.

Fixed intervals follow elapsed UTC minutes. Completion-relative intervals wait after each automatic run finishes; later preview dates are estimates, and no overlapping occurrences are queued. Local file triggers save a metadata fingerprint, wait for one stable poll, and enqueue only on change. The checkpoint survives restart; polling is bounded to 5000 entries, excludes hidden/build directories, and never follows symlinks. Explicit Resume saves a fresh baseline; an app restart retains the old baseline to detect changes while it was closed. Without a start date, the first occurrence is one interval after saving; an explicit start date/time supplies the anchor. Calendar rules follow the selected IANA timezone. Nonexistent spring-forward times shift to the first valid instant; fall-back ambiguity executes once at the first occurrence. Missing monthly dates are skipped; Last day of month is a separate rule. Occurrence limits count scheduled slots, including missed/skipped ones, independently of successful and manual runs.

## Agent boundary

`scheduledTaskTools.js` defines list/get/create/update/manage tools and receives the live service from IPC registration. Workspace chats are scoped to that workspace; casual chats can manage the user's local tasks under the current permission mode. Creation defaults to the chat's local model, workspace and read-only execution. Tool schemas and runtime checks reject unsupported fields, nonlocal model selections and permission escalation. Task mutations require approval in Workspace Write/Ask for Approval and are unavailable in Read Only; Full Access retains its existing permission behavior.

Updates/manage calls require the revision returned by get/list. Stable creation keys make retries idempotent. A local change log records UI/chat source. Scheduled turns do not advertise task-mutation tools and the dispatcher independently rejects unattended mutations. Scheduled turn/tool budgets are enforced in the common agent loop through the trusted headless sender, not renderer-provided flags.

## Verification

Focused tests cover recurrence/DST/interval limits, editor round trips, lifecycle and cancellation during preparation, snooze/skip, revision conflicts, tool scoping/idempotency, task permissions, IPC/preload, headless execution and local background settings. `tests/scheduledTaskFeatures.ui.cjs` uses a controlled API fixture with the real schedule calculator and complete built CSS. It checks archive/restore, skip/custom snooze, details preview and recurrence editing, completion-relative intervals and file-trigger fields, plus narrow layout. It does not manipulate the user's task database.

Two existing `memoryChat.test.mjs` usage-accounting assertions fail with both the unchanged HEAD loop and the current loop. The new scheduled execution-limit test passes independently. A build/test result does not establish live OS login registration, hardware wake behavior, or live model execution; background settings are tested with isolated OS/Electron mocks. Main-process changes require restarting Continuum.
