# Continuum 🌊

Continuum is a local-first desktop AI assistant combining local GGUF models, cloud providers, and an agentic development workspace in one Electron application. Chat, work on code, execute tools, manage long conversations, track usage, and review or recover workspace changes with configurable permissions.

## Overview

**Casual Chat** is for conversation, attachments, rich responses, and persistent history. **Agentic Workspace** adds a project directory, a built-in file explorer and editor with inline Git diffs, native development tools, task plans, and permission-controlled execution. Model capabilities and your configuration determine which workflows are available.

Conversations, memories, settings, and usage records are stored locally in SQLite. Local inference runs on your machine; cloud requests send their contents to the selected provider. External tools, web access, and model-asset downloads can also use the network.


## Keyboard navigation

- `Ctrl+[` / `Ctrl+]`: toggle the left / right sidebar.
- `Ctrl+.`: open settings.
- `Ctrl+M`: open the model picker.
- `Ctrl+Shift+P`: open the command spotlight.
- Existing tab navigation and in-chat find shortcuts remain available.

The spotlight searches commands and opens searchable submenus for conversations, saved messages, workspaces, themes, UI styles, local models, and MCP servers. Use arrow keys and Enter to select; Escape goes back one level or closes the spotlight. Backspace on an empty submenu search also goes back. Model loading opens the existing settings/validation dialog. MCP menus stay open for multiple changes and display failures without changing the displayed server state. Global message searches run in bounded pages; use **Search more messages** to continue. Results from another conversation branch require opening that chat and selecting its branch.

## 🖼️ A Desktop Experience, Your Way

Continuum brings personality back to desktop AI with an expressive, customizable interface with softly sculpted, theme-aware surfaces.

### ✨ Neumorphism, Flat, and Skeu

Choose soft raised and recessed Neumorphism, lightweight Flat surfaces, or textured Skeu controls. Saved Material preferences automatically migrate to Neumorphism.

![Continuum — Neumorphic Settings](docs/images/neumorphism.png)

### 🎨 Make It Yours

Explore **28 themes across 14 light/dark families**, including Ayu, Nord, and Catppuccin. Pair your palette with Neumorphism, Flat, or Skeu surfaces and a custom background image.

![Continuum — Six Theme Showcase](docs/images/theme-showcase-update.png)

Customize your experience with theme palettes, background images, and Neumorphism, Flat, or Skeu materials.

---


## Features

### Local & Cloud Models

- Discover GGUF files from configured model directories, select a model, and load it through an external `llama-server` (llama.cpp), with `hyllama` providing GGUF support.
- Configure OpenAI-compatible and Anthropic-compatible chat endpoints, including OpenRouter and custom endpoints. Provider settings expose key-presence status to the UI rather than saved raw keys.
- Set model profiles and per-chat sampling, generation limits, and supported reasoning/thinking controls. Local load settings include context size; runtime-aware context reporting helps distinguish configured capacity from the active engine's capacity.
- Select cloud models independently of the loaded local engine. Returning to a still-running local model can reuse it, but idle unloading, explicit unloads, model changes, or engine failures can require a reload. Engine load/unload controls and lifecycle diagnostics expose these transitions.

Provider compatibility, token reporting, and reasoning controls vary by endpoint and model. See [reasoning compatibility](docs/reasoning-controls-compatibility-report.md) and [engine lifecycle validation](docs/s1-engine-startup-lifecycle-report.md).

### Casual Chat & Agentic Workspace

Chat supports branches, saved response variants, regeneration, history search, in-chat find, and JSON/Markdown/text export. Project attachments provide shared context; [offline document chat](docs/offline-document-chat.md) adds local embedding-based retrieval after its model assets are available.

In a Workspace, agents can inspect directories, read and create files, edit source, run commands and tests, and review Git changes. Multi-step tool execution, task plans, activity tracking, tool-status cards, and failure diagnostics make progress visible. Agents can request input or approval and continue across successful context compactions; completion without intervention is not guaranteed.

Attachments include images, audio, video, PDFs, and documents, subject to format and model support. Responses render Markdown tables, highlighted code, cards, progress flows, interactive charts, color swatches, and inline media. Attaching a format does not imply every model can interpret it. See [attachment handling](docs/file-attachments.md) and [chat history](docs/chat-history.md).

### Workspace File Explorer, Editor & Inline Git Diffs

