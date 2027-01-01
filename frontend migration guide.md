# Frontend migration guide

Continuum · React 18 to SolidJS · Planning snapshot, 1 January 2027

**Goal** — Have AI agents port the full renderer to idiomatic SolidJS while preserving Continuum’s appearance, behavior, Electron integration and user data. Keep the React app runnable until the Solid build passes acceptance checks.

**Status** — Source review and package research only. No migration checkout, installs, component conversions, runtime comparisons or visual acceptance tests have been completed. The recommendations below are a plan. Performance gains and completion time remain unknown.

## 1. Why consider SolidJS?

Both frameworks use JSX, components, props, context, events and Vite. React reruns component functions during rendering and reconciles changes before updating the DOM. Solid normally runs component setup once per mount. Reactive bindings subscribe to the values they read, so a changing counter can update its text independently of surrounding components.

| React pattern | Solid starting point | Porting concern |
|---|---|---|
| useState | createSignal | Read with count() inside a reactive scope |
| Nested shared state | createStore from solid-js/store | Update specific paths and preserve item identity |
| useMemo | Derived function or createMemo | Reserve memoization for shared or expensive calculations |
| useEffect | createEffect, onMount, onCleanup | Separate subscriptions, one-time setup and derived values |
| useLayoutEffect | Ref and explicit DOM timing | Verify measurements, focus, scroll anchoring and paint timing |
| useCallback, React.memo | Usually ordinary functions and reactive bindings | Keep stable identities where external APIs depend on them |
| useRef | Local variable or element ref | Use a signal when the UI must react to changes |
| Context | createContext and useContext | Pass reactive values through providers |
| Array.map and conditional JSX | For, Index and Show | Choose item or index identity deliberately |
| ReactDOM portals | Portal from solid-js/web | Check layering, focus and event behavior |

For example, the React expression `const [count, setCount] = useState(0)` becomes `const [count, setCount] = createSignal(0)`. The button becomes `<button onClick={() => setCount(n => n + 1)}>{count()}</button>`. Reading props into ordinary variables during setup can freeze their initial values. Review destructuring, asynchronous reads, effect dependencies and cleanup individually.

