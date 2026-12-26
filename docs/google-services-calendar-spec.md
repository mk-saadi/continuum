# Continuum — Google Services Integration + Local Calendar Spec

Date basis: 2026-12-26. Build spec for an extended agent session. Product
decisions were agreed with the owner in design review; codebase claims below
were verified against the current tree. This is new implementation, not a
report of completed work.

Companion documents: `docs/floating-window-spec.md`,
`docs/claude-session-work-order.md`, `docs/CROSS-PLATFORM-HANDOFF.md`.

---

## 1. Product definition

Two features that share one calendar surface:

1. **Google services integration** — the app connects to the user's Google
   account via OAuth and exposes native agent tools for **Calendar, Gmail,
   Drive, and Docs**. The user provides OAuth credentials, registers once,
   and toggles each service on or off. Beside each service toggle is an
   **Ask / Always allow** choice controlling whether the agent needs
   confirmation before executing that service's tools.
2. **Local calendar** — a full calendar page (like the Engine page) that
   works **without any Google connection**, holding local events and tasks
   with recurrence. Google Calendar sync is an additive layer on top, never a
   prerequisite.

The agent acts on the user's behalf through these tools: "any new mail?",
"send a mail to this address", "create this doc in Drive", "add this event
to my calendar" become tool calls, not manual instructions.

## 2. OAuth flow (corrected design)

The app never sees or stores the user's Google password. Flow:

1. **User setup** (one-time, in Settings → Google Services — new page modeled
   on [CloudProviderSettings.jsx](../src/components/CloudProviderSettings.jsx)):
   - Create a Google Cloud project, enable the Calendar/Gmail/Drive APIs,
     create an **OAuth client (Desktop type)**.
   - Paste **Client ID + Client Secret** into the app.
2. **Register/Connect** click → the app starts an ephemeral loopback HTTP
   listener (`http://127.0.0.1:<ephemeral-port>`, same art as the local API
   server and [appBrowserRouting.js](../src/main/appBrowserRouting.js) socket
   server) and opens **Google's consent page in the system default browser**
   via `shell.openExternal`. **Never the built-in browser** — Google blocks
   embedded browsers on sign-in (`disallowed_useragent`); this is the classic
   Electron OAuth failure mode.
3. User logs in **on Google's own page** and approves the requested scopes.
4. Google redirects to the loopback URL with an authorization code; the app
   exchanges it for tokens (short-lived access ~1h + long-lived refresh).
5. Tokens + client secret are stored via Electron `safeStorage`
   (`encryptString`/`decryptString`, backend check + `basic_text` guard) —
   same pattern as [configStore.js](../src/main/configStore.js). Access
   tokens refresh silently via the refresh token.

**Testing vs Production (owner decision, surfaced in UI):** Google Cloud
projects in "Testing" consent mode issue refresh tokens that **expire after
7 days** — weekly re-consent. The setup UI and app-guide must tell users
plainly: *if you seriously want to use these Google features, publish the
consent screen to Production* (unverified apps show a one-time warning but
get permanent tokens). Testing mode is acceptable for a quick trial. This is
a Google policy, not an app bug.

**Scopes per service (least privilege first):**

| Service | Scopes | Covers |
|---|---|---|
| Calendar | `calendar.events` (read + write) | List/create/edit/delete events |
| Gmail | `gmail.readonly` + `gmail.send` | "Any new mail?", read a message, send mail |
| Drive + Docs | `drive.file` (default) | Create/read/modify **app-created** files and Docs; "create this doc in Drive" |
| Drive (optional) | full `drive` | Read **arbitrary existing** Drive files — a separate, explicit opt-in because it widens the consent screen |

Docs rides Drive scopes: "create a doc" = create a file with the Google Docs
MIME type via the Drive API. One scope group covers both, so the service
toggles are Calendar / Gmail / Drive & Docs.

**Disconnect** clears tokens from safeStorage and disables the service
toggles. A **Reconnect** path handles expired/revoked refresh tokens with a
clear message (401/invalid_grant → prompt re-consent, never a silent loop).

## 3. Settings page + per-tool permission model

New settings section (page within Settings), following the existing modal
pattern in [SettingsModal.jsx](../src/components/main-app/SettingsModal.jsx):

