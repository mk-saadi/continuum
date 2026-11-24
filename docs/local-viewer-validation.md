# HTML and localhost viewer validation

Verified on Linux using Chromium and an isolated Electron fixture with a temporary app profile. The fixture mounts the actual shared viewer and Background commands component and uses the production viewer IPC attachment. It does not modify the user's Continuum profile.

## Verified

- Right-sidebar **Open localhost view** entry from an active command and URL detection from its output.
- Native localhost views have no Continuum preload bridge or Node API access.
- Duplicate tabs share workspace cookies/localStorage and have independent sessionStorage.
- Switching preserves form input, scroll position and the live page; HTML drafts also survive tab switches.
- Different workspace roots get separate browser profiles. localStorage survives a fixture app restart.
- Full view fills the app viewport, hides chrome, and exits via Escape from the native page. Closing the viewer destroys its native tabs without stopping the project server.
- A real Vite server loads modules and applies HMR while preserving unsaved form input.
- The real authenticated development-preview gateway loads inside Electron using an injected loopback transport. Desktop-browser handoff preserves the selected path/query/fragment; authorization grants stay in the main process.
- HTML previews retain script isolation, resizing, reload, focus behavior, custom tooltips and Flat/Neumorphism/Skeu materials.

## Commands

```sh
npm run build
node --test tests/previewAuthority.test.cjs tests/localViewer.test.cjs tests/b2fPreviewIpc.test.cjs tests/b2fPreviews.test.cjs tests/chatMessageLinks.test.mjs tests/preloadScheduledTasks.test.cjs
CONTINUUM_BROWSER_TESTS=1 node tests/htmlPreview.browser.test.mjs
CONTINUUM_ELECTRON_TESTS=1 xvfb-run -a node tests/localViewer.electron.test.mjs
node tests/backgroundCommands.test.cjs
```

Browser/native checks require installed Chromium/Electron and permission to bind loopback servers. Gateway tests that require external helper/Vite fixtures retain their existing opt-in conditions; their absence is not live sandbox acceptance.

## Limits and existing failures

- No packaged AppImage, real-model server-start workflow, macOS/Windows, Next.js or Vue-specific acceptance was performed. The native fixture's gateway uses a test transport rather than the sandbox network helper.
- The existing `backgroundCommandIpc.test.cjs` case **successful engine:chat preserves explicit persistent command and UI stop terminates it** fails its assertion that the command remains starting/running. The same failure was reproduced with the original gateway module loaded from HEAD. The viewer implementation does not change that command lifetime behavior.

## Workspace Write restart regression

- Owned commands with absent/expired preview capabilities return an unavailable status; create/open operations still require the capability, and cross-session requests remain denied.
- Sandboxed (or not yet classified) commands cannot silently fall back to host localhost URLs. Host fallback requires an explicitly uncontained/host command.
- The native viewer rejects Continuum's own development origin, including localhost/127.0.0.1/IPv6 loopback aliases on that port.
- Repeated layout updates preserve the attached native view instead of removing/re-adding it on each update.
- The Electron fixture now uses a transparent, frameless window. Stopping a real Vite server displays a load error inside the viewer; restarting it on the same port and reloading recovers while Electron remains alive.
- The reported authorization stack is explained by status polling of an ineligible command. That stack alone does not establish the cause of a fatal app-process crash; no fatal crash was reproduced in the regression fixture.

## IPv6 localhost fix

The running project behind the reported `PREVIEW_HTTP_NOT_READY` used an IPv6-only `::1:5174` listener. The bridge previously attempted only `127.0.0.1`. It now tries both loopback families and verifies ownership of the established server socket before forwarding bytes, including when a different command occupies the IPv4 port.

Verified with:

```sh
node tests/previewBridge.test.cjs
node tests/b2fGateway.test.cjs
B2F_HELPER="$PWD/.continuum-local/resources/workspace-network/x64/slirp4netns" node --test --test-name-pattern='IPv6-only project server' tests/b2fPreviews.test.cjs
```

The last check passed through the real Workspace Write dispatcher, network namespace, ownership-checking Python connector, authenticated gateway and HTTP response. The local networking resources were reassembled and passed their pinned-resource/runtime checks; the prior bundle remains alongside them as a backup.

Gateway readiness now accepts actual upstream HTTP responses, including a root route returning 401/404/500, while still rejecting gateway/transport failures. Expected startup failures are returned to the UI with a port-specific message rather than a rejected IPC call.

The broader optional real-Vite fixture was also attempted. Its package-install assertion expected a completed `success` result but received a still-running managed command after the normal handoff window. That fixture did not reach Vite startup; it is not counted as IPv6 acceptance. The focused real IPv6 sandbox case above does not install dependencies.

### Native modal resize regression

Dragging the resize handle could lose pointer capture when the native project view was suspended, leaving the modal in its resizing state and the project hidden. The native surface now stays attached and updates its bounds during the drag. Resize cleanup also listens for release/cancellation on the owner window and handles mouse movement after capture interruption. The isolated Electron fixture reproduces the original failure and passes with the fix: shrinking and enlarging restore the native view at the surface bounds, preserve an unsaved input, and retain the existing full-view/Escape checks.

### Preview performance pass

Native tabs allow Chromium background throttling. Resize uses one pointer-move handler, skips unchanged dimensions, batches surface reports by animation frame, and skips identical native bounds/presentation updates. Tab-label updates no longer recreate the surface observer. Collapsed command entries do not mount preview-status polling; expanded entries schedule the next probe after the previous finishes. Gateways share one watchdog and one readiness check per tick, preserving 50 ms authority validation and request-time validation. The watchdog stops when the last gateway closes.

Regression checks cover unchanged native bounds, collapsed/expanded status polling, native drag geometry and state preservation, HTML resizing, and shared gateway watchdog cleanup. These are functional checks, not CPU or memory benchmarks.

### Chat links and isolated localhost ports

Chat preview and browser actions now resolve localhost URLs against running commands in the selected chat. Available command gateways report their guest port; this takes precedence over stale command output. Uncreated gateways can be prepared from a uniquely matching advertised localhost port through the existing authorized IPC. Ambiguous or unavailable sandbox matches never silently fall back to a host URL. URL path, query, and fragment survive both native-view loading and authenticated browser handoff. Direct host previews retain the own-Continuum-origin guard.

The Electron fixture emulates separate network namespaces by mapping a guest port equal to the owner frontend’s host port to a separate Vite server through the test transport. Actual LinkPopover actions reach Vite through the real authenticated gateway, preserving the route, while the desktop handoff uses the gateway origin. This is a controlled transport regression, not a new live sandbox/compositor acceptance run. Resolver tests cover direct host commands, unrelated ports, stale output, stopped/ambiguous/unavailable commands, and authorization failures.