Inspect files and review changes alongside the conversation without opening a separate editor. Switch between **Chats** and **Files** in the left sidebar, expand project folders, and select a file to preview or edit beside chat. Both the sidebar and preview have draggable resize handles.

- **HTML and localhost viewer:** HTML code blocks have an icon-only **Run** action beside Copy. Localhost links offer **Open Preview**, and running commands in the right sidebar's **Background commands** section offer **Open localhost view** and **Open in Browser**. The agent starts the server through existing command tools; the viewer does not start or stop servers. The sidebar suggests a URL/port from command output; adjust it when needed. For supported sandboxed servers, the existing authenticated preview gateway is used. Direct localhost URLs must already be reachable from the desktop app. Chat localhost links resolve matching running sandbox commands through the same gateway, including **Open in browser**. A sandbox can use the same port as a host app: its printed localhost URL belongs to the isolated network, so typing that URL directly in a desktop browser may open a different host service. Use the link actions or the command’s **Open in Browser** button. If several workspace servers match, use the specific command entry.
- **Preview tabs:** HTML and local projects share one resizable, appearance-aware viewer. Duplicate a tab or open another localhost URL with **+**; the tab strip appears when multiple previews are open (up to 12). Switching tabs preserves the page, form input, scroll position, and per-tab sessionStorage. Localhost previews allow browser background throttling to reduce inactive-page work. Reload affects only the selected tab. Closing a tab destroys that page; closing the viewer closes all its tabs, without stopping servers. **Fill app viewport** hides the toolbar and tabs without changing the desktop window; press **Escape** to return, then Escape again to close.
- **Project browser data:** localhost tabs use a persistent browser profile per workspace, separate from Continuum's own renderer and from your desktop browser. Cookies, localStorage, and IndexedDB follow normal browser origin/lifetime rules; sessionStorage belongs to each live tab. Changing the origin (including port for localStorage) changes the available data. Sandboxed gateway URLs can change when a preview is recreated, so persistence is tied to that gateway origin. Project pages cannot access Continuum's app bridge. Navigation stays on localhost; external login redirects, popups, downloads, and device permissions are not supported—use **Open in Browser** for those workflows. HTML snippets stay in a separate restricted sandbox and support standalone HTML, inline CSS and JavaScript, rather than workspace assets or package imports.
- **File preview and editing:** syntax highlighting, line numbers, line wrapping, and selectable text in both Preview and Edit modes. Edit complete UTF-8 text files up to 512 KB, use the Undo/Redo buttons, and save with **Ctrl+S** (**Cmd+S** on macOS). Switching modes preserves your scroll position. Unsaved drafts survive file switches while the viewer stays open; saving rejects files that changed on disk since they were loaded. Partial previews and binary/media files cannot be edited.
- **Find in file:** open the find popover with the search button or **Ctrl+F / Cmd+F** inside the file view. It works in both modes, highlights up to 500 matches, and supports next/previous navigation.
- **Add to chat:** select file text and release the mouse to reveal **Add to chat**. The excerpt appears as quoted context in the chat draft with its file path and line range; unsaved edits are labeled. Review it and send when ready.
- **Subagent summaries:** the main agent receives the full returned summary. Long summaries are shortened only in the chat preview, with `[Summary truncated in chat]` after the first 6,000 characters.
- **Search workspace files:** click the search icon beside Refresh in the sidebar to reveal the normally hidden search field. Search filenames or paths across closed folders, then click a result to open it. Matches appear as the scan runs. Searches wait 500 ms after typing stops, exclude dependency/build folders and directory symlinks, and return bounded results.
- **Search workspace text:** open sidebar search and choose **Text**. Search literal text across the workspace; toggle **Aa** for case-sensitive matching. Matches appear as the scan runs, grouped by file with highlighted snippets and line numbers; click a match to open that line. Dependencies, generated folders, symlinks, binary files and files larger than 8 MB are skipped. Searches traverse the full eligible tree without a project-wide time, byte, or entry cutoff; results are capped at 500 matches and marked partial when more exist; refresh to search disk changes again.

- **Inline Git review:** use the Git branch icon in the sidebar to review all uncommitted changes, or switch between **File** and **Git diff** in the preview toolbar. Review unified or side-by-side diffs, browse changed files, and see addition/deletion counts. The combined changes view loads diffs near the viewport with bounded concurrency. Side-by-side panes synchronize horizontal and vertical scrolling. Git controls appear only for supported Git repositories; modified filenames also receive a colored **M** badge when the workspace has a GitHub remote configured.
- **File recovery:** expand **Recovery** in the diff view to inspect checkpoint coverage, preview a revert, and confirm restoration of a covered file. Availability depends on a covering recovery checkpoint; a Git diff alone does not provide recovery coverage.

