# Skeu redesign handoff

> Latest session continuation: [UI-SESSION-HANDOFF-2026-12-02.md](UI-SESSION-HANDOFF-2026-12-02.md). Read it for the subsequent chat/tool/composer/modal/Spotlight work and system-wide chart changes; it supersedes conflicting older notes about those areas.

Updated November 30, 2026. Repository: `/home/mk_saadi/projects/persona-projects/llm-electron`.

This records the subsequent Skeu redesign from the long UI conversation. Read it alongside `UI-DESIGN-HANDOFF.md`. Where they conflict, this document supersedes older descriptions of Skeu surfaces, buttons, form fields, tabs, and focus treatment. It records current implementation and user decisions, not authorization to redesign unrelated areas.

## Resume safely

- Inspect the current component, CSS cascade, and working tree before editing. Many files are modified and some new source files are untracked. Preserve accumulated and unrelated work; do not reset the checkout.
- Continue with the user's next specific request. Do not restart the design or migrate Flat/Neumorphism to Skeu materials.
- Theme supplies colors; appearance supplies materials and geometry. Use semantic theme tokens rather than colors copied from screenshots.
- Keep existing control dimensions and behavior unless explicitly asked to change them.
- Reuse shared classes/components. Fix missing hooks in consumers instead of creating another material per page.
- No commit or push was made for this continuation.
- The latest task was backend pagination for Usage & Costs. That change requires a Continuum restart.

## Design direction and explicit decisions

The old strong glossy horizontal highlight, obvious horizontal texture, and raised lower ledge were replaced with a quieter matte/satin material, faint grain, shallow bevel, contact shadow, and physical press feedback. The supplied reference's two buttons represented secondary and primary actions with the same construction and different colors. Circular and rectangular buttons also share that construction.

One universal surface is insufficient. Use related roles: normal panel, floating shell, recessed inner group, and interactive control. A nested list or advanced section should look recessed within its parent rather than like another identical raised panel. Keep headers quiet so content carries attention.

The user explicitly requested:

- Slightly quieter dark-panel top highlights; preserve the accepted light treatment.
- Reusable hover lighting for interactive rows.
- A sliding selected-tab background, not fading tab content.
- Recessed tab tracks using the speedometer readout's depth.
- A quiet right-sidebar heading; remove the redundant “Using Model Defaults” subtitle.
- Shared heading icon housings resized globally; final size is **42 × 42px** after successive adjustments.
- Stronger recessed inner-list depth in light and dark themes.
- Primary-button top highlight visible across **all dark palettes**, not only Ayu Dark.
- Readable secondary descriptions on selected and unselected theme tiles.
- No old glossy fallback during hover, press, or click-and-drag off a checkbox.
- No input focus/active outline and no Skeu knob focus outline. These are explicit exceptions to the older general focus guidance. Checkbox keyboard focus remains supported.

## CSS ownership and loading

| Source | Responsibility |
| --- | --- |
| `src/styles/skeu-kit.css`, `src/styles/skeu.css` | Existing Skeu base; older rules can still compete with new overrides |
| `src/styles/skeu-surfaces.css` | Matte panel/floating/inset roles, hover lighting, Skeu tabs, right-sidebar aliases |
| `src/styles/skeu-buttons.css` | New primary/secondary/circular key material, hover, press, disabled, descriptions |
| `src/styles/skeu-form-controls.css` | Readout-style fields, dropdown options, checkbox rows/faces |
| `src/styles/knob.css` | Knob geometry and new Skeu face/rim/interaction/shadow |
| `src/styles/tab-motion.css` | Moving selected material for every appearance |
| `src/lib/tabMotion.mjs` | Discovers strips and measures/moves the selected background |
| `src/styles/shared-ui.css` | Shared primitives, including 42px heading icons |
| `src/styles/radius.css` | Dynamic radius contract |
| `src/components/FormControls.jsx` | Shared field, select, checkbox, radio, knob, and slider behavior |
| `src/components/settings/SettingsSection.jsx` | SettingsButton, SettingsIconButton, SettingsCheckRow, cards |
| `src/assets/textures/skeu-matte-grain.png` | Shared faint material grain |

Relevant import order in `src/main.jsx`: shared UI/appearance → skeu-kit → skeu → skeu-surfaces → skeu-buttons → neumorphism → tab-motion → skeu-form-controls. Preserve order: later rules intentionally suppress old materials.

`initializeTabMotion()` runs once in the main renderer, excluding the desktop mascot.

