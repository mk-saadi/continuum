# Continuum particle mascot

The mascot lives inside the main Continuum window. It uses a canvas particle grid with cursor-following eyes and expression-specific animation. The old animated WebP/static PNG assets, manifest playback pipeline, and independent desktop companion window have been removed. Restart Continuum after upgrading so an already-running desktop companion exits.

Settings → Mascot controls enable/hide, size (80–240 px), silhouette (circle, pill, squircle, robot, cloud), particle style (dots, asterisks, squircles, mixed), particle-count target (200–2,400), eye size (60–150%), expression shade (Soft, Original, Bright), hue, motion, inactivity sleep, and position locking. Particle count changes grid spacing; every cell inside the silhouette is retained. Actual counts vary slightly from the target, and eye cutouts hide some particles. Size changes display scale without changing density.

Drag the face within the application, or focus it and use arrow keys (Shift for larger steps). Right-click or Shift+F10 opens settings, resets position, or hides the mascot. Placement and preferences use the existing validated application settings database. Older saved settings receive defaults for new controls. Hide remains an explicit, persistent preference.

The mascot stays visible above settings, model selection, project, approval, preview, and other native dialogs. `useMascotLayer.js` keeps one stable portal host in a manual top-layer popover. It moves that host inside the active native dialog so the mascot remains interactive while the dialog makes the rest of the app inert. Nested dialogs restore the previous owner when closed; removing a dialog returns the mascot to the remaining dialog or the document body. Transparent parts of the layer pass pointer events through. The canvas is preserved during these moves. Minimizing/closing Continuum does not leave a mascot over other applications.

## Activity and rendering

`FloatingMascot.jsx` subscribes to the existing foreground conversation activity store. It never asks a model to choose an emotion and does not scan assistant prose.

| Structured signal | Expression |
| --- | --- |
| Request preparation or reasoning | Thinking |
| Indexing or search/retrieval | Thinking scan |
| Text generation or ordinary tools | Working |
| Delegated tool execution | Analytical |
| Shell, code execution, build/test tools | Terminal |
| Approval or user input required | Confused |
| Recoverable tool error | Technical issue |
| Completed top-level request | Happy, then idle |
| Interrupted/failed top-level request | Request failed |
| Cancellation | Idle |
| Idle inactivity | Sleepy; input or work wakes it |

Listening, Excited, Laughing, and the alternate failure face are available in settings previews. Spiral expressions are excluded. Previews do not change actual task activity. Expression geometry, colors, and effects blend smoothly; terminal symbols are drawn directly without mirroring.

`particleMascot.mjs` owns an independent grid, clock, reusable opacity buckets, and listeners for each canvas. It groups particles into 16 opacity levels, caches small silhouette sprites until colors change, shares immutable grids between instances, skips eye geometry outside the eye region, and calculates antenna brightness once per frame. Animation is capped at 30 fps; offscreen previews stop scheduling frames and resume when visible. Particle sprites avoid rebuilding thousands of vector paths every frame. The fallback for environments without OffscreenCanvas uses batched paths. Hue is applied only when nonzero; the canvas has no blur/drop-shadow filter. Device pixel ratio and display size determine backing resolution. Hidden pages pause rendering; unmounting disposes observers, listeners, and animation callbacks. Reduced motion disables gaze, blinking, particle displacement, and ambient animation, then stops rendering once the expression/shade settles. Changes wake a static renderer as needed. Per-frame color changes stay scoped to the canvas.

## Verification

- `node --test tests/mascot.test.mjs tests/particleMascot.test.mjs tests/settingsPanels.test.mjs tests/desktopChat.test.mjs`
- `ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/mascotPersistence.test.cjs`
- `ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/engineSettings.test.cjs`
- `env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/mascot.ui.cjs`
- The same UI command with `--dev` checks Vite development loading.
- `npm run build`

The isolated UI fixture checks painted canvas pixels, preferences, activity transitions, inactivity, preview cleanup, nested native-dialog visibility and hit testing, pointer drag, viewport clamping, system motion preference, and renderer reload persistence. Database close/reopen checks durable settings. These checks do not constitute a live model request or a packaged-app visual acceptance test.
