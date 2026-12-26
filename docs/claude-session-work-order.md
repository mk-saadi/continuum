# Continuum — Work Order for Extended Agent Session

**Purpose:** This is a prioritized engineering work order for a multi-day development session with generous model usage. It contains verified analysis from a prior investigation plus feature designs and audit targets. Every section lists the relevant source files, the current verified behavior, and the expected outcome.

**App:** Continuum — an Electron-based local AI desktop assistant (chat + agentic workspace with local and cloud model support).
**Repo root:** `/home/mk_saadi/projects/persona-projects/llm-electron` (this file lives in `docs/`).

**Architecture orientation:**
- Main process (Node): `src/main/` — tool registry, permissions, prompt building, browser, recovery, scheduling, subagents, crew, compaction.
- Renderer (React): `src/components/`, `src/App.jsx`.
- Shared libs: `src/lib/`.
- Tools: `src/main/tools/` and `src/main/consolidatedTools.js` (families), `src/main/nativeToolActivation.js` (activation), `src/main/compactNativeTools.js` (profiles).
- Tests: `tests/` (node-based, run via `npm test` scripts in `package.json`).

---

## P0 — Fix the prompt-caching ("token cache") system

**Problem (verified):** The app's per-request wait time and input-token cost are dominated by cache misses. A competitor app (OpenGhost) achieves near-full cache reuse; ours does not. Specific verified findings:

1. **No history caching.** `src/lib/promptCaching.cjs` places exactly one `cache_control` breakpoint, on the first system block. The entire message history is reprocessed as uncached input on every request. The conversation tail is the largest and most expensive part of agentic requests.
2. **Dynamic tool activation poisons every provider's cache.** `getToolContext()` in `src/main/promptBuilder.js` filters dormant tools out of the wire `tools` array. Anthropic's cache hierarchy is `tools → system → messages`, so any activation changes the prefix hash and invalidates all cache entries. DeepSeek/OpenAI/Gemini cache automatically but only on byte-identical prefixes from token 0 — activation breaks them identically. Agentic runs commonly activate 2–4 tool groups mid-task = 2–4 full cache rewrites per task.
3. **The temporal anchor leaks the cache hourly.** `buildTemporalAnchor()` in `src/main/baseSystemPrompt.js` injects current date, timezone offset and **current local hour** into the first system block on every request. When the hour changes, the first block changes and every downstream cache entry dies.
4. **No OpenAI session key.** We never send `prompt_cache_key`, so OpenAI does not route a chat's requests to a consistent cache server.

**Work items:**

- **4.1 Walking history seam.** Add a second cache breakpoint on the last message of the previously sent request (per-conversation "seam" pointer that advances each turn). Keep the existing first-system-block breakpoint. Reference implementation observed in OpenGhost: messages carry a `cache` flag; the request builder marks the flagged message's last markable block with `cache_control: {type: "ephemeral"}`, and the top-level field lets the API move the end-of-request marker forward automatically. The seam must reset on retry, model change, and history edits.
- **4.2 Stable tools prefix.** Stop removing dormant tool schemas from the wire. Instead: advertise a fixed set of definitions per session and gate *execution* in the router (`src/main/toolPermissions.js`) with a clear "activate this tool first" error. Dormant tools may use reduced schemas — precedent exists: the compact `mcp_tools` variant in `promptBuilder.js` swaps in a smaller description + parameter set. This makes activation cache-neutral on all providers.
- **4.3 Relocate the temporal anchor.** Move the date/hour anchor out of the first system block to a position after the cache breakpoints (a per-turn system block). The stable prefix must be byte-identical across requests.
- **4.4 Add `prompt_cache_key`** (per-chat stable string) to OpenAI-compatible requests. See `src/main/openai`-path equivalents in `cloudProviders.js` (`prepareCloudPayload`).
- **4.5 Slim the six largest schemas.** Measured sizes (chars/4 estimate): `manage_crew` 3,788 tokens (!), `browser` 1,067, `generate_video` 958, `update_plan` 772, `manage_scheduled_tasks` 735, `read_history` 688. Target ~50% reduction by trimming description prose, not parameters. Full catalog currently ~17.3k tokens; default-active surface ~4.1k.
- **4.6 Instrument and verify.** Record `cache_read_input_tokens` / `cache_creation_input_tokens` (Anthropic), `prompt_tokens_details.cached_tokens` (OpenAI/DeepSeek), per request, and surface a cache hit-rate stat. Existing usage plumbing: `src/lib/completionStats.mjs`, `src/main/tokenUsage.js`, `src/lib/cloudPricing.cjs`. Before/after verification on a fixed workload is the acceptance test.

