# Continuum UI design handoff

Updated November 29, 2026. Repository: `/home/mk_saadi/projects/persona-projects/llm-electron`.

This document carries the decisions from the long UI refinement conversation into a fresh chat. It describes the agreed direction and current implementation, not authorization for a redesign of unrelated areas. Read the relevant source before editing; the working tree contains many accumulated changes.

## Start here in a fresh chat

1. Read this document and `docs/FUTURE-UI-DESIGN.md`.
2. Inspect the current working tree and applicable repository instructions. Preserve unrelated changes; do not reset or overwrite the accumulated UI work.
3. Read the component involved and the relevant rules in `src/styles/appearance.css`, together with the underlying style sheets. Later overrides can supersede earlier rules.
4. Implement the user's next specific request within the established design language. Do not restart the sidebar redesign or replace a UI style without a new request.
5. Verify the affected behavior and, for visual changes, inspect a rendered example where practical. Report separately what was built, functionally tested, and visually checked.

## Core design contract

### Theme and UI style are separate

- **Theme controls colors.** Use semantic palette tokens for backgrounds, text, borders, accents, success, and errors.
- **UI style controls geometry and material behavior:** corner sizes, edge treatment, textures, shadows, hover, and pressed states.
- Every UI style must complement every theme. A style must not impose a competing palette.
- Current styles are Flat, Neumorphism, and Skeu. Paper remains a deferred proposal, not an implemented replacement.
- Preserve support for custom backgrounds.
- Long-session comfort matters more than immediate visual impact. Avoid repeated decoration, bright hover outlines, excess separators, and dense stacks of nested boxes.

### Shared colors and canvas

`src/styles/appearance.css` defines the shared canvas:

```css
--chat-canvas: var(--neu-material, var(--surface));
/* ayu-dark uses var(--bg-primary) */
--window-frame: color-mix(in srgb, var(--chat-canvas) 94%, #000000);
```

- Main chat, project pages (all projects and individual project), Tasks, and Local engine use the chat canvas.
- Left and right sidebar backgrounds also use the chat canvas.
- Title and application tab bars share the slightly darker window-frame background. The separator between title and tab bars was removed.
- The main chat header matches the canvas, has no bottom border, and fades into the transcript.
- Keep outer sidebar dividers. Removing unnecessary internal separators does not mean removing all structural boundaries.
- Use `--text-primary`, `--text-secondary`, and `--text-muted` consistently. Folder icons in history are neutral, not accent colored.

### Borders and actions

- Main palette `--border` definitions use 35% opacity; `--control-border` uses 25%.
- Use the semantic main border for code blocks, additional prompts, Markdown tables, sidebar command cards, and ordinary control edges where requested.
- Flat accent actions use a restrained accent tint and accent text/icons, not a solid bright accent fill. Light themes may darken accent ink for readability.
- Flat accent-action border treatment mixes the main border at a further 50%; the alpha compounds. Do not replace it with a bright accent outline.
- Dark Flat SelectField and CheckboxField hover borders use the subtle theme border. Light-theme behavior, ordinary inputs, and textareas were deliberately left alone by that fix.
- Right sidebar neutral actions use main borders and `--surface-hover`, matching SelectField's quiet hover treatment.
- “Use model default” is the reference for **muted secondary buttons**. The user explicitly corrected the recovery action: it should use this style, not the primary button style.
- Preserve visible keyboard focus and disabled states.

### Dynamic corner system

Source of truth: `src/styles/radius.css`.

Use two ordinary corner sizes plus structural round corners:

| Style | Control | Surface |
| --- | --- | --- |
| Base fallback | 9px | 14px |
| Flat | 4px | 6px |
| Neumorphism | 16px | 20px |
| Skeu | 3px | 6px |

- `--ui-radius-control`: buttons, form fields, tabs, compact controls.
- `--ui-radius-surface`: cards, menus, larger surfaces.
- `--ui-radius-round`: 9999px for circles/pills, retained across every style.
- `--ui-radius-none`: 0 for intentional structural square edges.
- `--ui-radius-small` aliases control; `--ui-radius-pill` aliases round. These compatibility names do not add independent sizes.
- Use `ui-radius-control`, `ui-radius-surface`, `ui-radius-round`, and the other shared utilities or CSS variables.
- Numeric CSS radii, static Tailwind `rounded-*` classes, and inline numeric radii were migrated to dynamic tokens. Do not reintroduce them in new work.
- Neumorphic control/card/modal radius variables were aligned with shared tokens.
- Keep rounded corners available in every UI style; do not make one style globally square.

## Left sidebar

Main sources: `Sidebar.jsx`, `ChatHistory.jsx`, `WorkspaceFiles.jsx`, `CommandSpotlight.jsx`, and `appearance.css`.

The left sidebar must share the right sidebar's design language across casual history, workspace history, workspace files/tree, and file/text search.

### Chat history controls

One horizontal row, in this exact order:

1. **Search chats**, with search icon and `Ctrl + K` hint.
2. **New folder**, using muted secondary styling.
3. **New chat**, compact accent plus action.

- Search is a button opening Spotlight, not an inline search input.
- Remove the old “All chats” heading and the redundant workspace name above workspace history.
- Do not reintroduce Tasks, Back to Chat, or a separate Projects navigation row in the workspace sidebar.
- Do not show “Select and start a model to begin chatting.” Existing disabled new-chat behavior remains meaningful.
- Workspace Chats/Files switching uses icon-only tabs with accessible names/tooltips.

### Spotlight scoping

- The search button dispatches `continuum:search-chats`, carrying the workspace project ID in workspace mode and null in casual mode.
- `CommandSpotlight.jsx` enters chat search directly and filters results by `session.project_id` when a project ID is supplied.
- Workspace search must never show chats from another workspace.
- Ctrl+K/Command+K opens chat search scoped to the active tab's project when applicable.
- General command-search entry resets the chat scope.
- Current null scope searches all chats; do not silently change that behavior without a request.

### History density and hierarchy

- Compact rows rather than stacked nested cards.
- History folder heading text is 11px; icons 13px, neutral muted color.
- Chat titles are 11px with roughly 1.45 line height and 3px vertical row padding; token counts are 9px.
- Recent label is a quiet uppercase 10px heading in Flat.
- Use subtle indentation/tree guide lines for folders instead of excessive perimeter boxes and separators.
- Preserve truncation, counts, selection, folder expansion, dragging, and chat operations.

### Chat action menu / SelectField

- Chat row actions now use the shared SelectField dropdown: Rename, Move to Folder, Export Chat, Delete.
- The ellipsis trigger appears on row hover; keyboard focus within the row also exposes it.
- It must not change row height or add a filled control box.
- `SelectField` has `bareTrigger`: removes trigger padding, background, border, shadow, and minimum height for embedded icon actions.
- The history trigger uses `iconOnly`, `hideChevron`, and `bareTrigger`; it is vertically centered inside the row.
- Shared SelectField option text was reduced to 11px. Do not restore the old oversized custom menu.

### Bottom Projects switcher

- The Projects open/close button stays fixed at the bottom in exactly the same place whether open or closed.
- Its menu opens upward as an overlay; it must not push the toggle to the top of the expanded list.
- Show pinned projects and All projects.
- New Project and Back to Chat were removed from this menu.
- Use shared surface radius, main border, theme surface, and restrained floating-menu shadow.

## Right sidebar

Main sources: `RightSidebar.jsx`, chat card components, `backgroundCommands.css`, and `appearance.css`.

### Structure and tabs

- Sidebar background matches main chat.
- Flat sections are softly filled groups without perimeter borders or repeated separator lines. Controls inside them retain appropriate control borders.
- Workspace tabs: Activity, Agents, Context, Controls. Casual tabs: Persona, Generation, Memory.
- Tabs are icon-only with accessible labels/tooltips. Do not restore visible text labels.
- Casual chat has no Context tab and no reset-chat-overrides block; workspace retains relevant controls.
- Local chats hide cost summary. Cloud chats show compact latest-response/chat-total rows on the parent background without a separate box.
- Attachment storage section was removed from the sidebar; do not reintroduce it without a concrete need.

### Shared segmented strips

Left sidebar mode tabs, right sidebar tabs, and background command filters share compact geometry:

- Track padding 5px, gap 4px, shared control radius.
- Track fill: text-primary at 4% mixed with chat canvas.
- Selected fill: text-primary at 8% mixed with canvas; hover around 6%.
- Buttons use shared control radius, 6px by 4px padding, minimum height 28px, line-height 1.
- Inactive icons use text-secondary; selected icons use `--flat-action-ink` with accent fallback.
- Do not bring back tall pill-like strips or independent hardcoded corner values.

### Task plan

Source: `src/components/chat/WorkspacePlanCard.jsx`.

- If no plan and no error exist, render nothing; no empty task-plan card.
- Refresh uses the shared primary action styling.
- Preserve objective, revision, completion progress, step status, notes, and update/subscription behavior.
- Latest fix: the card has `min-w-0` and `[overflow-wrap:anywhere]`; each step's text column has `min-w-0 flex-1`.
- Long filenames and other unbroken strings must wrap inside the available width. Apply this to objectives, descriptions, and notes through inherited wrapping; do not hide information merely to suppress overflow.

### Background commands and recovery

- Background commands remain hidden when not relevant; preserve current visibility behavior.
- Command filters use proper icons with counts instead of visible text labels, with accessible names/tooltips.
- Command cards: main border 1px, left status edge 2px. Use success/error tokens for corresponding statuses; preserve other status meanings.
- Recovery history actions use muted secondary styling, the same family as Use model default.
- Do not replace recovery actions with primary accent buttons.

## Header and sidebar fades

Implementation lives together in `appearance.css` and deliberately reuses the header treatment:

