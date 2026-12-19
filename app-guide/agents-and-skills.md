# Sub-agents and skills

## Crew

Crew lets the main agent coordinate named members working on a shared request. Members use the existing subagent execution system, with their own conversation, configured model, context, automatic compaction, and budgets. Crew adds shared assignments, dependencies, direct member messaging, and continued work in the same member session. Ordinary subagents remain available for simple delegation.

### Start a Crew

In a writable **Workspace chat**, begin your message with **`@crew`**, followed by what you want done. Type it directly; there is no composer autocomplete yet. The prefix must be at the start of the message and enables Crew for that request only. Casual Chat and Read Only do not enable Crew coordination. A Research member can still perform read-only investigation inside an enabled Crew.

Example:

```text
@crew Have two research members inspect different source files, then have a reviewer verify their findings. Keep everything read-only and report evidence.
```

For implementation, specify separate files or areas for each worker and ask for verification. File ownership in an assignment is an instruction; it is not an additional filesystem sandbox.

### How work moves through Crew

1. The main agent acts as the **lead**. It can register up to six named members using Research, Workspace Worker, or Reviewer profiles.
2. The lead creates or reads the main **Task plan**, then links each new Crew assignment to one of its steps. Assignments have a scope and acceptance criteria and may depend on other assignments. The main agent alone manages overall plan progress.
3. The lead dispatches assignments to their members. Dispatch returns immediately; independent work can run concurrently when inference capacity permits. A queued dependent assignment starts automatically after its prerequisites are completed. A task that has only been created must still be dispatched.
4. Members investigate, implement, or verify using their profile's tools. They can report working, finished, or blocked on their own assignment, with a short evidence or blocker note. A finished report awaits lead verification and does not complete the main plan step or unlock dependent work. They can exchange direct messages without the lead relaying them. A member waiting for a reply can sleep, release inference capacity, and resume the same assignment and context when mail arrives.
5. The lead waits for events, reviews returned evidence, and completes or blocks each assignment. A returned worker response alone does not mark the assignment complete. Follow-up work goes to the same named member and retains its session context and cumulative individual limits.

Register a dedicated Reviewer when that profile is needed. Calling a research assignment a review does not change the member's profile. Permissions and approvals follow the existing subagent rules described below.

### Crew activity and member history

Expand a **Manage Crew** tool call and choose **Open** to view Crew activity. The fixed-height modal shows progress, the shared tool budget, and expandable request details. Its four tabs serve different purposes:

| Tab | What it shows |
| --- | --- |
| **Tasks** | Assignments, owners, dependencies, status, evidence, and returned findings. Expand **Results and assignment details** for more information. |
| **Members** | Named members, roles, and their current state. **View member** opens their conversation history. |
| **Messages** | Questions, replies, and findings exchanged between members or with the lead. Expand **Reply / outcome** for the recipient's recorded response, which may include a broader assignment report. |
| **Activity** | Recent coordination events and errors. |

**Tasks are assigned work; messages are conversations during that work.** Their content can overlap when a member shares findings from its assignment. **View worker** on a task opens the existing Crew member transcript viewer. Task and message previews may be shortened; use member history for the full saved transcript.

While a request is active, the Messages tab also lets you choose a recipient and send a message. Busy members handle queued mail after their current turn. An unstarted member receives queued mail after its first dispatch creates a session. Saved Crew activity and member histories remain accessible after the run ends and after restarting the app.

### Models, capacity, budgets, and stopping

Crew uses **Settings → Agents & Skills → Crew member models**. **Use subagent model settings** is enabled by default and keeps each Crew role synchronized with its subagent role setting. Turn it off to choose separate Crew Research, Workspace Worker, and Reviewer models. Re-enabling inheritance preserves your separate selections for later use. Existing members retain their selected model and context; changing settings applies to newly created children. The Members tab shows the actual model used by each started member.

**One local prediction slot is sufficient.** Members queue for available inference capacity, and sleeping members consume no inference slot or model requests. More slots allow concurrent generation when the engine and available memory support it.

The **Shared tool calls (all sub-agents)** setting applies across Crew members in the parent run. Creating another member or waking a member does not refill it. Individual worker token, model-request, tool, and time limits also apply cumulatively. When a limit prevents completion, partial findings are retained and unfinished assignments are blocked rather than marked completed or silently replaced.

- **Stop worker** stops the selected pending or running assignment; other Crew work can continue.
- **Stop Crew** stops all unfinished assignments, including queued inference and sleeping work. The lead ends orchestration at the next request/tool boundary, skips remaining calls, and records a brief cancellation report without repeated dispatch attempts.

Stopped work retains its history and reason. A new explicit user request is required to restart Crew work.

One Crew is saved per chat. Use a new Workspace chat for a separate Crew. To inspect and continue saved work, begin a later message with `@crew Continue the existing Crew`. Saved records survive restart, but active work and queued messages do not automatically replay. Saved state never restores permission or approval grants; inspect interrupted assignments before explicitly releasing or reassigning them.

### Agent coordination reference

Use `manage_crew` to coordinate Crew work:

