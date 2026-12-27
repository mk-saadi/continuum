# P1 tool profiles — 2026-12-27

Status: implementation complete; partial acceptance pending live application/model verification. Prior uncommitted P4/P0 work is preserved. Permission-mode implementation and policy were not changed in this batch.

## Delivered

Casual has None/Dynamic/Full and Workspace has Compact/Dynamic/Full. Casual defaults to Dynamic and Workspace to Compact. None sends no tool schemas and retains only app identity/current time as app instructions. Casual Dynamic adds a small Casual capability directory and callable discovery. Workspace Compact includes the agreed essentials, all Git families, subagents, browser/page reading, recovery, skills, questions/plans and Code Mode when enabled. Compact excludes activation, MCP, web search, history and apply_patch. Dynamic inherits its base and can activate optional schemas; Full advertises every available tool in the chat's scope without native activation. Existing feature and permission filters still determine actual availability.

Full MCP Auto prepares eligible configured integrations. Manual never enables/connects integrations automatically and exposes only existing user-enabled connections. Disabled servers/tools and per-chat exclusions are respected. Connection failures are surfaced. Discovery-enabled smaller profiles require MCP activation; custom fixed profiles can explicitly include its group.

The composer has a per-chat selector with estimates and a Next request indicator. Settings → Tool Profiles adds custom group-based profiles, per-group/per-tool estimates, create/edit/delete, optional discovery, separate Casual/Workspace defaults, and workspace-specific custom profiles/defaults. Explicit chat selections win. Storage uses existing app_settings and session memory_settings; no migration is needed.

Agent suggestions reuse the existing mid-run question controls: fixed profiles can propose via ask_user, Dynamic via manage_native_tools request_profile. Explicit user approval is required. Suggestions are suppressed after a decision for that target during the run; unattended runs cannot approve. The snapshot changes immediately before the next model request, never midway through an outstanding response/tool batch. Approved selections persist with no automatic return. None has no callable question tool and requires manual selection. Execution permissions and existing tool-action approvals are separate.

## Caching and estimates

This batch deliberately supersedes P0's fixed dormant native wire catalog for Dynamic, following the owner's decision to reduce initial tokens. Dynamic schemas grow at the next request after activation, so that request can lose prefix reuse. Fixed profiles retain their selected catalog until availability/profile/configuration changes. Profile-boundary prompt refresh removes stale tool guidance, while history and compaction summaries are retained. Minimal Casual profiles omit app-added rich persona/memory/environment and automatic retrieval context.

Estimates use the compacted consolidated native schema JSON character count divided by four, deduplicated across selected groups. They exclude system/history and external MCP schema costs and are not tokenizer measurements. Model/feature/permission availability may reduce actual totals. No new live billing/cache-hit measurements were made.

## Verification

Focused tests cover minimal prompts, Compact membership, Dynamic activation, Casual scope, Full direct calls, custom/default scope, estimates, approval/decline/stale-review/unattended handling, persistence and request-boundary snapshots, plus MCP Auto/Manual exclusions. Existing integration fixtures now explicitly select the profile they need instead of assuming optional tools are always advertised.

The isolated Electron component fixture passed create, live estimate, Boolean checkbox, deletion confirmation and composer rendering. Four flat/skeu light/dark captures were inspected in `.continuum-local/verification/p1-tool-profiles/`. The fixture uses mocked IPC data; it is not proof of a real model conversation or the full Settings modal. The initial restricted-sandbox attempt failed during Chromium shutdown; the isolated Xvfb fixture passed when run outside that sandbox. No app restart, live model/provider call, OAuth or real MCP connection was performed.

Final results: ten focused files pass (exit 0); all seven new profile cases pass (exit 0); production build passes with the existing large-chunk advisory (exit 0); git diff --check passes. The bounded full suite runs 450 files: 317 pass, 128 fail and five cancel (exit 1, 90.3 seconds). Every final failing/cancelled file also failed/cancelled before P1; no new failing files. An earlier unrelated network-resource fixture exceeded the 20-second per-file limit, passed all four cases alone in 24 seconds, and passes in the final broad run.

Focused/build/full-suite commands, outputs, comparison with pre-P1 failures and screenshots are recorded in [evidence](p1-tool-profiles-evidence.json). Existing broad-suite failures remain outside this tool-list batch; the suite is not globally green. Restart Continuum to load the changed main-process code before live acceptance.

## Changed files

New source: src/main/toolProfiles.js; src/main/toolProfileCatalog.js; src/components/ToolProfileSelector.jsx; src/components/settings/ToolProfilesSettings.jsx.

Integration: src/main/nativeToolActivation.js; src/main/promptBuilder.js; src/main/mcpManager.js; src/lib/memoryChat.mjs; src/main/engineManager.js; src/main/tools/agentTools.js; src/main/ipcHandlers.js; src/preload.js; src/components/ChatInputBar.jsx; src/components/main-app/ChatInterface.jsx; src/components/main-app/SettingsModal.jsx.

Tests: tests/toolProfiles.test.cjs; tests/toolProfiles.ui.cjs; tests/p0PromptCacheStability.test.cjs; tests/consolidatedTools.test.cjs; tests/agentTurnRunnerIpc.test.cjs; tests/browserToolRouting.test.cjs; tests/crew.test.cjs; tests/personalization.test.cjs.

Documentation: README.md; app-guide/tools-and-permissions.md; app-guide/workspaces-and-files.md; docs/requirements-index.md; docs/agent-session-report.md; this report and paired evidence.

No permission settings UI/modes, Rust rewrite, P2/P3/P5/P6, companion window, Google/calendar or cross-platform packaging work was implemented. No tests were removed/skipped; no commits, branches, resets, stashes or pushes were made.
