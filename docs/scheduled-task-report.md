# Scheduled Task System — Architecture Report

Read-only analysis of how scheduled tasks work in this project.
Source of truth: `src/main/scheduledTasks.js` (1,792 lines), `src/lib/scheduleCalc.cjs`, `src/main/db.js`, `src/main/ipcHandlers.js`, root `main.js`, `SCHEDULED_TASK_MODEL_SWAP_PROMPT.md`.

---

## 1. Overview

The system lets users define recurring or one-shot agent tasks ("scheduled tasks"). Each task has a prompt, a project, a schedule (in a timezone), a model (+ optional fallbacks), a missed-run policy, a permission mode, and a wall-clock budget. A main-process scheduler ticks every 30 seconds, detects due tasks, prepares a model, and runs each occurrence through the same agent pipeline an interactive chat turn uses.

Key design properties:

- **Single scheduler singleton** in the main process (`createScheduler(...)`), created in the app composition root.
- **SQLite-backed** state: tasks and run history are rows, not in-memory objects.
- **Idempotent by construction**: a unique constraint on `(task_id, scheduled_for)` plus `INSERT OR IGNORE` means a tick can never double-book an occurrence, even after crashes or restarts.
- **Serial execution**: a run queue is drained with concurrency 1 — one scheduled run at a time.
- **Failure is a state, not an exception**: model load failures, missing leases, and approval waits all map to run statuses (`deferred`, `waiting_for_model`, `blocked`, …) and are retried or surfaced on the next tick.

---

## 2. File map

| File | Role |
|---|---|
| `src/main/scheduledTasks.js` | The entire scheduler: state machine, tick loop, due-run evaluation, model prep/swap, execution, lifecycle. |
| `src/lib/scheduleCalc.cjs` | Pure schedule math: next occurrence, missed-occurrence evaluation, DST handling. No I/O. |
| `src/main/db.js` | SQLite schema for `scheduled_tasks` / `scheduled_task_runs` and additive migrations. |
| `src/main/ipcHandlers.js` | `scheduled-task:*` IPC handlers (list/get/create/update/pause/resume/delete/run-now/cancel/history/subscribe). |
| `main.js` (root) | Composition root: creates the scheduler, wires callbacks, starts it, handles power and shutdown. |
| `src/components/scheduled-tasks/` | Renderer UI: `TasksView`, `TaskEditor`, `TaskDetails`, `TaskResults`. |
| `src/lib/scheduledTasks.mjs` | Renderer-side formatting helpers. |
| `SCHEDULED_TASK_MODEL_SWAP_PROMPT.md` | Design doc for the local→local model-swap behavior (implemented). |

---

## 3. Wiring and lifecycle (root `main.js`)

- **Creation (≈line 1057):** `scheduledTaskScheduler = createScheduler({ ... })`, constructed **before** IPC registration so the composition root can subscribe to scheduler events, but **started only after** the chat turn handler exists. The callbacks injected are: `launchModel`, `getEngineConfig`, `getEngines`, `getEngineLifecycle`, `isAppShuttingDown`, `getScannedModels`, `stopEngine`, and `unloadIdleForScheduledTask: true` (an idle local model is unloaded before loading a different one for a task).
- **Start (≈line 1121):** `scheduledTaskScheduler.start()` — the startup tick runs immediately, then repeats every 30 s.
- **Power events (≈lines 1124–1135):** `powerMonitor.on("suspend")` → `handleSuspend()`; `powerMonitor.on("resume")` → `handleResume()` forces an immediate tick. Sleep is treated exactly like a closed laptop: missed occurrences are reconciled on wake per each task's missed-run policy.
- **Graceful shutdown (≈line 1172):** `stop({ reason: 'app-shutdown' })` with a 10 s grace period to let in-flight runs finish or be marked.
- **Hard shutdown (≈line 119):** SIGINT/SIGTERM handlers call `markInterruptedSync('app-shutdown')` so in-flight runs are marked `interrupted` before the process exits — the detached model engine is then reaped.
- The scheduler **never requires a live window**; it operates purely on the database and engine state.

---