**Provider facts:** DeepSeek cache hit ≈ $0.006/1M input vs miss $0.30/1M (98% saving; a real 124M-token session cost ~$1.50 where uncached would be ~$37+). Anthropic reads bill at ~10% of input, writes at 125%, 5-minute TTL refreshed on every hit. Long tool chains keep caches warm automatically; idle gaps kill them, which is why cold-start coverage (4.1) matters most.

---

## P1 — Tool profiles + custom profiles

**Current state:** `src/main/compactNativeTools.js` holds `DEFAULT_NAMES` (always-advertised tools) and `ALWAYS_ON_GROUPS` (`web`, `browser`). Profile is `compact` by default; `full` exists only behind the `CONTINUUM_NATIVE_TOOL_PROFILE` env var. Activation groups live in `src/main/nativeToolActivation.js` (files, editing, recovery, lsp, commands, git_read, git_write, scheduled_tasks, tasks, subagents, crew, web, browser, memory, media, skills, mcp).

**Desired design (agreed in design review):** three tiers per chat type, user-selectable, per chat:

| Chat | Tier | Behavior |
|---|---|---|
| Casual | **none** | zero native/external tool schemas; no activation possible |
| Casual | **dynamic** | base surface ~0; the system prompt tells the agent tools exist and how to activate them (activation over casual-available set only) |
| Casual | **full** | every tool that can actually execute in casual chat |
| Workspace | **compact** | fixed essential set (see below); no activation — the prefix never changes mid-session, so cached tokens can never be lost |
| Workspace | **dynamic** | today's system: small default + `manage_native_tools` activation |
| Workspace | **full** | every workspace tool advertised, no activation step |

**Workspace compact tier (agreed contents):** `read_project_file`, `search_project_content`, `list_directory`, `edit_project_files`, `write_project_file`, `execute_command`, `get_command_status`, `stop_background_command`, **all git families** (`git_read`, `git_index`, `git_checkout`, `git_commit`, `git_sync`, `git_stash`), `spawn_sub_agent`, `browser`, `read_web_page` (web_search dropped in this tier — the agent uses the browser for search), recovery pair (`read_file_checkpoints`, `restore_file_checkpoint`), `use_skill` when the workspace has skills, `execute_code` when code mode is on, `ask_user`. Open design questions to settle: whether `manage_native_tools` and `update_plan` are included (recommended yes — see P4 note).

**Implementation notes:**
- Wire the profile through the existing settings chain: `src/main/profileSettings.js` (global → per-model → per-chat overrides, validated `KEYS` whitelist) → `getToolContext()` → `compactNativeTools.select()`. Per-chat storage already exists (`agent_profile` / `memory_settings` on sessions); no DB migration needed.
- `baseSystemPrompt.js` must adapt per tier (a compact profile with no activation should not carry activation instructions; a full profile should not carry the `manage_native_tools` how-to).
- **Custom profiles (phase 2):** user-defined profiles in the settings modal. Constraints agreed: select from *groups*, not individual tools (keeps prompt/tool coherence); live token estimate per profile (reuse the `toolTokens` estimate from `getToolContext`); profile changes apply at the next request boundary (never mid-run) to limit cache invalidation; per-workspace storage with global default.

---

## P2 — Custom permission modes