```
Google Services
  Client ID        [__________]
  Client Secret    [__________]
  [ Connect Google Account ]   ← starts OAuth; shows connected account email
  ┌─────────────────────────────────────────────────┐
  │ Calendar      [toggle]  Ask ⃝  Always allow ⃝     │
  │ Gmail         [toggle]  Ask ⃝  Always allow ⃝     │
  │ Drive & Docs  [toggle]  Ask ⃝  Always allow ⃝     │
  │   ☐ Also allow reading existing Drive files (full drive scope) │
  └─────────────────────────────────────────────────┘
```

Permission semantics (owner design):

- **Per-service toggle**: off → the service's tools are hidden from the model
  (invisible, per the gating pattern in
  [promptBuilder.js](../src/main/promptBuilder.js) `getToolContext` — same as
  `web_search` without a provider, media tools without a media model).
- **Ask**: each tool call routes through the existing approval queue
  ([toolApprovalQueue.js](../src/main/toolApprovalQueue.js)) with a normal
  approval card naming the exact action ("Send email to X", "Create event Y
  on Dec 30 at 15:00"). The user can additionally choose *remember for this
  chat/project* via the existing remembered-rules machinery
  ([rememberedToolRules.js](../src/main/rememberedToolRules.js)) so a
  session-level allowance emerges from approvals, consistent with current UX.
- **Always allow**: calls execute without a prompt. Recommended defaults:
  reads **Always allow**; writes (send mail, create/modify/delete events and
  files) **Ask** — the user can loosen per service.
- The settings-level choice is persisted as data and flows into
  `evaluateTool` facts (like `bwrap_workspace` does today) — enforcement
  lives in [toolPermissions.js](../src/main/toolPermissions.js), not in the
  renderer. Google tools carry their own small icons on approval cards.

Deletion/irreversible actions (delete event, delete file, trash mail) follow
the existing safety-guard patterns regardless of Ask/Always allow.

## 4. Native agent tools

House style: consolidated family tools with `operation` enums
([consolidatedTools.js](../src/main/consolidatedTools.js)), schemas slimmed
per the work-order token budget, activation-gated per the profile system.

**4.1 `calendar` (local — always available, no Google needed)**

Operations: `list` (range: from/until, filters), `create` (title, start/end
ISO or all-day, repeat rule, reminder minutes, tag), `update`, `delete`,
`complete` (tasks), `overdue` (list), `search` (text query over entries).
Recurrence reuses [scheduleCalc.cjs](../src/lib/scheduleCalc.cjs) semantics
(daily/every_n_days/weekdays/weekly/monthly — map to RRULE-style internally).
Plain-language time parsing is the agent's job ("next Tuesday at 3" → the
agent resolves the date via the temporal anchor and sends ISO values).

**4.2 `google_calendar` (gated: Calendar toggle)**

Operations: `list` (time range), `create`, `update`, `delete`, `sync`
(trigger a pull/push sync), `status` (connection + last sync). Events synced
from Google are displayed with a source chip and are editable; local
round-trip conflicts follow last-writer-wins with a visible sync state on
the entry.

**4.3 `gmail` (gated: Gmail toggle)**

Operations: `unread` (count + senders/subjects of recent unread), `list`
(query + max results), `read` (one message id → headers + body, bounded),
`send` (to, subject, body; plain text first). Scope is read+send only —
no labels, drafts, or thread mutations in v1.

**4.4 `google_drive` (gated: Drive & Docs toggle)**

Operations: `list`/`search`, `create_doc` (title + initial Markdown → Docs
file), `read` (export text of an app-created file; arbitrary files only with
the full-drive opt-in), `update` (append/replace content), `share_link`
(get link for one file). No upload of local binaries in v1.

All four families: results are untrusted data (existing rule); secrets are
never echoed back (redaction via [secretRedaction.cjs](../lib/secretRedaction.cjs));
every operation reports the acted-on resource clearly.

**Cache discipline (from the work order):** toggles and connect/disconnect
change the visible tool set — apply at a **request boundary** (never
mid-run); token refreshes are invisible to the tools array and harmless.
The schemas of these four families must be written slim from day one
(work-order 4.5 budget: the six bloated schemas are the cautionary tale).

