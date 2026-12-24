# Continuum prompt reprocessing analysis

**Question:** Why does the llm-electron/Continuum agent appear to reprocess all
previous tokens on every user prompt and pause after every tool call, whereas
OpenGhost responds immediately and only seems to process the new prompt?

**Verdict:** The prompt prefix is mutated at (or very near) token 0 on every
new user turn and on every tool round. That defeats every provider's prefix
cache. On direct Anthropic the conversation history also has no cache
breakpoint at all, so the whole transcript is re-processed on every request
regardless. The post-tool-call pause has a second local-engine cause: the
context guard renders and tokenizes the entire growing prompt before every
changed local request.

**Scope note:** The observed slowness was on locally served models (llama.cpp
`llama-server` and Basalt packs). The local-only parts are the extra
prompt-measurement work (§4) and the exact-prefix KV cache that both local
engines rely on (§3). The prompt-shaping defect (§1) is in the shared request
builder, so it applies identically to cloud models; direct Anthropic additionally
never caches the conversation at all (§2). Cloud is not immune — see §7.

---

## 1. Root cause: all system content is merged into the first message

### 1.1 Everything `system` becomes one leading block

- `src/lib/systemMessages.cjs:8-15` — `mergeSystemMessages()` collects every
  `role: "system"` message anywhere in the request (in array order) and joins
  them into a single `system` message prepended at index 0.
- `src/lib/memoryChat.mjs:46-52` — `sanitizeChatMessages()` calls
  `mergeSystemMessages()` on every request, before the payload is built
  (`requestPayload.messages` at `memoryChat.mjs:916-918`). The local guard
  merges again (`src/main/contextBudget.js`), idempotently.

So the wire shape sent to every provider (OpenAI-compatible, Anthropic,
OpenRouter, llama.cpp, Basalt) is:

```
[ one huge system message:
    temporal anchor + base prompt        (baseSystemPrompt.js:281)
    session system prompt                (promptBuilder.js:150)
    plan section / plan state            (promptBuilder.js:227-231)
    execution environment section        (promptBuilder.js:232)
    earlier-conversation summary         (promptBuilder.js:233)
    TOOL_BATCH_GUIDANCE + every other runtime system notice appended to history
  ,
  user 1, assistant 1, user 2, ... history ... ]
```

Any change to **any** system section rewrites the start of message 0, which
invalidates the provider's prefix cache from token 0.

### 1.2 The "session system prompt" is dynamic and is at the front

`buildSessionSystemPrompt()` (`src/main/promptBuilder.js:150-221`) embeds
content that changes between user prompts and between tool rounds:

| Dynamic section | Code | Changes when |
| --- | --- | --- |
| `[BACKGROUND KNOWLEDGE & USER PREFERENCES]` — memory retrieval ranked by `userText` | `promptBuilder.js:74-82` | `userText` changes (every new user prompt, every `refreshMemoryContext`) or selected memories re-rank |
| `[PROJECT CONTEXT]` / AGENTS.md / project files | `promptBuilder.js:175-176` | workspace instruction files are read each call |
| Active project skills | `promptBuilder.js:178` | skills activate/deactivate |
| `[SELECTED BROWSER TAB]` | `promptBuilder.js:192` | the active browser tab changes (e.g. opening/navigating a tab tool) |
| Crew section | `promptBuilder.js:171-173` | crew state changes |
| Temporal anchor (`Current Local Hour`) | `baseSystemPrompt.js:228-244, 281` | hourly rollover |

The session prompt is built during `rebuildChatMessages()` at index 1 (right
after the base prompt), and `engine:chat` removes the old `memoryContext`
message and reinserts a freshly built one near the front
(`src/main/ipcHandlers.js:928-944`).

### 1.3 Every tool round refreshes that front system prompt

- `src/main/ipcHandlers.js:1000-1005` wires `refreshMemoryContext` to call
  `buildSessionSystemPrompt` with
  `userText: activityQuery(currentUserText, history)`.
- `src/lib/memoryChat.mjs:911-914` calls it **before every request round**.
- `activityQuery()` (`src/main/memoryRetrieval.js:79-84`) concatenates the
  user's text with the last 8 assistant tool calls and their arguments.
  After each tool call the argument string changes, so the retrieval query
  changes, so the selected `[...] RELEVANT PERMANENT MEMORIES` block can
  change, so the merged first system message changes, so token 0 changes.