**Current state:** Four fixed modes — `read_only`, `workspace_write`, `ask_approval`, `full_access` — defined in `src/lib/permissionModes.json` and enforced by `src/main/toolPermissions.js` (`toolAvailability`, `evaluateTool`). The renderer mirrors the list in `src/lib/permissionModes.mjs`. Rules are per-tool per-mode in code.

**Desired:** Users can create their own permission modes — like tool presets, but for permissions: which tools get what level of freedom (e.g. "allow shell without approval but gate file deletion," or "read-only plus git staging"). This is *not* the custom tool profile feature (that controls which schemas are advertised; this controls execution rights).

**Implementation sketch:**
- Store user-defined modes as data: `{ id, label, perTool: { <toolName>: "allow" | "deny" | "ask" }, defaults: { native: "…", external: "…" } }` plus optional network/host-execution switches. Extend `permissionModes.json` consumption with a user-modes store in the settings DB.
- Resolution: `effectiveMode()` and `toolAvailability()` must treat a custom mode id as a lookup into the user-modes store, falling back to the closest built-in when absent. Keep the four built-ins as immutable presets that custom modes can be cloned from.
- `src/main/scheduledTasks.js` stores `permissionMode` strings on tasks (unattended execution) — custom modes must resolve there too; validate at task-save time.
- Approval flow (`toolApprovalPolicy.js`, `toolApprovalQueue.js`) must honor per-tool "ask" entries.
- Renderer: mode selector in chat UI must list user modes (extend `src/lib/permissionModes.mjs` mirror; add editor UI in settings).

---

## P3 — Remove the `apply_patch` tool

- Stop advertising `apply_patch` everywhere (registry entry in `src/main/tools/agentTools.js`, `DEFAULT_NAMES` check, group lists, any UI references). `edit_project_files` + `write_project_file` are the retained edit paths.
- **Keep the dispatcher implementation intact** — stored chat history replays old `apply_patch` calls by name; removal from advertising must never break replay.
- Audit `baseSystemPrompt.js` and all guidance text for `apply_patch` references in the same change.
- Update tests that reference it as advertised.

---

## P4 — Performance audit: app hangs during shell + concurrent tool calls

**Reported symptom:** the app sometimes hangs when the agent makes a shell tool call, especially with many tool calls at once.

**Evidence from this session (real measurements, `commandTiming.js` lifecycle stages):** every `execute_command` ran through a `recovery_pre_capture` stage costing **622ms–7,755ms** before the process even spawned (multiple samples: 7.7s, 1.3s, 2.6s, 0.6s on trivial commands). Total `total_ms` was dominated by recovery work (e.g. 8.3s total for a 169ms command). Under concurrent tool calls this stacks.

**Primary suspects to investigate:**
1. **`src/main/recoveryMaintenanceGate.js`** — a hand-rolled reader/writer queue. Note the drain logic: when an exclusive job waits and readers exist, it only proceeds via `backgroundReaders`; multiple long-running background commands holding reader slots can starve exclusive maintenance, and the `executeAgentTool` wrapper in `agentTools.js` routes *every* mutating tool through `gate.run(...)`. Check for convoying/livelock under N concurrent calls + one cleanup.
2. **Recovery pre-capture cost** (`src/main/recoveryBoundary.js`, `recovery_pre_capture_ms` in `commandTiming.js`) — what is captured before each command: full-tree hashing? DB transactions? A ~7.7s pre-capture for `node script.js` is the leading hang suspect; profile it and bound it (capture only affected paths, memoize unchanged trees, or move off the critical path).
3. **Main-process blocking** — `src/main/ipcHandlers.js` tool loop, `src/main/tools/fileMutationQueue.js`, `db.js` (better-sqlite3 is synchronous; long transactions block everything), and the `recoveryMaintenanceGate` interplay with `fileDeletionRecovery` / checkpoint maintenance.
4. **Serial vs parallel tool execution** — find the tool-call dispatch loop in `ipcHandlers.js`/`agentTurnRunner.js` and determine whether parallel `tool_calls` from the model execute sequentially on the main process, each paying pre-capture.

