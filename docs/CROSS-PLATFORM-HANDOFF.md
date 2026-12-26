# Continuum — Cross-Platform Handoff for Claude

Date basis: 2026-12-26. Authored from a Workspace Write audit of
`/home/mk_saadi/projects/persona-projects/llm-electron` on the owner's
machine (no Full Access required; every claim below was read from source).

Revision note (2026-12-26, source-verified review): every load-bearing
claim was re-checked against the tree. Corrections applied in this
revision: launch-at-login is already cross-platform (was mislisted as a
Linux-only trap); line references refreshed (sandbox gate
`agentTools.js:604`, bwrap argv `:616`, win32 shell branch `:624-625`,
engine discovery `engineManager.js:252-257`); P0 framing clarified; and
notes added for AppContainer loopback semantics, signing/notarization,
acceptance-test logistics, and sequencing against
docs/claude-session-work-order.md. Symbols are stable; line numbers are
not — search for identifiers instead of trusting positions.

## 0. TL;DR — what you are being asked to do

Continuum is an Electron + React desktop AI assistant (`package.json`
`main: main.js`, Vite renderer, `electron-builder`). It currently works
only on the owner's Linux x86_64 box. Your job: make it build, run and
*contain commands identically in spirit* on:

| OS | Current state | Sandbox today |
|----|---------------|---------------|
| Linux (x86_64) | Works | Bubblewrap (`bwrap`) + slirp4netns network owner |
| Windows x64 | Builds only via CI matrix; runtime containment dead-ends | None — `SANDBOX_UNAVAILABLE` guard |
| macOS arm64 / x64 | Builds only via CI matrix (unsigned); runtime containment dead-ends | None |

Do not regress Linux. Generalize, don't replace: one platform-neutral
plan/assert API, three engines behind it.

Priority order below is P0 = no properly configured install artifact for
that OS (the app itself runs once built — chat, renderer and cloud
providers work; what dead-ends is Workspace Write *shell execution*),
P1 = shell sandbox missing (the headline ask),
P2 = network + native deps parity,
P3 = polish (GPU query, icons/signing, docs).

## 1. System evidence (owner's machine)

```
Linux mk-saadi 6.17.9-76061709-generic #202511241048~1764607909~24.04 x86_64
node v22.23.4 · npm 12.2.3 · git 2.43.0 · Python 3.12.3
/usr/bin/bwrap, /usr/bin/flatpak present; no podman/docker/codex/claude on PATH
HOME=/sandbox-home (isolated sandbox home), SHELL unset in audit shell (/bin/sh)
```

`engines.node >=20`. CI uses Node 22.

## 2. What already works cross-platform (do not break)

- Renderer: `vite.config.mjs` (`base: "./"`, port 5173, ignores
  `.continuum-local/**`), React/Vite build is OS-neutral.
- Entry/window code in `main.js`: frameless transparent window,
  single-instance lock, external-link routing, process-tree kill via
  `src/main/engineRuntimeState.js` (`taskkill /T` fallback on win32,
  negative-pid group signal on POSIX), SIGINT/SIGTERM/SIGHUP handlers.
- Shell selection already branches: `process.platform === 'win32' ?
  (ComSpec || 'cmd.exe') : '/bin/sh'` in
  `src/main/executionCapabilities.js:30` and
  `src/main/tools/agentTools.js:624-625`, with `/d /s /c "..."` argv on
  Windows; `foregroundCommand.js:75` uses `detached !== win32`,
  `windowsHide: true`.
- Engine discovery in `src/main/engineManager.js:252-257`
  (`resolveEngineCommand`): PATH + `$HOME/.local/bin`, `.exe` suffix on
  win32, `/usr/local/bin:/usr/bin:/opt/homebrew/bin` on non-win32,
  `CONTINUUM_LLAMA_SERVER` override. `basaltEngine.js:50` same `.exe`
  rule. Absolute-path-only engine config in `src/main/enginePaths.js`.