Even if retrieval happens to select the same memories, `refreshMemoryContext`
still re-runs `buildSessionSystemPrompt` (project files, browser tabs, skills,
crew) every round. A tab change or skill change rewrites the front block.

### 1.4 Appended system notices are hoisted to the front

During a run `history.push({ role: 'system', ... })` appends notices at the
end (e.g. `memoryChat.mjs:584`, plan milestones, casual-mode reminders,
recorded tool outcomes). On the next request `mergeSystemMessages()` pulls
them out of the tail and concatenates them into message 0. A new notice thus
mutates the cached prefix even when the session prompt is unchanged.

---

## 2. Anthropic direct never caches the conversation at all

`src/lib/promptCaching.cjs`:

- `anthropicCachePlan()` / `applyAnthropicCaching()` place **exactly one**
  explicit `cache_control: { type: "ephemeral" }` on the first system block
  (`promptCaching.cjs:10-26, 75-82, 117-179`). The comment explicitly states
  *"No 1-hour TTL and no second breakpoint are introduced."*
- `src/main/cloudProviders.js:387-410, 445-465` builds the Anthropic body:
  every system message is lifted into `system` (one block, so the lone
  breakpoint lands on that merged dynamic blob) and the conversation messages
  follow with **no cache marker and no end-of-history breakpoint**.

Consequences on direct Anthropic:

1. Only `tools + merged system` is even eligible for caching; every
   user/assistant/tool message after it is reprocessed on every request,
   including every intermediate tool round.
2. The single breakpoint itself lands on the merged system block that
   contains the dynamic memory/browser/skills/crew text from §1, so even the
   prefix write is frequently invalidated (or the system hash differs from
   the last write).

The existing live-verification doc (`docs/anthropic-cache-reuse-verification.md`)
verified reuse only for two synthetic requests with a *byte-identical system
block* and one changing final user message; that shape is not what a real
multi-turn run sends.

## 3. All other providers rely on automatic prefix caching, defeated by §1

| Target | What the code sends | Why it misses |
| --- | --- | --- |
| OpenAI / OpenAI-compatible cloud (`prepareCloudPayload`, `cloudProviders.js:445-470`) | No `prompt_cache_key`, no session/routing key, no `previous_response_id` | Automatic prefix cache needs an identical prefix. First message mutates every turn/round (§1), so reuse is 0 tokens. Missing routing key makes cache hits less likely across machines. |
| OpenRouter non-Anthropic | No cache field (automatic server-side) | Same prefix mutation; automatic cache follows the provider's prefix rules. |
| OpenRouter Anthropic | Top-level `cache_control: ephemeral` (`promptCaching.cjs:190-192`) | Still depends on a stable prefix; merged system changes at token 0 defeat it. |
| llama.cpp local | `cache_prompt: true` (`memoryChat.mjs:920`); server launched with `--cache-ram` / `--ctx-checkpoints` (`engineManager.js:185-186`) | llama.cpp KV/checkpoint reuse matches the longest **identical token prefix**. Mutating the leading merged system message leaves only the static base prompt reusable; practically the whole history is re-prefilled. Using the local engine also adds §4's per-round measurement. |
| Basalt local | `normalizeBasaltRequest` strips `cache_prompt` (`basaltEngine.js:176-180`); server launched with `--prompt-cache` / `--checkpoint-pool-mib` (`basaltEngine.js:74-75`) | Same exact-prefix rule for checkpoints; a changed first message gives no reuse. |

In short: every provider is doing what it was asked, but the prompt is shaped
so no cache can match. The model truly re-reads the whole transcript each
turn.

## 4. The post-tool-call pause (local engines)

Before a local request leaves the main process, `localEngineFetch` routes it
through `createContextGuardedFetch` (`src/main/localEngineFetch.js:21-34`),
which calls `createPromptMeasurer` → `measure()` (`src/main/contextBudget.js:149-215`)
on **every** request:

1. `GET /props` (capped at 2.5 s),
2. `POST /apply-template` with the full merged prompt to render the chat
   template,
3. `POST /tokenize` with the fully rendered prompt to count tokens.

The measurement cache is keyed by a SHA-256 of the full payload including
`history + tools` (`contextBudget.js:194-197`). Every tool call appends a tool
result, so the key changes on every round and the cache never helps during a
turn. A turn with N tool rounds pays N full template renders + N full
tokenizations of an ever-growing prompt **plus** the model's own full-prompt
prefill because the KV/prefix cache missed (§1). That is the long pause after
each tool call. For cloud providers this server-side render/tokenize step
does not run (they use `approximateTokens`), so the pause there is primarily
the defeated prefix cache.

