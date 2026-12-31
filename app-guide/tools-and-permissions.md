# Tools, permissions, and execution safeguards

## Choose the appropriate permission mode

| Mode | General behavior |
| --- | --- |
| Read Only | Classified reads, read-only delegation, and plan inspection; no edits or arbitrary shell commands. |
| Ask for Approval | Reads and ordinary contained edits; review for opaque commands, external mutations, and other gated actions. |
| Workspace Write | Contained edits and sandboxed commands, including installations subject to network access; native local commits and remote Git operations follow Git settings. Selected consequential actions still require review. Enabled external MCP tools may run without individual prompts. |
| Full Access | Ordinary tools and host commands without usual approval gates; tool-specific path and workspace restrictions still apply. |

A how-to request does not authorize a mutation. A denied operation should be explained, not bypassed by another route. Containment uses Linux bubblewrap where supported; unavailable containment does not silently become unrestricted host execution.

## Custom permission modes

Open **Settings → Permission Modes**, choose **New custom mode**, enter a name and pick a base preset. The four built-in modes stay unchanged. Set separate defaults for native tools and external MCP tools, then filter the list to override individual tools. Click **Create mode**. Choose the saved name in the chat permission selector or the scheduled task editor.

| Choice | Behavior |
| --- | --- |
| Default | Follow the category setting for native or external tools. |
| Use preset | Follow the base preset for this tool, even if the category has a different default. |
| Allow | Use Workspace Write rules for this operation when a workspace is present. A Full Access base keeps host access. Outside a workspace, normal approval requirements still apply unless the base is Full Access. |
| Ask every time | Require a fresh human decision for each call. Saved approvals and automatic review cannot answer this prompt. Unattended runs defer the action. |
| Deny | Hide the tool and block its invocation. |

For a review chat that can stage files, start with **Read Only** and set `git_index` to **Allow**. This covers both stage and unstage. To review deletions while allowing routine sandbox commands, start with **Workspace Write** and set `delete_project_file` to **Ask every time**. Rules apply to the named tool. A shell with write access can also change files, so restrict `execute_command` separately if needed.

