# Sub-agents and skills

## What is a sub-agent?

A sub-agent handles a scoped delegated task in its own conversation and returns findings to the parent. Research children are read-only; Workspace Workers and Reviewers use the main agent's live permissions for their available tools. Chat previews may shorten long content; the full returned summary remains available to the parent. Active jobs do not automatically resume after an app restart.

## Choose the model

**Settings → Agents & Skills → Sub-agents → Sub-agent model.** Choose **Follow the chat model**, **Local model server (the loaded model)**, or a configured cloud provider. With a cloud provider, select **Sub-agent cloud model**. Provider configuration and selecting a model are separate steps. Changes apply to new sub-agents, not a promise to switch an already running child.

## Execution limits

**Automatic (recommended)** adjusts budgets to the task/model. **Custom limits** exposes independent controls. Blank means Automatic for that field; a number sets a ceiling; **No limit** removes only that field's numeric ceiling. No limit does not remove model context size, permissions, cancellation, concurrency, provider limits, or other configured budgets.

| Field | What it limits |
| --- | --- |
| Tool calls per sub-agent | Tool dispatches for one child. |
| Model requests per sub-agent | Generation requests across the child's lifetime, including retries, compaction, and final reporting. |
| Shared tool calls (all sub-agents) | Aggregate child tool calls in the parent run. A child can stop because siblings used the shared allowance. |
| Max input tokens | Cumulative input, including history sent again on subsequent requests. It is not simply the model's context window. |
| Max output tokens | Cumulative generated output, including reasoning where counted. |
| Execution deadline (ms) | Time allowed for the whole child run. |
| Model request timeout (ms) | Time allowed for one model request. |
| Stream inactivity timeout (ms) | Allowed inactivity before a stream is treated as stalled. |

1,000 ms = 1 second; 60,000 ms = 1 minute. Automatic has no execution deadline or request timeout according to the current UI help; do not confuse this with unlimited token/tool budgets or no stream protections. Numeric edits commit when the field loses focus. Expand **How limits work** for the effective automatic policy shown by the running app.

Missing token usage can reserve an allowance instead of claiming exact measurements. The final investigation request is reserved for tool-free reporting. A stopped child can return partial findings with a stop reason; partial is not completed work. Activity distinguishes measured, estimated, and reserved usage. Raising a token budget cannot fix an invalid API key, a context mismatch, or denied file access.

## How should I configure it?

Start with Automatic. Use Custom only for an identified constraint: for example, a whole-run time ceiling or a smaller tool budget. Explain the relevant field rather than recommending No limit everywhere. Cloud sub-agent requests can incur charges.

## What can delegated workers do?

`spawn_sub_agent` accepts a profile. **Research** (the default) investigates project files and public web sources without edits or commands. **Workspace Worker** can make focused file changes, debug, build, and test. **Reviewer** can inspect changes and run verification, with native edit tools disabled. Reviewer commands can still create build/test outputs and use the main agent's command permissions; the reviewer role is not a separate filesystem sandbox.

Workspace Workers and Reviewers require an owning workspace and follow the main agent's live permission mode. Read Only blocks commands and edits; Ask for Approval uses the normal approval flow; Workspace Write uses the existing workspace command sandbox; Full Access has the same host execution authority as the main agent. No extra child sandbox is created. Required approvals appear in the owning chat and identify the delegated worker. Commands run to completion and are cancelled with their child; detached child services are unavailable.

Children keep their own history, compaction, model and budgets. Worker/reviewer profiles survive explicit recovery, but serialized state never restores a permission or approval grant. Project instructions and repository guidelines are included for workers/reviewers, and applicable active project skills can be loaded with `use_skill`. Children cannot spawn other agents, mutate shared plans/memory, schedule jobs, or send messages. Give parallel workers separate areas to change, and have the parent review their combined diff and verification results.

## Skills

**Settings → Agents & Skills → Global skills** supports **Import Skill File** (.md/.zip) and **Import Skill Folder** (folder containing SKILL.md). Imported global skills are available across projects when active. Toggle **Active/Inactive** or delete a skill. Skills describe reusable workflows; importing one does not install every external runtime, credential, or service it may need. Availability does not prove the agent applied it on a particular run.

Select imported skills in **Manage Project Skills**. When at least one selected skill is globally active, `use_skill` is available immediately without tool activation; otherwise it is omitted. The agent can activate `edit_skill` to make exact replacements in SKILL.md or existing supporting text files without confirmation in writable chats. `delete_skill` removes the shared skill folder and always requires a fresh user confirmation, including in Full Access; approval cannot be remembered. Read Only permits loading but blocks editing and deletion. Changes affect every project using the same global skill.

Sources: src/components/SubagentModelSelect.jsx; src/components/SubagentBudgetSettings.jsx; src/components/settings/SkillsSettingsTab.jsx; docs/subagents.md.