## 4. The tick loop

Constants (`scheduledTasks.js` lines 43–50, 510):

| Constant | Value | Meaning |
|---|---|---|
| `DEFAULT_TICK_MS` | 30 000 | Interval between ticks. |
| `DEFAULT_STARTUP_CAP` | 5 | Max runs claimed on the startup tick (anti-storm). |
| `DEFAULT_GRACE_HOURS` | 24 | Default grace window for the `grace` policy. |
| `DEFAULT_MAX_OVERDUE_DAYS` | 7 | Default horizon after which overdue runs expire. |
| `DEFAULT_MODEL_LEASE_WAIT_MS` | 600 000 | Default wait for an interactive turn to release the model. |
| `DEFAULT_MODEL_READY_WAIT_MS` | 600 000 | Max wait for a launched model to become ready. |
| `DEFAULT_MODEL_READY_POLL_MS` | 250 | Poll interval while waiting for engine readiness. |
| `DEFAULT_MAX_WALL_CLOCK_MS` | 1 800 000 | Default per-run wall-clock budget (30 min). |
| `DEFAULT_SWAP_WAIT_MS` | 600 000 | Wait for a model swap (reuses the lease wait). |
| `MAX_OCCURRENCES` (scheduleCalc) | 400 | Hard cap on occurrences recovered in one catch-up. |

Mechanics:

1. `start()` arms a **`setInterval` of 30 s, `unref()`'d** (it never keeps the process alive). The first tick is immediate.
2. **Startup tick** runs, in order:
   - `recoverInterruptedRuns` — run rows left in non-terminal states by a previous process are reconciled.
   - `promoteDeferred` — deferred runs whose `deferred_until` has passed become claimable.
   - `applyStartupCap` — limits the number of runs claimed on startup to 5, so a laptop that slept for days does not launch a storm of engines.
3. **Re-entrancy guard:** a `tickPromise` ensures only one tick executes at a time; overlapping ticks are coalesced.
4. **`drain()`** processes the claim queue **serially (concurrency 1)**: one run executes fully before the next is claimed.

---

## 5. Due-run evaluation (`processDueTasks`)

Each tick:

1. Select tasks: `enabled = 1 AND next_run_at <= now`.
2. For each task, `scheduleCalc.evaluateMissedOccurrences` computes which wall-clock occurrences fall in the gap since the last processed time, honoring the schedule type and timezone, with **DST rules**:
   - a nonexistent wall time (spring-forward) resolves to the **first valid instant**;
   - an ambiguous wall time (fall-back) resolves to the **first occurrence**.
3. In **one transaction**, per occurrence it:
   - inserts a run row with status `queued`, `deferred`, `missed`, or `expired`, applying the task's missed policy;
   - advances the task's `next_run_at` to the next future occurrence.
4. Idempotency: the `UNIQUE(task_id, scheduled_for)` constraint plus `INSERT OR IGNORE` makes the evaluation safely re-runnable (after crashes, restarts, or a second tick racing the first).

### Missed-run policies

| Policy | Behavior |
|---|---|
| `until_next` (default) | Missed occurrences are recorded as `missed`/`expired` and skipped; only the latest eligible occurrence runs. |
| `grace` | Occurrences within `graceHours` (default 24 h) of "now" are still eligible; latest eligible only. |
| `skip` | Missed occurrences are not recorded or run. |
| `catch_up` | **All** missed occurrences are queued (cap 400 per recovery). |

`maxOverdueDays` (default 7, configurable 1–365) is a horizon: an occurrence older than that is marked `expired` instead of running (non-dependency runs; see claim section).

### Schedule types

`once`, `daily`, `every_n_days`, `weekdays`, `after_task` (dependency trigger; creation is cycle-checked so `A → B → A` is rejected). All times are stored as **UTC epoch milliseconds** (`next_run_at`, `scheduled_for`); the task's IANA `timezone` drives occurrence math.

---

## 6. Claiming and the state machine

`claimNextQueued` picks the next `queued` run **FIFO by `scheduled_for`** (oldest first) and moves it toward execution, with these guards:

- The task was **deleted** in the meantime → run `cancelled`.
- The task was **paused** → run `deferred` (re-evaluated on resume).
- The run was **superseded** by a newer occurrence (policy `until_next`) → `expired`.
- The run is older than `maxOverdueDays` (non-dependency) → `expired`.

### Run statuses

- **Non-terminal:** `deferred`, `queued`, `waiting_for_model`, `waiting_for_lease`, `running`
- **Terminal:** `completed`, `failed`, `skipped`, `missed`, `interrupted`, `expired`, `blocked`, `cancelled`

`finalizeRun` is transactional and **never overwrites a terminal state** — a late finalize from a superseded run cannot corrupt the outcome of the one that replaced it.

---

## 7. Model preparation (`prepareModelForTask`)

Before a run executes, the scheduler guarantees a usable model:

1. **Lease wait:** if an interactive turn is using a local engine, the run waits for the lease (`waiting_for_lease` / `waiting_for_model`), unbounded by default but **cancellable** (pause/cancel/shutdown).
2. **Candidates:** the task's primary model plus up to **8 fallback models** (validation rejects `fallback` arrays longer than 8).
3. **Cloud vs local:** cloud models need no local engine management.
4. **Swap logic** (`trySwapForTaskModel`, per `SCHEDULED_TASK_MODEL_SWAP_PROMPT.md`, implemented):
   - applies **local→local only**;
   - checks available VRAM via `gpuMemory`;
   - `unloadIdleForScheduledTask: true` — an idle local model is unloaded before loading the task's model (set in the composition root).
5. **Launch:** `launchModel` uses the saved per-model load preferences.
6. **Readiness:** `awaitEngineReady` polls at 250 ms intervals, up to 10 minutes.
7. **Failure:** load failures stop the engine and requeue the run as `deferred` with `failure_reason` prefixed `Model preparation will retry:`, `retry_count` incremented, and `deferred_until = now + max(tickMs, deferMs)` — the next tick promotes it again.

---

## 8. Execution (`executeRun`)

- **Session naming:** `scheduled-<runId>` or `scheduled-<runId>-retry-<n>` — deterministic and inspectable.
- Runs through the **same agent pipeline** as an interactive turn (created after the chat turn handler, by design in `main.js`).
- **Permission mode** from the task definition; the run respects the same approval machinery.
- **Wall-clock budget:** default 30 min (`DEFAULT_MAX_WALL_CLOCK_MS`), per-task configurable.
- **Approval boundaries:** requests via `engine:request-tool-approval`, `engine:ask-user`, plus `tool-limit-reached` and `loop:paused` park the run in status **`blocked`** until the user acts; it is not a failure.
- **Dependencies:** when a task's trigger is `after_task`, completion of the parent run creates child runs with `trigger = 'dependency'`, optionally carrying the parent's **result context** into the child prompt.
- **Notifications:** desktop notifications are sent on completion/failure of runs.
- **Result storage:** terminal runs keep `model`, `fallbackUsed`, `usage`, `failure_reason`, `result`, and a `context` JSON blob; run history is preserved even after the task is deleted (no FK cascade on the runs table).

---

## 9. Data model (`src/main/db.js`)

### `scheduled_tasks`

Core columns include `id`, `name`, `prompt`, `project_id`, `schedule_json`, `timezone`, `enabled`, `next_run_at` (UTC epoch ms), `created_at`, `updated_at`; configuration is stored as JSON columns: `model_json`, `fallback_json`, `missed_policy_json`, `budget`.

### `scheduled_task_runs`

Per-occurrence records: `task_id`, `scheduled_for`, `trigger` (`schedule` | `manual` | `dependency`), `status`, `failure_reason`, `model_json`, `fallback_used`, `usage_json`, `deferred_until`, `claimed_at`, `retry_count`, `source_run_id`, `context_json`, `session_id`, timestamps. **No cascade** on task deletion — history outlives tasks.

### Indexes

- `idx_scheduled_tasks_next` — the due-scan (`enabled` + `next_run_at`).
- `idx_scheduled_runs_task_status` (task/status lookup and history).
- `idx_scheduled_runs_session` — run → session join.
- `idx_scheduled_runs_source` — dependency lineage.

