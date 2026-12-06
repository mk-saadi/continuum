# Continuum particle mascot

The mascot lives inside the main Continuum window. It uses a canvas particle grid with cursor-following eyes and expression-specific animation. The old animated WebP/static PNG assets, manifest playback pipeline, and independent desktop companion window have been removed. Restart Continuum after upgrading so an already-running desktop companion exits.

Settings → Mascot controls enable/hide, size (80–240 px), silhouette (circle, pill, squircle, robot, cloud, cat, bear, ghost, frog, star, crystal), particle style (dots, asterisks, squircles, mixed), particle-count target (200–2,400), curvature and depth (0–100%), eye size (60–150%), expression shade (Soft, Original, Bright), particle colors (Default expression colors or Theme primary), motion, inactivity sleep, and position locking. Particle count changes grid spacing; every cell inside the silhouette is retained. Actual counts vary slightly from the target, and eye cutouts hide some particles. Size changes display scale without changing density.

Hover over a resting face for a three-second Excited greeting, then it returns to Idle/Sleepy even if the pointer stays on it. New activity interrupts the greeting; hover never overrides work, typing, approvals, or failure/completion states.

Drag the face within the application, or focus it and use arrow keys (Shift for larger steps). Right-click or Shift+F10 opens settings, resets position, or hides the mascot. Drag boundaries use the full window and account for each silhouette’s transparent canvas padding; the old reserved top/bottom margins are removed. The context menu stays inside the window at either edge. Placement and preferences use the existing validated application settings database. Older saved settings receive defaults for new controls. Hide remains an explicit, persistent preference.

The new-chat welcome illustration uses the same mascot preferences even when the floating companion is disabled. It replaces the robot icon and is removed when the empty state ends.

The floating mascot stays visible above settings, model selection, project, approval, preview, and other native dialogs. `useMascotLayer.js` keeps one stable portal host in a manual top-layer popover. It moves that host inside the active native dialog so the mascot remains interactive while the dialog makes the rest of the app inert. Nested dialogs restore the previous owner when closed; removing a dialog returns the mascot to the remaining dialog or the document body. Transparent parts of the layer pass pointer events through. The canvas is preserved during these moves. Minimizing/closing Continuum does not leave a mascot over other applications.

## Activity and rendering

`FloatingMascot.jsx` subscribes to the existing foreground conversation activity store. It never asks a model to choose an emotion and does not scan assistant prose.

| Structured signal | Expression |
| --- | --- |
| User composing a focused, nonempty prompt (no active work) | Listening |
| Selected local model is unloaded, otherwise resting | Sleepy |
| Cloud model or loaded local model, otherwise resting | Idle |
| Request preparation or reply composition | Thinking |
| Agent reasoning events | Thinking scan |
| Indexing, file reads, search/retrieval, or other tools | Working |
| Delegated tool execution | Analytical |
| Shell, code execution, build/test tools | Terminal |
| Approval or user input required | Confused |
| Recoverable tool error | Technical issue |
| Successful top-level request up to 30 minutes | Happy, then idle |
| Successful top-level request longer than 30 minutes | Excited, then idle |
| Interrupted/failed top-level request | Request failed |
| Cancellation | Idle |
| Idle inactivity | Sleepy; input or work wakes it |

Laughing and the alternate failure face are available in settings previews. Analytical represents active sub-agent coordination tools. Listening never overrides active work or required input. Completion duration is frozen when the top-level request finishes; child completion and repeated final events do not trigger or extend celebrations. Spiral expressions are excluded. Previews do not change actual task activity. Expression geometry, colors, brightness, gaze strength, and animation speed use a critically damped blend with continuous velocity, including interrupted transitions; terminal symbols are drawn directly without mirroring.

