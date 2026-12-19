# Tools, permissions, and execution safeguards

## Choose the appropriate permission mode

| Mode | General behavior |
| --- | --- |
| Read Only | Classified reads, read-only delegation, and plan inspection; no edits or arbitrary shell commands. |
| Ask for Approval | Reads and ordinary contained edits; review for opaque commands, external mutations, and other gated actions. |
| Workspace Write | Contained edits and sandboxed commands, including installations subject to network access; native local commits and remote Git operations follow Git settings. Selected consequential actions still require review. Enabled external MCP tools may run without individual prompts. |
| Full Access | Ordinary tools and host commands without usual approval gates; tool-specific path and workspace restrictions still apply. |

A how-to request does not authorize a mutation. A denied operation should be explained, not bypassed by another route. Containment uses Linux bubblewrap where supported; unavailable containment does not silently become unrestricted host execution.

## Approval queue and unattended runs

Main-chat, subagent, and Crew requests share the owning chat’s approval queue, with member/task labels for delegated work. A manual request’s two-minute decision timer starts when its prompt is shown, not while it waits in the queue. While an action awaits approval it has not executed; its child execution deadline pauses, but independent jobs can continue. Scheduled-task wall-clock limits still apply.

**Defer** leaves an action unfinished. **Continue unattended** defers pending and subsequent requests needing a human for the current run; scheduled/headless runs do this automatically. Eligible requests can first use automatic review when enabled. The agent should continue independent permitted work and report unresolved actions and dependent work under **Needs your decision**. User questions and other execution limits can still pause or stop progress.

Expiration means no decision arrived; it is distinct from denial, cancellation, or reviewer failure. None authorizes execution or an automatic retry through another tool. Deferred/expired requests remain visible for follow-up. After restart, saved requests are reminders, not permission to replay old tool calls; active runs do not automatically resume.

## Automatic review, Git pushes, and deletion

[Automatic approval review](workspaces-and-files.md#automatic-approval-review) is optional and off by default under **Settings → Tools & Permissions**. A separate tool-free model reviews eligible exact tool calls for the main agent, subagents, and Crew. It cannot override policy blocks; shared-skill deletion and explicit MCP mutation confirmation remain human-only. Side chat has independent approvals. The linked guide covers reviewer models, history, costs, timeouts, and per-run limits.

**Git publication → Allow agent Git pushes** defaults to enabled and controls native pushes in every permission mode. Disabling it leaves local commits and permitted fetch/pull available. It is not a universal restriction on arbitrary shell programs or external MCP servers. **Native file deletion** requires a complete, verified recovery capture; capture failure leaves the file in place. See [Git and recovery](workspaces-and-files.md#git-and-recovery) for scope and retention limits.

## Code Mode (experimental)

In a Workspace composer's **Run Settings**, turn on **Code Mode · Experimental** to let the agent combine reads using JavaScript, follow result pages, and return selected evidence instead of every intermediate result. It is off by default and remembered per chat. The project overview composer can enable it for a new chat. Change it between runs; ordinary tools remain available.

This initial version supports advertised native file, project-search, Git-inspection, memory-search, and chat-history reads. Edits, commands, MCP calls, tool activation, and sub-agents use ordinary tools. Every nested read still receives the normal schema and authorization checks, counts toward applicable execution limits, and appears under **Code execution → nested reads** in the Workspace timeline. Expand the parent tool's input details to inspect its script.

Scripts run in an isolated QuickJS worker with no direct filesystem, network, Node, imports, or timers. They have no persistent state. Limits are 72 tool calls, four concurrent calls, 60 seconds, 64 MB guest memory, 2 MB aggregate tool results, and 24,000 output characters. Stop cancels the script and its pending reads. Errors preserve any output already emitted. Tool results are redacted before the script receives them; normal output filtering also applies afterward. Enable it to experiment with your selected model; performance and script reliability vary by model.

## Saved approvals

**Chat right sidebar → Permissions → Saved tool approvals** lists saved approvals for this chat and persistent terminal approvals for all Casual Chats. Each entry labels its scope. **Revoke** removes a remembered rule. Approval prompts offer **Allow for this chat** for native and external tools. It covers later arguments for that same tool in the conversation, not just the original request; MCP approvals are also bound to the server. Revoke an entry to require approval again. Chat approvals persist across restarts for this conversation until revoked or the conversation is deleted. Read-only restrictions and access boundaries still apply. MCP server/tool switches are managed separately in MCP Integrations; enabling a tool is not a promise that every invocation is allowed.

## Stop after tool failures

**Settings → Tools & Permissions → Stop after tool failures** has **Consecutive failures** and **Total failures**. A run ends when either threshold is reached. These are failure safeguards, distinct from sub-agent token/tool budgets and scheduled-task runtime limits. If a run stops, inspect actual tool errors before raising thresholds; repeated identical failures usually need a changed approach.

## Extra runtime paths

**Settings → Tools & Permissions → Extra read-only runtime paths → Add runtime directory** exposes selected SDK/compiler installation directories to contained commands. Remove a path to stop exposing it. This is read-only runtime access, not general write access. Avoid selecting a home or credentials directory. Existing app-data and model directory settings remain in Storage & Data.

## Commands and activity

Tool cards show actions, output, approval/input needs, and failures. Background commands have their own activity and lifecycle; a running server can remain alive after its preview closes. A partial streamed UI message is not proof that backend work failed or succeeded. Inspect completed tool/run results where available.

Sources: README.md; docs/permissions.md; src/main/toolPermissions.js; src/main/toolApprovalQueue.js; src/main/approvalReviewer.js; src/components/settings/ToolPermissionsSettings.jsx; src/components/settings/RememberedToolApprovals.jsx; src/components/DirectorySettings.jsx.
