# Continuum — Master Execution Prompt for the Implementing Agent Session

How to use: this is the instruction set for the extended agent session. The
requirement documents listed in §1 contain the full designs; this prompt
defines the reading order, the hard constraints, the execution order, the
required work loop, and the documentation you must produce. Read this
document completely before writing any code.

## 0. Context

You are implementing features and fixes for **Continuum**, an Electron +
React local-first AI desktop assistant. This repository is the workspace. The
owner has authorized a multi-day session. Requirements are already specified
in signed-off documents — your job is to deliver them: **read, implement,
test, fix, document.**

## 1. Reading order (before any code)

Requirement documents, in priority order:

1. [claude-session-work-order.md](claude-session-work-order.md) — P0 prompt-cache fixes, P1 tool profiles, P2 custom permission modes, P3 apply_patch removal, P4 shell-hang performance fix, P5 built-in browser fixes + ad blocker, P6 subsystem audits. Contains verified findings, file pointers, measured token sizes, acceptance criteria, and working rules.
2. [floating-window-spec.md](floating-window-spec.md) — desktop companion window: second view/control surface for saved conversations, run-state broadcast, steering/approval reuse, lifecycle, folder rules, phases P-A…P-E.
3. [google-services-calendar-spec.md](google-services-calendar-spec.md) — Google OAuth integration (Calendar, Gmail, Drive & Docs), per-service toggles with Ask/Always-allow, consolidated native tool families, and the local-first calendar page with the OpenGhost UI reference.
4. [CROSS-PLATFORM-HANDOFF.md](CROSS-PLATFORM-HANDOFF.md) — Windows/macOS packaging + sandbox engines (AppContainer + Job Object, Seatbelt), sequenced P0–P3 with source-verified corrections and acceptance logistics.

Supplementary documents — **honor their requirements, not their product
decisions**:

5. [google-workspace-integration-handoff.md](google-workspace-integration-handoff.md) (2026-12-18) — an earlier read-only investigation of the same Google feature. Its product decisions are **superseded by document 3**: Gmail read + send IS in v1 scope; Google Tasks is NOT included. Its **security requirements still govern**: PKCE for the desktop OAuth flow, loopback redirect with strict state/CSRF validation, tokens held in the main process only (never returned through IPC to the renderer, never in prompts, tool results, or logs), fail-closed when OS-backed encryption is unavailable, per-mutation approvals showing the precise target and before/after content, and re-consent messaging when additional services are enabled later (Google desktop OAuth has no incremental authorization). Verify current Gmail/Docs scope classifications at implementation time.
6. [SKEU-IMPLEMENTATION.md](SKEU-IMPLEMENTATION.md) — component contracts for the skeu surface.

Read before touching UI: the appearance/style files cited in §2.3 and the
page precedents cited there. For user-facing documentation updates, the guide
index is [../APP_GUIDE.md](../APP_GUIDE.md) with pages in [../app-guide/](../app-guide/).

## 2. Hard constraints (non-negotiable)

### 2.1 No commits, no pushes

- Do **not** run `git commit`, `git push`, `git stash`, `git checkout` (branch
  operations), or create branches or tags. Git is available to you
  **read-only** (`git status`, `git diff`, `git log` only).
- Leave **all** of your work uncommitted in the working tree. The owner
  reviews and commits personally.
- The worktree already contains the owner's uncommitted in-progress changes
  (see §7). Never revert, discard, reset, or "clean up" them or your own work.
- At session end, `git status` must show your changes present as uncommitted
  modifications/additions alongside the owner's pre-existing ones.

### 2.2 Do not change the app's layout or visual design

- No restructuring of navigation, sidebar, chat surfaces, settings layout, or
  existing pages. No restyling of existing components. No renaming or moving
  UI components.
- Bug fixes that change *behavior* (e.g. the browser pane resize bug) are
  allowed and wanted — behavior work is not design work.

### 2.3 New pages and tabs must respect the flat and skeu surfaces

The app ships two appearance modes. Both are concrete, token-driven systems:

- **Flat**: `html[data-appearance="flat"]` maps `--material-*` overrides in
  [../src/styles/appearance.css](../src/styles/appearance.css).
