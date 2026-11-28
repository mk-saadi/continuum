# Future UI design direction

Recorded November 28, 2026. Revisit after the current UI improvements are finished.

## Theme and style are independent

- A theme determines the UI's colors. There are currently 28 palettes across 14 light/dark families.
- A UI style determines geometry, border radius, edge treatment, texture, shadow length, and hover/pressed behavior.
- Every style must complement every theme without imposing its own palette. Paper must not force cream/brown colors; the same applies to any alternative style.
- Custom background images remain part of the appearance system.

## Why reconsider Neumorphism

Neumorphism is difficult to apply consistently across many components, sizes, gaps, and themes. Its reliance on carefully balanced light and shadow makes small inconsistencies conspicuous. The replacement should depend less on shadows and be comfortable during hours of use.

The user also experiences visual fatigue with Skeu. Immediate visual appeal is insufficient: judge the design during sustained reading and work.

## Paper: proposed replacement direction

Paper is the leading candidate to replace Neumorphism, but implementation is deferred. The working proposal is Flat / Paper / Skeu; this is a direction to prototype, not a completed or finally accepted replacement.

The discussion compared three supplied Paper references:

1. **Paper Studio with taped cards:** convincing material, but repeated tape, grain, and shadows risk visual clutter.
2. **Folder cards with lined paper inserts:** the most distinctive at first glance. Uses folder tabs, paperclips, handwriting, a grid background, and a folded-note action. Its different layout would require additional work if copied directly.
3. **Restrained Paper within Continuum's layout:** more compatible with the existing title/tab/header structure and information density. Still risks fatigue if paperclips, ribbons, textures, and stacked edges repeat everywhere.

The proposed synthesis is to use reference 3 as the app-wide foundation and selectively borrow reference 2's folder construction for project cards. Preserve the existing layout where possible. The user has highlighted the tradeoff between reference 2's stronger identity and long-session comfort; do not treat that tradeoff as settled without a prototype.

### Proposed material rules

- Ordinary surfaces: matte fills, small corner radii, fine edges; no shadow required.
- Project cards: a folder tab or restrained layered-sheet edge, rather than every decorative cue at once.
- Buttons: simple geometry and a short bottom edge. Pressed feedback can remove that edge without shifting surrounding layout.
- Chat, code, and tables: quiet, readable surfaces without decorative ruling behind content.
- Texture: extremely faint, limited to larger surfaces, inexpensive to render, and tested for reading fatigue.
- Decoration should convey meaning, such as a bookmark for a pinned item. Avoid repeated ornamental paperclips/tape on every component.
- Keep UI/body text readable. Handwriting and serif display treatments were suggestions for limited use, not approved global font changes.
- Use a restrained shadow for genuinely floating menus/dialogs if useful; avoid reproducing Neumorphism's lighting dependency.

### Validation before committing to Paper

Prototype a populated chat, one right sidebar, and a settings dialog before polishing the project grid. Include code, Markdown tables, long text, controls, and open overlays. Check light and dark palettes, custom backgrounds, different window sizes, and prolonged use. A good-looking project grid alone does not demonstrate that the style scales.

## Other styles discussed

- **Comic:** a possible alternative with solid offset edges and occasional halftone details; no implementation decision.
- **Fluent-inspired:** potentially practical, but must be visibly distinct from the refined Flat style.
- **Glassmorphism / liquid glass:** discussed, not selected. Transparency, text contrast over backgrounds, nesting, and rendering cost would need evaluation.
- **Nectar reference:** appealing, but its bevels, inset fields, and shadows could repeat the maintenance problem motivating the replacement.
- **Brutalist:** discussed, not selected; strong borders/contrast may conflict with the current quieter direction.

## Current appearance decisions to preserve

These describe the work and preferences established in this chat; verify current source before further edits.

- Ayu Light and Dark were added; theme families are listed A–Z, with light/dark pairs together and Default first.
- The title and tab bars share a background slightly darker than the chat canvas, with the separator between them removed.
- The main chat header matches the chat canvas, has no bottom separator, and fades into the transcript. Tasks and Local engine use the chat canvas too.
- Flat top-section buttons/tabs have reduced outline clutter; keyboard focus indicators remain explicit.
- Flat primary actions use an accent tint and accent-colored text/icons instead of a solid bright accent fill. Light palettes can use darker accent ink for readability. Borders use the main theme border, not the accent.
- Main palette `--border` opacity is 35%; `--control-border` opacity is 25%. Flat accent-button borders mix the main border token at a further 50%, so these opacities compound.
- Scrollbar thumbs use 30% opacity in normal, hover, and active states.
- Flat active-tab underline uses the accent at 35% opacity.
- Markdown table outlines and cell dividers use `--border`, not `--attachment-border`.
- Dark Flat SelectField and CheckboxField hover rims use the subtle theme border instead of a white highlight. Light-theme hover behavior, input fields, and textareas were intentionally left unchanged by that fix.
- The right sidebar retains its outer divider. Flat sections use subtle filled, rounded groups without perimeter borders or separator lines between groups.
- Local chats hide the cost summary; cloud chats use a compact summary on the parent's background without a separate border/fill.
- Casual chat has icon-only Persona, Generation, and Memory tabs, with accessible labels and tooltips. Its reset-chat-overrides block and Context tab were removed. Workspace retains Context and its own controls.

## Scope when resuming

Finish the ongoing UI improvements first. Revisit this note to prototype and evaluate the replacement style; this document does not authorize replacing Neumorphism immediately. Preserve unrelated changes and the independent theme/style system.

## Implementation handoff

For the detailed current UI contract, source map, latest sidebar fixes, and verification boundaries, read [UI-DESIGN-HANDOFF.md](UI-DESIGN-HANDOFF.md). That document supersedes older implementation details here; the deferred Paper discussion above remains exploratory.
