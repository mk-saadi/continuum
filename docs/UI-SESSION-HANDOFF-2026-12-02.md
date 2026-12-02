# Continuum UI session handoff

Updated December 2, 2026. Repository: `/home/mk_saadi/projects/persona-projects/llm-electron`.

Read this after [UI-DESIGN-HANDOFF.md](UI-DESIGN-HANDOFF.md) and [SKEU-REDESIGN-HANDOFF.md](SKEU-REDESIGN-HANDOFF.md). This document records the subsequent sidebar/chat/modal/composer/Spotlight/chart work and supersedes conflicting older descriptions of those areas. It records decisions and implementation, not authorization to redesign unrelated components.

## Neumorphism removal (December 2)

- Available styles are now Flat and Skeu. Neumorphism's stylesheet and scoped overrides were removed; shared `material-*` hooks and Flat/Skeu geometry remain.
- Flat is the default. Saved Neumorphism, Material, and unknown preferences migrate to Flat in both the pre-paint boot script and runtime store. Existing Flat/Skeu preferences remain supported.
- Settings and Spotlight no longer offer Neumorphism. The replacement style has not been implemented.

## Resume safely

- Inspect current source, applicable instructions, and `git status` before editing. Preserve unrelated work. UI changes from this session may already be committed; do not assume that the session's file inventory equals the current diff.
- At handoff time, the visible dirty files were background-command/backend files and their tests. This handout does not evaluate or authorize changing those edits.
- Continue from the user's next specific request. Do not restart the visual redesign or change an appearance without authorization.
- Theme supplies colors; UI style supplies material and geometry. Reuse semantic tokens and shared classes.
- Use `ui-radius-control`, `ui-radius-surface`, `ui-radius-round`, etc., or their CSS variables. Do not add fixed `rounded-*` utilities or component-specific numeric corner sizes. Current Skeu control/surface tokens are 3px/6px; those values belong in `radius.css`.
- Most visual changes below are Skeu-only. Explicit cross-style changes are identified separately.
- No commit, push, or live-app restart was performed by this agent as part of these UI requests. Inspect Git to establish current commit state.

## Shared classes: what to use where

| Class / source | Use |
| --- | --- |
| `.sk-surface-panel` in `src/styles/skeu-surfaces.css` | Matte cards and ordinary panels. Supplies `--sk-panel-face` and `--sk-panel-depth`, including light-theme variants. |
| `.sk-surface-floating` | Dialogs/popovers with matte grain, an opaque material and floating depth. Headers can remain transparent to show the shell material. |
| `.sk-surface-inset` | Recessed lists, grouped settings and nested command records. Avoid stacking raised cards inside raised cards. |
| `.sk-surface-output` | Solid Engine-log/tool-output reading surface: `var(--terminal)`, semantic border, control radius, **no inset shadow or grain**. Currently applies in Skeu. |
| `.sk-hover-surface` | Quiet row lighting. Use for navigation/suggestions/options rather than secondary or primary buttons where specified. |
| `.sk-button`, `.material-control`, `.ui-secondary-button` | Shared control hooks. Skeu key material is in `skeu-buttons.css`; Flat secondary controls use `.ui-secondary-button`. |
| `.tool-tab-content` | Shared boundary for all tool detail tabs. Owns the reading surface and scroll viewport in Skeu. |
| `SettingsCard` / `.settings-card` | Settings sections; the Settings modal aliases these to the shared matte panel material. |

`src/assets/textures/skeu-matte-grain.png` is the existing grain asset. Do not put texture behind code, terminal output, or the composer writing area.

CSS ownership:

- `src/styles/skeu-surfaces.css`: material roles plus consumer aliases for the updated pages, modals, sidebar and composer.
- `src/styles/skeu-buttons.css`: shared button construction, softened light secondary seams, selected tabs and combined viewer-tab surfaces.
- `src/styles/skeu-chat.css`: tool detail layout, transparent collapsed tools, quiet thoughts, one shared tool scroll viewport.
- `src/styles/appearance.css`: cross-appearance overrides, modal/sidebar geometry hooks and fades; older rules can compete with new material rules.
- `src/styles/shared-ui.css`: shared geometry, code-header stickiness, Settings/Project Skills layout, Spotlight empty state.
- `src/styles/radius.css`: appearance-dependent corner tokens.
- `src/components/modernComposer.css`: composer layout and global focus-outline suppression.
- Component CSS: `chat/toolCalls.css`, `chat/previewModal.css`, `chat/backgroundCommands.css`, `main-app/casualEmptyState.css`, `interactiveChart.css`, and `styles/app-toast.css`.