```css
height: 28px;
pointer-events: none;
background: linear-gradient(to bottom, var(--chat-canvas), transparent);
```

- Header: fade directly below the chat header.
- Left sidebar: fade below `.history-search-controls`, the entire search/folder/new-chat row wrapper. **The user explicitly rejected putting this below the left tabs.**
- Right sidebar: fade directly below `[role="tablist"]`, extending 12px left/right across the strip's margins.
- Sidebar anchors are positioned, layered above scrolling content, and allow overflow so the fade can extend downward.
- Fades are disabled in forced-colors mode and never intercept clicks.
- These are canvas-colored fades, not dark drop shadows.

## Chat content refinements to preserve

- Code blocks and additional-prompt panels use the main theme border.
- Markdown table outlines and dividers use `--border`, not attachment-specific border tokens.
- Expanded recorded ask-question blocks use a structured card with clear question, options, and answer; 12px left margin.
- Ask-question styling applies across UI styles, using palette tokens and shared geometry.
- Hide tool-server badges for `native` and `playwright-native` in both `ToolCallBlock.jsx` and `chat/ToolEventCard.jsx`. Continue showing the server/MCP name for other tools.
- Scrollbar thumb normal, hover, and active opacity was reduced to 30%.
- Flat selected application-tab underline uses accent at 35% opacity.

## Where to look before changing shared styling

| File | Responsibility |
| --- | --- |
| `src/styles/appearance.css` | Cross-component refinements and appearance-specific overrides; many current sidebar rules live here |
| `src/styles/radius.css` | Shared dynamic radius contract and utilities |
| `src/index.css` | Palette variables and global styles |
| `src/lib/themes.mjs` | Theme registry; Ayu Light/Dark added; families sorted A–Z with Default first |
| `src/styles/shared-ui.css` | Shared material/control primitives |
| `src/styles/neumorphism.css` | Neumorphic behavior and token aliases |
| `src/styles/skeu-kit.css` | Skeu material/control primitives and textures |
| `src/components/FormControls.jsx` | SelectField, CheckboxField, shared form behavior |
| `src/components/main-app/Header.jsx` | Main chat header |
| `src/components/Sidebar.jsx` | Workspace mode tabs and bottom Projects switcher |
| `src/components/ChatHistory.jsx` | Search/action row, history hierarchy, chat actions |
| `src/components/CommandSpotlight.jsx` | Chat search scope and keyboard entry |
| `src/components/RightSidebar.jsx` | Right tab strip, sections, memory/generation controls |
| `src/components/chat/WorkspacePlanCard.jsx` | Plan presentation and long-text wrapping |
| `src/components/chat/RecoveryCard.jsx` | Muted recovery actions |
| `src/components/chat/BackgroundCommandCard.jsx` | Command status cards and icon filters |

Some old comments and unused props/state may still describe earlier layouts. Verify rendered/current behavior rather than treating those comments as design decisions. Keep cleanup separate from requested visual work unless necessary.

## Verification and working-tree status

- At handoff, many UI files are modified and `docs/FUTURE-UI-DESIGN.md` is untracked. These are accumulated changes, not disposable noise.
- `.playwright-mcp/` contains untracked generated artifacts; do not automatically commit it.
- No commit or push was made for the latest fade and wrapping fixes.
- The latest production builds passed after both the sidebar fade and task-plan wrapping fixes. `git diff --check` passed for those edits.
- Those last two fixes were not visually rendered in the latest turns; do not describe them as visually accepted.
- Earlier focused checks covered appearance/theme behavior, radius tokens, menu placement, hover-only triggers, and workspace-scoped Spotlight. They do not establish that every theme/style combination has been visually accepted.
- An earlier broad test run had unrelated/environmental failures. Do not claim the full suite is green.
- Use focused verification appropriate to the change, then stop repeating tests without a reason. A production build alone is not a visual check.
- Do not assume a dev server is running. Verify readiness before using a browser. Temporary scripts and screenshot paths may no longer exist in a later chat.
- Main-process changes need an app restart; renderer/CSS edits usually do not require changing main-process behavior.

## Deferred direction

Read `docs/FUTURE-UI-DESIGN.md` before proposing Paper or other style replacements. The user is concerned about fatigue from Skeu and the consistency cost of Neumorphism. The proposed Paper synthesis remains exploratory: restrained app-wide surfaces, selective folder identity for project cards, minimal decoration, and long-session evaluation. Finish current improvements first; do not interpret this handoff as approval to implement Paper.

## Suggested opening message for the next chat

> Continue the Continuum UI improvements in this repository. First read `docs/UI-DESIGN-HANDOFF.md` and `docs/FUTURE-UI-DESIGN.md`, inspect the current changes, and preserve the established theme/style separation, dynamic radii, compact sidebar design, and muted secondary actions. Work on my next specific request without redesigning completed areas. Clearly distinguish build checks from rendered visual verification.