- Path casing handled for Windows in `mcpManager.js:27`; drive-letter
  file-URL fix in `localMedia.js:45`.
- Native deps are prebuilt-capable:
  `better-sqlite3@13`, `node-pty@1.1`, `sharp@0.32` (+ `@electron/rebuild`,
  `postinstall: electron-builder install-app-deps`). CI
  `.github/workflows/build.yml` already runs the matrix below and calls
  it out explicitly.

## 3. Linux-only blockers (the real audit)

### P1 — Shell containment is hard-gated to Linux

- `src/main/tools/agentTools.js:604` (`executeCommand`, workspaceRoot):
  ```js
  if (process.platform !== 'linux') return { ...fromError(...'Workspace shell sandbox is unavailable on this platform.', {code:'SANDBOX_UNAVAILABLE'}), spawnError: 'SANDBOX_UNAVAILABLE' };
  file = 'bwrap';
  argv = ['--die-with-parent','--new-session','--unshare-user','--unshare-pid',
          '--unshare-ipc','--unshare-uts','--unshare-net','--cap-drop','ALL',
          ...filesystem.mounts, '--setenv', 'PATH', ..., '--chdir', cwd,
          '/bin/sh', '-c', args.command];
  ```
  Non-workspace (Full Access) path is the only one that reaches Windows.

### P1 — `src/main/sandboxFilesystem.js` is POSIX/Bubblewrap by construction

- Constants: `SYSTEM = ['/usr','/bin','/sbin','/lib','/lib64']`,
  `ETC` list, `/proc/net/unix` socket scan (`assertNoExposedHostSockets`),
  `--tmpfs /`, `--dir /sandbox-home`, `--proc`, `--dev`.
- `buildSandboxMounts()` emits only bwrap argv; `environment()` defaults
  `PATH=/usr/local/bin:/usr/bin:/bin`, `HOME=/sandbox-home`,
  `TMPDIR=/tmp`, XDG/pip caches under `/tmp/continuum-cache`.
- Runtime discovery probes `sh,node,npm,git,python,python3` via PATH and
  special-cases Volta (`/.volta/bin/`) and asdf (`/shims/`).
- `assertShellInvocation()` pins the exact bwrap prefix + mount slice +
  trailing `--setenv PATH … --chdir cwd /bin/sh -c`; any other engine
  fails this assertion by design.
- `networkShellInvocation()` hardcodes `/usr/bin/bwrap`, a Python
  bootstrap, and an injected resolver file with contents
  `nameserver 10.0.2.3\noptions timeout:1 attempts:1\n` (slirp4netns DNS).

### P1/P2 — Network transport is Linux x64 only

- `src/main/networkDependencies.js:24`: throws unless
  `process.platform === 'linux' && process.arch === 'x64'`; verifies ELF
  magic `7f454c46`, class 2, little-endian, machine 62 for `${arch}/slirp4netns`.
- `src/main/networkRuntimePrerequisites.js` floors: `/usr/bin/python3 ≥3.11`,
  `/usr/bin/bwrap ≥0.11`, `unshare/nsenter (util-linux ≥2.39.3)`,
  `/usr/sbin/nft ≥1.0.9`, `ip iproute2 ≥6.1`, `systemd-run ≥255`.
- Workers: `src/main/networkExecutionWorker.py` expects launch file
  `/usr/bin/bwrap`; `networkPreviewBridge.py`, `experimental/network_owner.py`
  (`/usr/bin/bwrap --die-with-parent --unshare-user …`), plus Python
  workers in `scripts/` (`collect-workspace-network-build.py`,
  `recover-workspace-network.py`, etc.) and shell helpers
  `scripts/rebuild-workspace-network-helper.sh`.
- Packaging of these resources is Linux-only by construction:
  - `electron-builder.release.cjs` — `extraResources` filter includes
    `experimental/**, x64/**`, runs `verifyConfiguration()` before/after pack.
  - `electron-builder.local.cjs` — AppImage only, local entry
    `src/main/localDevelopmentEntry.js`.
