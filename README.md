# Continuum 🌊

A local-first desktop AI assistant for chat, coding, and scheduled tasks. Use local GGUF or Basalt models, or cloud providers, work with project files, and control tool execution from one Electron app.

**Casual Chat** handles conversations, attachments, and persistent history. **Agentic Workspace** adds a project directory, file explorer, editor, Git review, and development tools.

History, memories, settings, and usage records live in local SQLite storage. Local inference stays on your machine; cloud models and network tools send requests to their configured services.

## Make It Yours

Choose **Flat or Skeu** surfaces, **28 themes across 14 light/dark families**, and a custom background. Retired Neumorphism and Material preferences migrate to Flat.

![Continuum — Six Theme Showcase](docs/images/theme-showcase-update.png)

## Features

### Local & Cloud Models

- Browse Hugging Face on the **Models** page, or choose **Discover models** in the model picker. Search results include repositories with GGUF or Basalt files, with sorting by downloads, likes, or update date.
- Download selected model files directly into **Settings → Storage & Data → Model Directory**, including split GGUF parts and an optional matching projector. Use **Downloads** at the top right to pause, resume, cancel, or clear finished entries; downloads continue while you use other pages, and interrupted downloads can be resumed after restarting.
- Inspect **Vision**, **Tool calling**, and **Thinking** badges with evidence/source tooltips. Missing metadata is **Unknown**, not unsupported; advertised capabilities and rough VRAM warnings do not guarantee engine compatibility or memory fit. Public ungated downloads require no Hugging Face credentials; gated models remain visible with downloading disabled.
- Discover GGUF files and load them through an external llama.cpp `llama-server`, with `hyllama` providing GGUF support.
- Discover version 2 `.basalt` packs and load them through an installed Basalt engine. File extensions select the engine automatically; configure independent installation paths in Settings → General.
- Keep multiple local models loaded, switch between them with **Use** in the header's model picker, and unload models individually. Each chat uses its selected model's engine and API endpoint.
- Detect GPUs supported by the installed engine. Assign models to separate GPUs or split one model across multiple selected GPUs, with automatic or custom split proportions.
- Inspect all-model or per-model performance on the Engine page, and configure each running model's local OpenAI-compatible API port with collision checks. See [local models and engine](app-guide/local-models.md) for loading, GPU placement, and API setup.
- Connect OpenAI-compatible or Anthropic-compatible endpoints, including OpenRouter and custom providers.
- Set model profiles, per-chat sampling, generation limits, and supported reasoning controls.
- Choose cloud models independently of the local engine. Context reporting and engine diagnostics show active capacity and load state.

Download weights in the app or place existing files in the configured model directory. Install the appropriate llama.cpp or Basalt engine separately. Capabilities, reasoning controls, and token reporting vary by model and provider. See [reasoning compatibility](docs/reasoning-controls-compatibility-report.md) and [engine lifecycle](docs/s1-engine-startup-lifecycle-report.md).

### Chat & Workspace

- Branch conversations, regenerate responses, save variants, search history, and export JSON, Markdown, or text.
- Attach images, audio, video, PDFs, and documents, subject to model support. [Offline document chat](docs/offline-document-chat.md) provides local retrieval once embedding assets are available.
- Render Markdown, highlighted code, tables, charts, cards, and inline media.
- Let Workspace agents inspect and edit files, run commands and tests, maintain plans, and review Git changes under your chosen permissions.

Workspace recovery scans use bounded file I/O, and file reads, directory listings, and content searches can continue while recovery maintenance runs.

Tool activity, approvals, input requests, and failure details appear alongside the conversation. See [attachments](docs/file-attachments.md) and [chat history](docs/chat-history.md).

### Personalization & Personas

Open **Settings → Personalization** to manage assistant identity and response preferences in one place.

- Set global names, avatars, custom instructions, and characteristics: base style and tone, response length, warmth, enthusiasm, headers and lists, and emoji.
- Create, edit, duplicate, or delete saved personas with their own name, optional avatar, instructions, and characteristics. Select a persona from Casual Chat’s right sidebar, or choose **Manage personas** to open its settings.
- Configure optional per-model identity and response overrides. Generation controls remain available under **Advanced generation**.

