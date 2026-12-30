# Continuum

Continuum is a local-first desktop AI assistant for chat, coding, and scheduled tasks. Run a model on your machine or connect a cloud provider. In a project workspace, you can follow the assistant’s work in the editor, terminal, browser, and Git diff.

[App guide](APP_GUIDE.md) · [Run from source](#run-from-source) · [Choose a model](#choose-a-model) · [Development](#development) · [License](LICENSE)

![Continuum shown in six light and dark themes](docs/images/theme-showcase-update.png)

## What you can do

- **Chat with your files.** Attach a document in Casual Chat, ask questions, and save preferences across conversations. [Chat and context](app-guide/chat-and-context.md) · [Memory](app-guide/memory.md)
- **Work on a project.** Open a folder in Workspace, ask for a change, inspect the diff, and try the result in the built-in browser. File checkpoints let you inspect or restore earlier content even outside Git. Recovery checks for conflicting writes and can reverse an unchanged move. [Generated folders](app-guide/workspaces-and-files.md#which-files-does-recovery-skip) such as `node_modules` are excluded. [Workspaces and files](app-guide/workspaces-and-files.md)
- **Block ads and trackers.** The browser shield uses Ghostery with bundled EasyList and EasyPrivacy rules to block ad requests and popunders and hide ad containers. Local previews and agent browsing are exempt by default.
- **Browse with or without vision.** The built-in browser lets models read text and tables, find controls and interact with pages. Vision models can also inspect screenshots. [How the agent reads a page](app-guide/workspaces-and-files.md#how-the-agent-reads-a-page)
- **Coordinate longer tasks.** Keep a [task plan](app-guide/workspaces-and-files.md#task-plans) in the conversation, delegate independent checks to [subagents](app-guide/agents-and-skills.md), or start a request with `@crew` for [shared assignments](app-guide/agents-and-skills.md#crew). In `@crew` runs, the lead can wait automatically while members work and resume for decisions or new user instructions.
- **Schedule recurring work.** For example, ask for a weekly summary of changes in a project. The scheduler runs locally, so Continuum needs to be running when the task is due. [Scheduling and missed runs](app-guide/scheduled-tasks.md)

## Run from source

The current development target is **Linux x86-64**. Use Node.js **22.12 or newer**, npm, Git, and the desktop libraries required by Electron. Native builds may also need Python 3, Make, and a C++ compiler. Contained commands require bubblewrap and working Linux namespaces. Windows and macOS packaging remain unverified.

```bash
git clone https://github.com/mk-saadi/continuum.git
cd continuum
npm ci --ignore-scripts
npm exec --no -- install-electron
npm rebuild --foreground-scripts
npm run build
npm start
```

The install sequence downloads Electron before rebuilding native dependencies. This launches the built app using your existing Continuum profile. For live renderer updates, see [Development](#development).

## Choose a model

| Route | Setup |
| --- | --- |
| [Local inference](app-guide/local-models.md) | Install a compatible llama.cpp `llama-server` for GGUF files or Basalt for version 2 `.basalt` packs. Set **Settings → Storage & Data → Model Directory**, then download weights from **Models** or use files you already have. |
| [Cloud inference](app-guide/cloud-providers.md) | Open **Settings → Cloud Providers → Text Models (LLMs) → + Add Text Provider**. Choose OpenAI-compatible Chat or Anthropic Messages, enter the endpoint and key, test the connection, and save. |

Select a model in the chat picker. For local models, wait for loading to finish. Try a first conversation in **Casual Chat**, or open a project folder in **Workspace**. See [Getting started](app-guide/getting-started.md) for navigation and shortcuts.

## Control tools and data

Use the composer’s **Run Settings → Tool profile** selector to choose which tools the model sees. Smaller tool lists reduce the initial prompt size.

| Chat | Minimal or fixed | Dynamic | Full |
| --- | --- | --- | --- |
| Casual | **None** keeps the app name and time with no tool schemas | **Default** · Discover and activate Casual tools as needed | All available Casual tools |
| Workspace | **Compact** (default) includes file editing, shell, Git, browser, recovery, and other essentials | Compact plus optional tool discovery | All available Workspace tools |

Create custom groups of tools and compare estimated schema costs in **Settings → Tool Profiles**. Agent-suggested switches require your approval. A switch takes effect at the next model request and stays selected. Changing the tool list can reduce prompt cache reuse. [Tool profiles](app-guide/tools-and-permissions.md#tool-profiles) · [Usage and costs](app-guide/usage-and-costs.md)

Under **Settings → Permission Modes**, create [custom execution rules](app-guide/tools-and-permissions.md#custom-permission-modes) for chats and scheduled tasks. For example, start with Read Only and allow Git staging, or require confirmation for file deletion in Workspace Write.

**Permissions** control what tools may do. Review [execution modes and approvals](app-guide/tools-and-permissions.md) before allowing file changes or commands. Full respects disabled MCP integrations. Auto prepares eligible connections, while Manual uses connections you enabled. [MCP and web search](app-guide/mcp-and-web-search.md) · [MCP configuration](MCP.md)

**Privacy** depends on the features you use. Continuum stores conversations, memories, settings, and usage records locally in SQLite. Local inference runs on your machine. Cloud inference sends conversation context to the selected provider. Web searches, browser visits, downloads, and remote integrations can also send data off your machine.

For themes, personas, keyboard shortcuts, tab hibernation, and storage settings, see [Personalization and settings](app-guide/appearance-and-settings.md). The [full app guide](APP_GUIDE.md) indexes help by task.

## Development

Electron runs the [main process](main.js) and exposes desktop operations through the [preload bridge](src/preload.js). The [React interface](src/components/) uses Vite and Tailwind CSS. [Main-process services](src/main/) handle models, tools, scheduling, and storage. The [conversation loop](src/lib/memoryChat.mjs) coordinates model requests and tool results.

### Live development

`npm run dev` starts Vite and Electron. Its preparation step requires a pinned Linux networking helper and matching review archive on first use. If you have those artifacts, replace both paths below with their absolute locations. For a checkout without them, use [Run from source](#run-from-source).

```bash
npm run local:network:prepare -- /absolute/pinned/slirp4netns /absolute/helper-review.tar.gz
npm run dev
```

Development starts with isolated networking. See [Trusted Development networking](docs/b2-g2-trusted-development-networking-report.md) for how to enable supported network commands and previews. Restart Electron after main-process changes once active work finishes.

### Tests and packaging

| Command | Purpose |
| --- | --- |
| `node tests/toolProfiles.test.cjs` | Run the focused tool-profile checks |
| `npm test` | Run the Node test suite. Some tests require native modules, browser assets, or Linux sandbox support. |
| `npm run build` | Build the renderer into `dist/` |
| `npm run dist` | Build production artifacts in `release/` without local networking resources |
| `npm run dist:local` | Build a developer-only AppImage in `release-local/` using prepared local resources |

Review [Linux build validation](docs/migration-electron44-release-build.md) and [release readiness](docs/migration-electron44-release-readiness.md) before distributing a build. Production networking remains gated.

### Engineering references

[Permission rules](docs/permissions.md) · [Workspace recovery](docs/workspace-recovery-architecture.md) · [Prompt caching](docs/p0-prompt-caching-report.md) · [Tool profiles and cache behavior](docs/p1-tool-profiles-report.md) · [Tool responsiveness](docs/p4-tool-responsiveness-report.md)

## Contributing

Open a focused pull request with the behavior you changed and how you tested it. Use conventional commit messages. For bug reports, include your platform, model or provider, steps to reproduce, and any relevant errors with secrets removed.

## License

[MIT](LICENSE)