`particleMascot.mjs` owns an independent grid, clock, reusable opacity buckets, and listeners for each canvas. It groups particles into 32 opacity levels, caches small silhouette sprites until colors change, shares immutable grids between instances, skips eye geometry outside the eye region, and calculates antenna brightness once per frame. Animation is capped at 30 fps; offscreen previews stop scheduling frames and resume when visible. Particle sprites avoid rebuilding thousands of vector paths every frame. The fallback for environments without OffscreenCanvas uses batched paths. Theme primary resolves the live theme accent as the base color for every expression; Default expression colors retains each state’s palette. The canvas has no hue, blur, or drop-shadow filter. Device pixel ratio and display size determine backing resolution. Hidden pages pause rendering; unmounting disposes observers, listeners, and animation callbacks. Reduced motion disables gaze, blinking, particle displacement, and ambient animation, then stops rendering once the expression/shade settles. Changes wake a static renderer as needed. Per-frame color changes stay scoped to the canvas.

## Verification

- `node --test tests/mascot.test.mjs tests/particleMascot.test.mjs tests/settingsPanels.test.mjs tests/desktopChat.test.mjs`
- `ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/mascotPersistence.test.cjs`
- `ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/engineSettings.test.cjs`
- `env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/mascot.ui.cjs`
- The same UI command with `--dev` checks Vite development loading.
- `npm run build`

The isolated UI fixture checks painted canvas pixels, preferences, activity transitions, inactivity, preview cleanup, nested native-dialog visibility and hit testing, pointer drag, viewport clamping, system motion preference, and renderer reload persistence. Database close/reopen checks durable settings. These checks do not constitute a live model request or a packaged-app visual acceptance test.

Directional lighting uses curved surface normals and a shared cursor-driven light, with stronger highlight/shadow contrast. Depth also bends the grid and adds a small perspective tilt. Reduced motion fixes the light and pose. Listening uses open, rounded pupil-free eye cutouts with synchronized breathing and echo pulses.

Cat is the default shape for new or reset settings. Existing saved shape choices are preserved.

Default size is 156 px and density is approximately 500 particles. Default/reset placement follows the active composer center; dragging or keyboard movement saves a custom position. Existing saved preferences are preserved.

The floating companion is temporarily hidden while the preview viewer is open (including full view), so it cannot cover preview content or controls. Closing the viewer restores normal visibility without changing the saved enable preference. Other dialogs retain their mascot behavior.

Hovering a resting mascot starts an Excited greeting, then becomes Annoyed after three continuous seconds. Leaving holds the current reaction for two more seconds before easing back to Idle/Sleepy; leaving early cancels the annoyance timer. Returning during this hold keeps the current reaction. Task activity, attention, hiding, and page visibility changes clear hover reactions. Annoyed uses pupil-free, inward-sloping half-lidded eyes and is available in expression previews.

Sleepy uses wider closed-eye cutouts.

Dragging adds a bounded elastic particle lag based on distance from the grab point: nearby particles follow immediately while distant particles visibly trail (roughly 6–12 px at the default size during a normal drag) and quickly settle after release. Rendering temporarily rises to 60 fps during dragging/settling, then returns to the usual 30 fps. Motion stays local to the artwork and is disabled in reduced-motion mode.

On a new chat, typing a nonempty draft directs the welcome mascot’s eyes to the caret, including wrapped/scrolled text. Mouse movement does not change this gaze while typing. Empty drafts, blur, or 15 seconds without a text edit restore cursor tracking; another text edit resumes caret tracking. Clicking or moving the caret alone does not restart an expired gaze. Draft and caret changes update the artwork directly without rerendering chat parents. Casual Chat suggestions remain visible while drafting and disappear when the first prompt is sent.

After 10 seconds with the cursor in the same position, every expression can use one randomly chosen tiny body motion: bob, sway, tilt, breathing, or drift. Each idle episode keeps its chosen variation and the next episode picks a different one. Actual pointer movement eases the motion out and restarts the threshold. These coherent poses do not change particle colors or the current expression; reduced motion disables them, and hidden/offscreen canvases retain their existing pause behavior.
