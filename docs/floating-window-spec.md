# Continuum — Floating Window (Desktop Companion) Spec

Date basis: 2026-12-26. This document is the agreed product and architecture
design for the floating desktop companion window. It was developed in design
review with the owner and verified against the current source tree. It is a
build spec for an extended agent session, not a report of completed work.

Companion documents: `docs/claude-session-work-order.md` (cache/profiles),
`docs/CROSS-PLATFORM-HANDOFF.md` (platform work). Sequencing note at the end.

---

## 1. Product definition

The floating window is a **second view and control surface for saved
conversations** — never a separate chat system. One conversation identity is
shared between the main window and the companion; both can display and steer
the same run.

Two presentation states, same conversation:

| State | Contents |
|---|---|
| **Full floating window** | Chat messages, composer, model controls, attachments, compact agent activity |
| **Mascot mode** | Expressive mascot, input field, one current activity line, short response preview |

Switching states preserves the selected chat, the draft, and running work.

## 2. Behavior by chat type

### 2.1 Workspace chats

Opening the companion from an existing workspace chat **attaches it to that
exact conversation**. The companion shows:

- **Run state**: thinking, calling a tool, responding, waiting (on the user),
  completed, failed.
- **One activity line** (e.g. "Reading a file", "Running a command"),
  replaced as work progresses. No tool history, results, or argument dumps in
  the normal preview.
- **Questions with answer controls** (`ask_user` results rendered inline).
- **Pending approvals**, with one exception to the no-dumps rule: the user
  must be able to inspect the requested action before approving it. A small
  "Review action" panel expands when needed.
- **Composer** that steers the running agent, or sends a normal prompt when
  idle. The placeholder explicitly reads "Steer running agent…" while work
  is active and "Message…" when idle.
- **Stop** and **Open in Continuum** controls.

Steering that arrives as the run finishes must remain visible as a queued or
unsent message — never silently disappear, never start unexpected work. This
is the existing `undelivered` semantic of `src/main/runSteering.js`; reuse it.

"New chat in this workspace" (the plus control) creates a **separate saved
conversation** with the same workspace association and its own context.

The header always identifies workspace and conversation. Switching main-window
tabs must **not** silently retarget the companion.

### 2.2 Casual chats

The companion is an ordinary persistent Casual conversation, accessible from
anywhere. Full mode shows the conversation normally; mascot mode shows the
latest brief preview. Long answers are saved in full with an expand control —
**display truncation only, never a second model request and never a shortened
stored answer**.

## 3. Short-response feature (floating preview)

When the floating window is open, the agent writes a small response for the
companion preview; the full response appears in the main chat only.

Two hard constraints:

1. The short response must ride the **same model request** — a delimited short
   block alongside the full answer — and be stored as **display metadata on
   the assistant message**, never as a separate history message. A second
   stored message forks the canonical conversation and breaks prompt-cache
   seams and compaction.
2. The "also write a short version" instruction toggles on/off when the
   window opens/closes, which changes prompt bytes. Place it in the per-turn
   tail (after cache breakpoints, per the work-order cache invariant) so churn
   is confined to the newest segment. Deliberate, not accidental.

## 4. Folders

The existing folder system in `src/components/ChatHistory.jsx` (create/rename/
delete/move, drag-and-drop, unassigned default) is reused. Rules:

- Chats **created** from the floating window go into a "Floating" folder
  (created if missing), within the appropriate Casual or Workspace list.
- Chats merely **opened** in the companion keep their current folder.
- A tied chat is **not** a new chat: opening it in the floating window must
  never move it to the Floating folder.
- Moving a floating chat to another folder remains possible.
- One conversation identity across main interface and companion is preserved.

## 5. Window lifecycle

- **One floating window, maximum** — workspace or casual. Want the other
  type? Retarget (close or use the plus control). Enforce via the main
  process; a second open request focuses/retargets the existing one.
- **Plus control** (phase 2): "new chat in this floating window" retargets
  the single companion to a fresh conversation (filed per the folder rules).
  Ship v1 without it: strictly one window, one attached conversation.
- **Close semantics** (verified against `src/main/localTaskBackground.js`):
  the X on the main window hides to tray *only* when "Keep running in tray"
  is on; otherwise the close is real. The floating window must:
  - close itself on a **real** app close (`before-quit`) and on
    `window-all-closed`,
  - survive (stay open) when the main window merely **hides to tray**,
  - never become a zombie: with tray mode off and the floating window open,
    `window-all-closed` must still fire and quit must complete. The floating
    window must therefore not hold the app alive on its own.

## 6. State sharing architecture (the core work)

Current reality, verified:

- The app is **single-window**. No second `BrowserWindow` exists.
- The mascot activity store (`src/lib/mascotActivity.mjs`) is
  **renderer-local** — two windows means two store instances.
- Steering already exists in `src/main/runSteering.js`
  (`queued → claimed → delivered`, plus `undelivered`/`cancelled`, idempotency
  keys, crash recovery, per-run cap of 20). The companion composer submits
  into this queue over IPC. Do not rebuild it.
- The approval queue (`src/main/toolApprovalQueue.js`) binds pending
  approvals to the **sender** (webContents) with process-local callbacks —
  "Callbacks are process-local capabilities. Persisted requests are evidence
  only." `list()` filters by sender.

Required architecture:

1. **Main process owns run-state broadcast.** Run state, activity lines,
   steering queue state, and question/approval events are main-process-owned
   and broadcast to all windows. The renderer-local mascot/activity stores
   move behind IPC (or gain an IPC-synced mirror).