![Workspace file explorer with a syntax-highlighted preview beside chat](docs/images/workspace-explorer.png)

### Coding Tools & File Operations

**Reliable File Editing and Recovery.** Native tools provide unique string replacement, guarded file writes, unified patches, and batches of up to 20 replacements. Exact matching comes first, with conservative formatting-tolerant matching for supported source, including CSS and candidate-local JSX/TSX checks. Ambiguous or unsafe matches reject rather than guessing.

Argument validation identifies the failing edit; diagnostics include bounded source excerpts, candidate locations, patch-context errors, revision conflicts where available, and guidance for a narrow reread and retry. Recovery capture accompanies eligible writes. Batches validate before writing, with guarded per-file writes and best-effort rollback on write failure—not a filesystem-wide transaction. These safeguards cannot establish that generated code is correct. See [editing reliability](docs/e2-editing-reliability-report.md).

**Large-File Navigation.** Text reads return bounded pages by default, with explicit line ranges, total line counts, continuation positions, and source revision hashes. Optional revision checks detect stale pages; Unicode-safe character windows make unusually long lines inspectable. Source reads stay inside the workspace, including resolved symlinks. Agents can use edit diagnostics to read just the relevant range before retrying.

Returned content is bounded, but each text page can scan the whole file internally for hashing, line counting, and binary detection. This is not constant-time random access. See [large-file reading](docs/r2-large-file-pagination-report.md).

### Local Task Scheduling

Use **Tasks → Create task** to schedule assistant instructions for a specific time, every day, every N days, or selected weekdays, with an explicit timezone. Tasks can use a project workspace or casual context, a selected local or cloud model, an optional fallback model, a permission mode, and a maximum run time.

**Scheduling runs locally inside Continuum.** Task definitions and execution history persist in local SQLite storage; there is no hosted scheduler or independent background service. The app process must be running and the computer awake to execute a task. Tasks do not run after quitting the app or while the computer is asleep. When Continuum starts again or the computer wakes, missed occurrences are evaluated using the task's configured grace-period, skip, or catch-up policy, subject to overdue limits. Local scheduling does not make a cloud model or network tool offline: those still require their configured services.

- **Manage schedules:** create, edit, pause/resume, delete, or run a task manually. The Tasks page shows upcoming tasks, active runs, paused tasks, recent results, and execution history.
- **Review results:** each execution creates a conversation that can be opened from its run details. Runs execute through a serial queue and prepare the selected model; an alternative model is used only through configured fallback choices.
- **Unattended execution:** scheduled runs use the agent pipeline with the task's permissions and run-time budget. A request for approval or user input blocks the run for review rather than waiting indefinitely for an unattended answer. Interrupted runs are recorded; scheduling does not guarantee automatic continuation after a crash or shutdown.

### Memory & Automatic Compaction

Persistent memories store facts, preferences, and rules, with global or model/agent scope and optional always-injected entries.

Continuum monitors context pressure and budgets requests against available runtime capacity. Workspace compaction runs at safe boundaries and compresses older state into lightweight working checkpoints: current objectives, active constraints, unresolved work, decisions, and essential evidence references. Later cycles incrementally incorporate newly eligible evidence instead of repeatedly summarizing every old tool result.

Original messages and tool evidence remain in local SQLite storage until separately deleted. Source-specific historical retrieval lets agents recover older details when needed instead of carrying the entire history in every request. Successful compaction can continue the same run through multiple cycles. Checkpoints are not perfect semantic memory, have no guaranteed token size, and compaction can fail or require intervention. Casual Chat has a separate summary/recovery path with its own support limits.

See [lightweight Workspace context](docs/c6e-lightweight-workspace-context-report.md) and [Casual Chat recovery](docs/c5-casual-context-recovery-report.md).

### Workspace Recovery

Workspace recovery checkpoints preserve **file state**; context checkpoints preserve **agent working state**. They serve different purposes.

A content-addressed blob store, manifests, and recovery journal capture eligible workspace changes. Native edits use targeted capture; shell and MCP operations use boundary scans. Review recovery history, inspect file diffs, pin checkpoints, preview restores, and configure retention/storage limits.