- No other OS has a network plan: Workspace Write on Windows/macOS must
  either degrade to Isolated (no internet) or get an OS-native equivalent.

### P0/P1 — Packaging config defines Linux only

- `package.json` `"build"`: `linux.target [AppImage, deb]`, `deb.depends`
  (`libgtk-3-0, libnotify4, libnss3, …`), no `win`, no `mac`, no
  `icon`. Output dir `release`.
- CI `.github/workflows/build.yml` matrix: ubuntu/linux/x64,
  windows/win/x64, macos/mac/arm64 + x64 — but it calls bare
  `npx electron-builder --publish … --${platform} --${arch}` (no `--config`),
  so Windows/macOS builds silently skip the release network gates and
  ship without any extraResources. Unsigned by default.
- Only asset present: `assets/continuum-notification.png`. No `.ico`,
  no `.icns`, no multi-size PNG icon set for electron-builder.

### P2 — Scattered Linux-only paths

| File | Line / behaviour |
|------|------------------|
| `src/main/toolApprovalPolicy.js` | Auto-execution requires `sandbox.bwrapAvailable === true && netUnshared && profile === 'bwrap_workspace' && filesystemProfile === 'sandboxFilesystem'` (lines 359, 428-429) — Windows/macOS can never auto-run |
| `src/main/nativeExecutionPolicy.js:30-32` | Autonomous commands require `executionProfile === 'bwrap_workspace'`; error text hardcodes "bwrap workspace profile" |
| `src/main/toolPermissions.js` | Comments (28, 211): "real containment comes from the bwrap sandbox"; lines 487-494 stamp `executionProfile: 'bwrap_workspace'`, check `netUnshared === true` |
| `src/main/executionCapabilities.js:30` | Manifest already branches shell by win32 — but reports `unixSockets:'unavailable'` / `/tmp`-erased semantics only meaningfully on Linux; X11 preflight (`preflight`) is display-specific |
| `src/main/attachmentCleanup.js:99` | Safe unlink throws `SAFE_UNLINK_UNAVAILABLE` unless `process.platform === 'linux'` (no Windows/macOS equivalent — use rename-temp + retry, or accept graceful fallback) |
| `src/main/appBrowserRouting.js:17` / `:32` | Returns base env on win32; generates a `#!/bin/sh … ELECTRON_RUN_AS_NODE=1 exec … "$@"` helper script for POSIX (needs `.cmd`/`.ps1` sibling on Windows and no-op/equivalent on macOS) |
| `src/main/localTaskBackground.js:16,25` | **Correction (verified): already cross-platform — not a trap.** `loginAvailable` is true on linux, win32 and darwin once packaged. Linux hand-writes a `.desktop` autostart entry; win32/darwin use Electron's `app.setLoginItemSettings`, which owns the Startup-folder and LaunchAgents details. At most a per-OS toggle smoke test; no porting work |
| `src/main/gpuMemory.js:34-65` | Only `nvidia-smi --query-gpu=…` is probed; graceful `{available:false}` otherwise. On macOS this means Apple Silicon users get "unknown" forever, on Windows AMD/Intel likewise |

### P2 — POSIX-only shell assumptions elsewhere

- `docs/r4-verification-shell-plan-lifecycle-report.md:50` already
  documents the split (`/bin/sh -c` on POSIX, `cmd.exe` on Windows) and
  notes "isolated HOME (`/sandbox-home`)".
- Agent-facing guidance in code/docs still says "/bin/sh; no Bash pipefail
  or process substitution" (e.g. `agentTools.js:156`, release copy at
  `release/linux-unpacked/.../agentTools.js:608`).
- SIG* handlers and negative-PID kills are POSIX-only by nature;
  Windows relies on the existing `taskkill /T` path.

## 4. Sandbox engine design (the core decision)

