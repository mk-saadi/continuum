# Google Workspace Integration Investigation Handoff

Date: 2026-12-18  
Repository: `/home/mk_saadi/projects/persona-projects/llm-electron` (Continuum)  
Status: Read-only architecture and requirements review; no implementation changes made.

## User goal and preferred OAuth model

Continuum should optionally connect to Google services so users can enable tools for Calendar, Docs/Drive, Gmail, and Google Tasks. The user prefers a bring-your-own OAuth client approach: each Continuum user creates their own Google Cloud project/desktop OAuth credentials and configures them in Continuum. Agent access should be controlled by Continuum's permission/approval system. The project is local-first and has no planned hosted data backend or budget.

## Executive assessment

The existing Electron architecture can host these integrations, but there is no native Google OAuth, Calendar, Gmail, Docs, or Google Tasks integration today. There is also no general-purpose secure token vault. The central agent tool catalog and policy system are good extension points, while local scheduled agent tasks are a separate feature from Google Tasks.

Recommended build shape: main-process-only Google OAuth/API services; narrow preload IPC; no token exposure to renderer/model; separate per-service enablement and tool registration; read access available only when enabled; external writes routed through existing approval enforcement. Start with Calendar, then selected-file Docs/Drive and Google Tasks. Treat Gmail as a separate later decision due to its restricted read scopes and larger policy burden.

## Continuum architecture findings

### Existing integration seams

- Settings invoke a narrow preload API, then trusted main-process IPC handlers. Relevant references: `src/preload.js` (Cloud provider methods around lines 84-91), `src/main/ipcHandlers.js` (handler registry around lines 350-370 and trusted sender dispatch around lines 1860+).
- SQLite has a generic `app_settings(key, value_json)` table in `src/main/db.js` around lines 496-499. Cloud Providers store API keys in JSON settings (`src/main/cloudProviders.js` around lines 48-70 and 109-114); renderer responses hide the saved key. This is not encrypted token storage, so do not copy it for OAuth refresh tokens.
- `src/main/configStore.js` uses Electron `safeStorage` for one protected workspace-network receipt (around lines 56-73), checks encryption/backend availability, and gates protected behavior when not secure (around lines 90-115). A dedicated OAuth credential store and explicit unavailable-encryption behavior are still needed.
- Agent tool definitions are assembled in `src/main/tools/agentTools.js`. `src/main/promptBuilder.js` filters visibility by effective permissions, enabled services, and compact/full tool profiles. Tool execution flows through `src/main/toolPermissions.js` and `src/main/toolApprovalPolicy.js`.
- Tool capabilities are centrally mapped in `src/main/toolApprovalPolicy.js` near lines 10-38. Current `TASK_WRITE` actions always require approval at base policy (around line 164); `READ` is allowed subject to mode. Google remote writes are external side effects and should have explicit per-operation approval semantics. Do not classify Google mutations as workspace-contained writes.
- Continuum scheduled tasks create local agent runs and have independent schedules/models/permission modes (`src/main/tools/scheduledTaskTools.js`). Google Tasks is a distinct task provider and must not be conflated with local scheduled tasks.

### Existing tests and packaging

- `npm test` runs Node test suites across `tests/*.test.cjs` and `.mjs`; targeted tests exist for cloud providers, permissions, IPC, and scheduled tasks.
- `package.json` and its lockfile currently do not show a Google OAuth/Google APIs client dependency. Decide whether to use Google client libraries or implement a minimal REST + OAuth layer before editing dependencies.
- Electron production packaging includes `src/main/**/*.js`, `src/preload.js`, and `src/lib` resources via `package.json` build files. A new main-process module should be covered by the existing packaging rules.
- The current worktree has many pre-existing modified and untracked files. Any implementation should preserve them and avoid broad resets/cleanup.

## OAuth and security requirements

- For a desktop client, use the system browser, loopback callback, PKCE, state/CSRF verification, strict callback validation, and short-lived authorization state. Do not collect Google passwords or use a web client secret in a desktop-client design. Google describes desktop clients as public clients and recommends PKCE: <https://developers.google.com/identity/protocols/oauth2/native-app>
- The user-provided client ID identifies their OAuth app. Each user also owns its Google Cloud API enablement, consent-screen configuration, test-user list/publishing state, and Google-side scope verification. BYO credentials do not automatically remove warnings or scope requirements. Testing-mode users/tokens have limitations; Personal mode is restricted to its creator's single account: <https://support.google.com/cloud/answer/15549945?hl=en>
- Persist refresh tokens only in the Electron main process using OS-backed protected storage. Never return tokens through IPC, include them in prompts/tool results, or log OAuth responses. Define behavior for unavailable/weak OS encryption, token revocation, disconnect, app-data migration, and backup/deletion.
- Google content may leave the device if sent in context to a cloud model provider. The integration must make this data flow visible and ideally let users choose which services/content can be used by agents or cloud models.
- Google Workspace API Standard Tier REST usage is currently described as no-cost within published quotas; re-check current API tier/quota at implementation/release time. Free usage does not eliminate policy, scope, quota, or possible verification requirements: <https://developers.google.com/workspace/guides/quota-pricing?hl=en>

## Service-specific scope and product implications