Additional per-round work: `refreshMemoryContext` rebuilds the session prompt
(memory DB query/ranking, project file reads, skills, browser list, crew)
synchronously before each dispatch.

## 5. Why OpenGhost does not exhibit this

OpenGhost's equivalent design (see `docs/openghost-prompt-processing-report.md`):

- The base system prompt is static and placed first; the per-turn notes block
  is appended at the **end** of the message list each request, not merged
  into the leading system message.
- Anthropic requests mark both the stable prefix and the message seam/tail
  with `cache_control`, so conversation history is actually cached.
- OpenAI requests set `prompt_cache_key` (plus session routing) and rely on
  a stable prefix.
- Local/llama.cpp requests keep the prefix identical across rounds, so
  `cache_prompt` / checkpoint reuse works.

Continuum does the inverse: dynamic state is hoisted into message 0 and
Anthropic marks only that single block.

## 6. What fixes it (implemented)

1. **Only the leading contiguous system turn is merged.** Later runtime system
   notices are delivered chronologically as user-role context notes rather than
   hoisted into message 0 (`src/lib/systemMessages.cjs`).
2. **Stable instructions and dynamic tail are split.** Memory, triggered skills,
   browser tab, crew section, plan, execution environment, and session notes live
   at the request tail and are refreshed there each round
   (`src/main/promptBuilder.js`, `src/lib/memoryChat.mjs`,
   `src/main/ipcHandlers.js`). The stable leading prompt stays byte-identical
   across turns and tool rounds; memory retrieval can change without rewriting
   the prefix.
3. **Anthropic:** mark the stable tools/system prefix plus up to three durable
   conversation content blocks (four-breakpoint maximum), excluding transient
   tail blocks so the cache boundary ends on reusable history
   (`src/lib/promptCaching.cjs`, `src/main/cloudProviders.js`).
4. **OpenAI-family:** official `api.openai.com` requests send a stable
   `prompt_cache_key` derived from model, stable system text, and first user
   message (`src/main/cloudProviders.js`). Other compatible providers keep
   automatic prefix caching with the now-stable prefix.
5. **Local measurement remains a separate follow-up:** the context guard still
   renders and tokenizes the changing prompt for exact local capacity checks.
   The prefix-cache fix removes full re-prefill; optimizing that measurement
   path is not required for cache reuse and can be handled independently.

## 7. Local vs cloud: what is shared and what is local-only

The local observation does not make this a local-engine problem. The request
assembly happens in shared code before the provider branch
(`src/lib/memoryChat.mjs` → `sanitizeChatMessages` → `mergeSystemMessages`),
and the local and cloud transports consume the same `requestPayload`.

| Layer | Applies to | Effect |
| --- | --- | --- |
| Merged dynamic first system message (§1) | **Local and cloud** | Destroys prefix reuse for any cache that matches on prefix. Local: llama.cpp/Basalt KV checkpoints. Cloud: OpenAI automatic prompt cache, OpenRouter automatic cache, Anthropic system-block cache. |
| Direct Anthropic single breakpoint, no tail marker (§2) | **Cloud only (Anthropic direct)** | Conversation history after the system block is never cached, so the whole transcript is re-processed on every request even if the prefix were stable. |
| Missing `prompt_cache_key` | **Cloud only (OpenAI-family)** | Automatic prefix cache becomes routing-sensitive; combined with §1 it cannot hit reliably. |
| `/props` + `/apply-template` + `/tokenize` full-prompt measurement per round (§4) | **Local only** (`localEngineFetch` → `createContextGuardedFetch`) | Adds a full template render and full tokenization of the growing prompt before every local request whose payload hash changed. Cloud path only calls `approximateTokens` locally (cheap) and does no server-side render/tokenize before the API call. |

So for local llama.cpp/Basalt, the pause after a tool call is: full-prompt
template render + full tokenization (§4) **plus** full/partial re-prefill
because the prefix cache missed (§1 + §3). For cloud it is the provider
re-prefilling the prompt (§1; and for Anthropic direct, all history by design
of the single breakpoint, §2). The user's suspicion is correct: taking the
same Continuum build to a cloud provider does not remove the prefix-mutation
defect, and on direct Anthropic the cache setup is strictly worse than the
local case.