Coverage can be partial: exclusions, file-size limits, unsupported paths, scan caps, or intervening changes can leave files uncaptured or prevent a safe restore. Review coverage warnings and restore previews. Recovery cannot undo external actions or guarantee recovery of arbitrary commands or an interrupted agent run. See [recovery architecture](docs/workspace-recovery-architecture.md).

### Subagents & MCP

Delegate scoped investigations, file analysis, or web extraction to child agents, with model selection, execution/token budgets, parent/child coordination, and result collection. Child transcripts and completed-run metadata persist in SQLite; completed in-memory contexts can be pruned under retention settings. Investigation tools are restricted, and specialized file/web tasks have narrower execution paths.

Children have context-management support, but parent-level self-compaction parity and real-model reliability are not established universally. Active jobs and budget ledgers are not restored after application restart. See [subagent execution and limits](docs/subagents.md).

Connect MCP servers over **stdio, SSE, or Streamable HTTP**. Configuration watching supports hot reload and tool registration/discovery. Agents can create and register server code, subject to permissions, available dependencies, and successful server startup; setup is not guaranteed to be automatic. Native Playwright browser tools are also available and require a compatible browser installation. See [MCP configuration](MCP.md).

Web search uses native DuckDuckGo by default. To use an external provider, enable its MCP server, then choose it under **Settings → MCP Integrations → Default web search**. Select the server rather than an individual tool: the assistant chooses among its enabled tools for search, summaries, and page reading. The choice persists and applies to workspace and casual chats starting with the next message; existing tool permissions and approval rules still apply. In Manual mode, keep the server and desired tools enabled. If the selected provider is unavailable, the assistant is instructed to report the problem instead of silently switching to DuckDuckGo. Select **Native DuckDuckGo (default)** to switch back.

### Usage & Cost Analytics

- **Per response:** prompt/completion tokens, reasoning and cache categories when reported, processed-token and generation metrics where available, and recorded charges. Accounting can aggregate multiple model requests in a tool-using response.
- **Per conversation:** latest-response cost, recorded chat spending, usage history, and partial-coverage indicators.
- **Usage & Logs:** token histories/charts with model, project, and time filters, alongside diagnostic engine logs.
- **Usage & Costs:** recorded spending, provider/model/workspace filters, spending over time, conversation and subagent attribution, cloud token usage, cache savings when calculable, and historical pricing evidence. Dashboard time buckets are labelled UTC.

Provider-reported charges take precedence over rate-based estimates. Estimates use available pricing evidence; unknown charges remain unknown. A `≥` subtotal indicates incomplete cost coverage, not exact lifetime spending. Local inference has no cloud-provider charge; that is distinct from a measured zero-priced cloud request. Token categories and statistics depend on provider telemetry, and recorded history is not a substitute for a provider invoice.

See [cost accounting](docs/cloud-cost-estimation-report.md) and [spending dashboard](docs/cloud-spending-dashboard-report.md).

### Customization & Notifications

Choose from **28 themes across 14 light/dark families**, three independent UI styles—Neumorphism, Flat, and Skeu—and custom background images with surface translucency. Customize agent avatars/personas with their own prompts and model settings. Per-chat controls override model defaults for sampling, supported thinking settings, and memory/context behavior.

Configure desktop notifications for completion, errors, context overflow, and requests for input. Notification sounds have completion, interruption, and attention cues, volume controls, event toggles, and previews.

Image generation tools support configured OpenRouter or OpenAI-compatible image endpoints and a separately running Stable Diffusion API. Results are saved locally and displayed inline. Backend availability and permissions still apply. Video-provider defaults exist in settings; a released native video-generation backend is not established by the current implementation.

## Safety & Permissions

Permissions are enforced per tool and session; these descriptions are not a universal operating-system security guarantee.

| Mode | Behavior |
| --- | --- |
| **Read Only** | Allows classified reads, read-only child delegation, and existing plan inspection; blocks edits and arbitrary shell commands. |
| **Ask for Approval** | Allows reads and ordinary contained workspace edits; asks for opaque commands, external mutations, and actions requiring additional review. It does not prompt for every tool call. |
| **Workspace Write** | Allows contained edits, task-plan updates, and commands with an available workspace sandbox. Package installation/publication, uncontained execution, and consequential actions have additional review gates. Connected MCP actions may run without individual prompts under this mode's policy. |
| **Full Access** | Authorizes ordinary tools and host command execution without the usual approval gates. Tool-specific workspace requirements, path restrictions, and Git inspection containment still apply. |

