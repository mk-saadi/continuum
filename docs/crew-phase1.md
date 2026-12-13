# Crew phase one: coordination foundation (including phase 1.1)

Crew is opt-in per Workspace request: type `@crew <task>` at the beginning of
the composer message. This is plain text parsing in the main request boundary;
no autocomplete, global toggle, or persistent permission grant is introduced.
Read Only and Casual Chat cannot start Crew. Normal subagents remain separate.

## Architecture

- `crew.js` stores one Crew per owning chat, at most six member profiles and
  fifty assignments. Records use the existing SQLite database and cascade with
  session deletion. Schema creation is additive and idempotent.
- `manage_crew` is a Workspace plan-write capability. It is advertised only
  during an explicitly enabled request. Each operation retains normal tool
  authorization. Live permission revocation is checked before mutations and
  dispatch reservations.
- Assignments are subordinate delegation work items, not a replacement for
  `update_plan`. The existing Task plan remains the overall task display.
- Dependency edges can reference only existing tasks in this Crew. This makes
  cycles impossible without introducing an additional graph engine. Completed
  prerequisites change readiness; launching ready work remains the lead's job.
- Claims and dispatch reservations use immediate transactions. One member owns
  at most one running task. A task can reserve/start only one child. Reservations
  persist even if launch fails; the lead must inspect and release settled work
  deliberately before retrying, avoiding duplicate execution after uncertainty.
- `spawn_sub_agent` accepts optional `crew_task_id` and binds the existing child
  to its assignment. Model selection, budgets, scheduling, contexts, permissions,
  approvals, activity and cancellation remain in the existing runtime. No second
  inference engine or worker loop is introduced.
- A returning child never automatically completes its assignment. The lead must
  review results and provide evidence or a blocker. Evidence is model-reported
  bookkeeping in this phase, not an independently enforced verification gate.
- Inspections page ten tasks, label abbreviated fields and support full retrieval
  by task ID. Prompt refresh injects compact coordination state. Full child logs
  remain in existing subagent storage.

## Scope and recovery boundaries

Crew authorization ends with the parent run. Later messages need `@crew` again;
saved assignments do not imply active execution. A later explicit request reuses
this chat's Crew. Use a new chat for a separate Crew. Persisted ownership must be
inspected after interruption; no automatic job replay or budget reset occurs.

Phase one does not implement member messaging, child-side task claiming,
automatic scheduling, recursive delegation, an interactive board editor, file locks,
worktrees, or automatic restart recovery. The lead must avoid overlapping edits;
membership and task ownership are not separate filesystem sandboxes. Existing
local scheduling limits apply; these changes make no throughput or cache claims.

## Validation

`tests/crew.test.cjs` covers opt-in parsing, scope cleanup, workspace restrictions,
permission enforcement/revocation, ownership, dependencies, foreign-session
rejection, duplicate dispatch, active-child protection, budgets/signals, unchanged
ordinary worker routing, durable records, deletion cascades and bounded inspection.
Worker routing uses a controlled runtime fixture, not live inference.

Live acceptance requires restarting Continuum, then using an explicit Workspace
request with two independent scoped tasks and one dependent review. Confirm the
lead creates/claims assignments, launches normal child sessions, records actual
outcomes and leaves unsuccessful work blocked. Repeat on a single-slot local
backend and a cloud lead with local workers. No live-model/UI acceptance is
claimed by the fixture checks.

## Phase 1.1

Crew dispatch derives the registered member's profile before authorization and
defaults to general investigation when no source selector is present. Ordinary
subagent contracts remain unchanged. Duplicate/invalid assignments return an
exact inspect recovery call; they are never silently replayed.

Successful coordination cards expose View Crew. The read-only modal polls only
while mounted and active, displays bounded assignment previews and recent
persisted execution events, and opens existing child activity dialogs. Saved
inspection does not restore opt-in or execution authority. Returned strings are
secret-redacted before renderer delivery. `tests/crewModal.ui.cjs` checks live
refresh, dependency readiness, failure display, child dialogs and cleanup with
controlled data in Electron. This does not establish live model adherence.

## Phase 2A: execution controls

- Each opt-in request binds the existing parent-run budget scope once. All Crew
  dispatches use it even if another internal caller supplies a different scope.
  The configured aggregate tool limit is shared; token/turn/time limits remain
  per child. No new model-selectable limit or second scheduler was added.
- `crew_runs` saves request identity, terminal state, aggregate consumption and
  limit. Tool dispatch persists usage through the scope callback. Saved running
  requests display as interrupted after restart; they are never replayed.
- `manage_crew cancel` stops one task when `task_id` is provided, or the whole
  Crew when omitted. The native modal exposes the same actions. Parent end also
  aborts remaining Crew workers. Cancellation propagates into the existing child
  runtime and FIFO inference queue. It cannot roll back tools already committed.
- Unfinished cancelled assignments become blocked and retain results/history.
  A cancelled request remains inspectable but cannot mutate or dispatch again.
  Stop All also ends the lead orchestration at the next request/tool boundary,
  skips remaining calls in an already generated batch, and emits a brief
  cancellation report without further inference or retry loops. Stopping one
  task does not end the lead. Rejected mutations carry terminal CREW_CANCELLED
  guidance; a new explicit user request is required to restart Crew.
  A later explicit request can inspect and release blocked work; it starts a new
  configured budget, with the earlier request's usage retained separately.
- Native modal actions verify owning live Workspace authorization and current
  permission mode. Saved, inactive Crews cannot be cancelled through the UI.
