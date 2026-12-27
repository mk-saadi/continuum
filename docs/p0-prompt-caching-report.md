# P0 prompt caching audit and fixes — 2026-12-26

Status: implementation and focused checks complete; live cache-hit acceptance and the full work-order target remain partial. P4 work already present was preserved. No paid inference, live model benchmarks, app restart, commits or branch operations were performed.

## What already worked

Main local chat already sets cache_prompt:true; Basalt deliberately strips that llama.cpp-specific field and uses engine-owned caching. Direct Anthropic already marks stable system and up to three durable history blocks, rather than only the system block stated in the older work order. OpenRouter already opts Claude into automatic caching; other supported families use provider-managed caching. Official OpenAI already had a routing key, but its seed included mutable context. Cache read/write normalization, per-request pairing, persistence and the Context panel already exist, including llama.cpp and Basalt telemetry. Existing cache accounting/integration/history/telemetry tests were retained and passed in focused checks.

## Fixed gaps

- The current hour was at token zero. It now lives in a marked temporal tail, refreshed/repositioned at every main-chat request boundary, including tool rounds and context recovery. Rebuilding removes an earlier generated temporal note. Project context (including changing repository guidance) also moves to the tail. Stable session instructions no longer grow a delegation protocol when an optional tool activates. No date/hour accuracy was intentionally removed.
- Native activation formerly added/removed schemas and expanded the mcp_tools schema. Tool context now exposes a capability/permission-filtered wireTools catalog independent of active selections; tools retains the active execution/discovery projection. Main inference, MCP budget validation and standalone prompt measurement use the wire catalog. Existing manifest validation, live permissions and activation admission remain separate. Router and dispatcher reject dormant tools with NATIVE_TOOL_INACTIVE; trusted permission receipts cannot bypass activation. The result supplies a concrete manage_native_tools recovery call. Full mode retains direct execution. Capability/permission changes still invalidate intentionally.
- Direct Anthropic gains a walking history seam: the previous successful request's final durable prefix is matched by an incremental hash before placing a seam marker. Two current history boundaries plus the seam and system boundary stay within four markers. Changed model/history/system/tools or shortened/compacted prefixes fail matching; retries ignore the prior seam and failures clear it. Only hashes/positions are retained for up to 128 identities, never message text. Cache planning now estimates only the final candidate blocks instead of repeatedly scanning every prefix for every history block.
- Official OpenAI main requests use a hashed chat/model identity for prompt_cache_key; compaction and refreshed context do not change it. Other compatible endpoints do not receive unsupported OpenAI-only fields. OpenRouter gets a hashed session_id for documented sticky routing. Claude over OpenRouter receives explicit stable content markers before transient notes while retaining automatic caching, reserving its marker slot. Non-Claude routing remains free of Anthropic markers.
- Local child-provider requests now explicitly enable cache_prompt too. Basalt normalization remains unchanged. This requests backend cache reuse; it does not create or guarantee a backend cache.
- Text-only system/developer content arrays were rejected before caching could run. They are now validated as text while media arrays in those roles remain rejected; merging no longer coerces text blocks to [object Object].
- Advertising descriptions for the six large schemas were shortened; parameter names, types, required fields, enums and validation constraints are unchanged. An integration fixture now explicitly activates optional tools before testing their real dispatch/permission behavior.

## Measured schema cost and tradeoffs

Character/4 estimates, not tokenizer counts: full raw consolidated catalog 17,124 → 15,606. Browser 1,067 → 648; Crew 3,788 → 2,970; video 958 → 886; plan 772 → 697; schedule management 735 → 687; history 688 → 599. This does **not** achieve the work order's roughly 50% target for all six. Further prose removal was deferred to avoid deleting useful contracts blindly.

The fixed native wire catalog is larger on cold requests than the former default-active compact list. Stable caching trades cold-prefix cost for reuse; no lower bill or latency is promised without measuring the owner's workload. New external MCP tool schemas can still change the wire prefix; making arbitrary discovery cache-neutral would require a separate fixed external dispatch design. No external integration was removed or silently made unavailable.

## Validation and acceptance limits

Seven focused regressions cover native wire stability/admission/reset, hour and repository-guideline changes, long history growth and seam resets, official OpenAI keys through compaction, unchanged schema validation, real local tool rounds with a moving temporal tail, and OpenRouter Claude markers/stickiness. All seven pass. The consolidated native integration fixture passes all nine tests after explicit activation setup.

`npm run build` and `git diff --check` pass. The build retains the existing large-chunk advisory.

Eleven focused files pass: p0PromptCacheStability, anthropicCacheReuse, baseSystemPrompt, cloudPromptCaching, contextMeasure, engineWarmup, cacheTokenAccounting, cacheTokenIntegration, cacheTokenHistory, contextTelemetry, subagentRuntime. Direct original-source comparison reproduces promptCorrectness's existing ask_user/guidance failures; they were not relabelled as fixed. Tests that previously asserted time at the stable prefix were updated to assert its deliberate relocation.

The final bounded full suite completed in 88.1 seconds: 449 files, 316 passed, 128 failed and five cancelled (exit 1). All failing files also failed in the pre-P0 bounded run. The initial unbounded npm test attempt was interrupted (exit 130); no green-suite claim is made. Full-suite details, exact commands/outputs and changed paths are recorded in the evidence file and session report. All cache-hit/latency/billing claims still require real repeated requests against the owner's configured local/cloud models. No live acceptance is claimed. Restart Continuum to load main-process changes.

## Provider documentation checked

- https://platform.claude.com/docs/en/build-with-claude/prompt-caching — prefix order, four breakpoints and lookback.
- https://developers.openai.com/api/docs/guides/prompt-caching — stable prefixes and routing keys.
- https://www.openrouter.ai/docs/guides/best-practices/prompt-caching — content breakpoints, automatic caching and session sticky routing.
