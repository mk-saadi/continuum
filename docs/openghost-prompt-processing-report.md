# OpenGhost prompt-processing analysis

**Question:** When you send a prompt, the agent is slow the first time. After
that, later prompts start generating quickly — as if the agent only processes
the new prompt because everything before it is already "in its context".
Is that true?

**Verdict: effectively true, mechanically false (for almost every provider).**

OpenGhost re-sends the *entire* conversation — system prompt, every user
prompt, every assistant reply and tool step — on every single request. What
changes after the first request is not what is sent, but what the provider
has to **compute**: providers serve the unchanged prefix from a prompt
cache, so only the new suffix is actually processed (prefilled). The one
exception is GitHub Copilot, which is genuinely stateful within a turn.
The codebase is deliberately engineered around this: large parts of
`chat.js` exist solely to keep the request prefix byte-for-byte stable so
the provider cache keeps hitting.

---

## 1. What OpenGhost actually sends on every request (the wire)

For a normal (non-Copilot) turn, `Chat.request()` rebuilds the whole request
from scratch every step (`chat.js:3901-3925`):

```js
const system = (await this.system(conv)).map(content => ({ role: 'system', content }));
const messages = [...system, ...withPictures(this.history(conv), UserContext.pictures())];
const notes = [...this.notes(conv, messages), ...];
const at = this.seam(conv, messages);
if (messages[at]) messages[at] = { ...messages[at], cache: true };
messages.push(...notes);
…
result = await Providers.stream(turn.config, { messages, tools: …, session: this.session(conv), … });
```

- `history(conv)` (`chat.js:3029-3049`) returns **all** messages since the
  last compaction summary: every user prompt and every assistant reply,
  flattened via `flat()` (`chat.js:830-845`) which expands each assistant
  entry's stored `steps` (text, tool calls, tool results, signed/encrypted
  reasoning blocks) verbatim (`chat.js:719-732`, `assistantStep`).
- The system prompt is two parts rebuilt each request (`chat.js:2874-2898`):
  a large shared part (agent instructions + formatting guide — the app
  budgets ~29,000 base tokens for instructions/tools alone,
  `providers.js:10-14`) and a per-chat part (folder, user instructions,
  `AGENTS.md`).
- `Providers.stream` passes that full `messages` array unchanged to the
  main process (`providers.js:109-114`, `163-171`), which routes it to a
  provider engine (`desktop/llm.js:17,29-34`). Each engine converts and
  sends the full array:
  - OpenAI/ChatGPT: `convert(messages, …)` → Responses API `input`,
    with **`store: false`** and no `previous_response_id` anywhere in the
    repo (`desktop/openai.js:228-249`; repo-wide grep for
    `previous_response_id` = 0 matches). This is a purely stateless API.
  - Anthropic (`desktop/anthropic.js:118-130,171-186`), OpenRouter
    (`desktop/openrouter.js:201-207,219-243`), DeepSeek
    (`deepseek.js:72-76,91-99`), OpenCode (`desktop/opencode.js:322-350`),
    local/custom (`desktop/local.js:340-351,455`) — all send the full
    converted message list every time.

So on the wire, request *N+1* is a superset of request *N*. OpenGhost itself
keeps no server-side conversation state for these providers (OpenAI even
explicitly disables storage). The "already in context" feeling comes from
the provider side.

## 2. Why the first request is slow and later ones are fast: prefix prompt caching

On the first request the provider must prefill (process) the whole prompt —
system (~29k tokens) + tools + history — and writes that prefix to its
prompt cache. On later requests, if the prefix is identical, the provider
reads it from cache (fast, cheap) and only processes the tokens after the
last cached position. OpenGhost sets up that hit explicitly, differently
per provider:

| Provider | Mechanism in code | Evidence |
|---|---|---|
| Anthropic (Claude) | Explicit `cache_control: {type:'ephemeral'}` marks: end of system part 1, end of system, the "seam" message (last message of previous request), and API-side end-of-request mark | `desktop/anthropic.js:95-104,181-183`; seam `chat.js:3020-3025,3911` |
| OpenRouter (Claude models) | Same ephemeral marks on system parts + top-level `cache_control` | `desktop/openrouter.js:199-204,231-233` |
| OpenAI / ChatGPT | Automatic prefix caching + routing key `prompt_cache_key = session` (the stable per-chat id) so requests land on servers holding the cache; ChatGPT also sends `session-id` header | `desktop/openai.js:193-198,247-249`; `chat.js:5995-5998` (`session()`) |
| DeepSeek | Fully automatic: "DeepSeek matches a request against its cache from the first word on" — only message order matters | `deepseek.js:69-76,98` |
| OpenCode (Go) | Full messages sent; deterministic `x-opencode-session` header per chat routes to the same session/cache upstream | `desktop/opencode.js:238-240,322-350,627` |
| Local / custom | Full messages, no cache marks of its own; any KV/prefix reuse is up to the user's server (Ollama path reports `cached_tokens: 0`) | `desktop/local.js:351,455,489` |
| GitHub Copilot | **Genuinely stateful session** — see §4 | `desktop/copilot.js:535-545,841-929` |

