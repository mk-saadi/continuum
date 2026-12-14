# Built-in browser rollout

## Phase 1: manual browser foundation

Implemented an optional right pane opened from the globe button in the chat header.
Includes HTTP/HTTPS navigation and search, tabs, back/forward, reload/stop,
external-browser handoff, split resizing, expansion, and hide/reveal.

Pages run in sandboxed WebContentsViews without the app preload or Node access.
The persistent `continuum-browser` partition preserves cookies, localStorage,
and IndexedDB using normal Chromium rules. sessionStorage stays tab-local.
Tabs survive hiding the pane, but tab URLs and selection are not yet restored
across application restarts. Existing website storage survives tab closure.

Native surfaces hide while an app modal is present. Pages remain alive while
hidden; this is not a guarantee of CPU suspension. The existing preview modal
and Playwright integration are retained. Downloads and website permission
requests are denied in this phase pending explicit UI/agent handling.

Validation: production build, browser URL tests, existing local viewer tests,
and isolated Electron integration covering actual viewports, hide/reveal,
sandbox isolation, shared cookies/localStorage, independent sessionStorage,
screenshots, and tab destruction. The integration uses a disposable profile
and local HTTP fixture. Full Continuum visual acceptance remains to be checked.

## Phase 2: direct agent control

Implemented one native `browser` tool for the main agent in Casual and Workspace
chats. It supports tab listing/open/close, URL navigation and history, bounded
loaded-page inspection, element and screenshot-coordinate clicks, text input,
select controls, keyboard keys, scrolling, screenshots, and fixed CSS viewports.
Tab ownership is enforced in the backend against the tool's bound session;
model arguments cannot override the owning chat. The React pane lives inside
TabProvider and restores each chat's selected browser tab during chat switches.
Website storage remains shared through the existing persistent browser profile.

Agent operations never open the pane or select a different displayed tab.
Active hidden pages are rendered outside the clipped host window for reliable
layout/input/capture, then hidden and throttled again when the operation ends.
This does not eliminate page rendering costs during automation. An activity
button reveals the pane; Take control interrupts pending work for that tab,
and only the user's Allow agent control action releases the hold.

Fixed viewports use Chromium device metrics in CSS pixels (240–2560 each side),
scaled for presentation without changing layout width. Hidden captures retain
exact viewport dimensions. Element references carry inspection/document IDs;
coordinate clicks require a recent screenshot ID and matching document,
observed DOM/layout state, scroll position and viewport. Reference checks do
not provide a transactional guarantee against all possible page changes.

Screenshot reliability follow-up: capturing an image no longer fails because
an unrelated DOM mutation or equivalent framework rerender occurred. Capture
and coordinate-click validation are separate. Visible element meaning/geometry
is compared instead of transient DOM node identity; hidden bookkeeping does
not invalidate coordinates. A capture during an actual document/layout change
still returns its image, with `coordinate_clickable:false` and no screenshot ID.
The agent is directed to inspect an element rather than repeat screenshots.
Local Electron regressions reproduce the original PAGE_CHANGED error with the
old guard, then verify repeated hidden/visible captures, equivalent rerenders,
coordinate input, and rejection of genuinely stale geometry with the fix.

Inspection defaults to the loaded page, including offscreen controls (8000 characters / 150 lines per response). Use scope:viewport for screen-only inspection, a short query for label matching, and next_offset/offset to continue bounded results. Ref actions reveal offscreen targets automatically, including nested horizontal scroll areas. Hidden/inert controls and virtualized or not-yet-loaded content are excluded. Text inspection includes semantic labels, link destinations, field values excluding passwords, and toggle/selection states. Models without confirmed image support receive text/ref inspection instead of image payloads on screenshot requests; screenshots are not required for normal navigation.
Cross-origin frame and shadow-root element inspection is not yet implemented;
the tool reports iframe presence rather than pretending to inspect its contents.
No arbitrary page JavaScript or file transfer is exposed to the agent.
Read Only permits inspection/navigation; click/type/select/press are blocked.
Ask for Approval uses the existing approval flow; Workspace Write and Full
Access follow the existing bundled-browser interaction policy. Live permission
revision checks, cancellation and session-deletion checks surround operations.
Owned sandbox localhost navigation reuses preview resolution/authentication.

Validation includes native dispatcher/schema/permission tests, a real React
pane fixture with the Electron bridge, and real Electron browser automation
against a disposable local form: hidden input/selection/clicks, exact desktop
and mobile screenshots, scaled presentation, chat isolation, stale references,
takeover, cancellation, permission revocation and cleanup. These fixtures do
not establish acceptance in the user's running app or with a live model.
The production build and focused regression tests pass. Broader Casual approval
and prompt correctness tests have pre-existing failures reproduced with the
original policy/prompt modules; the prompt-budget repeatability test also has
an unrelated variable-byte result. The prompt growth audit itself passes.

Crew/subagent tools are intentionally unavailable until Phase 3. The existing
preview modal and Playwright path remain available until Phase 4.

### Interaction and presentation performance follow-up

The pane stays mounted across show/hide. Renderer layout messages are deduplicated,
and the global observer filters out unrelated chat DOM changes; native bounds,
visibility and viewport emulation also skip redundant updates. The controlled UI
fixture now measures zero presentation IPC calls for twelve unrelated chat DOM
updates (previously twelve). This proves removal of that overhead, not a measured
end-to-end speedup in the user's live conversation.

Input actions wait briefly for bounded page settling and return updated text,
refs and snapshot_id directly. An observation failure after input is reported as
action_completed with guidance to inspect before retrying, avoiding duplicate
submissions. Permission revocation and cancellation still reject the operation.