- **Skeu**: the `--sk-*` kit, matte-grain panel system, and `sk-*` component
  classes in [../src/styles/skeu-kit.css](../src/styles/skeu-kit.css) and
  [../src/styles/skeu-surfaces.css](../src/styles/skeu-surfaces.css); contracts
  in [SKEU-IMPLEMENTATION.md](SKEU-IMPLEMENTATION.md).

Rules for every new page/tab (the calendar page, any floating-window surface,
any settings panel):

- Build from the **existing semantic component classes** (`material-panel`,
  `sk-panel`, `sk-card`, the form-control materials) and existing design
  tokens. Never invent a parallel visual system.
- Verify in **both** appearance modes and **both** light and dark themes.
- Follow the structural precedent of the existing pages: Engine page
  ([../src/components/EnginePage.jsx](../src/components/EnginePage.jsx)),
  the tasks page, the projects page.
- The Google spec's OpenGhost calendar reference is for **layout and
  interaction patterns only** — render it in Continuum's materials, not
  OpenGhost's colors or CSS.

### 2.4 Do not remove or fundamentally change existing features

- The **only** permitted removal is the `apply_patch` tool's *advertising*
  (work order P3). Its dispatcher implementation stays intact — stored chat
  history replays calls by name.
- Everything else is behavior-preserving. A tool that loses visibility must
  be gated by an existing mechanism (profile, permission mode, service
  toggle), never deleted. "Removal" always means removal from advertising.
- If a spec appears to require removing or fundamentally changing anything
  else, **stop and record it as a blocker** in the session report instead of
  proceeding.

### 2.5 Cache stability invariant

Per work-order rule 3: nothing that changes mid-conversation (schema text,
request fields, system-prompt segments) may precede a cache breakpoint.
Tool-visibility changes (profile switches, service toggles, connect/
disconnect) apply at request boundaries only, never mid-run.

### 2.6 Safety

Never bulk-delete records with loose filters; test cleanup uses exact IDs
created by the test; file deletions keep verified recovery copies. These are
existing invariants — preserve them in every change you make.

## 3. Execution order

Work the tiers in order. Within each document, follow its own internal
ordering and sequencing notes.

**Tier 1 — core fixes (land first):**
1. Work order **P4** — shell-hang performance fix. Recovery pre-capture
   measured 622 ms–7.7 s per trivial command; everything downstream renders
   through this pipeline.
2. Work order **P0** — prompt-caching fixes (4.1 walking seam, 4.2 stable
   tools prefix, 4.3 temporal anchor relocation, 4.4 `prompt_cache_key`,
   4.5 schema slimming, 4.6 instrumentation). Land 4.5 before or with the
   profile tiers so new catalogs are slim from day one.

**Tier 2 — product structure:**
3. Work order **P1** — tool profiles (casual none/dynamic/full; workspace
   compact/dynamic/full).
4. Work order **P2** — custom permission modes.
5. Work order **P3** — apply_patch advertising removal.

**Tier 3 — new features:**
6. [floating-window-spec.md](floating-window-spec.md), phases P-A…P-E
   (requires P0 landed; serializes `toolPermissions.js` edits with P1).
7. [google-services-calendar-spec.md](google-services-calendar-spec.md)
   (main-process-first; serializes `getToolContext` /
   `baseSystemPrompt.js` edits with P1).

**Tier 4 — browser, audits, platforms (interleave as capacity allows):**
8. Work order **P5** — built-in browser fixes + ad blocker (the
   localhost/private-network exemption is a hard requirement).
9. Work order **P6** — subsystem audits (subagents, crew, compaction,
   plans, background commands, recovery, scheduling).
10. [CROSS-PLATFORM-HANDOFF.md](CROSS-PLATFORM-HANDOFF.md) — packaging P0
    first, then the sandbox abstraction.

## 4. The work loop (every item, no exceptions)

1. **Read** the cited source files before editing. The specs cite verified
   paths, but verify current state — the tree may have moved.
2. **Implement** narrowly. Preserve unrelated changes; match existing code
   style.
3. **Test**: focused tests for the new behavior first, then the full suite:
   `npm test` (`node --test tests/*.test.cjs tests/*.test.mjs`). A green
   focused test is not done — the full suite must be green.
