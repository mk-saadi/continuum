# Task plans, Crew, subagents, and skills

Use one saved [Task plan](workspaces-and-files.md#task-plans) per Workspace chat. The main agent owns its objective and overall progress. Crew assignments link to its steps; members update their own assignments rather than a separate plan. Ordinary subagents return scoped results for the parent to assess.

## Crew

Crew lets the main agent coordinate named members working on a shared request. Members use the existing subagent execution system, with their own conversation, configured model, context, automatic compaction, and budgets. Crew adds shared assignments, dependencies, direct member messaging, and continued work in the same member session. Ordinary subagents remain available for simple delegation.

### Start a Crew

In a writable **Workspace chat**, begin your message with **`@crew`**, followed by what you want done. Type it directly; there is no composer autocomplete yet. The prefix must be at the start of the message and enables Crew for that request only. Casual Chat and Read Only do not enable Crew coordination. A Research member can still perform read-only investigation inside an enabled Crew.

Example:

```text
@crew Have two research members inspect different source files, then have a reviewer verify their findings. Keep everything read-only and report evidence.
```

For implementation, specify separate files or areas for each worker and ask for verification. Crew enforces declared write scopes in private assignment copies, including for sandboxed commands. Ordinary non-Crew workers use the main agent's workspace permissions; they do not receive this additional assignment isolation.

### How work moves through Crew

1. The main agent acts as the **lead**. It registers named members using Research, Workspace Worker, or Reviewer as capability tiers, with optional reusable roles and existing personas. There is no fixed six-member cap; inference slots and shared budgets remain separate controls.
2. The lead creates or reads the main **Task plan**, then links each new Crew assignment to one of its steps. Editing assignments declare `write_scope`: exact relative files or `directory/**`. They also have acceptance criteria and may depend on other assignments. The main agent alone manages overall plan progress.
3. The lead dispatches assignments to their members. Dispatch returns immediately; independent work can run concurrently when inference capacity permits. A queued dependent assignment starts automatically after its prerequisites are completed. A task that has only been created must still be dispatched.
4. Members investigate, implement, or verify using their profile's tools. They can report working, finished, or blocked on their own assignment, with a short evidence or blocker note. A finished report awaits lead verification and does not complete the main plan step or unlock dependent work. They can exchange direct messages without the lead relaying them. A member waiting for a reply can sleep, release inference capacity, and resume the same assignment and context when mail arrives.
5. The lead waits for actionable decisions, incoming messages, blockers or a settled run. Routine board, worker and reviewer updates stay in Crew activity without starting another main-model turn. Editing assignments still require explicit lead integration; automatic checks and independent review verify the merged result. With `auto_complete` enabled, successful verification completes the assignment and unlocks dispatched dependencies. Otherwise the lead completes or blocks it. A returned worker response alone does not mark the assignment complete. Follow-up work reuses the named member; completed assignments become compact evidence handoffs, while identity, raw history and cumulative usage remain intact.

Register a dedicated Reviewer when that profile is needed. Calling a research assignment a review does not change the member's profile. Permissions and approvals follow the existing subagent rules described below.

### Safe parallel editing

Crew Workspace Workers edit private assignment copies, including current uncommitted files. Research members do not create copies. Reviewer commands see the main workspace read-only; they can use invocation-local `/tmp` for scratch output.

- Declare exact files or directory scopes such as `["src/parser/**", "tests/parser.test.js"]` at assignment creation. Root-wide scopes and other glob syntax are rejected. Exact new files can be created with native file tools; shell creation needs a declared directory scope.
- Overlapping writers cannot run together, including across chats using the same project directory. Saved unintegrated copies retain their scopes until integrated and completed, or explicitly discarded. Disjoint assignments can run concurrently.
- File tools enforce scope. Commands mount the private workspace read-only, with only declared paths writable. They stay sandboxed even in Full Access, have no host fallback, and currently have no network. Existing `node_modules` directories are mounted read-only. Git, LSP, and external mutation tools are unavailable to these Crew workers. Ordinary non-Crew subagents retain their existing behavior.
- Use `manage_crew changes` to inspect paged output previews, then `integrate` when `ready_to_integrate` is true. Integration checks changed files against their starting hashes and refuses the whole batch if the main copy changed. It captures an existing recovery checkpoint before writing. It never commits, pushes, or automatically resolves conflicts. Ask for Approval reviews integration effects before they land.
- After integration, automatic checks and an independent Reviewer verify the **main** workspace before completion. The lead need not create a second review assignment or reread every file merely to repeat that review. `discard` explicitly abandons a settled private copy and blocks that assignment; discarded implementation is not completion.
- Copies omit Git metadata, symlinks, dependency environments, and application-private data. Generated build directories are omitted unless explicitly included in the assignment scope; commands that write build outputs need those directories declared or must write to `/tmp`. Warnings identify omitted symlinks/special files. Copy creation is bounded at 20,000 entries, 16 MiB per file, 256 MiB per assignment and 512 MiB of initial snapshots per project. Integration transfers at most 32 MiB per batch. These are copy/integration limits, not an OS disk quota on running build tools.
- Successful integration, explicit discard, and chat deletion remove private copies. Failed or stopped work retains its copy for inspection/discard; an OS temporary-directory cleanup can remove it. Restart restores records, never execution authority. A later editing assignment starts from a fresh main-workspace snapshot; member conversation context can be reused.

### Evidence, review, and bounded repair

The lead still owns the single Task plan and explicitly integrates changes. Crew now verifies assignment completion before it can unlock dependent work:

1. A member returns a short handoff: `summary`, `files_changed`, `evidence`, and `open_questions`. These remain member-reported claims. Runtime-discovered changed paths, machine results, and independent review are recorded separately.
2. Optional `acceptance_checks` run automatically when the member settles. Use up to four checks: `{"kind":"file_exists","path":"src/result.js"}`, `{"kind":"command","command":"node scripts/check.js"}`, or `{"kind":"test","command":"node --test tests/parser.test.cjs"}`. A command check verifies exit zero; a test check requires authoritative test verification, so an exit-zero probe is not a test pass. Each command defaults to 60 seconds and allows at most 120 seconds.
3. Editing assignments become ready for lead integration only after declared checks pass. Checks run read-only in the private copy, using existing tool permissions and the same shared budget. Use `/tmp` for temporary outputs. Permission, infrastructure, timeout, and inconclusive results block instead of triggering speculative repairs.
4. After explicit integration, checks run again on the merged main workspace. A separate Reviewer child automatically receives the assignment, check results, handoff, and bounded diff excerpts. It uses the configured Crew Reviewer model and existing child budgets. It cannot edit, approve through a member message, or replace actual observations with a verbal approval. No extra roster slot or duplicate review assignment is created.
5. Failed checks or actionable review findings queue the **same member** for repair. `repair_limit` defaults to one and accepts zero through two. Repairs retain the member's context, tools, scope, and consumed budgets. After an integrated result needs repair, the member gets a fresh private snapshot of the current main workspace. The lead integrates the repair explicitly. Exhausted repair allowances block the assignment and preserve partial work; no replacement member or budget refill is created.
6. With `auto_complete: true`, the runtime completes the assignment after its configured checks and required review pass; otherwise the lead calls `complete`. Completion rechecks relevant files: the assignment's write scope, declared prerequisite scopes, explicit file-existence checks, and files actually read by the reviewer. Unrelated edits do not invalidate a valid review; changed review inputs require fresh verification. Use `verify` after relevant changes or an explicitly resolved blocker. Evidence records survive restart, but pending verification/repair never automatically replays in a new parent run.

Verification runs one assignment at a time per Crew to limit CPU and model pressure. Worker assignments remain independently concurrent. Research without declared checks creates no Reviewer and runs no extra verification commands. Optional file-existence checks use no model calls. The activity modal shows the current stage, compact check evidence, handoff, repair count, blockers, and a link to the independent Reviewer transcript. Older unfinished editing assignments require fresh verification; completed historical work is unchanged.

### Crew activity and member history

Expand a **Manage Crew** tool call and choose **Open** to view Crew activity. The fixed-height modal shows progress, the shared tool budget, and expandable request details. Its six tabs serve different purposes:

| Tab | What it shows |
| --- | --- |
| **Tasks** | Assignments, owners, dependencies, status, evidence, and returned findings. Expand **Results and assignment details** for more information. |
| **Board** | Shared facts, agreed interfaces, decisions, and proposed assignments awaiting the lead's decision. |
| **Members** | Named members, roles, and their current state. **View member** opens their conversation history. |
| **Messages** | Questions, replies, and findings exchanged between members or with the lead. Expand **Reply / outcome** for the recipient's recorded response, which may include a broader assignment report. |
| **Activity** | Recent coordination events and errors. |
| **Recovery** | Crew-owned integration checkpoints, stopped-run rollback previews, and retention controls. |

**Tasks are assigned work; messages are conversations during that work.** Their content can overlap when a member shares findings from its assignment. **View worker** on a task opens the existing Crew member transcript viewer. Task and message previews may be shortened; use member history for the full saved transcript.

While a request is active, the Messages tab also lets you choose a recipient and send a message. Busy members handle queued mail after their current turn. An unstarted member receives queued mail after its first dispatch creates a session. A member's message to the lead wakes a suspended lead once; unchanged messages do not cause repeated wakeups. Saved Crew activity and member histories remain accessible after the run ends and after restarting the app.

### Models, capacity, budgets, and stopping

Crew uses **Settings → Agents & Skills → Crew member models**. **Use subagent model settings** is enabled by default and keeps each Crew role synchronized with its subagent role setting. Turn it off to choose separate Crew Research, Workspace Worker, and Reviewer models. Re-enabling inheritance preserves your separate selections for later use. Existing members retain their selected model and context; changing settings applies to newly created children. The Members tab shows the actual model used by each started member. Choosing a cloud model for the main chat does not override a configured local Crew model or change an existing member’s model.

**One local prediction slot is sufficient.** Members queue for available inference capacity, and sleeping members consume no inference slot or model requests. More slots allow concurrent generation when the engine and available memory support it.

The **Shared tool calls (all sub-agents)** setting applies across Crew members in the parent run. Creating another member or waking a member does not refill it. Cumulative input/output token caps are optional and unset in Automatic; explicit token limits, child model-request/tool limits, and any configured time limits still apply. Reusing a member preserves consumed usage. When a limit prevents completion, partial findings are retained and unfinished assignments are blocked rather than marked completed or silently replaced.

- **Stop worker** stops the selected pending or running assignment; other Crew work can continue.
- **Stop Crew** stops all unfinished assignments, including queued inference and sleeping work. The lead ends orchestration at the next request/tool boundary, skips remaining calls, and records a brief cancellation report without repeated dispatch attempts.

Stopped work retains its history and reason. A new explicit user request is required to restart Crew work.

One Crew is saved per chat. Use a new Workspace chat for a separate Crew. Resuming an interrupted response restores its interrupted assignments in their saved private copies under the current request’s permissions. It does not replay completed writes or queued messages, refill budgets, or restore approval grants. To inspect and continue saved work in a later request, begin with `@crew Continue the existing Crew`; interrupted assignments expose a `resume` recovery call. Use it to preserve the assignment and its copy. Explicitly cancelled or failed work does not resume automatically.

### Agent coordination reference

Use `manage_crew` to coordinate Crew work:

- Create/get the main plan with `update_plan`. Register members with `add_member`, create assignments with `add_task` and an exact `plan_step_id` from this chat, and dispatch a pending `task_id` to a member `name` using `dispatch`; do not claim first. The registered member determines the profile. Crew dispatch without a file or URL uses general investigation; ordinary subagent source-routing rules remain unchanged.
- Use `link_task` with `task_id` and `plan_step_id` to attach older assignments or repair a removed step link while the member is inactive. The plan shows compact assignment counts; Crew tasks show the linked step and latest member report.
- Add optional `acceptance_checks` and `repair_limit` when creating assignments; use `verify` with `task_id` to refresh stale checks/review. Command and test checks run from the workspace root by default. For a nested project, set their `cwd` explicitly (for example, `crew-update-test-2`); `file_exists.path` always starts at the workspace root. A missing test entrypoint blocks verification as a configuration error without spending an automatic repair. A missing Node syntax-check input outside the worker’s write scope is also a configuration blocker; the worker is not asked to repair a file it does not own. Correct checks using `verify` with `acceptance_checks` on the same settled assignment, retaining its private copy and repair count. Earlier evidence is invalidated and the previous checks are retained in the audit history. Members attach `handoff` to their own `report`. A `finished` report submits the handoff, ends that member turn, and starts checks automatically; members must not wait for failed-check feedback before submitting. The runtime may auto-complete verified assignments when explicitly configured; only the lead manages main-plan steps.
- Use `changes` with `task_id` and optional `offset` for ten changed-file previews per page. `workspace_path` supports deeper read-back. `integrate` lands settled output; `discard` abandons it.
- Use `wait` to stay suspended until a lead decision, blocker or settled run, rather than waking for every progress update. Use `until: "event"` only when explicit progress diagnostics are needed (up to 30 seconds). Use `inspect` with `task_id` for findings and check `ready_to_complete` before completing with evidence. A sleeping, executing, or failed assignment cannot be completed. A successfully settled assignment can be completed even while its member handles later mail.
- Send `message` with a `recipient` and body. Member identity is assigned by the runtime. Members may use `report` with their own `task_id`, `status` (`working`, `finished`, `blocked`), and `note` (up to 1,000 characters). They may also inspect, read messages, message, and `wait_for_message`; they cannot dispatch, claim, or complete assignments, or impersonate another sender. Sleep retains context and budgets and handles messages arriving just before the sleep boundary.
- `inspect` lists up to ten tasks per page and three short message previews. `read_messages` with `after_id` lists five previews; follow `next_after_id`. Use `message_id` and `offset` for full message/reply text in 2,000-character pages, following `next_offset`. Compact tool results complement existing conversation auto-compaction.
- Messages are limited to 2,000 characters each and 100 per request. A member can receive at most 12 mail-triggered wakeups per request to bound message loops. Normal assignment dispatch and bounded repairs do not consume this mail allowance; a member can handle more than 12 assignments, subject to its actual execution limits. The modal shows the latest 20 messages and up to 100 recent coordination events; use `read_messages` for earlier mail. Limits do not reset on sleep or reassignment.
- `cancel` with `task_id` stops one assignment; without it, it stops the Crew. Cancellation is terminal for that request. Legacy `claim` plus `spawn_sub_agent` remains available for one-assignment delegation.

Sources: src/main/crew.js; src/main/crewCollaboration.js; src/main/tools/crewTools.js; src/main/subagents/agentLoop.js; src/components/chat/CrewModal.jsx; src/components/chat/ToolEventCard.jsx.

### Shared coordination and optional automatic completion

The **Board** tab holds shared decisions, interfaces and discovered facts, plus task proposals. Members can append facts; the lead can consolidate, edit or remove them. It holds at most 32 entries of 600 characters. Members receive a small board preview when starting or continuing work; `read_board` retrieves full entries in pages. Board text is shared evidence and never changes permissions or file ownership.

Members can use `propose_task` for discovered work instead of asking the lead to transcribe a message. Proposals do not enter the assignment graph or launch work. The lead uses `read_proposals`, then `approve_proposal` with an existing main-plan step, or `reject_proposal` with a reason. Approval creates one pending assignment; dispatch remains explicit. Repeated approval returns the same assignment. At most 32 proposals are retained per Crew.

Prerequisites must be recorded as task IDs in `dependencies`; prose does not create graph edges. Approval preserves proposed prerequisites and cannot silently remove them. When a proposal has no recorded prerequisites, approval must explicitly supply the required IDs or `[]` for independent work. Execution, integration, and completion check that prerequisites have completed with valid verification.

Set `auto_complete: true` explicitly when adding a task or approving a proposal, with at least one machine-checkable `acceptance_checks` entry. The assignment completes after those checks pass. Editing tasks still require the lead to integrate the private copy and an independent reviewer to approve the merged result. Failed checks, exhausted repairs, cancellation, stale evidence or missing plan links prevent automatic completion. The default remains manual completion. Completing an assignment releases already queued dependent work, but the main agent alone manages overall plan-step status.

This uses the existing event-driven runtime, verification gates and budgets. Actionable changes wake the lead; routine board updates remain available without interrupting its wait. The shared board and proposals persist with the Crew; saved records never restore permissions or opt into execution.

### Reusable Crew roles and flexible teams

Place reusable role definitions in `.continuum/crew-roles/<slug>.json` inside the Workspace. For example:

```json
{
  "name": "Migration writer",
  "profile": "workspace_worker",
  "instructions": "Write small, reversible migrations and report compatibility risks.",
  "tools": ["read_project_file", "search_project_content", "write_project_file", "run_tests"],
  "limits": { "maxTurns": 12, "maxToolCalls": 20 }
}
```

`manage_crew list_roles` lists ten definitions at a time. Supply `role` to inspect one, or `personas: true` to list existing persona IDs. The lead registers a member with `add_member`, `name`, and `role`; it can also supply `persona_id`, with or without a role, to reuse that persona’s instructions and characteristics. Persona models and sampling are not silently imported: model selection follows the Crew capability-tier setting unless the role explicitly sets `model`. The optional model uses the existing selection format: `null` follows the lead, `{ "type": "local", "modelId": "..." }` selects an already-loaded local model, and `{ "type": "cloud", "provider": "...", "model": "..." }` selects a configured cloud model. Omitting `model` retains the normal Crew model setting.

Roles are snapshotted when members are registered. Editing a file or persona affects newly registered members; existing members retain their role, model, context and consumed budgets. `tools` can only narrow the capability tier; coordination and own-history reads remain available. Role limits tighten existing limits and cannot expand shared budgets or concurrency. Commands, write scopes, review gates, permissions and cancellation retain their existing enforcement.

The lead can add members as work is discovered, then `retire_member` when a member has no running or queued assignment or active mailbox turn. Retirement retains history and blocks new dispatch/mail; queued undelivered messages are marked blocked. `reactivate_member` restores membership without resetting context or budgets. Starting a genuinely new assignment after a terminal child failure still follows the existing explicit recovery rules.

Inspection pages members separately with `member_offset` / `next_member_offset`; task pages remain independent. The activity modal provides search and 25-item pages for tasks, members and recent events, shows role/persona and retired status, and polls saved inactive Crews less often. Registration does not load a model or allocate an inference slot. The existing provider/model scheduler remains the sole authority over simultaneous inference.

### Crew recovery and assignment budgets

Use **Resume Crew** on an inactive interrupted Crew to ask its owning main chat to reconcile and resume saved assignments. Current permissions apply; old approval grants are never restored and consumed budgets are never reset. The main agent remains responsible for overall plan progress. Resume retains the same assignment, available private copy, child identity, and usage; a missing copy, unresolved failure, cancellation, or exhausted budget needs explicit reconciliation rather than a silent replacement. An interrupted queued tool must not run late after cancellation.

After a local engine restart, continuation refreshes the server address and process identity for the member's saved model. It never substitutes another loaded model or follows a newly changed role setting. Load the same model before resuming. An `engine_unavailable` stop exposes explicit resume after that model returns; other failures keep their existing recovery restrictions. Saved output and accounting retain the underlying error code/message instead of a generic runtime error, with sensitive values redacted.

The **Recovery** tab previews rollback of files integrated by a Crew run. Stop workspace activity first. Applying a safe preview restores the earliest captured before-images, preserves unrelated edits and creates undo protection. Later edits to affected files block rollback. Affected assignments and main-plan steps become blocked for reconciliation. Retention protection keeps snapshots out of normal age/count cleanup until released; the configured hard storage cap can still remove them. Missing or mismatched recovery history blocks rollback. These snapshots cover integrated changes, not a full workspace backup.

The lead can set an assignment `budget` with `maxToolCalls`, `maxTurns`, `maxInputTokens`, and `maxOutputTokens`, plus `priority` from -10 to 10. Checks, reviews and repairs share that assignment ledger. Unknown token usage remains reserved after interruption; resume does not refill it. `preview_dispatch` reports remaining configured ceilings without starting members. Priority and downstream dependencies influence waiting work while age prevents starvation; inference slots remain separately controlled.

Functional Crew tests should omit token caps unless the test specifically exercises budget enforcement. Explicit token ceilings remain available for user-requested spending limits. A reserved output allowance is not measured generation: completed local streams request usage so unused reservations can settle. Interrupted or usage-less requests retain conservative reservations; never automatically refill them or silently create replacement tasks to escape a user cap. Reports distinguish configured checks from executed checks, and unperformed review does not complete the corresponding main-plan step.

Retained Crew workers compact completed assignment transcripts into a short evidence handoff before starting a different assignment. This adds no model requests. Full transcripts remain available in stored child history; identity, persona, consumed usage, explicit caps, current permissions and isolation stay intact. Suspended work and repairs retain their in-progress context. The lead should leave assignment token ceilings unset unless the user requested a cap.

A main-plan step cannot be marked completed while linked Crew assignments are pending, blocked, still running, or have stale/unpassed verification. Failed attempts do not count as delivered work. Saved plans with inconsistent completion display a blocker; the lead can explicitly reconcile progress from actual evidence. Approving a proposal creates a pending assignment; it must be dispatched before it is queued for dependency execution.

Aggregate integration/review/delivery steps use `update_plan` step field `crew_task_ids` to reference all covered assignments, even across plan steps. An unfinished requirement cannot be dropped just to turn the step green. Unlinked completion during unfinished editing work requires an explicit scope; `[]` is reserved for independent work. Direct lead edits or copied private artifacts leave failed verification unresolved until fresh checks and independent review pass. Changed review inputs invalidate completion evidence and expose `verify` on the same assignment.

An explicit `@crew` request makes coordination available for that run in Workspace Compact, Dynamic and Full. The selected profile and execution permissions stay unchanged. Custom profiles keep their configured tool groups.

When the final call in a successful Crew and planning batch dispatches or resumes work, Continuum checks whether all assignments are queued. If workers can proceed and the lead has no remaining decisions, the runtime waits before requesting another lead response. This leaves room to dispatch several assignments in one turn. The chat stays active while workers run. A new steering instruction wakes the lead.

Members should put routine progress on the shared board and reserve lead messages for decisions or blockers. A direct message to the lead still wakes it. The lead handles integration, unresolved checks, manual completion and the final report.

`manage_crew wait` defaults to `until: "action"`: it suspends the lead through routine progress and returns when integration, proposal approval, a message to the lead, manual completion, a blocker or final reconciliation needs attention. Use `until: "event"` only for explicit progress diagnostics; that mode retains the 30-second event wait. Waiting and delegation do not hold the recovery lock, so independent workers and recovery cleanup can progress. Actual writes, commands, and integration keep their recovery protection. Include board/proposal/handoff requirements in the initial briefs and batch plan reconciliation after verified outcomes. Integration and proposal decisions stay with the lead; the runtime handles routine checking, review and dependency dispatch.

`add_task` accepts a stable `assignment_key`. An exact replay returns the existing assignment and retains its usage; incompatible settings and probable duplicate descriptions are refused. Dispatch replay starts no extra child. For distinct repeated work, use `add_tasks` with up to 25 keyed assignments per call and `dispatch: true`. One member processes its queue serially; explicit acceptance checks and `auto_complete` avoid per-assignment lead calls. The batch validates atomically, and a failed item queues no work. Use actual IDs from compact mutation results or filtered `inspect task_status`, then wait. The batch size bounds one tool payload; it is not a team-size or inference-capacity limit.

Original request requirements stay on the main plan and must map to steps before dispatch. Runtime evidence distinguishes queued from actually exercised dependencies, a one-way message from a delivered exchange, and a resume request from successful continuation of the same saved child/copy/usage. Known workflow gaps and skipped tests keep completion blocked. Non-machine criteria are explicitly lead-reported. TAP results with skipped/TODO tests or zero tests remain inconclusive, even with exit code 0; this also applies to command-kind Crew acceptance checks.

Direct instructions such as “Stop on a failed lead tool call,” including bullet-list instructions, are enforced at the main-agent tool boundary. Validation refusals count as failed calls. On failure, later undispatched calls are left unexecuted and the run is recorded as interrupted with the actual refusal retained. Calls already running may need to settle; the stop rule does not undo completed effects. Saved statistics and Crew report footers use runtime-recorded failure counts, so a correctly functioning guard does not turn a rejected call into a success.

## What is a sub-agent?

A sub-agent handles a scoped delegated task in its own conversation and returns findings to the parent. Research children are read-only; Workspace Workers and Reviewers use the main agent's live permissions for their available tools. Chat previews may shorten long content; the full returned summary remains available to the parent. Active jobs do not automatically resume after an app restart.

## Choose the model

**Settings → Agents & Skills → Sub-agents.** Set **Sub-agent model** as the default, then use **Subagent role models** to override Research, Workspace Worker, or Reviewer separately. Each role can choose:

- **Use default subagent model:** inherit the shared default. This is initially selected for every role.
- **Follow the chat model:** use the parent chat's selected local or cloud model, even when the default is different.
- **Local model server (active model):** keep the existing local-server behavior, following a local parent or choosing the active loaded server for a cloud parent.
- **Local · model name:** pin that specific loaded local model. Multiple loaded models can serve different roles. If it is unloaded, new work reports an error rather than silently switching models; load it again or change the selection.
- A **configured cloud provider**, followed by a model from its model selector. Provider configuration and model selection are separate steps.

Crew inherits these role choices by default. Disable **Use subagent model settings** under **Crew member models** for separate Crew role choices; a Crew role set to **Use default subagent model** still follows the shared default, while **Follow the chat model** explicitly follows the lead. Overrides do not change permissions, budget policy, or the inference scheduler. Changes affect new children only; persistent Crew members and recovered child sessions keep the model selected when created.

## Execution limits

**Automatic (recommended)** keeps operational safeguards without cumulative input/output token caps. **Custom limits** exposes independent controls. Blank token fields have no cumulative cap; other blank fields use Automatic. A number sets an explicit ceiling; **No limit** removes only that field's numeric ceiling. No limit does not remove model context size, permissions, cancellation, concurrency, provider limits, or other configured budgets.

| Field | What it limits |
| --- | --- |
| Tool calls per sub-agent | Tool dispatches for one child. |
| Model requests per sub-agent | Generation requests across the child's lifetime, including retries, compaction, and final reporting. |
| Shared tool calls (all sub-agents) | Aggregate child tool calls in the parent run. A child can stop because siblings used the shared allowance. |
| Max input tokens | Cumulative input, including history sent again on subsequent requests. It is not simply the model's context window. |
| Max output tokens | Cumulative generated output, including reasoning where counted. |
| Execution deadline (ms) | Time allowed for the child run, excluding approval waits; model-request timeouts and scheduled-task wall-clock limits still apply. |
| Model request timeout (ms) | Time allowed for one model request. |
| Stream inactivity timeout (ms) | Allowed inactivity before a stream is treated as stalled. |

1,000 ms = 1 second; 60,000 ms = 1 minute. Automatic sets no execution deadline, total model-request timeout, or custom stream-inactivity timeout. Provider transport retries and stall detection still apply independently. Numeric edits commit when the field loses focus. Expand **How limits work** for the effective automatic policy shown by the running app. Optional cumulative token caps do not remove model context limits or per-request generation ceilings; a generation allowance is separate from the total consumed across the child's life.

Missing token usage can reserve an allowance instead of claiming exact measurements. The final investigation request is reserved for tool-free reporting. A stopped child can return partial findings with a stop reason; partial is not completed work. Activity distinguishes measured, estimated, and reserved usage. Raising a token budget cannot fix an invalid API key, a context mismatch, or denied file access.

## How should I configure it?

Start with Automatic. Use Custom only for an identified constraint: for example, a whole-run time ceiling or a smaller tool budget. Explain the relevant field rather than recommending No limit everywhere. Cloud sub-agent requests can incur charges.

## What can delegated workers do?

`spawn_sub_agent` accepts a profile. **Research** (the default) investigates project files and public web sources without edits or commands. **Workspace Worker** can make focused file changes, debug, build, and test. **Reviewer** can inspect changes and run verification, with native edit tools disabled. Reviewer commands can still create build/test outputs and use the main agent's command permissions; the reviewer role is not a separate filesystem sandbox. This delegated Reviewer profile is separate from the tool-free automatic approval reviewer configured in Tools & Permissions.

Ordinary Workspace Workers and Reviewers require an owning workspace and follow the main agent's live permission mode. Read Only blocks commands and edits; Ask for Approval uses the normal approval flow; Workspace Write uses the existing workspace command sandbox; Full Access has the same host execution authority as the main agent. No extra child sandbox is created for ordinary delegation. Crew’s private copies, enforced scopes, and read-only verification remain stricter even in Full Access. Eligible requests can use optional automatic approval review. Requests needing a human enter the owning chat’s shared queue and identify the delegated worker; approval waits pause the child execution deadline. Unattended runs defer unresolved actions and continue independent permitted work. See [approval behavior](tools-and-permissions.md#approval-queue-and-unattended-runs). Commands run to completion and are cancelled with their child; detached child services are unavailable.

Children keep their own history, compaction, model and budgets. Worker/reviewer profiles survive explicit recovery, but serialized state never restores a permission or approval grant. Project instructions and repository guidelines are included for workers/reviewers, and applicable active project skills can be loaded with `use_skill`. Children cannot spawn other agents, mutate shared plans/memory, schedule jobs, or send messages outside Crew. Crew members additionally have the restricted coordination tools described above. Give parallel workers separate areas to change, and have the parent review their combined diff and verification results.

## Delegating visual tasks

Ask the lead to share specific images with a worker. For example, “Give the reviewer my reference screenshot and have it compare the checkout page against the design.” To inspect a running page, also grant [browser access](workspaces-and-files.md#delegated-browsing).

Continuum checks **the assigned model** for vision support. A text-only lead can delegate visual work to a compatible local or cloud model. A vision-capable lead can also have a text-only worker. In that case the worker receives available text or metadata and must report that it cannot see pixels. For local models, check that the loaded engine reports vision and the required projector is loaded. For cloud assignments, selected images are sent to that provider and can incur charges. Choose a local vision model for images that must stay on the device.

- On `spawn_sub_agent` or Crew `dispatch`, pass up to eight distinct `image_refs` in the intended order. For immediate batch dispatch, set them on each relevant assignment. Use the exact `attachment_id` for a user image or `image_ref` from an image file read, native screenshot, generated image or supported MCP image result. Paths, remote URLs and pasted base64 are invalid references.
- A text-only lead can use the browser’s `screenshot` operation with `purpose: "delegate"` to obtain a reference. Workers with browser access can capture their own screenshots. A coordinate click requires a fresh clickable capture and permission to interact. Page text and element references remain available without vision.
- User attachments remain subject to the owning chat’s access checks. Gathered image references are temporary, chat-scoped and held in an in-memory pool of up to 64 entries or 64 MiB of encoded data. If a reference expires or the app restarts, capture or read the image again. Saving a screenshot file does not keep its temporary reference alive.
- Images count toward the model’s input budget. Child transcripts keep text receipts without duplicating image bytes. When resuming work that needs another visual check, supply the images again or capture the current page.

## Steering active work

Use **Steer** to send an instruction to a worker or broadcast it to the Crew. **Pause** takes effect at a safe boundary. An active operation may finish first. Use **Resume** to continue. A Crew-wide pause still applies to individual members. When the status says **Waiting for available RAM**, the worker resumes automatically when capacity is available.

## Skills

**Settings → Agents & Skills → Global skills** supports **Import Skill File** (.md/.zip) and **Import Skill Folder** (folder containing SKILL.md). Imported global skills are available across projects when active. Toggle **Active/Inactive** or delete a skill. Skills describe reusable workflows; importing one does not install every external runtime, credential, or service it may need. Availability does not prove the agent applied it on a particular run.

Select imported skills in **Manage Project Skills**. When at least one selected skill is globally active, `use_skill` is available immediately without tool activation; otherwise it is omitted. The agent can activate `edit_skill` to make exact replacements in SKILL.md or existing supporting text files without confirmation in writable chats. `delete_skill` removes the shared skill folder and always requires a fresh user confirmation, including in Full Access; approval cannot be remembered. Read Only permits loading but blocks editing and deletion. Changes affect every project using the same global skill.

Sources: src/components/SubagentModelSelect.jsx; src/components/SubagentBudgetSettings.jsx; src/components/settings/SkillsSettingsTab.jsx; docs/subagents.md.