**Acceptance criteria:** a stress case (one shell command + 5–10 concurrent file edits + a compaction trigger) completes without multi-second stalls; `recovery_pre_capture_ms` p95 < 250ms for small mutations; no starvation in the maintenance gate under mixed load. Add timing-based regression tests.

---

## P5 — Built-in browser fixes and upgrades

Files: `src/main/browserPane.js`, `browserPage.js`, `browserAutomation.js`, `browserStorage.js`, `appBrowserRouting.js`, `src/main/tools/browserTool.js`, preload scripts.

**Reported bugs:**
1. **Resize does not work properly.** The pane parks backgrounded tabs off-screen at `x = width + 1` and re-sets bounds from renderer-reported layout (`present()` in `browserPane.js`); investigate race between renderer resize reports, zoom factor math, and `setBounds` calls. Tab bounds after window resize/fullscreen transitions are the repro case.
2. **Cannot log in to some websites.** Investigate: session/cookie partitioning (`browserStorage.js` uses a custom session/profile), User-Agent sniffing rejection, `setWindowOpenHandler` denials (some OAuth flows open popups), and storage access for login-essential domains (IndexedDB/localStorage/cookies per-site clearing). Goal: "log in and stay logged in" for major sites (Google, GitHub, Microsoft).
3. **Pasting a local file path shows a blank page.** `appBrowserRouting.open()` explicitly rejects non-http(s) protocols, and nothing converts a pasted `/home/...` or `C:\...` string into a navigation. Desired: recognize local paths and either render them (file:// preview with correct content types) or show a friendly "this is a local file" page with a one-click open action. Do not silently redirect to a blank tab.
4. **General "make it a real browser" audit:** check missing standard affordances — history/back-forward correctness, downloads (`will-download` IS handled in `browserPane.js` — audit the Save As flow, cancel behavior and download UI quality rather than assuming it is missing), favicons, find-in-page, devtools availability for the user (not just the agent), zoom persistence, clipboard, spell-check, in-tab PDF viewing, new-tab page, keyboard shortcuts.

**Feature — built-in ad blocker:**
- Implement request-level blocking (Electron `session.webRequest.onBeforeRequest` style) with a curated blocklist (EasyList-format subset or a bundled domain list) + optional cosmetic filtering later.
- **Hard requirement: the blocker must never apply to localhost / private-network requests** (localhost, 127.0.0.0/8, ::1, 192.168.0.0/16, 10.0.0.0/8, 172.16.0.0/12, *.localhost, and the app's own preview routing) so development previews and local servers always load unfiltered.
- Toggle in browser UI (per-profile), off by default for agent automation sessions unless enabled, minimal perf overhead.

---

## P6 — Subsystem audits (fix what's broken, report the rest)

For each: read the module end-to-end, check for correctness bugs and dead paths, run the relevant tests, and fix concrete defects. Keep changes behavior-preserving unless a defect demands otherwise.

1. **Subagents** — `src/main/subagents/` (agentLoop, executionManager, inferenceScheduler, budgets, persistence, providers). The facade `subAgentRunner.js` documents the flow. Check: budget enforcement, abort/cancellation propagation, context recovery, stale workspace path handling.
2. **Crew** — `src/main/crew*.js` (crew, crewAssignments, crewBudgets, crewCollaboration, crewContext, crewCoordination, crewQuality, crewRecovery, crewRoles, crewScheduling, crewWorkspace, `tools/crewTools.js`). Check: the run lifecycle in `crew.js` (`begin`/`end`, worker stop, budget scope restoration after restart), task status transitions (blocked/interrupted on parent end), and cross-file SQL consistency.
3. **Auto compaction** — `src/main/conversationCompaction.js`, `mainChatCompaction.js`, `compactionPolicy.js`, `workspaceCompactionActivity.js`. Check: summary request retry (`compact-record-retry` style flows), token accounting (`available()` headroom math), tool-round integrity validation in `units()`, interaction with the new cache seams (a compaction must reset the walking seam — see 4.1).
4. **Task plans** — `update_plan`/`get_project_plans` implementations, `planRequirements.js`, `planToolRecovery.js`, `taskBriefs.js`. Check: revision guard handling, requirements mapping on Crew dispatch, recovery of plan state after crash.
5. **Background task execution** — `src/main/backgroundCommands.js` (ACTIVE_LIMIT 4, RUN_LIMIT 2, restore semantics marking interrupted runs `cancelled`), `commandLifetimes.js`, `commandDiagnostics.js`, `foregroundCommand.js`, `localTaskBackground.js`. Check: ownership validation, prune logic interaction with active commands, notification states, and the hang interactions covered in P4.
6. **Workspace recovery** — `recoveryStore.js`, `recoveryBoundary.js`, `recoveryMaintenanceGate.js`, `recoveryReferenceIndex.js`, `fileDeletionRecovery.js`, `recoveryIpc.js`, `tools/recoveryTools.js`. This doubles with P4: audit capture → mutation → post-state workflows, checkpoint retention, restore correctness, and gate fairness. Every deletion requires a verified recovery copy — confirm that invariant actually holds on partial capture failure.
7. **Task scheduling** — `src/main/scheduledTasks.js` (2,061 lines), `scheduleCalc.cjs`, `tools/scheduledTaskTools.js`. Check: missed-run/catch-up math, atomic occurrence claiming (unique `(task_id, scheduled_for)`), model lease waiting, unattended approval boundaries, timezone/DST edge cases, tick behavior after sleep/wake, and `expectedRevision` conflict handling.

---

## Working rules for this session

1. **Never delete a tool's dispatcher implementation** — stored chat history replays calls by name. "Removal" always means removal from advertising.
2. **Any catalog/permission change must audit `baseSystemPrompt.js` in the same change** — the system prompt references tool names heavily (Git protocol, sub-agent protocol, memory rules, activation instructions).
3. **Cache stability is a first-class invariant** after P0 lands: no request-field value, schema text, or system-prompt segment that changes mid-conversation may precede a cache breakpoint. The temporal anchor relocation (4.3) is the template.
4. Run `npm test` (full suite, `package.json` scripts) before declaring any item complete; add focused tests for new behavior (cache seams, custom modes, adblock localhost exemption, gate fairness).
5. Do **not** commit or push. Leave all completed work uncommitted in the working tree for owner review; the owner handles commits and pushes personally. Git is read-only for this session (`git status`, `git diff`, `git log` only). See `docs/agent-execution-prompt.md` §2.1 for the full constraint, including preserving the owner's pre-existing uncommitted changes.
6. Order of operations recommendation: P4 hang fix and P0 cache fixes are the two highest-value items; P1/P2 build on P0's stable-prefix invariant (do 4.2 before exposing profile tiers, so tiers inherit cache stability); P5 browser work is independent and parallelizable; P6 audits can interleave as cooldown tasks.

## Verified reference data from the prior investigation

- Tool token sizes (chars/4): default-active surface ≈ 4,075–4,400 tok (11–14 tools); full consolidated catalog ≈ 17,324 tok (40 families); raw pre-consolidation registry ≈ 21,753 tok (59 entries, never fully on the wire). Largest: `manage_crew` 3,788; `browser` 1,067; `generate_video` 958; `update_plan` 772; `manage_scheduled_tasks` 735; `read_history` 688; `spawn_sub_agent` 609; `execute_command` 554; `read_project_file` 439; `git_read` 425.
- Consolidation already merges granular tools into families (`git_read` absorbs status/diff/log/show/branches/blame, etc.) — respect this pattern in all new work.
- Permission modes are data-driven from `src/lib/permissionModes.json` — the custom-modes feature should extend data, not fork enforcement code.
- `recovery_pre_capture_ms` measured 622–7,755ms per command in-session (see P4) — this is the hang smoking gun.