## 5. Local calendar page (UI spec)

A dedicated page, peer of the Engine page
([EnginePage.jsx](../src/components/EnginePage.jsx)): opened from its own
sidebar row, rendered in place of the chat. **The visual/layout reference is
OpenGhost's calendar** (`/home/mk_saadi/projects/persona-projects/OpenGhost`:
`calendar.js`, `calendar.css`, `calendar-hand.js`, `calendar-core.js`,
`calendar-store.js`) — survey below; Claude builds Continuum's own logic per
this spec, in Continuum's design language (Tailwind/CSS variables), not a
copy-paste of OpenGhost code.

**Layout & views (from the reference):**

- **Header**: calendar mark (accent color) + large title + contextual
  subtitle at left; tools at right — segmented **view switcher with a
  sliding plate** under the active view, a **Today** pill, round **prev/next**
  step buttons, a **feeds/sources** button (cloud icon; here: Google sync
  status + connection), and an emphasized round **+ Add** button.
- **Five views**: Day · Days (3) · Week · Month · Tasks. View persists in
  local storage; `1–5` keyboard shortcuts switch views; arrows step, `T`
  jumps to today, `Esc` closes the page.
- **Day view**: horizontal **strip of 14 days** (date number + weekday,
  busy-dot under days that have entries, a rounded **selection plate** that
  slides between days); for today, a locally-computed **brief line** with
  count badges ("Good morning — 2 events, 1 task, 2 important"); an
  **Overdue** group with a "carry to today" action; then the day's entries
  as rows — task **ring** (tick to complete) or event **dot**, title, meta
  line (time span, "in 20 min" chip while soon, repeat icon, tag chip,
  place, agent glyph for agent-made entries).
- **Days/Week views**: hour-scale grid (~56px/hour), one column per day;
  column heads with weekday, date, and a **day-load ring** (share of the
  waking day booked); an **all-day lane** on top; a **now-line** in today's
  column with current time chip, ticking every ~30s; overlapping entries get
  side-by-side lanes; an **undated tasks tray** (inbox) on the right.
- **Week view**: seven card columns (Monday first) — each day's head plus
  its entries as cards.
- **Month view**: six-week grid (42 cells from the Monday before the 1st);
  per cell: day-number button (click → Day view), up to 3 entry **chips**,
  **"+N more"** overflow to Day view; out-of-month and weekend cells tinted;
  today highlighted.
- **Tasks view**: grouped sections — Undated (inbox), Overdue (with carry),
  Today, Tomorrow, each following day (two weeks), Later — each with open
  count, tasks as rows with due state and completion rings.
- **Interactions** (reference level): click a day/task ring to complete;
  **drag** entries between times/days and **stretch** to resize in grid
  views (15-min snap); double-click empty grid to create in place; type new
  entries in plain words ("lunch with Sam Friday 1pm") into a quick-add
  field near the Add button; an **entry card popover** with details, edit,
  delete, repeat summary, reminder choice, tags; **reminders** as in-app
  toasts for upcoming entries with reminders while the app runs.
- **Motion language**: entries **morph by identity** between views (an
  entry visibly moves from its old position to the new one; agent-made
  changes take an arc so the eye follows); day numbers **roll over** when
  the strip shifts; the selection and switcher plates slide on springs;
  all animation respects `prefers-reduced-motion`.
- **Visual language**: cap-height-centered labels, tabular numerals,
  hairline separators, soft plate/card surfaces, one accent color for
  "today/calendar", tag chips in a small tone palette, glass-style popovers.
- **Sidebar row**: its own entry (like Engine/Tasks rows) with a **live
  today-count** badge; an icon **flight animation** from the sidebar row to
  the page title on open.

**Continuum-specific requirements on top of the reference:**

- Calendar page + sidebar entry live in the **renderer** (React), with the
  event/task store in the **main process** (new SQLite tables: entries,
  tags, sync state) accessed via IPC — consistent with every other store,
  and required for agent tools (main-process tools) and the floating-window
  broadcast to share one source of truth.
- **Google-synced entries** carry a source chip (e.g. "Google") in every
  view; sync status shown per entry when a round-trip is pending/conflicted.