**Default** uses per-model settings when configured, then global defaults. A selected persona or chat-specific prompt takes precedence for that conversation. Editing a saved persona leaves existing chats unchanged until you choose **Reapply persona**.

See the [personalization and settings reference](app-guide/appearance-and-settings.md).

### Workspace Files & Previews

Switch between **Chats** and **Files** in the left sidebar. Open files beside chat and resize either pane.

- **Edit:** syntax highlighting, line numbers, wrapping, Undo/Redo, and **Ctrl/Cmd+S**. Complete UTF-8 files up to 512 KB are editable; saves reject stale disk versions. Drafts survive file switches while the viewer stays open.
- **Find and quote:** use **Ctrl/Cmd+F** to navigate up to 500 matches. Select text and choose **Add to chat** to quote its path and lines.
- **Search:** find filenames or literal text across the workspace. Text search skips generated folders, symlinks, binary files, and files over 8 MB; results are capped at 500 matches.
- **Git review:** inspect uncommitted changes in unified or synchronized side-by-side diffs. Recovery controls preview and restore files covered by a checkpoint.
- **Shared built-in browser:** you and the main agent use the same website tabs and persistent logins. The agent can click, type, scroll, take screenshots, and resize the viewport. Text-only models navigate through page text and labeled element references; vision-capable models can also inspect screenshots. Take control of a tab whenever needed.
- **Web previews:** run interactive HTML snippets or open a running project in that browser. Tabs restore on demand without a fixed website-tab limit; closing a tab does not stop its server.

Use a command's **Open localhost view / Open in Browser** action for sandboxed servers: their printed localhost address may differ from the host service. Supported previews use the authenticated gateway. The viewer does not start servers.