## What to use where

| Need | Shared class/component |
| --- | --- |
| Ordinary panel | Existing semantic panel classes plus `sk-surface-panel` when opting into the new family |
| Floating dialog shell | `sk-surface-floating` |
| Recessed nested area | `sk-surface-inset` |
| Interactive-row hover lighting | `sk-hover-surface` |
| Segmented tabs | `ui-tab-strip` track; `material-tab sk-tab` buttons with `aria-selected` or `aria-pressed` |
| Secondary action | `SettingsButton`, or `ui-secondary-button material-control sk-button` |
| Primary action | `SettingsButton` primary, or `material-primary sk-button sk-primary` |
| Circular secondary action | `SettingsIconButton`; add `sk-icon-button` and `ui-radius-round` where required |
| Text/number/multiline field | Shared FormControls field; `.text-field-frame` supplies the new readout well |
| Select | `SelectField`, with shared secondary trigger and dropdown options |
| Checkbox | `CheckboxField`; compact variant through `SettingsCheckRow` |
| Heading icon housing | `ui-page-heading-icon` |
| Rotary control | Shared `KnobField`; styling in `knob.css` |

Use `--ui-radius-control`, `--ui-radius-surface`, and `--ui-radius-round`. Skeu's control/surface radii remain 3px/6px. Do not hardcode independent radii.

Some existing panels receive the material through scoped CSS aliases instead of carrying `sk-surface-panel` directly. Do not mistake that for a missing design.

## Surfaces and reusable hover

- Engine dashboard, engine page panels, Tasks table/results/empty states, explicit `sk-surface-panel`, and right-sidebar material panels share matte grain, gentle gradient, restrained highlight, and contact shadow.
- Light themes have their own edge/highlight/shadow values. Do not globally darken light surfaces while adjusting dark ones.
- `sk-surface-floating` adds stronger elevation and a distinct border.
- `sk-surface-inset` is a recessed, mostly solid inner well. Right-sidebar `.sk-list` uses the same family.
- Inner-list shadow strength was increased by 15% relative to its previous value: current dark inset alpha `.184`, light `.08625`.
- `sk-hover-surface` provides translucent lighting, not layout, padding, movement, or semantics. Add it to the relevant interactive row/card.
- Hover respects disabled state and reduced motion. Selected dropdown options retain the same lighting at rest.
- Avoid putting an ID inside `:is(...)` alongside generic surface selectors: it increases specificity for every alternative. Shared right-sidebar aliases deliberately use `:where(#right-sidebar)`.
- Speedometer number boxes must remain opaque to cover the dial behind them.

## Buttons

Shared new material:

- Faint matte grain and subtle diagonal lighting.
- Shallow top/side bevel, lower edge, seam, and contact shadow.
- Secondary uses `surface-raised`/`surface` and `text-primary`; primary/selected uses `accent` and `on-accent`.
- Same construction for circles and rectangles; existing dimensions/radius determine shape.
- Dark secondary top highlight alpha `.06`; dark primary/selected `.6`; light baseline `.4`.
- Secondary hover brightness `1.045`; primary/selected `1.06`.
- Press moves down 1px, darkens slightly, and compresses the shadow.
- Disabled controls reduce opacity/desaturate and do not move on press.
- Reduced-motion preference removes transitions.

Coverage includes shared buttons, Settings navigation, Appearance UI-style RadioField labels, theme-choice controls, and upload labels carrying the secondary classes. Tabs and bare embedded SelectField triggers are excluded from normal button material.

Consumer fixes completed:

- Appearance UI-style choices and Settings left navigation no longer use old glossy keys.
- Avatar & Branding Choose image, Upload, and Change use the new secondary style. Label-based file controls needed explicit coverage because they are not button elements.
- Skills Import Skill File primary action uses the new primary material. Preserve each action's existing primary/secondary intent; project/global skill screens need not have identical action emphasis.
- Skills Delete text actions were replaced with Memory's circular trash icon button, retaining behavior and accessible naming.
- Selected theme descriptions use `on-accent` at `.88` opacity. Unselected descriptions use `text-secondary`, across light and dark palettes.
- Do not reintroduce the SettingsButton missing-class bug in a non-material context. Verify the actual rendered button receives the styling hooks it needs.

## Tabs and movement