- One-slot scheduling uses the existing per-model FIFO lane, per inference call,
  never per child lifetime. A queued cancellation removes that request before it
  starts. Lead tool execution holds no child inference slot.
- Phase 2B is described below.

Validation: focused Crew, scheduler, local-concurrency, and subagent budget tests;
Electron fixture for both stop buttons, budget display and saved worker viewer;
production build. These are controlled fixtures, not live-model throughput proof.

## Phase 2B: persistent members and event-driven collaboration

`crewCollaboration.js` is a thin coordinator over the existing investigation
runtime and continuation driver. Additive `crew_member_sessions`, `crew_messages`
and `crew_dispatches` tables preserve member identity, mailbox outcomes and queued
assignment state; all cascade with the owning Crew. No daemon or new executor is
introduced.

- `manage_crew dispatch` accepts a pending task ID and member name. It queues
  work, claims atomically only when prerequisites are completed, and serializes
  assignments and messages per member. The lead still verifies and completes
  assignments; a child's final answer does not auto-complete them.
- First dispatch creates the member session. Later assignments and mail call
  `continuationManager.runMemberTurn`, preserving context, raw history, model and
  cumulative individual budget counters. A new parent request binds the current
  parent aggregate scope without resetting individual lifetime budgets. Safe
  completed saved sessions can be recovered only inside an explicitly enabled
  request with renewed live authorization. Terminal or exhausted members are
  blocked; no automatic renewal, replay or replacement occurs.
- Runtime-bound WeakMap identity exposes only `inspect` and `message` to Crew
  children. Neither source text nor tool arguments can choose the sender or
  grant task-control authority. Ordinary children do not receive this tool.
- Mail has a 2,000-character limit and 100 messages per request; member wake-ups
  are capped at 12 per request even with unlimited configured budgets. Messages
  are FIFO within a member's mailbox. A busy member finishes its current turn;
  an unstarted member waits for a first assignment. Peer text is evidence, not
  an authorization source. Ack loops are prohibited and bounded.
- Scheduling uses setImmediate and settlement/dependency/message events, not a
  polling loop. `wait` blocks for an event or 30 seconds and returns state; no
  inference slot is held while waiting. Existing FIFO inference scheduling still
  supports one local slot.
- Cancellation aborts both first and continued turns, blocks queued dispatches
  and undelivered mail, and prevents late wake-ups. Parent completion revokes
  member messaging. Saved work is never automatically restarted.
- The modal shows the latest 20 mailbox entries with shortened body/reply
  previews, persistent member viewers, sleeping status, and an internal message
  composer. The lead's next prompt boundary includes recent mailbox evidence.

Validation includes a scripted real child-tool loop with internal messaging and
same-transcript continuation, serial member/dependency fixtures, sender-spoofing
and task-control denial checks, bounded mailbox/cancellation checks, and isolated
Electron UI coverage. Live-model collaboration remains an acceptance test.

## Compact coordination responses

Agent inspection places requested assignments and completion readiness before
mailbox metadata. Ordinary inspection includes three 120-character previews and
counts; native modal snapshots retain 20 richer entries. `wait` compares task
status/readiness and the last 100 message status records to its previous snapshot,
returning at most ten changed assignments and five changed message statuses,
with overflow flags directing the lead to paginated inspection. Findings, message
bodies, and replies are never repeated in wait responses. `read_messages` offers
five-preview ID-cursor pages or full message/reply text in 2,000-character offset
pages, scoped to the owning Crew. Child conversation compaction is unchanged.

`ready_to_complete` distinguishes a finished child assignment from one whose
persistent member is still processing peer messages. Premature completion errors
include a concrete `manage_crew wait` recovery call. This is guidance over the
existing completion/permission rules, not automatic verification or completion.

## Member sleep and assignment-specific completion

- The restricted member tool adds `wait_for_message`. The child loop commits a
  protocol-safe tool boundary and ends its turn with a runtime waiting marker,
  preserving its context and cumulative budgets. The actor persists dispatch
  state `sleeping`; no task result or successful assignment outcome is recorded.
  Empty mailbox reads provide the exact sleep recovery call. Ordinary subagent
  repetition guards are unchanged.
- A queued message wakes a sleeping assignment once, on its existing member
  session. The mailbox pump resumes that original task rather than creating a
  replacement child. A message arriving before suspension is not lost: the
  settlement event drains the existing queue after ownership is released.
- `crew_assignment_outcomes` stores each assignment's completed/waiting/failed
  outcome separately from the member's latest turn. Completion checks use this
  record and dispatch settlement, so unrelated later message processing cannot
  invalidate a finished assignment. Running, sleeping and failed assignments
  retain explicit completion denials and concrete recovery guidance.
- Sleeping members retain no active inference execution. Lead waits recognize
  pending sleeping work; model request, token and tool counters are never reset.
  Existing per-execution deadline release/renewal behavior remains unchanged.
  Parent completion and cancellation block sleeping work and prohibit replay.
- Native Crew cards and member headers display Waiting for message. While open,
  member viewers continue refreshing so a later wake updates their transcript.

Controlled regressions cover real-loop sleep/resume with one configured local
slot, unchanged inference request count during sleep, same-session task recovery,
mail arriving before the sleep boundary, parent end and cancellation, exhausted
shared allowance, successful assignment completion during a later active mail
turn, and preservation of active-assignment rejection. Live-model acceptance is
still required after updating the installed app.
