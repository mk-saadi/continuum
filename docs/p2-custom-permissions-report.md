# Custom permission modes

Implemented December 28, 2026. See the [usage guide](../app-guide/tools-and-permissions.md#custom-permission-modes) and [test evidence](p2-custom-permissions-evidence.json).

The main process stores reusable rules in the settings database. Each mode inherits one immutable preset and supplies independent defaults for native tools and MCP. Per-tool choices override the defaults. External rules use the server and tool name together. Consolidated tools keep the public family rule when dispatch resolves individual operations. The selected ID stays on the grant, while the resolved preset determines execution constraints.

Allow uses existing workspace safeguards and does not implicitly grant host access. Full Access as the base retains host access. No separate network or host toggles were added. Explicit Ask bypasses remembered decisions and automatic review. It uses the existing approval queue and defers during unattended runs. Rule changes invalidate active decisions. A missing saved mode falls back to Read Only, while newly supplied unknown task IDs are rejected.

Settings uses the shared SelectField. Chat, side chat and scheduled task editors use the saved catalog. Project default records still accept only the four built-ins. Mid-run questions have their own setting. Mode restrictions apply to individual tools and cannot prevent an independently authorized shell from changing files.

## Validation

Eight new backend cases passed. The isolated Electron editor fixture passed creation, overrides, chat catalog refresh and deletion in a mocked IPC environment. Flat and Skeu captures in light and dark were reviewed. Production build passed with the existing chunk advisory. No live model, external server or real scheduled execution was used.

The bounded suite before the final Crew fix ran 451 files. 314 passed, 129 failed and eight cancelled. Four files were additional failures or cancellations compared with P1. The Crew test exposed a legacy worker replay regression from P3. The corrected worker dispatcher retains private-copy validation and excludes the patch tool from live schemas. The other three files passed on focused reruns. All eleven final focused files passed. The full suite was not rerun after the correction and remains a known limitation.