Keep one contract, three engines:

```
resolveFilesystem({workspace, home, tmp, protectGitMetadata, …})
  → plan = { engine: 'bwrap'|'appcontainer'|'seatbelt', mounts/argv,
             env, workspace(realpath), gitMetadata }
assertShellInvocation(plan, {file, argv, cwd, workspace})  // dispatch by plan.engine
```

Generalize the checks that are already security-critical and OS-neutral:
realpath containment of `cwd` inside workspace; no socket leaks (Windows:
named pipes / open handles; macOS: Unix sockets under `/var/run`, `/private/tmp`);
masked app-data/userData/`.llm_workspace`; isolated per-invocation HOME/TMP
(erased after each command); `--cap-drop ALL`-equivalent capability floor.
Keep `shellPlans` WeakMap single-use verification pattern.

### Linux — keep Bubblewrap (no change beyond generalization)

- Unchanged argv shape: `--die-with-parent --new-session --unshare-user
  --unshare-pid --unshare-ipc --unshare-uts [--unshare-net] --cap-drop ALL`.
- Keep `/sandbox-home`, `/proc/net/unix` scan, Volta/asdf handling.
- `networkShellInvocation` stays the slirp4netns path; only gate it by
  `process.platform === 'linux' && process.arch === 'x64'` (already true).

### Windows — AppContainer + Job Object

Research basis: Microsoft Learn "AppContainer isolation" and community
wrappers such as wincage (`launch()` = AppContainer + Job Object, with
`run_under_job()` fallback) and the sbxshell comparison.

- Primary: **AppContainer** (least-privilege capabilities:
  `file://<workspace>` read/write only, loopback-only network capability)
  launched under a **Job Object** (kill-on-close, CPU/memory limits,
  process limit). This mirrors Bubblewrap's "fresh user + fresh net +
  drop all caps" semantics.
- Fallback: Job Object only (`run_under_job`-style) when AppContainer
  creation fails; still fail-closed — if neither works return the same
  `SANDBOX_UNAVAILABLE` shape as Linux today, never silent host fallback.
- Implementation options (pick one, prefer A):
  - **A. Small native helper** via `@electron/rebuild`: a Node addon or a
    spawned helper exe (`continuum-sandbox.exe`) that creates the
    AppContainer SID, sets capabilities, and `CreateProcess` under the Job.
    Cleanest control; ship per-arch (x64 first).
  - **B. PowerShell launcher**: `powershell -NoProfile` script calling Win32
    APIs via Add-Type. Zero native build cost but slower/fragiler — fine as
    interim behind a flag.
- Shell inside: prefer `cmd.exe /d /s /c "<command>"` (existing argv at
  agentTools.js:614) or PowerShell 7 if available; do not assume Git Bash.
- Isolated HOME: per-invocation dir under `<workspace>\.llm_workspace\sandbox\home`
  (mirrors Linux `.llm_workspace/sandbox/home`), `USERPROFILE` + `TEMP` +
  `TMP` pointed there, erased after each command. `npm_config_cache`,
  pip cache → same sandbox root.