### Migrations

Additive only; tracked in a `scheduler_migrations` table. One shipped migration: **`latest-recovery-v1`**, which rewrites legacy `catch_up` policies to `until_next` (safe default: no catch-up storms on legacy tasks).

---

## 10. IPC surface (`src/main/ipcHandlers.js`)

Channels (all gated by `isTrustedSender`, which verifies the sender is the main window's main frame at the expected origin):

| Channel | Purpose |
|---|---|
| `scheduled-task:list` | All tasks, ordered. |
| `scheduled-task:get` | One task by id. |
| `scheduled-task:create` | Validate + insert; computes initial `next_run_at`. |
| `scheduled-task:update` | Partial patch (schedule, model, fallback, missed policy, budget, permission mode, enabled). |
| `scheduled-task:pause` / `:resume` | Toggle `enabled`; resume reconciles missed occurrences. |
| `scheduled-task:delete` | Delete task (runs kept). |
| `scheduled-task:run-now` | Insert a **manual** run with a synthetic unique `scheduled_for` slot and drain immediately (bypasses the 30 s wait). |
| `scheduled-task:cancel` | Cancel a pending/running run. |
| `scheduled-task:history` | Runs for a task, newest first. |
| `scheduled-task:subscribe` | Opt a renderer in for live events. |

Events are broadcast as **`scheduled-task:event`** to opted-in senders, so the UI updates without polling.

---

## 11. Renderer

- `src/components/scheduled-tasks/` — `TasksView` (list + create), `TaskEditor` (form: schedule, timezone, model + fallbacks, missed policy, budget, permission mode), `TaskDetails` (single task + live status), `TaskResults` (run history with status/usage/failure details).
- `src/lib/scheduledTasks.mjs` — formatting helpers (times, statuses, schedule summaries).
- The UI subscribes once via `scheduled-task:subscribe` and re-renders on each `scheduled-task:event`.

---

## 12. Failure & recovery matrix

| Failure | Handling |
|---|---|
| App crash / kill mid-run | Run left non-terminal → `recoverInterruptedRuns` on next startup; hard signals mark `interrupted` synchronously. |
| Sleep/suspend | `handleSuspend`/`handleResume`; resume forces a tick; missed occurrences resolved per policy. |
| Model load failure | Run `deferred` with retry (`retry_count`, `deferred_until`); engine stopped before retry. |
| Model busy with interactive turn | Wait for lease (default unbounded, cancellable); status `waiting_for_lease`/`waiting_for_model`. |
| Approval needed mid-run | Run `blocked` until user responds; not counted as failure. |
| Wall-clock budget exceeded | Run ends as failed with reason. |
| Task deleted/paused while queued | Run `cancelled` / `deferred` respectively at claim time. |
| Occurrence superseded | `expired` (only the latest eligible occurrence runs under `until_next`). |
| Occurrence too old | `expired` when past `maxOverdueDays` (default 7). |
| Catch-up storm | Startup cap of 5; `MAX_OCCURRENCES = 400` hard cap per recovery. |

---

## 13. Design notes (what stands out)

1. **Database as the source of truth.** Every transition is a row mutation; the in-memory scheduler is a thin controller. This is why crash recovery is a query, not a reconstruction.
2. **Idempotency via constraints, not locks.** `UNIQUE(task_id, scheduled_for)` + `INSERT OR IGNORE` is cheaper and safer than advisory locks for a single-process scheduler.
3. **Deferral instead of failure.** Anything transient (lease, VRAM, approval) becomes a wait state that the next tick can promote — the loop is the retry engine.
4. **Conservative defaults.** `until_next` + cap 5 + 400-occurrence ceiling means a long-dormant machine never triggers a burst of model loads.
5. **The design doc matches the code.** `SCHEDULED_TASK_MODEL_SWAP_PROMPT.md` describes the local→local swap with VRAM checks and idle unload; all of it is implemented, including `unloadIdleForScheduledTask: true` at the composition root.