Every engine also parses the provider's reported `cached_tokens` /
`written_tokens` from usage (e.g. `desktop/anthropic.js:246-252`,
`desktop/openai.js:291`, `desktop/openrouter.js:345-351`), and the app
tracks `conv.sent` = how many messages the last request contained
(`chat.js:3915-3917`) purely to place the next cache mark ("seam") exactly
where the previous request ended. The intended effect is stated in the
code's own comments, e.g. `chat.js:2874-2878` ("a provider serves it from
its cache whichever chat asks") and `providers.js:198-204` (predictions
reuse "the chat from its cache … paid for little more than the answer").

Note the agent loop makes this matter even within one user prompt:
`loop()` calls `request()` again after every tool batch
(`chat.js:2777-2786`), each time rebuilding the full history plus the new
tool results appended at the end. Steps 2, 3, 4… of the same task are
cache hits after the first step's prefill — this is likely the biggest
contributor to the perceived "instant follow-ups".

## 3. The engineering that keeps the prefix stable (why the cache actually hits)

Prompt caches only hit on an identical prefix, so OpenGhost is carefully
append-only:

- **Notes are appended, never edited in.** Anything that changes during a
  chat — mode/tools state, browser contents, notepad, routines, calendar,
  memory, skills, peer agents, running servers, the current plan, the
  chat's private record — is delivered as new `user` messages at the end
  (`notes()`, `chat.js:2900-2977`), only when it differs from what was last
  told. The comment at `chat.js:2900-2903` says why: *"Told in the system
  prompt … every change would make the provider read the whole chat anew."*
- **Sent notes and replies are persisted into the entry's `steps`**
  (`keep()`, `chat.js:3915-3917`), so the next request's prefix is the
  previous request plus only the new tail — word for word.
- **Provider-native blocks are preserved verbatim** (Claude signed
  thinking, OpenAI encrypted reasoning, OpenRouter reasoning details) so
  history replays exactly (`chat.js:719-732,830-845`).
- **System part 1 is identical in every chat on the machine**, so even a
  brand-new chat can hit the shared cache for the ~29k-token base
  (`chat.js:2874-2884`).
- **One-off jobs don't pollute the cache:** side requests (`once`: titles,
  compaction; `aside`: next-message predictions) strip cache marks or
  write none at their end (`desktop/anthropic.js:167-170,181-183`,
  `providers.js:108`).

## 4. The exception: GitHub Copilot is truly stateful (within a turn)

Copilot goes through the Copilot CLI's session protocol
(`desktop/copilot.js:535-545,841-929`):

- One user message opens one session (`session.create` + one
  `session.send` prompt). While the agent runs tools, the session stays
  open and OpenGhost hands back **only the tool results**
  (`session.tools.handlePendingToolCall`, `desktop/copilot.js:854-876`) —
  the model never re-reads anything; this also avoids Copilot's per-prompt
  premium-request counting (comment at `desktop/copilot.js:537-543`).
- But a *new user turn* is **not** continued in that session: on
  `session.idle` the session is closed (`desktop/copilot.js:643`), and the
  next user prompt creates a fresh session whose system prompt bakes in the
  whole history as `<conversation_history>` text (`formatMessages`,
  `desktop/copilot.js:458-518`, esp. line 505). The same full-rebake
  happens after compaction, message edits, app restart, model/effort
  mismatch, or the 15-minute wait limit (`desktop/copilot.js:541-543,546`,
  `follow()` guards at 583-597). Test coverage mirrors this:
  `tests/copilot.cjs:357-407` (session continues for tool steps; mismatched
  history "starts again from the whole of it").

So Copilot is delta-only *inside* a turn, full-history *between* turns —
the exact opposite granularity from the other providers (full send every
time, cache reuse across turns).

## 5. When the hypothesis breaks: full reprocessing happens again

The fast-after-first behaviour is conditional on the prefix staying
identical and the provider cache entry still existing. OpenGhost itself
lists/creates the main breakers:

- **Compaction.** At ~90% of the model window (`providers.js:13`,
  `chat.js:4743-4745`) the history is replaced by a summary + last kept
  turns + tail (`chat.js:3029-3049`) and `conv.sent` resets to 0
  (`chat.js:4885`). The prefix diverges → one full prefill/cache-write,
  then fast again. Manual compaction and model switches (which compact
  first, `chat.js:2763-2764`) do the same.