- Network: an AppContainer with **no** network capabilities blocks all
  sockets, *including loopback* — "loopback-only" is not free. Reaching
  localhost (required for Continuum's authenticated development previews)
  needs an explicit network capability plus a loopback exemption for the
  exact preview origins (`CheckNetIsolation LoopbackExempt`-style).
  Plan two modes: no-network default (maps to Isolated), and for
  standard-outbound parity use **Windows Filtering Platform (WFP)**
  rules (block private/loopback ranges except approved ports) or accept
  Isolated + document it. Do not try to port slirp4netns.
- Runtime discovery: probe `node.exe, npm.cmd, git.exe, python.exe,
  py.exe` on PATH with `.exe`/`.cmd` suffixes; Volta/asdf paths are
  POSIX-only — drop those branches for win32.

### macOS — Seatbelt via sandbox-exec (SBPL)

Research basis: Apple marks `sandbox-exec` deprecated but it remains the
documented mechanism applying Seatbelt policies to arbitrary processes
without App Store enrolment, used internally by App Sandbox and tools like
Claude Code's runtime; underlying kernel MAC is not going away.

- Generate an SBPL profile from JS templates (no shell interpolation):
  `(deny default)`, allow read of `/usr,/bin,/sbin,/Library` + workspace,
  write only to workspace + per-invocation scratch, `file-read-data`,
  `process-exec` for known runtimes, deny everything else. Network: by
  profile — Isolated = deny all; standard-outbound = allow outbound tcp/udp
  to public ranges (deny private/loopback unless preview needed).
- Invoke as `sandbox-exec -f <profile> /bin/sh -c "<command>"` with the same
  isolated-HOME scratch dir pattern (`~/.llm_workspace/sandbox/home`,
  per-invocation temp). Fail closed if profile generation or exec fails.
- Future-proof: keep an internal `seatbeltProfile()` generator so a native
  loader can replace sandbox-exec later without changing call sites.

## 5. Work plan for Claude (execute in order)

### P0 — Packaging that actually produces three OS builds

1. Add to `package.json#build`:
   ```jsonc
   "win": { "target": ["nsis", "portable"], "artifactName": "Continuum-Setup-${version}-${arch}.${ext}" },
   "mac": { "target": ["dmg", "zip"] }, // x64 + arm64 via CI --arch
   ```
   Add `icon` assets (generate from existing artwork: 512/256 PNG set,
   `.ico`, `.icns`) under `build/` — currently only
   `assets/continuum-notification.png` exists.
2. Make configs platform-aware:
   - `electron-builder.release.cjs`: attach `extraResources` +
     beforePack/afterPack network gates **only when** linux+x64; on win/mac
     skip them (or ship a manifest-less variant) instead of failing the build.
   - `electron-builder.local.cjs`: keep AppImage-only as-is for Linux dev;
     add a note that local networking resources are Linux-only by design.
3. Fix CI `.github/workflows/build.yml` to pass `--config
   electron-builder.release.cjs` (or platform-conditional config) instead of
   bare `electron-builder`, and upload per-platform artifacts from the same
   `release/` dir.

### P1 — Abstract the sandbox, then add Windows + macOS engines

4. Refactor `src/main/sandboxFilesystem.js`: split into a neutral planner
   (`resolvePlan`) returning `{engine, argv|profile, env}`, plus three
   builders: bwrap (current), appcontainer/jobobject (Windows),
   seatbelt (macOS). Keep the WeakMap single-use verification and the
   re-resolve-before-exec check; dispatch `assertShellInvocation` by engine.
5. Refactor `src/main/tools/agentTools.js executeCommand`: replace the
   non-linux early return with an engine branch — Linux: bwrap argv as today;
   win32: AppContainer/Job launcher + cmd.exe/PowerShell; darwin:
   sandbox-exec -f profile /bin/sh -c. Keep identical result shape, error
   codes (`SANDBOX_UNAVAILABLE`, `SANDBOX_PREPARATION_FAILED`), and the
   networkFilesystem branch (Linux only for now).
6. Update gating everywhere the string `bwrap_workspace` appears:
   `toolApprovalPolicy.js`, `nativeExecutionPolicy.js`,
   `toolPermissions.js`. Introduce a neutral profile name per engine
   (`appcontainer_workspace`, `seatbelt_workspace`) but keep Linux's
   existing name to avoid churn; approval checks compare against the set.
7. Replace POSIX-only bits: Volta/asdf detection guarded by platform;
   `/proc/net/unix` scan → Windows named-pipe / macOS socket walk (or a
   documented "scan unavailable, fail-closed on masked dirs" fallback);
   `environment()` PATH/HOME/TMP defaults per OS.

### P2 — Network parity + native deps

8. Non-Linux network policy: default Workspace Write to **Isolated** on
   Windows/macOS until WFP/Seatbelt outbound profiles land; surface the same
   `NETWORK_ISOLATED` code path already used by Linux when isolated.
9. Native-dep verification matrix (run after every OS build):
   - `npm ci` → `electron-builder install-app-deps` rebuilds
     `better-sqlite3`, `node-pty`, `sharp` for the host Electron ABI;
     confirm on x64 Windows, arm64 macOS, x64 Linux.
   - Add a smoke test that loads each native module and spawns one pty.
10. Fix scattered traps: `attachmentCleanup.js` safe-unlink fallback,
    `appBrowserRouting.js` `.cmd`/`.ps1` helper generation for win32,
    `localTaskBackground.js` launch-at-login per OS.

### P3 — Polish

11. GPU query: extend `gpuMemory.js queryGpuMemory()` with Windows
    (`nvidia-smi` already works there) and macOS (parse
    `system_profiler SPDisplaysDataType`, or accept graceful unknown but log
    it). Keep the never-throw contract.
12. Docs sweep: README / app-guide "Linux bubblewrap" statements →
    platform-conditional wording; agent guidance strings that say "/bin/sh"
    get a win32/darwin sibling ("cmd.exe/PowerShell", "sh via sandbox-exec").
13. Tests: add `tests/` cases per engine (plan shape, assert rejects
    tampered argv/profile, env isolation); run existing suite on each OS.

## 6. Acceptance checklist

- [ ] Linux x64 AppImage + deb build unchanged; bwrap containment tests pass.
- [ ] Windows x64 NSIS/portable installs and runs; Workspace Write commands
      execute inside AppContainer+Job (no host HOME leak, erased per call).
- [ ] macOS arm64 DMG/zip (and x64) run under sandbox-exec profile;
      write outside workspace is denied.
- [ ] All three: `npm ci && npm test` green; native modules load; engine
      discovery finds llama-server on PATH / override env.
- [ ] No silent host fallback anywhere in Workspace Write mode.

**Acceptance logistics (do not skip):** CI can *build* all three OS
targets, but Windows AppContainer and macOS sandbox-exec containment can
only be *executed* on native OS (real or VM hardware) with a human in
the loop. A session running on Linux must treat those checklist items as
handoff items for the owner — never claim them complete without native
evidence. CI-able equivalents: plan-shape tests, argv/profile assertions,
install-artifact smoke checks.

**Signing decision needed before P0 polish:** unsigned Windows installers
trigger SmartScreen warnings; unsigned macOS DMGs are Gatekeeper-blocked
(users must right-click-bypass or `xattr -cr`). Pick the story early:
(a) unsigned + documented bypass for a trusted audience, or (b) purchased
OV/EV certificate for Windows and an Apple Developer Program membership
+ `notarytool` notarization for macOS. This is a purchasing decision, not
code — flag it to the owner so P0 artifacts are not built twice.

## 7. Non-goals (leave alone)

Electron renderer/React styling, chat/compaction logic, MCP manager,
cloud providers — no evidence of OS coupling beyond the items above.

## 8. Coordination with docs/claude-session-work-order.md

If both documents run in the same extended session, sequence the overlap
explicitly:

1. Land the work order's P4 first (the shell-hang fix: recovery
   pre-capture measured 622ms–7.7s per command on trivial commands). It
   modifies the same `executeCommand` path this handoff refactors; fixing
   it before the engine abstraction means the new Windows/macOS engines
   are built on bounded, measured pre-capture instead of inheriting the
   stall.
2. Serialize the shared files: the work order's item 4.2 (stable tools
   prefix, execution gating in the router) and this handoff's P1 item 6
   (engine profile sets) both edit `src/main/toolPermissions.js` /
   `toolApprovalPolicy.js`. Do not run them as parallel changes; pick an
   order, land one, rebase the other.

End of handoff. Start at P0 #1–3; do not touch sandbox code until the
three builds are green on their own.