Contained shell and Git profiles use **Linux bubblewrap** with explicit filesystem mounts. Offline shell execution and Git inspection isolate networking; authorized Git remote operations use a different network profile. Missing sandbox support fails closed for contained operations or requires review where policy permits; there is no silent host fallback. Extra SDK/runtime paths may need configuration.

Git inspection remains read-only and sandboxed in every mode. Workspace staging uses explicit files and confines filters; outside Full Access, commit review includes the staged diff and invalidates approval if staged content or branch state changes. Publication has additional review. Full Access permits unrestricted staging. See [permission and containment details](docs/permissions.md).

Database safeguards detect recognized dangerous mutations and broad-scope filters, with preview/scoped-approval paths where policy requires them. Detection is heuristic; Workspace Write MCP policy and Full Access change approval behavior. Do not assume every destructive query always prompts. Tool-output secret redaction is also heuristic and does not cover all content paths or prevent all disclosure.

## Architecture / Tech Stack

| Layer | Implementation |
| --- | --- |
| Desktop | Electron 44.7.0; preload/IPC boundary between renderer and main-process services |
| Interface | React 18, Vite 6, Tailwind CSS 4, Recharts, Markdown/code rendering |
| Inference | External llama.cpp `llama-server`, `hyllama` GGUF support, OpenAI/Anthropic-compatible APIs |
| Persistence | SQLite through `better-sqlite3`; local history, memory, execution and usage records |
| Agent services | Native tools, context budgeting/compaction, task plans, recovery, subagents |
| Integrations | MCP SDK, native Playwright browser automation, TypeScript language-server tools |

## Getting Started

### Prerequisites

- **Node.js ≥ 22.12** for the documented development/release workflow. The package's `engines` field still says ≥20; Electron 44 build tooling requires the higher development baseline.
- **Linux x86_64:** approved baseline Ubuntu 22.04 LTS / Debian 12 or newer. Packaging was validated on the development host; execution on those minimum distributions remains unverified. See [Linux release validation](docs/migration-electron44-release-build.md).
- Desktop runtime libraries are required. Native builds may need Python, make, and a C/C++ toolchain when compatible prebuilds are unavailable. Linux contained execution needs bubblewrap and working namespaces.
- For local inference, separately install a compatible `llama-server` on the inherited `PATH` or configure the engine launch command, and supply GGUF weights (plus vision projector weights when needed). Hardware/RAM/VRAM requirements depend on the model and load settings.
- Cloud inference needs a configured provider endpoint and usually an API key. MCP servers need their own runtimes/dependencies; Playwright needs matching browser assets and OS libraries. Offline document embeddings download assets on first use.

Model weights and the local inference executable are not bundled. No provider environment variable is required for basic startup; configure directories, engine settings, and providers in the application. Cross-platform source availability does not establish validated Windows/macOS packaging support.

### Installation

```bash
git clone https://github.com/mk-saadi/continuum.git
cd continuum
npm ci --ignore-scripts
npm exec --no -- install-electron
npm rebuild --foreground-scripts
```

Keep this order: install locked dependencies, explicitly install Electron, then run native dependency lifecycle/rebuild scripts.

### Development

```bash
npm run dev
```

This starts Vite and launches Electron after port 5173 is available. It uses your existing primary application profile (the `Continuum` userData directory); no separate development profile is created. Configure model directories and load a local model, or add a cloud provider, before starting inference.

Native-tool advertisement uses the same selector in development and packaged builds. The default remains `full` pending real-model compact acceptance. Use `npm run dev:compact` or `npm run start:compact` to opt into discovery-based advertisement; `npm run dev:full` and `npm run start:full` explicitly select full. For a packaged Linux app, launch with `CONTINUUM_NATIVE_TOOL_PROFILE=compact ./Continuum-1.0.0.AppImage`; replace `compact` with `full` for the fallback. Fully quit the running app first so the new process receives the environment. The profile changes advertisement only; permissions and approvals still apply.

Run `npm run bench:compact` for the fixed-fixture prompt-size budget (serialized bytes and labeled estimates). See [compact validation and remaining acceptance gates](docs/compact-native-validation.md) for model-tokenizer measurements and ASAR smoke instructions. This benchmark does not measure arbitrary user conversations or prove real-model tool discovery.