- **Effort/thinking changes.** Per `providers.js:198-204`: Claude's cache
  is invalidated by a thinking/effort change, and DeepSeek keeps a separate
  cache per setting.
- **Edits to the past.** Editing/taking back/forking mid-history changes
  bytes inside the cached prefix → miss from that point on. (When a Copilot
  session can no longer be matched, it likewise reopens from whole history,
  above.)
- **Per-chat system changes.** `AGENTS.md` is re-read every request and
  user instructions/files are in system part 2 (`chat.js:2876-2878,2889-2897`);
  if they change, the prefix changes at that point.
- **Cache expiry / routing.** Ephemeral marks (`cache_control`) and the
  OpenAI `prompt_cache_key` are best-effort server-side hints with their
  own TTLs/routing; a long-idle chat, a different account/key, or a
  provider without prefix caching (local/custom servers) can all miss —
  OpenGhost cannot guarantee a hit, it can only set up the conditions.
- **Different model = different cache** (and signed thinking blocks are
  stripped when another model reads the history, `chat.js:847-851,3052-3067`).

## 6. Cost/latency implications worth knowing

- You still **upload the full text every request** — cache savings are
  compute-side (provider prefill time and cached-token pricing), not
  bandwidth. The app's own token accounting reflects this: prompt tokens
  include cached ones, tracked separately as `cached_tokens` /
  `written_tokens` in usage (surfaced in the app's usage views).
- Time-to-first-token should drop sharply from turn 2 onward (and from
  step 2 within a turn) **if** nothing in §5 intervened and the provider
  honoured the cache — which matches the observed behaviour.
- First-ever request in a new chat can still be fast for the shared system
  part 1 (cache shared across chats on the same account), but the per-chat
  part 2 + history is a fresh write.

## 7. Evidence index (OpenGhost source)

| Claim | Location |
|---|---|
| Full history rebuilt & sent every request | `chat.js:3901-3925` (`request`), `3029-3049` (`history`), `830-845` (`flat`) |
| Steps/native blocks preserved verbatim | `chat.js:719-732,3915-3917` |
| System prompt split for shared cache | `chat.js:2874-2898`; base size `providers.js:10-14` |
| Append-only notes to protect cache | `chat.js:2900-2977` |
| Seam (mark at previous request's end) | `chat.js:3020-3025,3910-3912` |
| Stable per-chat session/cache key | `chat.js:5995-5998` |
| Anthropic ephemeral cache marks | `desktop/anthropic.js:95-104,167-183` |
| OpenRouter cache marks (Claude) | `desktop/openrouter.js:199-233` |
| OpenAI: `store:false`, `prompt_cache_key` | `desktop/openai.js:228-249`; no `previous_response_id` in repo |
| DeepSeek automatic prefix cache | `deepseek.js:69-76,91-99` |
| OpenCode session header + full send | `desktop/opencode.js:238-240,322-350,627` |
| Copilot stateful session (delta tool results; full rebake between turns) | `desktop/copilot.js:458-518,535-597,623-649,841-929` |
| Compaction resets prefix at ~90% window | `chat.js:4743-4745,4885`; `providers.js:13` |
| Effort change invalidates cache | `providers.js:198-204` |

## 8. Conclusion

Your hypothesis is **right about the effect, wrong about the mechanism**
(except for Copilot within a turn):

- OpenGhost does **not** keep the conversation "already in the agent" on
  the server, and it does **not** send only the new prompt. For OpenAI,
  Anthropic, OpenRouter, DeepSeek, OpenCode and local models it re-sends
  system + all previous user prompts + all previous assistant/tool
  responses on every request, statelessly (`store: false`, no
  `previous_response_id`).
- The speed-up comes from **provider prompt-prefix caching**, which
  OpenGhost engineers for deliberately: stable shared system prefix,
  append-only notes, verbatim step replay, a cache mark at the exact seam
  where the previous request ended, and a stable per-chat cache key. The
  provider processes the whole thing the first time (slow, cache write),
  then reads the cached prefix and only prefills the new prompt and the
  latest step — hence "it just processes the new prompt".
- Copilot is the exception that proves the rule: it literally keeps a
  session open and sends only tool results during a turn, then rebakes the
  whole history into a new session for the next user message.
- Expect the slow full-processing moment to recur after compaction, model
  or effort switches, edits to earlier messages, `AGENTS.md`/instruction
  changes, long idle gaps (cache expiry), or on providers/servers without
  prefix caching.
