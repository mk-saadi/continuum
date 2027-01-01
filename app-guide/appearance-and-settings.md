# Settings reference and personalization

Open Settings normally to start on **General**. The sidebar is grouped into Preferences, AI configuration, and System. Settings saves are section-specific; use Save/Save defaults where offered rather than assuming closing the modal saves every pending edit.

## Preferences

| Tab | Sections and purpose |
| --- | --- |
| General | Tab hibernation: timeout for inactive chats and hidden browser pages. Startup & background: keep running in tray; start at login. Git identity: commit name/email and Save identity. About Continuum: package author name and GitHub profile. The author link is not the user's Git login. |
| Keyboard Shortcuts | Customize navigation and chat bindings; clear shortcuts, reset individual actions, or restore all defaults. |
| Appearance | Visual effects (Flat/Skeu), Color theme, Background image, Surface opacity. |
| Personalization | Global assistant identity and response preferences; saved personas; optional model identity/prompt/style overrides; collapsed advanced generation controls. |
| Notifications | Desktop notifications and event switches; notification sounds, volume, and previews. |
| Mascot | Enable mascot, size, shape, particle style/count, eye size, shade, particle colors, animation, sleep, position, and previews. |

### Tab hibernation

Open **Settings → General → Tab hibernation** and choose **1 minute**, **5 minutes** (default), **15 minutes**, **30 minutes**, or **Never**. The selection saves immediately. Never disables timed hibernation.

After the selected delay, an inactive idle chat unloads its conversation interface and sidebars to release memory and stop their background effects. Its tab stays in the tab bar, and its saved conversation is kept. Ongoing responses, agent work, and pending approvals or questions prevent the chat from sleeping; switching tabs does not cancel that work.

Hibernating chat tabs use muted text and icon color without changing their icon. Hover for **Hibernating · Click to wake**, or click the chat's tab to wake it. Its unsent composer draft and previous left/right sidebar and Work panel visibility are restored. Panels that were closed stay closed until you open them; waking a chat does not open every panel or website.