A [tool profile](#tool-profiles) still determines which eligible tools the model sees. A mode cannot enable a disabled integration, remove a required checkpoint or override the Git push setting. External rules apply to one server and tool. Connect the server to see its tools. Mid-run questions use their own Run Settings control.

Editing a mode updates every chat and scheduled task using it. Pending approvals for affected runs are invalidated. Deleting a mode makes those selections fall back to **Read Only**. Project-wide defaults still use the four built-in presets.

## Approval queue and unattended runs

Main-chat, subagent, and Crew requests share the owning chat’s approval queue, with member/task labels for delegated work. A manual request’s two-minute decision timer starts when its prompt is shown, not while it waits in the queue. While an action awaits approval it has not executed; its child execution deadline pauses, but independent jobs can continue. Scheduled-task wall-clock limits still apply.

**Defer** leaves an action unfinished. **Continue unattended** defers pending and subsequent requests needing a human for the current run; scheduled/headless runs do this automatically. Eligible requests can first use automatic review when enabled. The agent should continue independent permitted work and report unresolved actions and dependent work under **Needs your decision**. User questions and other execution limits can still pause or stop progress.

Expiration means no decision arrived; it is distinct from denial, cancellation, or reviewer failure. None authorizes execution or an automatic retry through another tool. Deferred/expired requests remain visible for follow-up. After restart, saved requests are reminders, not permission to replay old tool calls; active runs do not automatically resume.

## Automatic review, Git pushes, and deletion

[Automatic approval review](workspaces-and-files.md#automatic-approval-review) is optional and off by default under **Settings → Tools & Permissions**. A separate tool-free model reviews eligible exact tool calls for the main agent, subagents, and Crew. It cannot override policy blocks; shared-skill deletion and explicit MCP mutation confirmation remain human-only. Side chat has independent approvals. The linked guide covers reviewer models, history, costs, timeouts, and per-run limits.

**Git publication → Allow agent Git pushes** defaults to enabled and controls native pushes in every permission mode. Disabling it leaves local commits and permitted fetch/pull available. It is not a universal restriction on arbitrary shell programs or external MCP servers. **Native file deletion** requires a verified recovery copy for tracked files. [Generated directories](workspaces-and-files.md#which-files-does-recovery-skip) have no undo copy. The same permission rules apply in both cases. See [Git and recovery](workspaces-and-files.md#git-and-recovery) for scope and retention limits.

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


## Retained command output

A short command preview can omit lines even when the command succeeded. Check the exit code and look for `output_id` before running it again. The lead, subagents and Crew can retrieve permitted output through `get_command_status`. Use the exact output ID as `command_id`, choose `stdout` or `stderr`, and supply `query` or `start_line`. Continue with `next_start_line` and, for a split line, `next_offset` as `offset`.

Continuum retains redacted text locally for up to 50 MiB per command and 250 MiB per workspace. The usual retention period is 24 hours and can extend while a chat is active. Check `available_until` and `full_output_available`. If a limit was reached, the retained text may be incomplete. Report gaps before considering a rerun, especially for commands that change files or external state.

These are disk storage limits. They do not change the model’s context size or prompt cache. Only the excerpts included in model requests consume input tokens.

## Tool profiles

Use **Run Settings → Tool profile** in the chat composer to choose this conversation’s tool list. Execution permissions are managed separately in Tools & Permissions; changing a profile does not grant access or approve an action.

| Chat | Profile | Starting tools |
|---|---|---|
| Casual | None | No tool schemas; app name and current time remain. |
| Casual | Dynamic (default) | A discovery/activation tool plus a short Casual capability directory. |
| Casual | Full | All available Casual tools, directly callable. |
| Workspace | Compact (default) | Essential file reading/editing, shell/background commands, all Git families, subagent, browser/page reading, checkpoints, skills, plans, questions and Code Mode when available. |
| Workspace | Dynamic | Compact plus discovery/activation of optional tools. |
| Workspace | Full | All available Workspace tools, directly callable. |

Existing feature toggles, chat scope, permissions and integration availability still apply. Compact excludes web search, history/memory search and MCP. Use `edit_project_files` for replacements and `write_project_file` for new files. Casual Full remains limited to Casual capabilities; it does not provide Workspace tools. Dynamic remembers activated optional tools for the conversation.

**Settings → Tool Profiles** creates custom Casual or Workspace profiles. Select tool groups, expand a group to inspect its tools and estimates, and optionally allow discovery/activation. Set a global default for each chat type or choose a workspace scope for workspace-specific profiles and defaults. A conversation’s explicit selection takes precedence. Editing a custom profile updates conversations that use it at their next request; deleting it falls back to Casual Dynamic or Workspace Compact.

Estimates count native tool-schema characters divided by four. They are approximate, not model-tokenizer measurements. Shared groups are counted once. System instructions, history and external MCP schemas are excluded; feature availability can change the actual total. The Context panel remains the place to inspect actual request/cache accounting.

### MCP Auto and Manual

Full with **Auto** prepares eligible configured integrations and exposes their permitted tools. Disabled servers, disabled tools and per-chat exclusions remain disabled. Failed connections are reported instead of silently enabling an alternative. Full with **Manual** exposes only user-enabled, connected integrations and does not connect or enable others automatically. Smaller fixed profiles hide MCP unless a custom profile includes its group. Dynamic requires activation of MCP discovery before external schemas appear; Auto/Manual rules still apply when preparing integrations.

### Switching and caching

The agent can propose a different profile for a concrete missing capability. Accept **Switch to …** or keep the current profile. No switch happens without explicit approval. None has no tool to open this request, so profile changes there are manual. A change made during generation is marked **Next request** and takes effect between model requests, including tool rounds. It persists until you change it; there is no automatic switch back. Unattended runs cannot approve profile suggestions.

Fixed profiles reuse their selected schema catalog. Dynamic starts small and adds schemas after activation. Switching profiles or activating optional tools can invalidate the cached prefix from the changed schemas/instructions onward; it does not erase saved chat history. Time and changing workspace guidance follow reusable history. Cache hits depend on the provider, model, minimum prefix length, expiry and competing local requests. MCP changes, provider/settings changes and history editing/compaction can also refresh the cache. Unknown cache counts stay unknown.
