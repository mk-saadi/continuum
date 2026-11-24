# Automatic compaction budgeting and visibility

Implemented without additional settings. Ordinary response tuning remains independent.

## Behavior

- One internal policy computes both the execution threshold and displayed threshold. It keeps 15% of the context free (at least 16,000 tokens on windows of 32,000 or more), and never starts later than the existing normal-response safety threshold. Estimated input retains extra headroom. At a measured 75,321-token capacity with a 1,024-token normal response reservation, the trigger is 59,321 tokens.
- The first generation allowance is fitted to the model output capability and context window. Unknown output capabilities use a 16,384-token fallback ceiling; source staging leaves useful input room by starting with at most one quarter of capacity. A complete native request can fit the allowance down to the measured room left. Neither the model's ordinary response setting nor the concise summary target imposes the old universal 2,048-token generation cap.
- On windows of at least 32,768 tokens, try the original conversation/system/tool-schema prefix followed by a summary instruction. Tools are disabled with tool_choice=none. This permits cache reuse; it does not guarantee that a provider's template/server will reuse cache. The text-transcript path remains available when the native request cannot safely fit and for smaller windows.
- The prompt targets about 2,000 tokens of summary text, or less when retained messages need room. The generation allowance includes any reasoning the provider counts as output. These are separate budgets.
- Summary plus recent conversation remains strictly below 5,000 tokens, excluding protected system context and tool schemas. Recent messages and tool rounds remain whole. A long pending user/steering message can take more of this budget while the summary target shrinks. If a complete summary is oversized, one bounded shortening pass uses only that summary rather than replaying the original transcript. Failed fit never activates a replacement.
- An output-limit retry is bounded, checks larger output room before dispatch, respects known model capability, and is visible. When no larger allowance fits, preserve history and report the unsuccessful compaction rather than repeat the same capped request.
- Chat shows preparation, model processing/thinking, writing, validation, retries, and completion. Raw reasoning is not published into compaction activity. Live summary text is retained in full.
- Cumulative usage is explicitly labeled as totals across requests, including retries and cached input. Details record individual request counts, allowances, finish reasons, available cache usage, duration, first stream activity and first visible text. These timings do not independently separate server prefill from queueing or reasoning.
- Existing atomic save, original-history preservation, attachment retention, source/configuration checks, cancellation, runtime capacity measurement, complete tool pairs, and no completed-tool replay remain in place.

## Validation

- Core: 27 tests passed, including a synthetic 75K replay that completes a 3,306-output-token summary in one request, exact native prefix/schema retention, output capability limits, visible retries, bounded shortening, strict retained-context fit, source changes and cancellation.
- Policy: 2 tests passed for 75K/128K/small windows, estimate margin, effective lower ceilings, and shared UI/execution trigger.
- Main adapter: 20 tests passed, including durable thinking/writing progress and request diagnostics without storing reasoning text.
- Regression runner: 38/40 suites passed (548/550 reported test cases). The remaining `subagentDispatchConcurrency.test.mjs` and `t11ChildReadBatch.test.mjs` failures report `Call initDatabase() before accessing the database`. Both were reproduced with the HEAD versions of compaction core, context budget and child adapter substituted through a temporary loader. They occur in child tool selection and are not claimed fixed here.
- Rendered headless Electron chat fixture passed its ordering, draft, phase/retry visibility, accessibility, session isolation, reconnect/polling and cleanup checks.
- Production renderer build and diff whitespace checks passed. No live model was invoked and no installed AppImage was replaced. Actual cache reuse, summary quality and elapsed time require the user's next live run after restarting/repackaging with this source.

Regression report and relevant temporary logs are referenced in the accompanying evidence JSON. Tests use scripted providers and synthetic token counts; they are not a live tokenizer or model-speed certification.