- Shared strips appear in the left/right sidebar, Tasks filters, and several Settings groups. Background-command filters are also included via `#right-sidebar .bc-filters`.
- Skeu track is recessed; active tab is a shallow raised key with accent ink.
- The selected material moves between buttons in **all appearances**, not only Skeu.
- No panel fade was requested. The motion belongs to the active button background.
- `tabMotion.mjs` reads the selected button's computed background/shadow/radius, measures its rectangle, and applies CSS variables to a strip `::after`.
- `data-tab-measure` temporarily restores source material for measurement; `data-tab-motion` suppresses the selected button's duplicate background; `data-tab-ready` enables later movement.
- Transition is about 200ms. Initial placement does not sweep from the origin.
- Mutation/resize/theme observers update selection, layout, and material. Disconnected strips are cleaned up.
- Keep `aria-selected`/`aria-pressed` correct; motion relies on those semantics. Respect reduced motion.
- Application document tabs are separate; do not assume this mechanism covers every tab-looking control automatically.

## Create Task modal

Sources: `scheduled-tasks/TaskEditor.jsx`, `tasks.css`, `skeu-surfaces.css`.

- Outer shell uses floating material; advanced options/nested area uses an inset role.
- Native/default disclosure marker replaced with a Lucide React chevron that rotates with open state.
- Header/footer remain visible. Only `.tasks-editor-scroll` scrolls.
- `.tasks-editor` is a flex column with viewport max-height, `min-height:0`, and `overflow:hidden`.
- Header/footer have `flex-shrink:0`; scroll area has `flex:1 1 auto`, `min-height:0`, `overflow-y:auto`, and overscroll containment.
- Header/footer share shell material; body uses ordinary surface.
- Preserve schedule validation, model selection, advanced fields, and submission behavior.

## Right sidebar

- Updated card surfaces throughout the tab content using shared panel/inset aliases, rather than a different material per div.
- Workspace Activity, Agents, Context, and Controls retain existing behavior and semantics.
- Heading uses chat canvas without textured housing, heavy border, or shadow. It stays quieter than cards.
- Removed “Using Model Defaults” from the subtitle; workspace/chat identity remains.
- Shared heading-icon housing final size: 42px square, globally through `ui-page-heading-icon`.
- Recent tool activity list uses recessed depth inside its parent card.
- Nested command records keep semantic status borders and quieter inset material.
- Preserve recovery availability, tool states, counts, and visibility rules.

## FormControls: fields and selects

- Text, number, and multiline inputs use readout-style inset depth with solid surface background.
- `--sk-readout-shadow`: dark inset `0 2px 4px` at `.44` with faint lower light edge; light inset `0 1px 2px` at `.099`.
- Focus/active does not introduce the old accent border/ring/outline in Skeu. User corrected “hover” to mean clicked/focused. Error borders remain.
- Select trigger uses secondary key material; `bareTrigger` remains borderless for embedded actions.
- Dropdown options use `sk-hover-surface`. Curved bottom borders beneath every option were removed.
- Selected option uses the same gradient lighting/inset edges as hover instead of a plain solid fill.
- Preserve keyboard navigation, selected checks, positioning, disabled state, and ARIA behavior.

## FormControls: checkboxes

There is one reusable `CheckboxField`. `SettingsCheckRow` delegates to `CheckboxField compact` with the Settings material context. Do not build separate checkbox styles per Settings tab.

- Native input stays semantic/interactive and visually hidden.
- Adjacent `.sk-checkbox-face` renders the small physical key and Lucide check.
- Unchecked: neutral shallow key. Checked/indeterminate: accent key and on-accent mark.
- Row is quiet and recessed; physical selection belongs primarily to the small key.
- Hover adds shared lighting and slight key brightness; press moves the key down 1px and compresses shadow.
- Keyboard focus appears on the small key, not as a glossy outline around the entire row.
- Disabled, reduced-motion, and forced-colors states are covered.
- Explicit row `:active`/`:focus-within` overrides prevent the old glossy material returning while pressing and dragging the cursor off the row.

Updated consumers include Avatar & Branding, Memory, Notifications, Mascot, and Agents & Skills. Compact skill Active controls now share the component with No limit controls beside numeric inputs.

Notification sound rows: checkbox expands with `min-w-0 flex-1` toward Preview. They share a horizontal row with a small gap. Preview remains independent and keeps its disabled conditions.

## Knob