2. **The floating window submits through the main process.** It never talks
   to engines or tool executors directly. Ask-user answers, steering, and
   approval decisions are forwarded by the main process against the **owning
   run/session** — this extends the sender-capability model rather than
   bypassing it. The floating window must never become an approval sender of
   record on its own.
3. **Renderer strategy**: load the **full renderer with a floating-mode
   flag** (recommended — components, state wiring, and cache/prompt assembly
   come along automatically, and the two windows cannot diverge in how they
   assemble requests). A slim separate bundle is the fallback only if the
   full renderer proves too heavy.
4. **Draft ownership**: the draft lives behind main-process IPC — last writer
   wins, committed on blur. Both composers show the same draft; neither ever
   blocks the other (the steering queue serializes active-run input; the
   per-chat run lock serializes idle sends).
5. **Request assembly is main-window-owned.** The floating window is pure
   presentation + input. It must never assemble its own divergent request
   path — any tool-context or system-prompt difference between windows would
   re-create the prompt-cache churn problem documented in the work order.

## 7. Mascot integration

A mascot system already exists: `src/components/mascot/FloatingMascot.jsx`
(draggable overlay, sleep, settings, spotlight toggle) and
`src/lib/mascotActivity.mjs`. Decision required in implementation: promote
the existing in-window overlay into the companion's mascot mode, or keep the
in-window mascot and give the companion its own instance. Recommended:
**promote** — one mascot, two windows, driven by the shared run-state
broadcast; the in-window overlay becomes redundant when the companion is open.

Expressions map to runtime states: thinking, working, awaiting-your-answer,
awaiting-approval, success, error. Questions and approvals stay visible until
resolved; routine activity fades. The companion never takes keyboard focus
because of an agent update.

## 8. Activity line source

The one-line activity display must come from **real run events** with the
existing classify-and-redact machinery: `src/main/turnDigest.js` already
builds deterministic, secret-redacted, char-capped step digests by classifying
execution steps (edits, commands, reads, checks) with hard evidence rules.
Render live step events through the same classification and
`src/lib/secretRedaction.cjs` redaction — no new summarizer to invent, no
command text leaking into a small always-on-top window.

## 9. Focus discipline

Requirements, stated testably (to be solved in implementation, verified on
Linux, Windows, macOS):

- `showInactive` for activity-driven visibility; no `focus()` on agent events.
- Explicit focus grants only on user action (click, keyboard shortcut,
  "Open in Continuum").
- Always-on-top frameless windows must not steal focus on bounds changes.
- Typing in the main window is never interrupted by companion updates.

## 10. Implementation phases

1. **P-A — Run-state broadcast** (prereq for everything): main-process
   ownership of run state/activity/steering/approval events; IPC mirror in
   renderer.
2. **P-B — Companion window shell**: single-instance, lifecycle (§5),
   full-renderer-with-flag load, attachment to an existing conversation.
3. **P-C — Workspace surface**: states, activity line, questions, approvals
   with Review-action panel, steering composer, Stop / Open in Continuum.
4. **P-D — Casual surface** and mascot mode (promoted mascot, expressions).
5. **P-E — Folder rules, plus/retarget control, short-response feature,
   focus polish.**

## 11. Acceptance checklist

- [ ] One companion max; second open request focuses/retargets.
- [ ] Real app close closes the companion; tray-hide does not; no zombie
      process in either path (Linux first, then win/mac).
- [ ] Attached conversation is the same identity in both windows; main-window
      tab switch does not retarget.
- [ ] Steering from either composer lands in the one queue; late steering
      shows as queued/unsent, never vanishes.
- [ ] Approvals raised by the main window appear in the companion; decisions
      route through the main process against the owning run.
- [ ] Mascot mode shows expressions per state; never steals focus.
- [ ] New-chat-from-companion files into Floating folder; tied chats never
      move folders.
- [ ] Short preview rides the same request; full answer stored; no second
      stored message; instruction toggle lives after the cache breakpoints.

## 12. Sequencing with other work

- Land **after** the work order's P0 (cache seams + stable tools prefix): the
  companion inherits cache stability instead of fighting it, and §3's toggle
  churn is already confined by the relocated breakpoints.
- Shares `src/main/toolPermissions.js` / `toolApprovalQueue.js` edits with the
  cross-platform handoff (profile-set changes) — serialize those files.
- The work order's P4 shell-hang fix should land first: the companion's
  activity line renders through the same command pipeline, and unbounded
  `recovery_pre_capture_ms` would make the companion look frozen.

## 13. Files referenced (verified)

- [src/components/mascot/FloatingMascot.jsx](../src/components/mascot/FloatingMascot.jsx) — existing mascot overlay
- [src/lib/mascotActivity.mjs](../src/lib/mascotActivity.mjs) — renderer-local activity store
- [src/main/runSteering.js](../src/main/runSteering.js) — steering queue (reuse)
- [src/main/toolApprovalQueue.js](../src/main/toolApprovalQueue.js) — sender-bound approval queue (extend via main-process mediation)
- [src/main/localTaskBackground.js](../src/main/localTaskBackground.js) — tray/close semantics
- [src/main/turnDigest.js](../src/main/turnDigest.js) — activity classification + redaction
- [src/components/ChatHistory.jsx](../src/components/ChatHistory.jsx) — folder system (reuse)
- [main.js](../main.js) — window creation, `window-all-closed`, `before-quit`
