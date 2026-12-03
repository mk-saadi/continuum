# Settings reference and personalization

Open Settings normally to start on **General**. The sidebar is grouped into Preferences, AI configuration, and System. Settings saves are section-specific; use Save/Save defaults where offered rather than assuming closing the modal saves every pending edit.

## Preferences

| Tab | Sections and purpose |
| --- | --- |
| General | Startup & background: keep running in tray; start at login. Git identity: commit name/email and Save identity. About Continuum: package author name and GitHub profile. The author link is not the user's Git login. |
| Appearance | Visual effects (Flat/Skeu), Color theme, Background image, Surface opacity. |
| Avatar & Branding | Enable avatars; Global LLM Avatar and Global LLM Name; per-model names/avatars. |
| Notifications | Desktop notifications and event switches; notification sounds, volume, and previews. |
| Mascot | Enable mascot, size, shape, particle style/count, eye size, shade, hue, animation, sleep, position, and previews. |

### Appearance

Theme controls colors; Flat/Skeu controls surface style. Choose/replace/remove a static background image. Surface opacity controls how solid surfaces appear over it; lower values reveal more image. Text/icons remain opaque. A missing image produces a warning; choose another or remove it. Background image selection requires the desktop API.

### Names and avatars

Blank model names fall back to the global name, then model filename. Existing replies retain saved names. Avatar uploads accept PNG/JPG/JPEG; the UI rejects images over 20 MB. Removing an avatar or changing a display name does not alter model weights or capabilities. Prompt/sampling options are in Chat & Generation, not branding.

### Notifications

Desktop switches cover task completion, execution errors/failures, context/token overflows, and agent-needs-input. **Notify only when unfocused / backgrounded** changes when desktop alerts appear. Sounds have their own enable switch, volume, event switches, and Preview. If alerts seem absent, distinguish desktop events from sound settings and check OS notification restrictions.

### Mascot

The cursor-following particle mascot stays inside Continuum and remains visible above dialogs. Size is 80–240 px. Shape offers Circle/Pill/Squircle/Robot/Cloud; particle style offers Dots/Asterisks/Squircles/Mixed. Particle count targets 200–2,400 on a complete grid, with actual counts varying slightly by shape. Eye size is 60–150%; Expression shade is Soft/Original/Bright. Hue is 0–360 degrees, with Reset hue. Animation mode is System/Full/Reduced; Reduced settles to a static face. Sleep after inactivity offers Never/1/5/15 minutes. Lock position, Reset position, and Reset mascot settings affect placement/preferences. Preview expression, Replay expression, and End preview only demonstrate expressions; they do not start tasks. Drag or use arrow keys on the focused mascot to move it; right-click opens its menu.

## AI configuration

| Tab | What belongs here |
| --- | --- |
| Chat & Generation | Global prompt/sampling and model overrides, with gaps between model entries. No Auto-Compress checkbox. |
| Cloud Providers | Text/media connections, API credentials, tests, default tool image/video providers. |
| Agents & Skills | Sub-agent model/budgets and global skill imports/activation. |
| Tools & Permissions | Stop-after-failure thresholds and extra read-only runtime directories. Saved terminal approvals are in the Casual Chat right sidebar’s Permissions tab. |
| MCP Integrations | Management mode, default web search, servers, tool switches, configuration editor. |
| Memory | Global memory default, saved memories, add/delete memory. No model overrides or current-chat toggle. |

Read the corresponding topic guide for detailed instructions. Current-chat memory and automatic compression are in the right sidebar.

## System

**Storage & Data** contains:

- **Model Directory:** location used for local model discovery; Change Directory.
- **App Data Directory:** SQLite, RAG vectors, attachments, embedding models, and avatars. Choose an empty destination when migrating. The app reloads after migration; allow it to finish.
- **Workspace recovery storage:** Keep history (days) and Storage cap (MB) save when the field loses focus. **Clean up now** applies cleanup immediately. Oldest checkpoints are cleaned to enforce the cap, including pinned/recent checkpoints if necessary; pinning is not an unlimited storage guarantee. Retention affects recoverability.
- **Offline document chat:** informational local-indexing card; no configuration controls.
- **Token history retention:** retain 1, 3, 6, or 12 months and save the retention setting.

**Usage & Costs** is described in usage-and-costs.md. Local-engine and API-server controls live on the engine page rather than a main-modal Engine & API tab.

Sources: src/components/main-app/SettingsModal.jsx and its referenced panels; src/components/DirectorySettings.jsx; src/components/AvatarSettings.jsx; src/components/mascot/MascotSettings.jsx.