See [React rendering](https://react.dev/learn/render-and-commit), [Solid’s migration guide](https://docs.solidjs.com/migration/from-react/) and [Portal](https://docs.solidjs.com/reference/solid-web/components/portal/). Use examples matching the pinned Solid major version.

### Where performance might improve

- **Most promising** — Streaming text, tool cards, concurrent agent progress, token counters and frequent status changes. Measure renderer CPU, frame times and input latency.
- **Possible** — Large histories, tabs, sidebars, renderer memory and startup. [ChatInterface](src/components/main-app/ChatInterface.jsx) already virtualizes transcript rows and [ChatMessage](src/components/ChatMessage.jsx) already memoizes content. These optimizations reduce the potential upside.
- **Separate costs** — Markdown parsing, highlighting, layout, paint and IPC can still dominate. A renderer port leaves inference speed, SQLite, Chromium’s baseline memory, browser processes and backend filesystem work largely unchanged. [Workspace recovery scans](src/main/recoveryBoundary.js) are one separate investigation path if stalls persist. Their contribution to lag is unconfirmed.

There is no measured speedup percentage. If the pilot shows little benefit, compare the cost of finishing the port with isolating high-frequency updates and introducing granular subscriptions in React. A standalone pilot avoids permanently maintaining two UI runtimes in one window.

## 2. Baseline inventory

The session counted 178 JSX files and 34,342 JSX lines under src, plus 192 source files importing React directly across file types. These counts overlap. They exclude tests and will drift.

| Hook | Calls | Hook | Calls |
|---|---:|---|---:|
| useState | 757 | useEffect | 294 |
| useRef | 272 | useCallback | 121 |
| useMemo | 83 | useLayoutEffect | 42 |
| useContext | 31 | **Total** | **1,600** |

The counts are text matches. Inventory custom hooks, plain JS modules, test fixtures and any React-specific build scripts separately.

| Large component | JSX lines |
|---|---:|
| ChatInterface | 3,258 |
| ModelSelectorModal | 1,253 |
| ChatMessage | 1,191 |
| RightSidebar | 1,087 |
| FormControls | 1,066 |
| DiffReviewModal | 981 |
| WorkspaceFiles | 904 |

## 3. Isolate the migration

1. Record the baseline commit, current diff, staged changes and relevant untracked files. Git showed 25 status entries during review. A checkout of HEAD alone will omit local work. Preserve the original working tree and verify the migration baseline matches it before porting.
2. Create a separate checkout on a dedicated branch such as `codex/solid-frontend`. Keep the original React checkout runnable. A second full clone inside the new checkout is unnecessary.
3. If an in-tree reference helps agents, copy only the React renderer sources to a read-only `src-react/` in the migration checkout. Exclude that reference from builds, packaging, watchers, tests and dependency scans. Keep shared code and the Electron backend in their original locations. The original checkout can also serve as the sole reference.
4. Use separate dependencies, build outputs and an isolated Electron profile. Set userData before initializing storage. Verify actual database, session, cache and workspace paths. Use disposable fixtures, disable background jobs and avoid running duplicate live tool actions.
5. Keep React on port 5173 and use 5174 for Solid. Update [Vite](vite.config.mjs), the wait-on command in [package.json](package.json), and the development origin, navigation checks and load URLs in [main.js](main.js) together. Preserve exact origin validation. Check [index.html](index.html), src/main.jsx, packaged loading, relative asset paths and the companion build.

Suggested layout inside the migration checkout:

```text
src-react/                 optional renderer reference only
src/
  main/                    existing Electron backend
  components/shared/       icons, Markdown, highlighter and toasts
  hooks/                   equivalent Solid helpers
  lib/                     reusable parsers and renderers
  context/                 providers and stores
  styles/                  existing themes
  main.jsx                 Solid entry
  App.jsx                  Solid application shell
MIGRATION.md               live tracker, separate from this guide
AGENTS.md                  migration instructions for future sessions
```

## 4. Dependency decisions

Start with stable Solid 1.x and Vite 6. Pin compatible releases and commit the lockfile after verifying a clean install. Recheck peer ranges before installing. Package availability alone does not establish behavioral parity.

| Current | Proposed | Decision |
|---|---|---|
| react | solid-js | Signals, stores and lifecycle primitives |
| react-dom | solid-js/web | Bundled render and Portal exports |
| @vitejs/plugin-react | [vite-plugin-solid](https://github.com/solidjs/solid-vite-plugin) 2.11.8 | npm metadata verified Vite 6 and Solid ^1.7.2 support |
| react-icons | [lucide-solid](https://lucide.dev/guide/solid), [solid-icons](https://github.com/x64Bits/solid-icons), licensed SVGs | Centralize aliases and verify each glyph |
| react-markdown | unified, remark-rehype and a Solid renderer | Preserve the existing plugin and URL pipeline |
| react-syntax-highlighter | [refractor](https://github.com/wooorm/refractor) 5 and a Solid renderer | Keep Prism tokenization and existing themes |
| react-toast-master | Internal Solid notification component | Preserve custom UI and independent approvals |

Keep Vite, Tailwind and its Vite plugin, existing CSS, fonts, assets, animations, xterm and its fit addon, unified, remark-parse, remark-gfm, rehype-raw and rehype-sanitize. Preserve Electron, preload and IPC contracts, model engines, agent runtime, memory, SQLite, browser backend, Workspace tools and framework-independent utilities. Review their renderer lifecycle bindings.

### Icons

99 files import react-icons. The 13 pack suffixes and occurrence counts were lu 60, fi 47, fa 6, pi 4, gi 3, io 2, io5 2, ri 2, gr 1, md 1, rx 1, si 1 and tb 1. Files can import multiple packs.

Generate a symbol-level inventory. Alias Lucide exports such as `Settings as LuSettings` in a shared Icons.jsx. Check Feather and other exports individually. Compare paths, stroke width, currentColor, fill, size, baseline and accessibility. Use licensed local SVGs for unmatched glyphs and retain required attribution. Verify tree shaking and bundle size.

### Markdown

Seven source files import react-markdown, including [markdownMedia.mjs](src/lib/markdownMedia.mjs), which imports defaultUrlTransform. Replacing JSX tags alone would leave a runtime dependency.

Follow [ChatMarkdown.jsx](src/components/ChatMarkdown.jsx) in order:

1. Normalize LaTeX arrows and protect local paths before parsing.
2. Parse with remark-parse, remark-gfm and remarkLocalPaths, then bridge to HTML syntax trees with remark-rehype. Preserve raw nodes for the existing sanitization pipeline.
3. Apply rehypeRaw, rehypeMediaSources, rehypeSanitize with mediaSchema, then rehypeLinkedImages. Add rehypeReveal only for eligible streaming batches.
4. Preserve mediaUrlTransform and the default URL safety behavior. Render sanitized nodes through Solid components. Test unsafe schemes, malformed HTML, local paths containing brackets and underscores, linked images, embedded media, tables and code fences.
5. Match reduced-motion behavior and restored background chats. Test partial tokens and edits that change earlier Markdown. Consider caching completed blocks only after proving correctness.

[solid-markdown](https://www.npmjs.com/package/solid-markdown) is a candidate for a compatibility spike. The checked [@rigelbuild/solid-markdown](https://www.npmjs.com/package/@rigelbuild/solid-markdown) 3.0.0-rc.0 requires Solid 2 RC and @solidjs/web. Avoid introducing that version into the Solid 1 plan. Marked and markdown-it would require adapting the existing plugin pipeline.

### Syntax highlighting

Six source files import react-syntax-highlighter. Its Prism implementation already uses refractor ^5.0.0. Declare it directly and render token trees with a shared SyntaxHighlighter.jsx. Preserve async language loading where used, plain-text fallback, nested tokens across lines, syntaxTheme colors, line numbers, wrapping, custom row renderers, highlighted ranges, selection and copy behavior.

Check [WorkspaceFileEditor](src/components/WorkspaceFileEditor.jsx), [DiffReviewModal](src/components/chat/DiffReviewModal.jsx), [WorkspaceChanges](src/components/WorkspaceChanges.jsx) and [FileSelectionMenu](src/components/FileSelectionMenu.jsx). Selection code excludes the class `.react-syntax-highlighter-line-number`. Keep that class or update producers and consumers together. Shiki remains an optional later experiment requiring theme and loading comparisons.

### Notifications and approvals

Port [useAppToast](src/hooks/useAppToast.jsx), [ToolApprovalToast](src/components/main-app/ToolApprovalToast.jsx) and the provider in [main.jsx](src/main.jsx). Reuse [app-toast.css](src/styles/app-toast.css). Audit any layout or transitions supplied by the package stylesheet before removing it.

- Keep one ordinary bottom-right notification, the current 400 ms replacement delay, 15-second errors and 9-second other messages. Preserve icons, severity, alert/status roles, close button and timer cleanup.
- Keep top approvals independent and persistent until answered. Ordinary notifications, timeouts and Escape must never dismiss an unanswered approval. Verify keyboard behavior and exactly one response per action.
- Signals and Portal should suffice. A third-party toast package such as solid-toast is optional if it can meet these requirements.

## 5. Execution plan for AI agents

Port in dependency order, one reviewable component or tightly coupled group at a time. Start with a runnable shell and a representative slice before scaling up.

| Phase | Deliverable |
|---|---|
| 1 | Isolated environment, baseline recordings, dependency graph, tracker and migration rules |
| 2 | State primitives, contexts, IPC subscriptions, shared utilities and cleanup conventions |
| 3 | Icons, controls, tooltips, portals, notifications and theme fixtures |
| 4 | Early pilot with streaming Markdown, syntax highlighting, a tool card and a virtualized transcript. Compare against React before expanding |
| 5 | Settings, model configuration, calendars, modals and simpler pages |
| 6 | Sidebar, navigation, tabs, layouts, split views and hibernation |
| 7 | Remaining message types, composer, full chat, streaming, scrolling and restoration |
| 8 | Workspace, file editor, diffs, browser, terminal and previews |
| 9 | Agent activity, delegation, Crew, execution panels and approvals |
| 10 | Full App integration, startup, shutdown, recovery and packaging |
| 11 | Regression suite, side-by-side visual review and performance comparison |
| 12 | Remove obsolete React code, dependencies and reference copies after acceptance. Rebuild and retest |

After each verified phase, make a focused migration-branch commit. Keep a rollback point and record any React-side changes that need to be brought forward.

### Tracker and agent instructions

Generate MIGRATION.md from the actual inventory. Include hooks, contexts, tests and integration points. Suggested starting rows:

| Source | Owner | Port | Build | Behavior | Visual | Evidence or blocker |
|---|---|---|---|---|---|---|
| FormControls.jsx | Unassigned | Pending | Pending | Pending | Pending | Shared controls |
| ChatMessage.jsx | Unassigned | Pending | Pending | Pending | Pending | Streaming and code |
| ChatInterface.jsx | Unassigned | Pending | Pending | Pending | Pending | Scroll and restoration |

Put these instructions in the migration checkout’s AGENTS.md when implementation starts:

- Read the tracker and reference before editing. Preserve the reference, shared contracts, CSS classes, dimensions, themes, accessibility and animations. Avoid unrelated redesigns and feature removal.
- Use idiomatic Solid reactivity. Clean up subscriptions, timers, observers, listeners and terminal instances. Verify remounts and asynchronous cancellation.
- Give one integration agent ownership of dependencies, shared APIs, root wiring and final verification. Once APIs stabilize, independent agents can own settings, navigation and message components in parallel. Assign disjoint files and coordinate tracker updates.
- Record changed files, commands, test results, screenshots, unresolved differences and the next task. Keep compilation, fixture tests, live Electron behavior and visual acceptance separate. Resume from the last verified checkpoint.

## 6. Acceptance and performance measurements

Run production-equivalent builds on the same machine, Electron version, viewport, theme and fixture data. Use the same recorded events and separate temporary profiles. Compare screenshots side by side. Run timed trials separately to avoid resource contention. Repeat cold and warm runs and report medians and variation.

| Scenario | Evidence to collect |
|---|---|
| 1,000+ messages, long code blocks, tables and scrolling | Frame times, dropped frames, mounted rows, scroll anchoring and focus |
| Simulated 50 tokens/s, concurrent agents, tool cards and counters | Renderer CPU, input latency, update time and final output correctness |
| Switching tabs, split views, sleep and restoration | Memory after repeated cycles, preserved state and uninterrupted work |
| Editor, diff, terminal, browser and approvals | Selection, copy, keyboard navigation, IPC actions and cleanup |
| Cold start and packaged launch | Time to usable UI, asset loading, renderer memory and total app memory |

Check all themes, narrow layouts, crowded tabs, reduced motion, hover and disabled states. Verify local links, media, sanitization, pause/resume, cancellation, approvals, errors and reconnection. Profile renderer work separately from main-process, browser and inference work.

Agree on acceptable regressions and required improvements after establishing the baseline. Keep React available until parity issues are resolved and measured results justify switching. Check source imports, tests, build configuration, packaging and the dependency tree for remaining React requirements. Preserve rollback to the last known-good app.

## 7. Planning estimates and uncertainty

These were conversation estimates, without a timed pilot. They are planning hypotheses, not a delivery commitment or a token budget guarantee.

| Workstream | Human development without substantial AI | AI-led elapsed work |
|---|---:|---:|
| Setup | 1–2 days | 0.5–1 hour |
| Shared components | 3–5 days | 2–4 hours |
| Settings and pages | 4–7 days | 3–6 hours |
| Sidebar and navigation | 3–5 days | 2–4 hours |
| Chat and Markdown | 7–12 days | 5–10 hours |
| Workspace, browser and agents | 5–10 days | 5–10 hours |
| Regression testing and fixes | 7–14 days | 8–20 hours |
| **Rounded estimate discussed** | **30–55 working days** | **25–55 hours** |

The AI estimate of roughly 3–7 eight-hour days is optimistic. It assumes sustained agent availability and limited rework. The earlier speculative token range was 3–10 million input and 0.5–1.5 million output, or 3.5–11.5 million combined. Model choice, caching, repeated context, parallel agents and debugging can materially change usage.

**First decision point** — Time the pilot, record actual token use, count regressions and compare performance. Re-estimate the remaining work by complexity and verification effort before committing to a full schedule.