- **Calendar:** Use Calendar REST API, not iCal secret URLs, for writes and reliable identity. Define whether Continuum reads all accessible calendars or only user-selected calendars; whether it lists events only or also calendar metadata; and whether local Continuum entries sync or remain independent. Prefer narrow event scopes; Google lists `calendar.events.readonly`, `calendar.events.owned.readonly`, `calendar.events`, and `calendar.events.owned` options: <https://developers.google.com/identity/protocols/oauth2/scopes>
- **Docs/Drive:** Docs API scopes `documents` and `documents.readonly` are sensitive; `drive.file` is recommended/non-sensitive and limits access to files explicitly used/shared with the app. A safe initial product would let the user open/select a specific Drive file, then read/edit it, rather than silently search the whole Drive: <https://developers.google.com/workspace/docs/api/auth?hl=en>
- **Gmail:** Current Gmail scopes include restricted scopes for reading messages (`gmail.readonly`), composing (`gmail.compose`), modifying (`gmail.modify`), while `gmail.send` is sensitive and narrower. Restriction/verification work is materially higher; treat read, draft, send, archive/label, and delete as separate capabilities and request only implemented scopes: <https://developers.google.com/workspace/gmail/api/auth/scopes>
- **Google Tasks:** Separate API scopes exist (`tasks.readonly`, `tasks`). Define mapping of task lists, due dates, status, completion, recurrence support, and avoid overlap/confusion with Continuum scheduled agent tasks: <https://developers.google.com/identity/protocols/oauth2/scopes>
- Google desktop OAuth does not support incremental authorization. If a user enables another service later, they may need to re-consent to the configured scope set. Design activation UI and scope manifest around this: <https://developers.google.com/identity/protocols/oauth2/native-app>

## Decisions to resolve before implementation

1. Calendar source of truth: Google authoritative for linked events, Continuum local calendar authoritative, or separate independent calendars? Which calendars may agents access?
2. Docs/Drive: selected/opened files only using `drive.file`, or full Drive search/access? Start selected-file unless the product requires broader search.
3. Gmail scope: is full message reading essential, or can the first version provide send-only/drafts? Do not request restricted read scopes until the feature need and policy path are explicit.
4. Google Tasks: required for v1, and how it differs from Continuum local/scheduled tasks.
5. Approval defaults: recommend approval for each external mutation (Calendar create/edit/delete, Docs changes, Gmail send/delete, Tasks create/edit/complete/delete), with the precise target and before/after content in the confirmation. Decide whether any repeat/autonomous writes can be explicitly enabled later.
6. Scope-onboarding behavior: configure client first, then per-service toggles; communicate Google’s scope consent and possible re-consent behavior when adding services.
7. Credential security fallback: require Electron safeStorage with a strong OS backend, or allow opt-in unencrypted persistence with an explicit warning. Default should fail closed rather than silently write bearer/refresh tokens in SQLite.
8. Local cache/retention: decide what Google records Continuum stores, for how long, how disconnect purges them, and whether event/message content may enter local memory/chat history.

## Suggested implementation sequence

1. **OAuth foundation:** user-supplied desktop client ID, system-browser PKCE flow, loopback listener with ephemeral port, state validation, token exchange/refresh/revocation, OS-backed token vault, connect/disconnect/status UI. Include test doubles for OAuth endpoints and callback abuse cases.
2. **Calendar v1:** list/select calendars, find events in a bounded date range, create/update/delete events; persist Google IDs/ETags and sync metadata; use approval previews for writes. Decide local-vs-Google ownership before schema work.
3. **Google Tasks:** implement as its own provider with explicit mapping and operation tests, after the model relationship is defined.
4. **Docs v1:** selected-file workflow via `drive.file`; list/open selected items and create/edit Docs without broad Drive search.
5. **Gmail later:** scope and policy review first; separate read, draft/send, and destructive operations. Gate send/delete with explicit approvals.
6. **Hardening/acceptance:** token refresh/revoke, network and API errors, quota/rate limiting, idempotent retries, conflicts, timezone/recurrence coverage, logs/redaction, provider-data prompt injection treatment, cloud-model disclosure, app-data migration, and user-facing data deletion.

## Suggested initial tool surface

Keep service tools explicit and scoped rather than one broad `google` tool:

- Calendar: `google_calendar_list`, `google_calendar_find`, `google_calendar_create_event`, `google_calendar_update_event`, `google_calendar_delete_event`.
- Tasks: `google_tasks_list`, `google_tasks_create`, `google_tasks_update`, `google_tasks_complete`, `google_tasks_delete`.
- Docs/Drive: `google_drive_pick/list_selected`, `google_doc_read`, `google_doc_create`, `google_doc_edit` (selected file IDs only in initial scope).
- Gmail (later): separate search/read/draft/send/archive/delete tools with capability-specific scopes and approvals.

Every execution should re-check service enablement, valid token, current permission mode/revision, target account/resource ownership, and user approval at the main-process boundary. Renderer toggles and model prompt instructions are not authorization boundaries.

## Verification and limitations of this investigation

- Read-only source inspection only; no test suite, build, OAuth setup, live API call, or runtime behavior was exercised.
- Google documentation links above were checked during this investigation on 2026-12-18; scope classifications, OAuth audience behavior, and pricing/quota rules can change and should be verified immediately before implementation and release.
- No memory-derived project facts were used; findings above come from current repository inspection and linked Google documentation.
