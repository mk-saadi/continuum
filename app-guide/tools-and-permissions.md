# Tools, permissions, and execution safeguards

## Choose the appropriate permission mode

| Mode | General behavior |
| --- | --- |
| Read Only | Classified reads, read-only delegation, and plan inspection; no edits or arbitrary shell commands. |
| Ask for Approval | Reads and ordinary contained edits; review for opaque commands, external mutations, and other gated actions. |
| Workspace Write | Contained edits and sandboxed commands; additional review for installations, publication, and consequential actions. Connected MCP actions may run without individual prompts. |
| Full Access | Ordinary tools and host commands without usual approval gates; tool-specific path and workspace restrictions still apply. |

A how-to request does not authorize a mutation. A denied operation should be explained, not bypassed by another route. Containment uses Linux bubblewrap where supported; unavailable containment does not silently become unrestricted host execution.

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

Sources: README.md; docs/permissions.md; src/components/settings/ToolPermissionsSettings.jsx; src/components/settings/RememberedToolApprovals.jsx; src/components/DirectorySettings.jsx.