4. **Fix** what your change broke. Never delete or skip a failing test to
   make the suite pass; fix the code, or record the genuine conflict in the
   report.
5. **Document as you go** (§5). Do not batch documentation to the end.

Record real evidence: actual exit codes, actual test output, before/after
measurements. "Tests pass" without the run's evidence is not a result.

## 5. Documentation deliverables (required)

1. **Per-work-item reports** in the existing docs/ convention:
   `docs/<item>-report.md` paired with `docs/<item>-evidence.json` (see
   existing pairs such as
   [e1-file-editing-reliability-report.md](e1-file-editing-reliability-report.md)).
   The report states what was implemented, files changed, decisions taken,
   tests added with actual results, and honest status. The evidence file
   carries command outputs, test summaries, and measurements (e.g.
   before/after cache hit rates, pre-capture timings).
2. **One master session report**: `docs/agent-session-report.md`. Index of
   everything done: per item one paragraph + status (completed / partial /
   blocked), the full list of files changed, final test-suite status, known
   issues left for the owner, and anything deliberately not done with the
   reason.
3. **README update**: update [../README.md](../README.md) to describe new
   capabilities as they land (profiles, custom permission modes, floating
   window, Google services + calendar page, browser improvements). Additive
   edits in the README's existing structure and tone — do not rewrite or
   reorganize the document.
4. **User-facing guide updates**: for features a user interacts with, update
   the relevant app-guide pages in the same change as the feature.
5. **Requirements index**: create `docs/requirements-index.md` listing every
   requirement/spec document with its path, a one-line description, and a
   status field (pending / in progress / complete). Include this prompt
   document. Mark the superseded relationship:
   [google-workspace-integration-handoff.md](google-workspace-integration-handoff.md)
   → superseded for product decisions by
   [google-services-calendar-spec.md](google-services-calendar-spec.md).
   Keep statuses current as you complete work.

## 6. When blocked

Do not force a fix you cannot verify. Record in the master session report
what you tried, the exact error, and what you need — then continue with the
next item. The session's value is working, tested features, not every item
attempted. Items requiring native OS hardware (Windows/macOS sandbox
containment runs, cross-platform browser verification) are **documented
handoff items for the owner** — never claim them complete without native
evidence (per the cross-platform acceptance-logistics note).

## 7. Environment notes

- The worktree contains the owner's uncommitted changes (at the time of
  writing: [../src/components/ChatMessage.jsx](../src/components/ChatMessage.jsx),
  [../src/lib/completionStats.mjs](../src/lib/completionStats.mjs),
  [../src/lib/durationFormat.mjs](../src/lib/durationFormat.mjs),
  [../src/lib/memoryChat.mjs](../src/lib/memoryChat.mjs),
  [../src/main/sessionManager.js](../src/main/sessionManager.js),
  [../tests/memoryChat.test.mjs](../tests/memoryChat.test.mjs), and the
  untracked [../tests/timeToFirstToken.test.mjs](../tests/timeToFirstToken.test.mjs);
  more may appear). These are in-progress owner work — do not revert, stash,
  or discard them. If your work must touch the same files, edit narrowly and
  say so in your report.
- Workspace commands run in the contained shell: `/bin/sh` (no Bash
  syntax), isolated per-invocation HOME, `/tmp` erased per command. Run
  tests directly without piping through `head`/`tail`.
- Node 22 / Electron 44. Native modules rebuild via the postinstall hook
  (`electron-builder install-app-deps`).

## 8. Final checklist (before you stop)

- [ ] Full `npm test` suite green, or every failure itemized with its cause.
- [ ] Every work item has its report + evidence pair; the master session
      report is written.
- [ ] [../README.md](../README.md) updated additively; app-guide pages
      updated; `docs/requirements-index.md` created with current statuses.
- [ ] **No commits, no pushes, no branches** — `git status` shows all work
      as uncommitted changes (yours plus the owner's pre-existing ones).
- [ ] No existing feature removed except `apply_patch` advertising; no
      dispatcher implementation deleted.
- [ ] No layout or design changes to existing pages; every new page/tab
      verified in flat + skeu and light + dark.
- [ ] Blocked and deferred items documented with exact blockers and what is
      needed to unblock them.