Check the full cascade, including `skeu.css` and `skeu-kit.css`, before adding another override. Earlier bugs were caused by old hover/focus rules restoring or removing material.

## Sidebar, workspace and file viewer

- Skeu left navigation covers casual history, workspace history, and workspace file-tree views. Flat's existing treatment was to be preserved.
- Removed the redundant workspace-name button above the file tree from the app, not just Skeu.
- Projects overview and single-project workspace panels were migrated to the matte material family.
- File viewer controls were updated, including a circular close button.
- **Two different fades must not be confused:** the app header's fade must not spill onto the file viewer, but the file viewer's intentional fade below its own controls/editor toolbar must remain.
- Related sources: `Sidebar.jsx`, `ChatHistory.jsx`, `WorkspaceFiles.jsx`, `ProjectsView.jsx`, `ProjectWorkspace.jsx`, `projects.css`, `appearance.css`, and `skeu-surfaces.css`.

## Chat, thoughts and tool calls

- Both casual and workspace chat use the shared Skeu material hooks. The assistant reading area stays quiet.
- Message action footers must remain initially hidden and appear on group hover/focus. Existing touch fallback remains. Do not permanently expose them while restyling buttons.
- Thought and operations summaries have **no hover material**. Open thought text sits directly on the conversation background without a card/border/shadow.
- Collapsed tool calls are transparent, without a Skeu panel or raised hover treatment. Expanded tools use the matte panel material.
- Result, Arguments, Raw JSON, and write-tool Content/Details share the same reading-area material.
- The Skeu `.tool-tab-content` owns `max-height: 360px`, overflow and padding. Nested renderers must not introduce another bounded scroll viewport. In particular, `.tool-subagent-summary` has its legacy max-height/overflow disabled inside this boundary.
- Padding must scroll with the content. Fixed padding around an inner scroller caused black bars at the top/bottom; increasing height alone is not the fix.
- Keep space below tool tab buttons. Selected detail tabs use secondary key material; preserve shared segmented-tab sliding transitions elsewhere.
- One Copy action lives in the tool toolbar. Removed redundant Copy output/Copy error actions from the reading area. Top-level copying preserves full recorded output rather than only the displayed page.
- `ToolContentActions.jsx` provides a context/portal for pagination and related actions to the toolbar. Rendered result/text areas should contain findings, not duplicate action buttons.
- Subagent activity is an accessible activity **icon** beside Copy, not a text button above the result.
- `toolDisplay.mjs` normalizes complete, repeated and partially clipped truncation notices to one `[Summary truncated in chat]`. Stored full content is unchanged. Applies to subagent/delegation/page-extraction previews.

Main sources: `ChatMessage.jsx`, `MessageActions.jsx`, `ThoughtBlock.jsx`, `chat/WorkspaceTimeline.jsx`, `chat/ToolEventCard.jsx`, `chat/ToolResultViews.jsx`, `chat/ToolContentActions.jsx`, and `lib/toolDisplay.mjs`.

## Subagent transcript modal

- Uses `.sk-surface-floating`, quiet fixed chrome, and a scrolling transcript body.
- Preserve the 28px pointer-transparent fade below its header.
- Hide the redundant Completed label immediately beside the inner Sub-agent name, plus aggregate failed-tool counts in this modal. The modal header's overall status remains.
- Main-chat failure reporting is separate; do not globally hide individual failures or errors.
- Uses the same tool detail components and single toolbar Copy action as main chat.

## Localhost / HTML viewer

Sources: `chat/PreviewModal.jsx`, `chat/PreviewHost.jsx`, `chat/previewModal.css`.