- Shared rotary control is in FormControls, styled by `knob.css`.
- Old horizontal-line/glossy face replaced with matte grain, restrained rim, and fixed lighting.
- Only marker rotates; lighting stays fixed.
- Arc/ticks, accent value arc, readout, drag/keyboard behavior, dimensions, and disabled semantics remain.
- Bottom/contact shadow adds depth: dark `0 2px 4px` at `.26`; light `0 2px 3px` at `.13`, alongside inner edges.
- Hover lightly brightens; press compresses depth.
- Skeu clicked/focus outline removed at user request. Other appearances keep their own treatment.

## Usage & Costs and backend pagination

Sources: `settings/usage/UsageCostsDashboard.jsx`, `settings/TokenHistory.jsx`, `settings/usage/AttributionView.jsx`, `settings/usage/PricingHistoryView.jsx`, and `src/main/spendingDashboard.js`.

Completed UI:

- Overview / Cloud spending / Records & pricing use shared `ui-tab-strip` instead of custom top buttons.
- Refresh controls are secondary circular icon buttons using `LuRefreshCw`, accessible labels, and explicit round radius where the cascade required it.
- All three views retain refresh behavior. Attribution and pricing history receive `refreshToken`.

Pagination history matters: initial pagination only sliced renderer rows and still fetched all grouped summaries. The user noticed little improvement. **The latest change replaces that with backend SQLite pagination.** Do not describe the original client-only implementation as current.

Current API contract:

- Existing bridge: `getSpendingAttribution` → `usage:attribution` → backend `getAttribution`.
- Validates limit/offset through existing paging validator: default 25, maximum 100.
- Counts distinct matching groups in SQLite.
- Aggregates matching usage and orders by persisted combined spend descending, then group label/key for deterministic ties.
- SQL applies `LIMIT/OFFSET` before JavaScript decorates and returns rows.
- Returns `groupBy, rows, total, limit, offset, hasMore`.
- Supports chat/workspace/agent/provider/model grouping and existing filters.
- Tie ordering is now SQL `group_label COLLATE NOCASE, group_key`, replacing JavaScript `localeCompare` of decorated labels. Spend ranking remains.
- Renderer requests ten attribution rows per page. Detailed records retain independent 25-row pages.
- Filter/group changes start at page 1; stale responses are ignored; a refresh that shrinks page count requests a valid last page.
- No transcript/message content is fetched for this table.

Performance limit: SQLite **still aggregates matching usage** to calculate global rankings and runs a separate count query. Paging reduces transferred rows and JavaScript work; no overall speed improvement has been measured. Other dashboard requests/aggregations may contribute to delay. Do not claim the whole performance issue is solved or add speculative caching/index changes without investigating the active bottleneck.

**Restart Continuum for the backend change.**

## Verification and remaining limits

Latest backend pagination:

- `node tests/cloudSpendingDashboard.test.cjs` passed.
- Covers all five groupings, page reconstruction/no duplicates, counts, offsets, hasMore, beyond-end pages, invalid paging, filtered totals, and a 31-conversation fixture returning 10/10/10/1 rows in global spend order.
- Production build and `git diff --check` passed. Existing bundle-size warnings remain.
- Isolated Electron fixture checked circular refresh controls in all three views, 10/10/3 page switching, and grouping reset.
- `tests/fixtures/spendingDashboard.jsx` mock now returns the paginated response contract.
- These are controlled checks, not a benchmark or full live-app acceptance.

Earlier Skeu edits received focused checks as applicable and user screenshot feedback. This is not acceptance of every theme × appearance × component combination. Full test-suite success is not established.

Future visual checks:

- Load complete production CSS, including both `index-*.css` and `App-*.css`; partial CSS can mislead.
- Mock all mount-time APIs in isolated fixtures.
- FormControls/knob CSS references the grain PNG; esbuild fixtures need a PNG file loader.
- Verify dev-server readiness before browser use; do not assume one exists.
- Recent temporary evidence: `/tmp/usage-costs-check.cjs`, `/tmp/usage-costs-updated.png`, `/tmp/backend-attribution-build.log`. These may disappear.
- Sandboxed Electron can fail with `sandbox_host_linux`; use the approved isolated-render workflow rather than repeated identical retries.

## Next-chat starting prompt

> Continue the Continuum Skeu redesign. Read docs/SKEU-REDESIGN-HANDOFF.md and docs/UI-DESIGN-HANDOFF.md, inspect the current working tree, and preserve accumulated changes. Reuse the matte surface/button/form/tab materials and dynamic radii. Work on my next specific request. Latest backend attribution pagination requires an app restart and has not been benchmarked. Distinguish source/build checks, controlled rendering, live behavior, and visual acceptance.