Workspace Write's **Trusted Development** networking is available in a source development launch. It starts **Isolated**; to enable real package downloads, authenticated previews, and internet-enabled sandboxed commands, open Settings → Engine & API, select Trusted Development, and accept the native warning. The source-local build does not enable it automatically.

### Building & Packaging

```bash
# Build the renderer
npm run build

# Production package (the networking release gate remains closed)
npm run dist

# LOCAL, NON-DISTRIBUTABLE developer AppImage with verified local networking
npm run local:network:prepare -- /absolute/pinned/slirp4netns /absolute/helper-review.tar.gz
npm run dist:local
```

For an already prepared source checkout, `npm run local:network:prepare` refreshes stale source payloads using the existing independently pinned helper and review archive. It validates a complete replacement before activation and retains the previous set. Corrupt resources or invalid pinned artifacts are rejected. Preparation runs before `npm run dev` and `npm run dev:electron`; live execution owners prevent replacement. After main-process changes, restart only when active work has finished.

`npm run dist` writes production artifacts under `release/` and does not include local networking resources. `npm run dist:local` writes a developer AppImage under `release-local/` that stages the independently verified local resources, keeps the same `Continuum` product name (so it reuses the primary profile), is identified in the application as LOCAL DEVELOPMENT / NON-DISTRIBUTABLE, and still requires explicit native networking consent. The normal production target must not be made locally eligible. Linux targets are AppImage and Debian packages under `release/`; these commands do not establish validation on every OS or distribution.

## Development Status

Continuum is actively developed. Editing, pagination, compaction, permissions, recovery, and accounting have deterministic regression coverage, but that does not establish universal real-model or platform reliability. Recent context and edit-recovery reports explicitly retain real-model acceptance gaps and known baseline/environment test failures.

Local performance depends on hardware and model; cloud features require provider access. Compaction and corrective tool use depend partly on model behavior, recovery coverage can be incomplete, and native sandboxing is platform-dependent. Task scheduling is local to the running app, with missed-run handling on startup or wake. It does not provide execution after application shutdown or guarantee automatic continuation of interrupted runs.

See the [README accuracy audit](docs/readme-v2-audit.md) for source evidence and documentation gaps, and [release readiness](docs/migration-electron44-release-readiness.md) for packaging limits.

## Testing

Tests use Node's built-in runner, with unit, integration, and Electron/UI suites:

```bash
npm test

# A focused suite using Electron's Node runtime for Electron/native-module compatibility
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron --test tests/recoveryStore.test.cjs

# Example Linux UI suite; requires Xvfb and compatible browser/runtime dependencies
env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/recoveryCard.ui.cjs
```

Some suites require Electron's native-module runtime, sandbox/network support, or browser assets. `--no-sandbox` above belongs to the isolated UI test harness. The full suite is not claimed to pass in every environment; consult the linked feature reports for tested scope and known failures.

## Project Structure

- `main.js`, `preload.js`: desktop lifecycle, local engine process, and renderer IPC bridge.
- `src/main/`: agent orchestration, local/cloud inference, context budgeting/compaction, memory, task checkpoints, workspace recovery, and usage accounting.
- `src/main/tools/`: native file/edit, history/memory, image, web, and language-server tools.
- `src/main/subagents/`: child execution, models, budgets, and context management.
- `src/components/`: chat, Workspace, recovery, rich responses, and settings/usage interfaces.
- `src/hooks/`, `src/lib/`: renderer state hooks and shared policies/formatters.
- `tests/`: unit, integration, UI suites, and fixtures.
- `docs/`: architecture, feature verification, performance, and release reports.

## Contributing

Contributions are welcome. Fork the repository, create a focused branch, and open a pull request with a clear description and relevant validation. Use conventional-commit style messages and identify platform or model requirements when reporting issues.

## License

Distributed under the MIT License. See [LICENSE](LICENSE).

Automatic compaction retries an output-truncated summary once with a larger output allowance when the complete request still fits. Unsuccessful attempts preserve original history, show a diagnostic code in Compaction details, and log a compaction status in the terminal.

Compaction activity appears during an active run in both chat modes. Workspace shows the streaming summary and completion details inline. Casual Chat shows a compact status with the live summary and technical details collapsed until expanded. Completion appears as soon as the replacement is validated and saved, before the agent finishes its continued work. Providers returning a single response show a progress indicator until it arrives.

Casual Chat streams the current response below its compact activity disclosure. Earlier text associated with tool rounds stays inside activity details; the completed answer remains in the response area.