- Matte floating Skeu shell, quiet header/footer, circular modal close control.
- Tabs now live **inside the header**, replacing the redundant title when multiple tabs exist; no second tab row.
- A tab label and its close icon share one visual surface but remain separate accessible actions. Do not nest buttons.
- Selected Skeu tabs use the secondary key material, not a primary gold button. Flat viewer controls use Flat secondary styling.
- The tab area flexes and scrolls horizontally; header actions remain reachable.
- Full view retains the header, tabs and actions. The maximize action becomes Restore preview size. Escape restores the normal size before closing. Footer/resize handle are hidden in full view.
- Embedded page content owns its own appearance. Do not apply app grain/fades over the website, or alter preview authorization/routing while styling this shell.

## Code blocks: system-wide behavior

Sources: `ChatMessage.jsx` and `shared-ui.css`.

- `.chat-code-header` sticks only when code has **more than 20 lines**, excluding a single trailing newline. Exactly 20 lines is not sticky.
- Keep Copy and Run HTML reachable while reading a long block. The sticky header is bounded by its code block and scrolls away at the block's end.
- `.chat-code-block` must not establish an overflow-hidden scroll container; horizontal overflow stays on the code body.
- `.chat-transcript-scroll` supplies `--code-header-top: -24px` to account for its vertical padding; other scroll parents default to 0. Recheck this if transcript padding changes.
- Header background must be opaque. No code should show through it or through a gap above the pinned header.
- Skeu code headers use the shared matte texture; code bodies remain solid.

## Composer and new-chat suggestions

- Skeu composer keeps a solid writing surface, soft semantic border, appearance-based radius and **`var(--sk-inset)` depth/highlight**.
- Explicit correction from the user: **do not remove the shadow, depth or relief highlights**. Keep them unchanged during idle, hover and focus.
- Remove the primary-colored focus outline from the composer in **all UI styles**. The Skeu focus border tint was also removed. Do not add a new glow/ring as a substitute.
- Keep button focus behavior separate. Keep drag-and-drop feedback.
- Existing action buttons/layout remain. The shared composer covers casual chat, workspace chat and the project starter.
- New-chat suggestion rows in `CasualSuggestions.jsx` use `.sk-hover-surface`; their radius uses the shared token.
- Beware the earlier `modernComposer.css` rule that reassigned `--sk-inset` and shared-ui hover rules that set `box-shadow: none`; competing rules caused the material to change on hover.

## Updated dialogs and notifications

- **Create Project:** `ProjectModal.jsx` now uses `.sk-surface-floating`, quiet header/footer and solid `.create-project-body`; form body scrolls on short windows while actions remain visible. Shared fields/buttons and creation/error behavior are preserved. Light/dark render, short-window and create success/failure checks passed. The older project modal test targets `dialog.project-dialog`; a temporary harness selector was updated to `dialog.create-project-modal` for verification.
- **Manage Project Skills:** `.sk-surface-floating`; 640px maximum width; skill list up to 420px high with independent scrolling; fixed header and import footer; existing buttons/checkboxes retained.
- **Model selector / Model load settings:** floating matte shells, matte rows/settings sections, quiet chrome. Model selector provider Reload models is an icon with a label/title and loading indicator.
- Model selector count badges use `.model-count-badge` + inset material. The loaded-model/unload chip is one real secondary button with a trailing X, not a clickable div containing another button.
- **Settings:** same dimensions as model selector: width `calc(100% - 24px)`, max-width 1000px, height/max-height 85dvh. Desktop sidebar is 224px (`sm:w-56`), widened from 192px by 32px. Skeu header/sidebar/sections/cards use updated materials. Small screens retain horizontal navigation.
- **Ordinary toast:** shared matte panel material, semantic severity stripe, token radius, no blur. Keep notification dismissal/timing.
- **Tool permission approval:** Skeu floating shell and shared output well; Flat solid raised shell, terminal-color details and secondary actions. Deny remains a plain text action. Preserve explicit decision, retry, busy state, isolation from ordinary notifications and Escape protection. Styling is not authorization to approve tools.
- **Background commands:** matte frame, inset status-striped records, quiet details, shared solid output surface, refreshed filter track and shared controls. Preserve status, stop, filtering and preview behavior. This handout covers presentation, not current backend command-lifecycle edits.

## Command Spotlight

Source: `CommandSpotlight.jsx`, `skeu-surfaces.css`, `shared-ui.css`.