Website cookies and data use Continuum’s persistent browser profile, shared across chats and separate from your external browser. Clear cache or cookies and website data per site or for all sites in **Settings → Storage & Data → Website data**. Downloads use a native Save As dialog; device permissions are blocked, and some website/login flows may require an external browser. See the [built-in browser guide](app-guide/workspaces-and-files.md#browser) and [authenticated preview routing](docs/b2-f-authenticated-previews-report.md).

![Workspace file explorer with a syntax-highlighted preview beside chat](docs/images/workspace-explorer.png)

### Coding Tools & Recovery

Native editing tools support guarded writes, string replacements, patches, and batches. Ambiguous matches reject; diagnostics help agents reread the relevant source and retry. Eligible writes capture recovery data. See [editing safeguards](docs/e2-editing-reliability-report.md).

Large-file reads provide bounded pages, line ranges, continuation positions, and revision checks. Internally, a page can still scan the whole file. See [large-file reading](docs/r2-large-file-pagination-report.md).

Workspace agents can recover checkpoint-covered deleted files or revert edits **without a Git repository**. The agent activates recovery tools only when needed, inspects the saved state, and restores selected paths. Restores capture a complete undo checkpoint first; later edits are skipped, and risky overwrites require review in Workspace Recovery.

Recovery checkpoints preserve **file state**, with diff previews, pinned checkpoints, and retention settings. Coverage can be incomplete, and recovery cannot undo external actions or arbitrary commands. See [recovery architecture](docs/workspace-recovery-architecture.md).

### Task Plans

Each Workspace chat can keep one saved **Task plan**, shared by the main agent and its Crew. The main agent creates and updates the objective, ordered steps, statuses, and blocker notes; Crew members update only their own assignments linked to those steps. Plans survive turns, context compaction, and restarts. The **Task plan** card shows progress and linked assignment counts.

A step cannot be completed while linked Crew work is unfinished or has stale/unpassed verification. Assignment completion does not automatically complete the main plan: the lead reconciles overall progress from the delivered results. A plan records progress; it does not schedule execution or prove tests passed.

Original request clauses stay on the plan as a requirement checklist. Every clause maps to steps before Crew dispatch; known workflow checks use runtime evidence. Skipped or unexercised tests keep the result unfinished. Other criteria remain explicitly lead-reported.

See [Task plans](app-guide/workspaces-and-files.md#task-plans). Scheduled tasks below are a separate feature.

### Local Task Scheduling

Open **Tasks → Create task** to schedule instructions on your PC.

- **Triggers:** one time, daily, every N days or weeks, selected weekdays, monthly rules, minute/hour intervals, after another task finishes, or when local workspace files change.
- **Schedule controls:** multiple daily times, optional end date or occurrence count, and a preview of upcoming runs. The searchable timezone picker shows current UTC offsets; calendar schedules follow the selected timezone even when your PC uses another.
- **Models:** choose a local model or a cloud provider and its searchable model list, for both the primary and optional fallback model.
- **Conversation:** start a new chat each run or continue one chat belonging to that task. Each execution retains its own run record.
- **Management:** edit, pause/resume, run now, skip or snooze the next run, archive/restore, or delete. Archiving preserves history and stops the task; restoration leaves it paused.
- **Execution:** choose a workspace, permission mode, missed-run policy, and runtime budget. Zero maximum runtime means unlimited. Runs use a serial queue and the saved model choices.

Agents can also create, edit, and manage local-model tasks through native tools, subject to permissions. Unattended runs cannot modify task definitions. See [local task management](docs/local-task-management.md) for lifecycle and tool restrictions.

**Continuum must be running and the PC awake.** Tray operation and start-at-login are opt-in under General Settings; login startup requires an installed build. Quitting stops scheduling. Missed runs are evaluated on startup or wake using the saved policy.

Task definitions and run history stay in local SQLite storage. Cloud models still require provider access. Eligible approvals can use optional automatic model review. Unattended runs defer actions still needing a human and continue independent permitted work; input questions and execution limits can still stop a run. Interrupted runs are recorded without guaranteed automatic continuation. See [approval behavior](app-guide/tools-and-permissions.md#approval-queue-and-unattended-runs).

### Memory & Context

Tool profiles are available in the chat composer and **Settings → Tool Profiles**. Casual offers None, Dynamic and Full; Workspace offers Compact, Dynamic and Full. Create custom group-based profiles with approximate native schema token estimates and global/workspace defaults. Profiles choose tool visibility independently of execution permissions. Agent-suggested changes require user approval, apply between requests and stay selected. Full respects MCP Auto/Manual and disabled integrations. See [tool profiles](app-guide/tools-and-permissions.md#tool-profiles).

Prompt caching keeps time and changing workspace context after reusable history. Fixed profiles reuse their selected catalog; Dynamic starts small and adds schemas when tools activate. Activation and profile changes can refresh the cached prefix at the next request. Supported cloud providers and local engines report cache reuse in the Context panel; server support, cache lifetime, and context changes determine actual hits.

Store persistent facts, preferences, and rules with global or model/agent scope. Automatic compaction reduces older conversation state into working checkpoints while original history remains in local storage until deleted.

Workspace agents can retrieve historical evidence and continue after successful compaction. Casual Chat has a separate summary/recovery path. Compaction activity and diagnostics appear in chat; failed compaction preserves original history. Model behavior and available context still limit reliability.

See [Workspace context](docs/c6e-lightweight-workspace-context-report.md) and [Casual Chat recovery](docs/c5-casual-context-recovery-report.md).

### Subagents

Delegate scoped work to children with their own conversation, model selection, budgets, automatic compaction, and persisted transcripts. The parent selects a profile through `spawn_sub_agent`:

| Profile | Capabilities |
| --- | --- |
| **Research** (default) | Read-only project investigation and public-web research. |
| **Workspace Worker** | Implement changes, edit files, debug, build, and run tests in the owning workspace. |
| **Reviewer** | Inspect changes and run verification; native file-editing tools are disabled. |

Ordinary Workspace Workers and Reviewers follow the **main agent's live permission mode** and reuse its existing command executor and sandbox policy. They have no additional child sandbox. Eligible approvals can use automatic review; requests needing a human join the owning chat’s shared queue with delegated-worker labels. Child execution deadlines pause during approval waits. Commands run to completion with child cancellation. Ordinary Reviewer commands can produce build/test outputs. Crew adds the stricter assignment isolation described below.

Workers and Reviewers receive project instructions and repository guidelines and can load active project skills. Children cannot spawn more agents or use tools to mutate shared plans/memory, schedule tasks, or send messages outside Crew. Long chat previews may be shortened; the parent receives the full returned summary. Active jobs do not resume automatically after restart; eligible saved children support explicit recovery and continuation.

Input/output token budgets are **optional**: Automatic keeps operational safeguards without cumulative token caps. Model context size, per-request generation ceilings, tool/request limits, and any explicit budgets still apply. Children share the parent run's aggregate tool allowance. See [current subagent models, limits, and recovery](app-guide/agents-and-skills.md#what-is-a-sub-agent), [Workspace Worker capabilities](docs/workspace-workers.md), and [subagent architecture](docs/subagents.md).

### Crew

Start a writable Workspace request with **`@crew`** to coordinate named members and assignments linked to the chat's single Task plan. The lead sets up work, approves proposals, explicitly integrates changes, and manages overall progress. Stable assignment keys make creation and dispatch replay safe. The lead can queue a batch of distinct assignments for automatic serial execution on one retained member, avoiding per-task relays. Members work independently, share board entries and messages, propose discovered work, and submit compact handoffs. The lead stays suspended through routine progress and wakes for decisions, messages, blockers, or final reconciliation; waiting leaves workers and recovery cleanup free to run.

- **Parallel editing:** Workers use private assignment copies with enforced file/directory write scopes. Overlapping writers are rejected; integration checks for main-workspace conflicts and captures recovery data.
- **Verified completion:** Optional acceptance checks, automatic independent review of merged edits, and bounded repairs gate completion. Explicit `auto_complete` finishes verified assignments and releases queued dependents; the lead still updates the main plan.
- **Flexible teams:** Reusable workspace JSON roles and existing personas specialize Research, Workspace Worker, and Reviewer capability tiers. Members can retire/reactivate without losing history. There is no fixed six-member cap; inference capacity remains separate.
- **Models and budgets:** Choose local or cloud models per capability tier; Crew inherits subagent model choices by default or uses separate settings. One local slot is sufficient. Input/output token caps are optional, and retained workers compact completed assignments into short handoffs without extra model calls.
- **Recovery:** Explicit resume retains interrupted assignments, private copies, and usage under current permissions. Crew-owned checkpoints support conflict-checked rollback of a stopped run's integrated changes. Optional assignment budgets cover worker, check, review, and repair together; previews start no members. Critical-path priority and queue aging organize waiting work within existing inference capacity.

Open **Crew activity** from a Manage Crew tool call for **Tasks, Board, Members, Messages, Activity, and Recovery**, with searchable pages for larger teams and links to saved member histories. See [how Crew works and how to use it](app-guide/agents-and-skills.md#crew). Ordinary subagents remain available for simpler delegation.

### Code Mode (experimental)

Optional in **Workspace composer → Run Settings**, off by default and remembered per chat. The agent can combine native reads using JavaScript, follow pages, and return selected results. Edits and commands retain ordinary tool calls. Nested reads keep normal authorization checks, execution limits, cancellation, and recorded activity. See [Code Mode](app-guide/tools-and-permissions.md#code-mode-experimental).

### Integrations

- Connect MCP servers over **stdio, SSE, or Streamable HTTP**, with configuration hot reload and tool discovery. See [MCP configuration](MCP.md).
- Use the shared built-in browser without an external browser MCP server. Optional bundled Playwright tools provide separate, isolated browser automation and require compatible browser assets.
- Web search defaults to DuckDuckGo. Choose an MCP search provider under **Settings → MCP Integrations → Default web search**; it must remain enabled and available.
- Generate images and videos through configured media providers, with results saved locally and displayed in chat.

### Usage & Notifications

Track response tokens, recorded conversation spending, subagent attribution, and provider/model/workspace totals in the usage dashboards. Time buckets use UTC.

Provider charges take precedence over estimates. Unknown costs remain unknown; **≥** marks incomplete coverage. Telemetry varies, and recorded totals are not a provider invoice. See [cost accounting](docs/cloud-cost-estimation-report.md) and [spending dashboard](docs/cloud-spending-dashboard-report.md).

Configure desktop notifications and sounds for completion, errors, context overflow, and requests for input.

## Keyboard Navigation

Default shortcuts are listed below. On Mac, use Command instead of Ctrl.

| Shortcut | Action |
| --- | --- |
| `Ctrl+T` | New casual chat, including from a workspace |
| `Ctrl+Shift+T` | New chat in the current workspace; does nothing outside a workspace |
| `Ctrl+Shift+S` | Open Tasks |
| `Ctrl+Shift+E` | Open Engine |
| `Ctrl+Shift+F` | Close / reopen the workspace file view; requires a previously opened file in that workspace during this app session |
| `Ctrl+K` | Search chats, scoped to the current workspace when selected |
| `Ctrl+[` / `Ctrl+]` | Toggle left / right sidebar |
| `Ctrl+.` | Settings |
| `Ctrl+M` | Model picker |
| `Ctrl+Shift+L` | Open Models page |
| `Ctrl+Shift+M` | Enable / disable the floating mascot |
| `Ctrl+Shift+P` | Command spotlight (All Commands) |
| `Ctrl+W` / `Ctrl+Shift+W` | Close current / all chat tabs |
| `Ctrl+PageUp` / `Ctrl+PageDown` | Previous / next chat tab |

Configure these under **Settings → Keyboard Shortcuts**: select a binding, then press a new Ctrl/Command combination. Changes save immediately. Escape cancels recording; Delete or Backspace clears a binding. **Reset** restores one default; **Restore all defaults** resets every binding. Conflicting assignments show an error. See the [configuration guide](app-guide/appearance-and-settings.md#keyboard-shortcuts) for details and the [navigation guide](app-guide/getting-started.md#navigation) for tab-switching aliases and action limits.

The spotlight searches commands, chats, saved messages, workspaces, themes, models, and MCP servers. Use arrows and Enter to select, Escape to go back, or Backspace from an empty submenu. Global message search uses bounded pages; **Search more messages** continues searching. Settings, the model-picker modal, and sidebar toggles use their controls or keyboard shortcuts instead of All Commands entries.

## Safety & Permissions

| Mode | Behavior |
| --- | --- |
| **Read Only** | Classified reads, read-only delegation, and plan inspection; no edits or arbitrary shell commands. |
| **Ask for Approval** | Reads and ordinary contained edits; review for opaque commands, external mutations, and other gated actions. |
| **Workspace Write** | Contained edits and sandboxed commands, including installations subject to network access; native local commits and remote Git operations follow Git settings. Selected consequential actions still require review. Enabled external MCP tools may run without individual prompts. |
| **Full Access** | Ordinary tools and host commands without usual approval gates; tool-specific path and workspace restrictions still apply. |

Contained shell execution uses **Linux bubblewrap**. Missing containment fails closed or requires review where allowed; there is no silent host fallback. Git inspection is read-only; Full Access permits host execution. **Allow agent Git pushes** controls native pushes in every mode, and native file deletion requires verified recovery capture. Optional automatic review handles eligible approval requests; see [tools and permissions](app-guide/tools-and-permissions.md).

These modes also govern Workspace Workers and Reviewers: Read Only blocks their edits and commands, Ask for Approval uses the normal review flow, Workspace Write uses the existing workspace sandbox, and Full Access permits the same host execution as the main agent. Changing the main agent's mode updates worker authorization; saved child state cannot restore a previous Full Access grant.

These policies are not a universal OS security guarantee. Database mutation detection and secret redaction are heuristic. Recovery coverage and approval behavior depend on the operation and mode. See [permission details](docs/permissions.md).

## Getting Started

### Requirements

- **Node.js ≥22.12** for development/build tooling, despite the package's older ≥20 engine declaration.
- **Linux x86_64:** Ubuntu 22.04 / Debian 12 or newer is the approved baseline; minimum-distribution execution and Windows/macOS packaging remain unverified.
- Desktop runtime libraries; Python, make, and C/C++ tools if native dependencies need rebuilding. Contained execution also needs bubblewrap and working namespaces.
- For local inference: a compatible llama.cpp or Basalt installation, GGUF weights or a version 2 `.basalt` pack, and enough RAM/VRAM. Vision models may need projector weights.
- For optional features: provider credentials, MCP runtimes, Playwright browser assets, or downloaded document-embedding assets.

### Install & Develop

```bash
git clone https://github.com/mk-saadi/continuum.git
cd continuum
npm ci --ignore-scripts
npm exec --no -- install-electron
npm rebuild --foreground-scripts
npm run dev
```

Keep the installation order above. Development starts Vite and Electron using your existing **Continuum** profile. Configure model directories or a cloud provider in the app before inference.

Native tools default to compact, discovery-based advertisement. Use `npm run dev:full` or `npm run start:full` for full advertisement; permissions stay unchanged. Run `npm run bench:compact` for fixture prompt-size measurements. See [compact validation](docs/compact-native-validation.md) for acceptance limits and packaged-launch instructions.

Source development starts with **Isolated** networking. Enable **Trusted Development** in Settings → Engine & API and accept the native warning for supported internet-enabled sandbox commands and previews.

### Build & Package

```bash
# Renderer
npm run build

# Production artifacts (networking release gate remains closed)
npm run dist

# Local, non-distributable developer AppImage
npm run local:network:prepare -- /absolute/pinned/slirp4netns /absolute/helper-review.tar.gz
npm run dist:local
```

Production artifacts go to `release/`; the local developer AppImage goes to `release-local/`, reuses the primary profile, and requires explicit networking consent. Production packages exclude local networking resources.

An already prepared checkout can refresh resources with `npm run local:network:prepare`. Preparation also runs before development launch; live execution owners prevent replacement. Restart after main-process changes once active work has finished.

See [Linux build validation](docs/migration-electron44-release-build.md) and [release readiness](docs/migration-electron44-release-readiness.md) for platform and packaging limits.

## Development & Testing

Continuum is actively developed. Regression tests cover editing, scheduling, compaction, permissions, recovery, and accounting. Fixture coverage does not establish live-model, OS integration, or universal platform reliability.

```bash
npm test

# Example native-module suite using Electron's Node runtime
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron --test tests/recoveryStore.test.cjs

# Example controlled Linux UI suite (requires Xvfb)
env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/recoveryCard.ui.cjs
```

Some suites need Electron's native runtime, browser assets, or sandbox/network support. `--no-sandbox` above is for the isolated UI harness. See feature reports and the [README accuracy audit](docs/readme-v2-audit.md) for evidence and known gaps.

### Architecture

| Layer | Implementation |
| --- | --- |
| Desktop | Electron 44.7.0, preload/IPC boundary |
| UI | React 18, Vite 6, Tailwind CSS 4, Recharts |
| Inference | llama.cpp `llama-server`, `hyllama`, cloud APIs |
| Storage | SQLite via `better-sqlite3` |
| Agent services | Native tools, compaction, plans, recovery, subagents |
| Integrations | MCP, Playwright, TypeScript language-server tools |

### Project Layout

- `main.js`, `preload.js`: desktop lifecycle, engine process, IPC bridge.
- `src/main/`: agent services, inference, scheduling, memory, recovery, and accounting.
- `src/main/tools/`, `src/main/subagents/`: native tools and child execution.
- `src/components/`: chat, Workspace, Tasks, settings, and usage UI.
- `src/hooks/`, `src/lib/`: renderer hooks and shared logic.
- `tests/`, `docs/`: tests, architecture, and verification reports.

## Contributing

Open a focused pull request with a clear description and relevant validation. Use conventional-commit messages; include platform/model requirements when reporting issues.

## License

[MIT](LICENSE).