- Create/get the main plan with `update_plan`. Register members with `add_member`, create assignments with `add_task` and an exact `plan_step_id` from this chat, and dispatch a pending `task_id` to a member `name` using `dispatch`; do not claim first. The registered member determines the profile. Crew dispatch without a file or URL uses general investigation; ordinary subagent source-routing rules remain unchanged.
- Use `link_task` with `task_id` and `plan_step_id` to attach older assignments or repair a removed step link while the member is inactive. The plan shows compact assignment counts; Crew tasks show the linked step and latest member report.
- Use `wait` for event-driven updates (up to 30 seconds per call), rather than polling. It returns changed task/message statuses. Use `inspect` with `task_id` for findings and check `ready_to_complete` before completing with evidence. A sleeping, executing, or failed assignment cannot be completed. A successfully settled assignment can be completed even while its member handles later mail.
- Send `message` with a `recipient` and body. Member identity is assigned by the runtime. Members may use `report` with their own `task_id`, `status` (`working`, `finished`, `blocked`), and `note` (up to 1,000 characters). They may also inspect, read messages, message, and `wait_for_message`; they cannot dispatch, claim, or complete assignments, or impersonate another sender. Sleep retains context and budgets and handles messages arriving just before the sleep boundary.
- `inspect` lists up to ten tasks per page and three short message previews. `read_messages` with `after_id` lists five previews; follow `next_after_id`. Use `message_id` and `offset` for full message/reply text in 2,000-character pages, following `next_offset`. Compact tool results complement existing conversation auto-compaction.
- Messages are limited to 2,000 characters each and 100 per request; a member can wake at most 12 times per request. The modal shows the latest 20 messages and up to 100 recent coordination events. Limits do not reset on sleep or reassignment.
- `cancel` with `task_id` stops one assignment; without it, it stops the Crew. Cancellation is terminal for that request. Legacy `claim` plus `spawn_sub_agent` remains available for one-assignment delegation.

Sources: src/main/crew.js; src/main/crewCollaboration.js; src/main/tools/crewTools.js; src/main/subagents/agentLoop.js; src/components/chat/CrewModal.jsx; src/components/chat/ToolEventCard.jsx.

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

**Automatic (recommended)** adjusts budgets to the task/model. **Custom limits** exposes independent controls. Blank means Automatic for that field; a number sets a ceiling; **No limit** removes only that field's numeric ceiling. No limit does not remove model context size, permissions, cancellation, concurrency, provider limits, or other configured budgets.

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

1,000 ms = 1 second; 60,000 ms = 1 minute. Automatic has no execution deadline or request timeout according to the current UI help; do not confuse this with unlimited token/tool budgets or no stream protections. Numeric edits commit when the field loses focus. Expand **How limits work** for the effective automatic policy shown by the running app.

Missing token usage can reserve an allowance instead of claiming exact measurements. The final investigation request is reserved for tool-free reporting. A stopped child can return partial findings with a stop reason; partial is not completed work. Activity distinguishes measured, estimated, and reserved usage. Raising a token budget cannot fix an invalid API key, a context mismatch, or denied file access.

## How should I configure it?

Start with Automatic. Use Custom only for an identified constraint: for example, a whole-run time ceiling or a smaller tool budget. Explain the relevant field rather than recommending No limit everywhere. Cloud sub-agent requests can incur charges.

## What can delegated workers do?

`spawn_sub_agent` accepts a profile. **Research** (the default) investigates project files and public web sources without edits or commands. **Workspace Worker** can make focused file changes, debug, build, and test. **Reviewer** can inspect changes and run verification, with native edit tools disabled. Reviewer commands can still create build/test outputs and use the main agent's command permissions; the reviewer role is not a separate filesystem sandbox. This delegated Reviewer profile is separate from the tool-free automatic approval reviewer configured in Tools & Permissions.

Workspace Workers and Reviewers require an owning workspace and follow the main agent's live permission mode. Read Only blocks commands and edits; Ask for Approval uses the normal approval flow; Workspace Write uses the existing workspace command sandbox; Full Access has the same host execution authority as the main agent. No extra child sandbox is created. Eligible requests can use optional automatic approval review. Requests needing a human enter the owning chat’s shared queue and identify the delegated worker; approval waits pause the child execution deadline. Unattended runs defer unresolved actions and continue independent permitted work. See [approval behavior](tools-and-permissions.md#approval-queue-and-unattended-runs). Commands run to completion and are cancelled with their child; detached child services are unavailable.

Children keep their own history, compaction, model and budgets. Worker/reviewer profiles survive explicit recovery, but serialized state never restores a permission or approval grant. Project instructions and repository guidelines are included for workers/reviewers, and applicable active project skills can be loaded with `use_skill`. Children cannot spawn other agents, mutate shared plans/memory, schedule jobs, or send messages outside Crew. Crew members additionally have the restricted coordination tools described above. Give parallel workers separate areas to change, and have the parent review their combined diff and verification results.

## Skills

**Settings → Agents & Skills → Global skills** supports **Import Skill File** (.md/.zip) and **Import Skill Folder** (folder containing SKILL.md). Imported global skills are available across projects when active. Toggle **Active/Inactive** or delete a skill. Skills describe reusable workflows; importing one does not install every external runtime, credential, or service it may need. Availability does not prove the agent applied it on a particular run.

Select imported skills in **Manage Project Skills**. When at least one selected skill is globally active, `use_skill` is available immediately without tool activation; otherwise it is omitted. The agent can activate `edit_skill` to make exact replacements in SKILL.md or existing supporting text files without confirmation in writable chats. `delete_skill` removes the shared skill folder and always requires a fresh user confirmation, including in Full Access; approval cannot be remembered. Read Only permits loading but blocks editing and deletion. Changes affect every project using the same global skill.

Sources: src/components/SubagentModelSelect.jsx; src/components/SubagentBudgetSettings.jsx; src/components/settings/SkillsSettingsTab.jsx; docs/subagents.md.