- **Agent-made entries** are marked (glyph/tooltip "added by agent") — the
  agent is a first-class writer to the local calendar via the `calendar`
  tool, and the page reflects who changed what.
- Reminders fire only while the app runs (tray included); they never spawn
  OS notifications without consent. No background OS scheduler in v1 —
  the existing scheduled-tasks system stays separate.

## 6. Where things live (implementation map)

| Piece | Location (new unless noted) |
|---|---|
| OAuth flow (loopback listener, consent open, token exchange/refresh) | `src/main/googleAuth.js` |
| Token/secret storage | `src/main/configStore.js` pattern (`safeStorage`) |
| Settings page | `src/components/main-app/settings/GoogleServices.jsx` (new panel in [SettingsModal.jsx](../src/components/main-app/SettingsModal.jsx)) |
| Service clients (Calendar/Gmail/Drive REST via existing `undici`/fetch) | `src/main/google/` (no heavy `googleapis` dependency; `google-auth-library` optional — prefer a small hand-rolled token refresher) |
| Native tools | `src/main/tools/googleTools.js` + family definitions; registration in [agentTools.js](../src/main/tools/agentTools.js) + [consolidatedTools.js](../src/main/consolidatedTools.js); visibility gating in [promptBuilder.js](../src/main/promptBuilder.js) `getToolContext` |
| Per-service Ask/Always-allow enforcement | facts into [toolPermissions.js](../src/main/toolPermissions.js) `evaluateTool` + [toolApprovalPolicy.js](../src/main/toolApprovalPolicy.js); approval cards via existing queue |
| Calendar store + recurrence | `src/main/calendarStore.js` + [scheduleCalc.cjs](../src/lib/scheduleCalc.cjs); new SQLite tables |
| Calendar page + sidebar row | `src/components/CalendarPage.jsx` + App wiring (Engine page precedent) |
| System prompt mentions | [baseSystemPrompt.js](../src/main/baseSystemPrompt.js) audit in the same change (tools described only when visible; per the work-order invariant) |

## 7. Testing & acceptance

- OAuth: mock-token happy path + 7-day-expiry messaging + revoked-token
  disconnect flow; loopback listener rejects non-`127.0.0.1` origins and
  closes after one code.
- Tools: family `operation` dispatch tests; Ask vs Always-allow enforcement
  (ask → approval card rendered; always → executes; off → tool invisible to
  the model); every write action shows the acted-on resource in the result.
- Calendar: recurrence expansion unit tests (reuse scheduleCalc fixtures);
  view rendering smoke tests (five views, today highlight, overflow); agent
  `calendar.create` → entry visible in page; morph/drag optional in tests,
  required in manual QA.
- Cache regression: toggling a service between requests never mutates the
  tools array mid-run (work-order invariant); assert stable wire bytes for
  unchanged settings.
- No Google connection: calendar page fully functional (create/edit/
  complete/recur/reminders in-app) with zero network.

## 8. Sequencing

- Independent of the floating-window spec except one seam: both broadcast
  through the main process — build Google tools + calendar store
  **main-process-first** so the floating window later renders the same
  events without a second store.
- Tool-schema slimming (work order 4.5) first or together: the new families
  must land slim, not bloat the catalog after it was just budgeted.
- Shares `getToolContext` / `baseSystemPrompt.js` edits with the profiles
  work (work order P1) — serialize those files.

## 9. Reference file pointers (OpenGhost calendar)

For visual/layout reference only — **do not copy code** (different stack:
vanilla JS/CSS vs Continuum's React/Tailwind):

- [calendar.js](/home/mk_saadi/projects/persona-projects/OpenGhost/calendar.js) — page structure, five views, header, animations
- [calendar.css](/home/mk_saadi/projects/persona-projects/OpenGhost/calendar.css) — visual language, tokens, container queries
- [calendar-hand.js](/home/mk_saadi/projects/persona-projects/OpenGhost/calendar-hand.js) — interactions, popovers, reminders
- [calendar-core.js](/home/mk_saadi/projects/persona-projects/OpenGhost/calendar-core.js) — date math (Continuum: use scheduleCalc instead)
- [calendar-store.js](/home/mk_saadi/projects/persona-projects/OpenGhost/calendar-store.js) — store shape (Continuum: main-process SQLite instead)