- Floating matte shell with quiet header/footer and solid result canvas.
- Options use `.sk-hover-surface`; hover, active/click and keyboard selection share the same subtle row lighting. No primary/secondary key material on options.
- Reduced row vertical padding to 6px and description spacing to 2px.
- Empty message search and no-results states use an icon, heading and hint on a solid content area. Hide the empty listbox so it does not leave an empty strip above the status panel.
- Loading, errors, notices and pagination remain separate states. Preserve keyboard navigation, search, and command actions.

## Charts: system-wide, not appearance-specific

Sources: `InteractiveChart.jsx`, `interactiveChart.css`. All seven types remain supported: bar, line, area, pie, scatter, radar, candlestick.

- Replaced pastel defaults with eight stronger CSS-variable series colors. Light mode uses deeper tones; `data-theme-mode="dark"` uses brighter counterparts. Explicit valid series colors remain honored.
- Removed automatic line/area/scatter color darkening, which reduced dark-mode contrast.
- Legends sit below the chart canvas rather than consuming its plotting area.
- Standard plot height is 320px; radial height is `clamp(340px, 45vw, 440px)`. At <=480px, standard/radial heights are 280px/340px.
- Pie radius is 88%, centered vertically. Radar radius is 80% with label margins. Radar outlines are stronger with lighter transparent fills.
- Radar numeric labels are horizontal, use semantic readable text and a surface-colored halo, and are offset from category labels.
- Pie/radar legend toggles were checked; radar/scatter honor hidden-series state.
- **No click/focus outline on chart canvases or shapes**, across all UI styles. Keyboard interaction stays enabled. Legend buttons are outside `.chart-plot` and retain their separate focus behavior.
- Bar/candlestick tooltip cursor background uses `var(--text-primary)` at **0.045 fill opacity**, without a stroke. Do not restore Recharts' opaque gray hover column.

## Verification and known limits

- Production builds and `git diff --check` passed for the completed changes. No full test-suite success is claimed.
- Controlled Electron fixtures rendered real components with full production CSS in light/dark themes; relevant narrow layouts and interactions were checked. These are isolated previews, not blanket live-app visual acceptance.
- Specific passing checks included: tool tabs/Copy/pagination, one tool scroll viewport, plain thoughts, hidden message footers; viewer tabs/close/full-view/restore; code-header viewport/boundary and 20-line threshold; stable composer idle/hover/focus depth; Project Skills checkboxes/list scrolling; model load settings payload/persistence; toast dismissal; Settings dimensions/sidebar/tab switching; background-command filtering; Spotlight empty/no-results states; permission decision routing/retry/Escape/notification isolation; all seven chart render types and invalid-schema rejection; pie/radar legend toggles; 99 chart focus targets without outlines; real bar/candlestick hover opacity 0.045.
- Broader model-selector UI test stopped at its capability-editor count assertion. Broader Spotlight test stopped at its tasks-navigation assertion. These were reported, not resolved by expanding the visual work. Rerun/investigate against the current tree before assigning a cause.
- Some older UI harnesses need an esbuild `.png` file loader because shared controls import the grain texture. Temporary adapted harnesses were used rather than modifying unrelated tests just to run visual checks.
- Load both `dist/assets/index-*.css` and `App-*.css`. Missing styles produced misleading earlier fixture results. Include toast-library CSS when checking toast placement/animations.
- Use an isolated Electron preview rather than restarting the user's live app. This environment's default Electron sandbox can fail; elevated isolated rendering was used through the approved Electron command prefix.
- Temporary `/tmp` fixtures/screenshots/build logs may disappear. They are evidence aids, not durable product dependencies. Useful names: `chart-interaction-check.cjs`, `chart-upgrade-check.cjs`, `all-chart-types-check.cjs`, `settings-matte-check.cjs`, `spotlight-empty-check.cjs`, `approval-surface-check.cjs`, `composer-depth-check.cjs`, and `tool-single-scroll-check.cjs`.

## Suggested next-chat prompt

> Continue Continuum's UI work. Read docs/UI-SESSION-HANDOFF-2026-12-02.md and the linked earlier handoffs, inspect current source and Git status, and preserve unrelated changes. Reuse shared material/radius classes. Keep composer depth on hover, tool output to one scroll viewport, message footers hidden until hover, and chart interaction changes system-wide. Work only on my next specific request. Distinguish builds, controlled fixture checks and live visual acceptance.