Saved browser tabs restore as tab records without loading their websites. Only a displayed page or one needed by an agent wakes. Idle hidden website pages also hibernate after the configured delay, releasing their browser views. Ordinary website tabs have no fixed count limit. [Delegated browsing](workspaces-and-files.md#delegated-browsing) has separate limits for active assignments and tabs.

A sleeping website reloads when used again. Cookies and persistent site data remain, but unsent website forms, page scroll position, and other live page state may be lost. Hibernation does not clear browser storage, delete chat history, or unload a local model. Running terminal processes continue when their interface is hidden or unloaded; closing Continuum still stops them.

### Keyboard shortcuts

Open **Settings → Keyboard Shortcuts**, under Preferences. **Open Models page** defaults to **Ctrl+Shift+L** and can be changed here. The [navigation shortcut table](getting-started.md#navigation) lists the defaults, including separate bindings for **New casual chat** (Ctrl+T) and **New chat in current workspace** (Ctrl+Shift+T).

1. Select the shortcut button beside an action. It changes to **Press shortcut…**.
2. Press a new combination with Ctrl, or Command on Mac. Shift is optional; Alt combinations are not supported.
3. The new binding saves immediately and takes effect without restarting or a separate Save button.

If the combination is already assigned to another listed action, an error names that action. Change or clear the other binding first. Alt+1 through Alt+9 are fixed shortcuts for selecting tabs by their left-to-right position and are not listed or editable here. Ctrl+Tab and Ctrl+Shift+Tab are reserved for switching tabs and cannot be assigned here.

While recording, press **Escape** to cancel or **Delete** / **Backspace** to clear the binding; the action then shows **Unassigned**. Choose **Reset** beside an action to restore its default. If that default is in use by another action, resolve the conflict first. **Restore all defaults** resets every binding at once. Bindings are saved locally for this app installation and apply across workspaces.

### Appearance

Theme controls colors; Flat/Skeu controls surface style. Choose/replace/remove a static background image. Surface opacity controls how solid surfaces appear over it; lower values reveal more image. Text/icons remain opaque. A missing image produces a warning; choose another or remove it. Background image selection requires the desktop API.

### Personalization

Open **Settings → Personalization**, under Preferences. This combines the former **Avatar & Branding** and **Chat & Generation** pages. Use it for assistant names, avatars, response style, instructions, reusable personas, and model overrides. These preferences guide responses; they do not change model capabilities or tool permissions.

#### Change the default assistant

1. Under **Assistant identity**, set **Global LLM Name**, choose **Global LLM Avatar**, or toggle **Enable avatars**. Identity changes save as edited.
2. Under **Default response preferences**, choose characteristics and optionally fill **Global Default System Prompt** with role, personality, speech, or behavioral instructions.
3. Choose **Save defaults** to save response preferences. Closing Settings does not save pending prompt or characteristic edits.

| Characteristic | Choices |
| --- | --- |
| Base style and tone | Default, Professional, Friendly, Candid, Quirky, Efficient, Cynical |
| Response length | Short, Default, Detailed |
| Warmth | Less, Default, More |
| Enthusiasm | Less, Default, More |
| Headers and lists | Less, Default, More |
| Emoji | Less, Default, More |

**Advanced generation** contains Temperature, Top-P, Top-K, Repeat penalty, and Max tokens. These are generation controls, separate from the personality characteristics. Specific custom instructions and the user's request take precedence over style preferences; actual adherence varies by model.

#### Create and use a persona

1. Under **Saved personas**, choose **Create persona**.
2. Enter a **Persona name**, an optional **Description** and **Persona avatar**, characteristics, and optional **Custom instructions**. Both character personas and practical roles such as a study tutor are supported.
3. Optionally expand **Advanced → Preferred model**; **Keep the current model** leaves the current choice in place when applying the persona.
4. Choose **Save persona**.
5. In Casual Chat, open the right sidebar and its **Persona** section. Choose the saved persona under **Persona for this conversation**. **Manage personas** opens the Personalization page.

Use **Edit**, **Duplicate**, or **Delete** beside a saved persona to manage it. Deletion requires a second confirmation. A chat stores its own copy: editing or deleting a library persona does not rewrite existing chats. Choose **Reapply persona** in the sidebar to refresh a chat from the saved version; this discards chat-specific persona edits and may require confirmation. A deleted persona remains usable as the chat's saved copy until another persona or Default is selected.

#### Customize only this conversation

In Casual Chat's right sidebar, edit **System prompt → Instructions for this chat**, then choose **Save prompt**. This changes the current chat without changing the library persona or global/model defaults. For example, suggest “Explain step by step with examples” for a tutor, or “Keep answers short and avoid emoji” for a concise assistant. Present examples as text the user can enter, not as settings already applied.

#### What Default means

**Default · Use model/global settings** is an inheritance option, not a separate saved persona. The prompt precedence is **chat-specific prompt or selected persona → per-model prompt → global prompt → built-in assistant behavior**. Choosing Default clears the selected persona and its chat prompt override so model/global settings apply again.

Characteristics inherit individually from model settings to global defaults when Default is active. A selected persona uses its own characteristics; its Default characteristic choices do not pull in conflicting global/model characteristics. Saving a chat-specific prompt without a named persona also replaces the default personality preferences. Names and avatars have their own fallback: a configured persona identity takes precedence, then the model identity, then global identity; blank model names ultimately use the model filename. Existing replies retain their saved names.

#### Override one model

Expand **Model overrides**, find the model, and set its name or upload its avatar. Expand that model's **Response preferences** for its prompt, characteristics, and **Advanced generation**. Choose **Save defaults** for response changes. Each characteristic offers **Use global setting** to restore inheritance for that characteristic. **Inherit all global defaults** clears all saved response-profile overrides for that model, including sampling and memory overrides; it does not clear the separate model name/avatar settings.

Global/model avatar uploads accept PNG/JPG/JPEG; persona uploads also accept WebP. Images over 20 MB are rejected. Changing names or avatars does not change model weights. This guide explains the controls, not the user's currently selected persona or live settings; inspect authorized state or ask the user when that distinction matters.

### Notifications

Desktop switches cover task completion, execution errors/failures, context/token overflows, and agent-needs-input. **Notify only when unfocused / backgrounded** changes when desktop alerts appear. Sounds have their own enable switch, volume, event switches, and Preview. If alerts seem absent, distinguish desktop events from sound settings and check OS notification restrictions.

### Mascot

**Ctrl+Shift+M** toggles **Enable mascot** and saves the change immediately. Customize the binding in **Settings → Keyboard Shortcuts**. This controls the in-app mascot; the new-chat illustration still appears.

The in-app mascot follows the cursor and remains visible above dialogs. Size is 80–240 px. Shape defaults to Cat and offers Circle/Pill/Squircle/Robot/Cloud/Cat/Bear/Ghost/Frog/Star/Crystal; particle style offers Dots/Asterisks/Squircles/Mixed. Particle count targets 200–2,400 on a complete grid, with actual counts varying slightly by shape. Curvature & depth is 0–100%, with cursor-directed surface lighting and subtle perspective. Eye size is 60–150%; Expression shade is Soft/Original/Bright. Particle colors offers Default expression colors or Theme primary for all expressions, replacing hue rotation. Animation mode is System/Full/Reduced; Reduced settles to a static face. Sleep after inactivity offers Never/1/5/15 minutes. Lock position, Reset position, and Reset mascot settings affect placement/preferences. Preview expression, Replay expression, and End preview only demonstrate expressions; they do not start tasks. Drag or use arrow keys on the focused mascot to move it; right-click opens its menu. New chat always displays the mascot illustration using these preferences, even when Enable mascot is off; that switch controls the in-app mascot.

### Floating window and desktop mascot

In Casual Chat or a Workspace chat, choose **Run Settings → Open floating window**. The window shares the current conversation and draft. Choose **Switch mascot mode** to show just the mascot on your desktop. Drag it to move it. Click or press Space to pin or unpin the status card. Double-click or press Enter to return to chat.

The mascot follows your cursor even outside Continuum when animation is enabled. Both mascots share the size, appearance, and optional **Glass sphere** setting in **Settings → Mascot**. Under **Sphere and HUD**, keep **Black glass** (the default) or choose **Follow app theme** to adapt the background, border, highlights and shadows. Your particle color choice stays unchanged. Choose **Reduced** animation to keep the face still.

Hover over the desktop mascot for half a second to see the attached chat, elapsed time, activity and available plan progress. The title beside the status is the attached chat. Typing shows **Listening**. After a reply, a one-line preview fades away. Worker counts refer to this request only. The mascot can also show upcoming scheduled tasks within ten minutes of their next run.

Right-click to start a Casual or Workspace chat, switch between open conversations, stop generation, reveal the main window, return to floating chat or hide the mascot. Hiding it leaves the chat running.

Drop text to append it to the draft, or drop supported files to stage them using the chat’s attachment policy. A web URL offers **Open in Work panel browser** or **Investigate in chat…**. Review the draft before sending. Dropping one folder offers to open it as a Workspace. New Workspaces created this way start in Read Only mode.

Change **Floating window (global)** under **Settings → Keyboard Shortcuts**. Under **Settings → Appearance → Floating window**, you can hide messages or restore the window on startup.

#### Opening, pinning, and privacy

The global shortcut defaults to **Ctrl+Shift+Space** (Command+Shift+Space on Mac). Pressing it shows and focuses an open floating window, or summons one for the last chat. The header also has **Always on top** (pin) and **Close companion** controls.

In **Settings → Appearance → Floating window**, **Hide messages in the floating window** hides the conversation, draft, approvals, queue, and file list in the floating chat and shows “Private” instead; the status panel then shows “Private chat” without plan or worker detail. **Restore floating window on startup** reopens the last attached chat when Continuum starts.

#### The floating chat itself

In full (non-mascot) mode the floating window is a working chat, not just a preview: it shows the transcript, a composer, an attach-files button, and a model selector toolbar. You can send a message, steer a running agent, stop generation, answer questions, allow or deny approvals, withdraw queued steering, switch models, and load or unload local models. Attachment drops accept up to 10 files, 20 MB each and 50 MB total.

During a run, look below the agent response for the current activity, elapsed time and, when a plan exists, a segmented bar showing completed steps out of the total. Floating chat and both mascot status cards use the same worker counts. For example, **Subagents 2 · 1 working · 1 done** means two agents received work on this request. Crew members appear on a separate line.

#### The mascot mode

In mascot mode the window shrinks to the mascot. Drag to move it, click to pin or unpin the status card, or double-click to return to floating chat. Hovering shows a status card with the chat title, current activity, elapsed time, subagent/Crew worker counts for the current request only, and plan progress when available. Bubbles appear for questions, approvals, work changes, outcomes, and scheduled-task reminders within ten minutes of their next run.

The right-click menu offers **New Casual chat**, **New Workspace chat** (choosing an existing project, or a folder picker when none is listed), **Switch conversation**, **Stop generation**, **Open main application**, **Open floating chat**, and **Hide mascot**. In privacy mode, conversation names in the menu are shown as numbers instead of titles.

## AI configuration

| Tab | What belongs here |
| --- | --- |
| Cloud Providers | Text/media connections, API credentials, tests, default tool image/video providers. |
| Google Services | Desktop OAuth credentials for Calendar, Gmail, and Drive & Docs; service enablement, read/change permissions, login, reconnect, and disconnect. See [Cloud providers](cloud-providers.md#google-services-and-calendar). |
| Agents & Skills | Subagent default and capability-tier models, separate or inherited Crew model choices, optional token budgets and execution limits, and global skill imports/activation. |
| Tool Profiles | [Choose visible tool groups and estimate their token cost](tools-and-permissions.md#tool-profiles). |
| Permission Modes | [Create execution rules for chats and scheduled tasks](tools-and-permissions.md#custom-permission-modes). |
| Tools & Permissions | Automatic approval review and its model/timeout, agent Git push setting, stop-after-failure thresholds, and extra read-only runtime directories. Saved terminal approvals are in the Casual Chat right sidebar’s Permissions tab. |
| MCP Integrations | Management mode, default web search, servers, tool switches, configuration editor. |
| Memory | Global memory default, saved memories, add/delete memory. No model overrides or current-chat toggle. |

Read the corresponding topic guide for detailed instructions. Current-chat memory and automatic compression are in the right sidebar.

## System

**Storage & Data** contains:

- **Model Directory:** location used for local model discovery; Change Directory.
- **App Data Directory:** SQLite, RAG vectors, attachments, embedding models, and avatars. Choose an empty destination when migrating. The app reloads after migration; allow it to finish.
- **Workspace recovery storage:** Keep history (days) and Storage cap (MB) save when the field loses focus. **Clean up now** applies cleanup immediately. Oldest checkpoints are cleaned to enforce the cap, including pinned/recent checkpoints if necessary; pinning is not an unlimited storage guarantee. Retention affects recoverability.
- **Website data:** built-in browser profile size, HTTP cache, per-site storage estimates and cookies; refresh, search, review high-usage warnings, or clear cache/site data. See [Website data and cache](#website-data-and-cache).
- **Offline document chat:** informational local-indexing card; no configuration controls.
- **Token history retention:** retain 1, 3, 6, or 12 months and save the retention setting.

**Usage & Costs** is described in usage-and-costs.md. Local-engine and API-server controls live on the engine page rather than a main-modal Engine & API tab.

### Website data and cache

Open **Settings → Storage & Data → Website data**, then **Refresh** to measure
current usage. **Browser profile on disk** includes cache, website databases,
cookies and browser overhead. **HTTP cache** is the shared cache of downloaded
page resources. Per-site figures estimate databases, offline storage and local
storage; cookie counts are shown separately. They exclude shared HTTP cache and
cannot be added together to reproduce the full profile size. For example, a
1.4 GB profile with 1.2 GB HTTP cache can have only a few MB of measured site data.
**Some storage could not be measured** means the estimate is incomplete.

Warnings appear for a site using at least 500 MB and for a browser profile of at
least 1 GB. They are informational; data is not automatically deleted. Search
websites to find a particular origin, then choose **Clear cache** or **Clear
website data** on its row. For all sites, select **Cached files** and/or **Cookies
and website data**, then **Clear selected browser data…**. Review the scope and
choose **Confirm clear**, or **Cancel**.

Cache-only clearing preserves logins and saved website data. Clearing website
data can sign you out and delete offline work, including cookies shared with
related subdomains. The browser profile is shared, so clearing can affect tabs
in other chats; affected pages reload and may immediately store new data.
Downloaded files, chat attachments, chat history and saved Work panel tabs are
kept. Disk totals can take time to shrink. These controls manage Continuum's
built-in browser, not your external browser's profile.

**Reset an embedded sign-in choice.** After refreshing Website data, look under
**Embedded cookie permissions** for the embedded site and the page hosting it.
Choose **Reset** for that pair, then reload the page. The site can ask again.
This section appears only when there are saved choices. Clearing cookies keeps
those choices.

**Change an ad-blocking exception.** Open the affected site and choose
**Work panel menu → Resume blocking on this site**. Clearing cache or cookies
leaves [shield preferences](workspaces-and-files.md#ad-and-tracker-blocking) intact.

Sources: src/main/browserPermissions.js; src/main/browserAdBlock.js; src/components/settings/BrowserStorageSettings.jsx; src/components/main-app/HibernatingTab.jsx; src/lib/hibernation.mjs; src/main/browserPane.js; src/components/settings/GeneralSettingsTab.jsx; src/components/settings/KeyboardShortcuts.jsx; src/lib/keyboardShortcuts.mjs; src/components/main-app/SettingsModal.jsx and its referenced panels; src/components/settings/PersonalizationSettings.jsx; src/components/settings/PersonaLibrary.jsx; src/components/settings/CharacteristicsFields.jsx; src/components/ModelProfileSettings.jsx; src/components/RightSidebar.jsx; src/main/agentManager.js; src/main/profileSettings.js; src/main/settingsResolver.js; src/main/personality.js; src/components/DirectorySettings.jsx; src/components/AvatarSettings.jsx; src/components/mascot/MascotSettings.jsx; src/main/companion/index.js; src/main/companion/window.js; src/main/companion/mascotMode.js; src/main/companion/mascotActions.js; src/main/companion/statusPanel.js; src/main/companion/panel.js; src/hooks/useCompanionTabs.jsx; src/hooks/useCompanionOwner.js; src/hooks/companionStatus.js; src/lib/mascotStatus.mjs; src/components/settings/AppearanceSettings.jsx; src/components/settings/GoogleServices.jsx.