An ephemeral live card sits below the active conversation while its browser tab
is not displayed. It opens that tab when clicked. Compositor captures are JPEGs
capped at 720px wide, with at most one capture in flight, unchanged-frame
suppression, and 220ms active / 520ms idle pacing. Intersection and document
visibility stop capture when the card is not visible. These UI previews never
enter model messages or persisted tool results. Access is restricted to the
owning chat. The page shows an isolated-world, pointer-events:none agent cursor
for clicks, typing and selection, which also appears in preview captures.

Validation covers retained pane identity, live preview frames and stop behavior,
preview-to-tab handoff, cross-chat capture rejection, redundant layout counts,
post-action references, page cursor presence, and existing browser regressions.

### Full-height desktop presentation, zoom, and takeover

The default desktop width stays 1280 CSS pixels, while the visible page height
is derived from the full native surface height and its presentation scale.
Explicit custom tool viewports retain their requested width and height.
Ctrl+wheel and Ctrl+plus/minus change layout width and reflow the site, with
bounded minimum-width fitting to avoid horizontal overflow. Ctrl+0 resets zoom.
A zoom percentage reset control is available in the single-line toolbar.

While an agent action is running on a tab, a separate transparent native input
shield covers that website. Idle tabs remain interactive and hide takeover. Its centered Take control button appears on hover;
keyboard input to the guest is blocked while agent control remains enabled.
The shield is outside the page and its screenshots. Only its own validated
main-frame sender can request takeover. Taking control interrupts the tab's
agent job, hides the shield, and enables website input and zoom shortcuts.
Allow agent control permits the next agent action; the shield appears only during activity. Modal and hidden-tab presentation
hide both surfaces; closing the tab closes its shield too.

### Width fitting and desktop default

New tabs use a 1280 × 900 CSS-pixel viewport, scaled into the pane; agent
screenshots retain the complete viewport width. Custom dimensions remain
available. Fit pane now detects desktop minimum-width overflow and scales the full layout down
in bounded steps, following OpenGhost's fitting behavior, without changing website styles or hiding
horizontal overflow. Resizing and navigation recheck fitting. Scaled screenshots
use CSS-coordinate CDP capture so their right edge and click coordinates agree.
A real Electron wide-page fixture verifies no horizontal overflow, visible and
hidden screenshot dimensions, and a successful right-edge coordinate click.

## Phase 3: concurrent workers

Agent-owned tabs with concurrent work in different tabs, one controller per
tab, backend ownership checks, no reliance on global input focus, cancellation
and cleanup. Respect worker profiles and tool permissions. Integrate crew and
subagent activity links without requiring activity modals to stay open.

## Phase 4: preview migration and lifecycle polish

Move localhost and generated HTML entry points into browser tabs while keeping
their authorization and isolation. Retire the old modal only after parity.
Add lazy tab restoration, site-data management, upload/download handling,
and measured inactive-tab lifecycle policies. Retire duplicate default
Playwright browsing only after the required workflows are covered.

Expanded default desktop views grow their CSS width beyond 1280 as needed,
using scales no greater than 1. Pending presentation updates recheck the latest
bounds after completion, including rapid resize changes. Layout caching is
invalidated by navigation and background metric overrides.

### Selected-tab context and reload restoration

Browser tab listings include active_tab_id and an active flag, independent of
list order or pane visibility. The renderer reports the selected tab even while
hidden. Session prompts include that chat's selected URL/title/tab ID as
untrusted metadata; browser instructions target that tab for “this website” and
preserve other tabs unless the user requests otherwise.

Open tab URLs, chat ownership, selected tabs, viewport mode, and zoom are saved
atomically in browser-tabs.json under Electron userData. App reload/exit flushes
metadata before closing native views. Restoration validates entries and restores
background tabs lazily; explicit closes remove entries. Cookies/localStorage
continue using the persistent browser partition. Live DOM, scroll positions,
and sessionStorage are not serialized; restoration reloads the saved URL.
A real Electron reload fixture verifies tab ownership, selected-tab restoration,
and exclusion of explicitly closed tabs.

### User context menu and downloads

Right-clicking a website offers context-dependent link/image/media actions,
copy/cut/paste/select-all, history navigation, reload, and Inspect element.
New-tab actions select the new tab in its owning chat. Media resources can be
saved and linked files downloaded. Every download uses Electron's native Save
As dialog with a suggested filename; no automatic save path is assigned.
Downloads from unrelated WebContents are rejected. The menu is unavailable
behind the active agent input shield until user takeover. These user-facing
downloads supersede phase 1's blanket download denial; agent file-transfer tools
remain outside the phase-2 scope. Streaming/protected media is not converted
into standalone video files by this menu.

### Chat-content browser dock

The browser provider remains at app scope for persistent tab state, but its UI
is rendered by the active chat's BrowserDock below PageChrome. Titlebar, app
tabs, and the chat/model header retain full width. The default split remains
60/40 and the browser stays on the right. Expansion fills only the chat content
area. Inactive chats and utility pages hide the native surface. Electron layout
checks cover header bounds in split and expanded modes alongside modal layering,
reload restoration, resizing, live previews, and agent interaction.

### Focus-scoped browser shortcuts

Browser chrome reuses the tab shortcut matcher and configured bindings. Native
website and takeover-shield keyboard events route through validated host-owned
bindings to the renderer, preventing app-tab and website handling of those keys.
Ctrl+T creates a browser tab, Ctrl+W closes the selected browser tab,
Ctrl+Shift+W closes this chat's browser tabs, and Ctrl+PageUp/PageDown cycle them.
Ctrl+Tab/Shift+Tab aliases follow the existing tab-binding override rules.
Outside browser focus, app-tab shortcuts retain their normal behavior.
Show / hide browser is configurable in Keyboard shortcuts, default Ctrl+Shift+B,
and also works with native website focus. Shortcut recorder events are excluded.
