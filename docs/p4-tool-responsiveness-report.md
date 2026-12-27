# P4 tool responsiveness

Status: partial acceptance. Implementation and focused regressions are complete; the full suite is not green, and live Electron acceptance remains outstanding.

## Findings and changes

The renderer has its own process and event loop. Native tool dispatch, recovery JSON/SQL bookkeeping and other main-process services share the Electron main-process JavaScript thread. Filesystem promises and spawned commands do not inherently block that thread, but synchronous SQL/JSON and queued exclusive maintenance can delay IPC and tool completion. The normal conversation loop awaits most tool calls in order; independent subagent dispatch has its own concurrent path. This batch does not change ordering or permissions.

- Full workspace recovery scans previously awaited every file's stat/read/blob fsync in sequence. They now process leaf siblings in batches of eight while directory traversal stays serial. Even a directory replacing a listed leaf uses serial recursion, so concurrency cannot multiply through nested trees. Every batch settles before failure is propagated or its recovery lease is released. Existing per-file and aggregate limits, excludes, containment, coverage and pre-mutation checkpoint commits remain.
- Recovery schema DDL/migration checks previously repeated on every store entry, often several times per tool. Initialization is cached only after success, keyed by the actual SQLite connection; a reopened connection initializes again.
- The shared dispatcher previously acquired a recovery reader for read_project_file, list_directory and search_project_content. These verified read paths now run outside that workflow, so pending or active exclusive recovery maintenance does not hold up file inspection. Their existing schema validation, permissions, containment and authorization remain. Mutations and restores retain recovery leases.
- Garbage collection previously parsed twenty whole manifests before yielding. It now yields after an eight-millisecond batch budget (one individual manifest can still exceed this). Blob deletion still derives live references from checkpoint manifests, never from refcount estimates.

## Evidence so far

On the same checkout with a disposable recovery database, the original source scanned 2,006 eligible files in 3,085 ms cold and 266/319 ms warm. The initial changed source measured 1,534 ms cold and 217/188 ms warm. Coverage was partial in both runs because the checkout contains oversized/excluded material; these are scan measurements, not a guarantee for arbitrary workspaces.

The new native-tool regression reproduces blocked reads on the original source. With the changes, reads complete while exclusive maintenance is held; a write still waits. Another test exercises a real approved shell tool, eight native edits, the real compaction algorithm with a deterministic summary provider, and queued cleanup. It verifies original file bytes in each edit's checkpoint. This is a controlled fixture, not live-model or rendered UI acceptance.

A fixed synthetic workspace (1,500 distinct 2,000-byte files across ten directories; complete coverage) measured 1,414 ms cold before and 572 ms after. Five warm scans measured 125–167 ms before and 90–105 ms after. The 5 ms main-event-loop heartbeat observed maximum extra delay of 21 ms before and 17 ms after; this fixture did not reproduce a multi-second event-loop block, so the measured improvement is primarily recovery latency, not proof of a renderer-frame fix. Runs used fresh disposable databases, the same workload, and the original source loaded from temporary reverse-diff copies; the working tree was never reverted.

Focused checks: five files passed (maintenance, scan performance, post-state, reference index and tool responsiveness), exit 0. The direct scan test passes all twelve cases, including bounded I/O and settling a failed batch. An isolated direct mixed-tool run passed all three cases: 296 ms mixed-workload completion, shell pre-capture 117 ms, small warm-boundary p95 22 ms. Heavy concurrent suite load produced 261–317 ms outliers in earlier timing runs; the 250 ms target is supported for the isolated small workload, not guaranteed under machine-wide contention.

`npm test` was attempted and interrupted after hanging (exit 130). A bounded run over the identical complete test-file list (`timeout 180s node --test --test-timeout=20000 tests/*.test.cjs tests/*.test.mjs`) completed in 111.7 seconds, exit 1: 448 files, 312 passed, 129 failed and seven cancelled. No tests were skipped. The new tool-responsiveness regression passed in that run. Full logs and failure indexing are preserved in the evidence JSON. The repository/environment currently prevents a fully green acceptance result.

Direct original-source comparisons reproduce existing recoveryStore failures (Git subprocess EPERM, rollback assertions and patch expectations), recoverySafety rollback failures, recoveryIpc activation failure, recoveryStartupMemory child-process EPERM, and agentTools' stale tool-count expectation (14 versus 17). These were not repaired in this P4 batch. The original-source bounded full run completed in 87.0 seconds: 448 files, 312 passed, 131 failed and five cancelled (exit 1). The two new P4 regression files account for the improved failures. Two unrelated files (imageDecodeLimit and localNetworkRefresh) timed out only in the changed-source full run; both subsequently passed on both versions in separate bounded rechecks (2/2, exit 0). No newly failing file assertion remains in that comparison. This does not establish a globally green suite or diagnose every existing failing assertion; the evidence JSON lists every failed file and its original-source status.

## Limits

Cold scans still require reading and durably saving uncached content. This is not a global worker-thread migration, and no claim is made that all possible tool/UI stalls are resolved. Large individual SQL/JSON operations and unrelated tool implementations can still occupy the main loop. Infinite background workflows can keep exclusive maintenance waiting by design; checkpoint protection is preserved. Existing finite-workflow/cleanup fairness tests are retained.

Restart Continuum to load main-process changes, then reproduce the owner's actual workload and observe interface responsiveness. That live acceptance remains outstanding.
