# Cloud providers

Agent inference requests retry temporary connection failures and transient HTTP 408/429/500/502/503/504/529 responses up to ten times. Delays are 2, 4, 8, 16 seconds, then six 30-second waits, with ±25% jitter; provider Retry-After instructions can extend the wait. Each attempt waits at most 60 seconds for response headers. The main chat shows reconnect status, and Stop cancels both the request and the wait. Completed tool actions are not repeated. Subagents and Crew share this transport and keep their existing model selections and execution limits.

Response streams also recover from dropped connections, unexpected closure without a completion marker, or 60 seconds without data. Header and stream failures share the ten-retry budget for that model response. The main chat retains partial text with an interruption notice and regenerates the interrupted response from the last complete conversation boundary. Incomplete tool arguments are never executed; tools completed before the interruption are not repeated. Subagents and Crew retry their interrupted generation using the same assignment and member model, subject to their existing execution limits.

In both main and floating chat, the retry notice appears in the conversation under the agent response. If the run pauses, choose **Keep trying** when available, **Stop**, or **Switch model and retry**. The last option opens the composer’s model picker. Choose a different model to retry the paused run. Continuum prepares a local model before retrying with it. A regenerated answer can repeat some partial text, and an interrupted request may still incur provider charges.

## How do I add a cloud provider?

**Settings → Cloud Providers → Text Models (LLMs) → + Add Text Provider.** Enter **Name**, **API Type**, **Base URL**, and **API Key**, then use **Test connection** and **Save**. Choose a model from that provider in the chat model selector afterward.

API Type offers **OpenAI-compatible Chat** and **Anthropic Messages**. Choose the protocol the endpoint supports; the friendly provider name does not determine the protocol. Use the provider's documented API base URL, not its public website or dashboard. API keys are stored locally in the app's settings database; do not describe them as necessarily encrypted.

## How do I add OpenRouter?

Follow the text-provider steps above. Name it OpenRouter, select OpenAI-compatible Chat, enter its API base URL and your OpenRouter key, test, and save. Then select an available OpenRouter model in chat. The implementation uses `https://openrouter.ai/api/v1` for its OpenRouter media-provider default; confirm current text endpoint details with the provider if connection errors occur. Do not invent a model ID from a screenshot or assume the user has credit/access.

## What does Test connection do?

It attempts to fetch available models. A successful connection with no returned list does not prove every model or capability works. A successful test also does not guarantee account credit, request limits, or permissions for every model.

Saved provider cards currently show the editable Name and Delete. Do not tell users to expand them to edit connection credentials: the current saved-card UI does not expose those fields. Deleting/recreating is a consequential workaround; explain it before asking the user to do it.

## Image and video providers

**Settings → Cloud Providers → Media Models (Image & Video)** contains **+ Add Image Provider**, **+ Add Video Provider**, and the **Default Image Model for Tools** / **Default Video Model for Tools** dropdowns. Adding a provider does not select it as the default: choose it in the appropriate dropdown, which saves immediately. There is no radio button or separate Set as default action. Configure media type, API type, base URL, key as required, and Model ID. **Test / Fetch Models** can offer suggestions; a model ID may also be typed.

Image API choices include OpenRouter Images, OpenAI-compatible Images, and Stable Diffusion Web API. Local Stable Diffusion endpoints may not require a key. Media model configuration is distinct from the text chat model selector. Video API choices are OpenRouter Videos and Compatible Video API (JSON). Select a saved **Default Video Model for Tools** to make `generate_video` available, just as the image default enables `generate_image`. The video tool submits a prompt and model to `/videos`, waits for the job to complete, saves MP4/WebM output locally, and returns an inline playable video. Compatible APIs must accept JSON and return a job status plus a polling URL or job ID, then a video URL when completed; arbitrary provider-specific APIs are not automatically compatible. Generation uses the same permission and approval flow as images. Video output is limited to 200 MB and a 20-minute wait. Stopping the chat stops waiting/downloading, but does not guarantee cancellation of a job already submitted to the provider.

Optional video tool arguments are `duration` (seconds), `resolution`, `aspect_ratio`, `size` (exact dimensions), `generate_audio`, `seed`, `frame_images`, and `input_references`. Omitted fields stay omitted; an explicit `generate_audio:false` is preserved. For OpenRouter, the tool checks its video model catalog before submitting a request with controls and rejects unsupported advertised durations, resolutions, sizes, aspect ratios, or frame positions when a nonempty allowed list is advertised. Null, missing, or empty capability lists mean unknown: requested controls are forwarded unchanged for OpenRouter to validate, rather than rejected or silently dropped. Use `size` instead of `resolution`/`aspect_ratio`. For other compatible providers, the agent chooses optional values from that provider's API documentation; the tool forwards them without OpenRouter model restrictions. Basic type and media URL checks still apply.

## Connection troubleshooting

Check the exact error, protocol/base URL, saved credentials, network availability, account access, and selected model. Authentication, quota, timeout, and incompatible-protocol failures have different remedies. Do not delete a working provider as the first diagnostic step. Cloud requests send relevant prompts and attachments to the provider; local storage does not make these requests offline.

Sources: src/components/CloudProviderSettings.jsx; src/main/cloudProviders.js; src/main/tools/generateImage.js; src/main/tools/generateVideo.js; README.md.

## Google Services and Calendar

Google Services is its own Settings tab under **AI configuration** (**Settings → Google Services**), separate from Cloud Providers. It manages Desktop OAuth credentials for Calendar, Gmail, and Drive & Docs. Credentials are encrypted on this device using the system keyring; unlock it if prompted. Changing credentials or service scopes clears saved tokens and requires a new login. **Disconnect** removes saved credentials and tokens.

Open **App pages → Calendar** in the title bar. Local events and tasks work offline. Use **Add** to choose a local event, a local task, or a Google event when connected. A local item stays on this device. Calendar tasks do not run an agent. Scheduled tasks are separate.

Use **Day**, **3 Days**, **Week**, **Month**, or **Tasks**, or press 1–5. Arrow keys change dates and T goes to today. Try typing “Lunch with Sam Friday 1pm” in Quick add and press Enter to review. Double-click empty time cells to create an event. Drag a timed item to move it, or drag its end handle in Week or 3 Days. Editing or deleting a repeating local item changes the series. Completing a recurring task checks off one occurrence. Local reminders appear in Continuum while it runs.

1. In Google Cloud, configure the consent screen. In APIs & Services → Library, enable both the regular API and the MCP API for each product you use. Calendar and Gmail each need their own pair. Drive & Docs needs both pairs. For a Testing project add yourself as a test user. Testing access can expire after seven days. Consider Production for regular use.
2. Create a **Desktop app** OAuth client with **Use this client for an AI-powered agent** selected. In **Settings → Google Services**, enter its Client ID and Client secret. Never paste credentials into chat. Unlock the system keyring if prompted.
3. Enable services, review read and change permissions, and select **Save settings**. Reads default to Always allow and changes default to Ask. Read Only blocks changes. The default Drive permission covers files shared with the app or created by it. Full Drive access is optional.
4. Click **Log in → Copy login link**. Open the link yourself in a browser on the same computer within five minutes. Leave Continuum running. Grant the selected scopes on Google's page. The browser returns to a temporary local address and the settings tab updates.
5. Changing service scopes requires login again. **Reconnect** generates a fresh link. **Disconnect** clears local credentials and tokens. You can also revoke access in your Google account.

Continuum connects directly to Google's hosted Workspace MCP servers. Google can show an additional confirmation even when Continuum allows a change. Review the Google dialog carefully. Choose Allow once to approve only the current action. Persistent Google permissions are separate from Continuum settings.

The Calendar page shows your primary Google calendar. Opening a date range or pressing Sync loads it from Google. Edits save directly to Google and require connectivity. Continuum checks the last modification time before editing a synced event. Another edit can still occur during the save. If a conflict occurs, sync and reopen the event before retrying. A Google event is separate from a local event.

For agent access, use Dynamic or Full tools, or include Calendar and Google in a custom tool profile. Google tools only appear when the service is enabled and connected; Read Only blocks changes, and per-service read/change permissions decide whether the agent asks first. Gmail supports listing, reading, sending, archiving, applying or removing existing labels, marking messages read or unread, starring, and marking importance. Delete moves one message to Trash. Gmail MCP cannot access spam. Current setups request `gmail.modify` directly; if Google Services shows a reconnect prompt for Gmail, reconnect to grant it. Google searches conversations, so results can include related replies. Counts estimate matching threads. Unread lists filter individual messages.

**Calendar agent tools.** Enabling Calendar requests both `calendar.events` and `calendar.calendarlist.readonly`; if Google Services shows a reconnect prompt for listing calendars, reconnect to grant it. The agent can list calendars, target a calendar by ID, look up events, suggest meeting times, RSVP, invite or remove attendees and configure Meet, location, reminders, visibility and availability. Recurrence rules apply on creation. Google limits semantic event search to the primary calendar.

**Drive agent tools.** With `https://www.googleapis.com/auth/drive.file`, work with files the app can access. To list and inspect shared drives, add `https://www.googleapis.com/auth/drive`, enable Full Drive in Google Services, save and reconnect. This grants access beyond app files. File permissions still apply. The agent can search, view recent files and revisions, inspect permissions, create folders, copy, rename, move, upload, replace file contents and send items to Trash. Retrieving a link leaves permissions unchanged. Sharing grants a role to an email address. The agent can also request access and read, reply to, resolve or reopen comment threads.

Local uploads use a file picker and accept files up to 32 MiB. Downloads use Save As and require a new filename. Google may impose additional size or format limits. Read Only blocks file transfers and remote changes.

**Docs agent tools.** Docs uses the Drive grant. The agent can create a document, read or edit a tab, append or replace text, and use revision-checked batches for targeted edits, formatting, headings, lists, tables, images and tab management. Inline images need a publicly accessible HTTPS URL. Tool results can become part of your model conversation, including when using a cloud model.

Sources: src/components/settings/GoogleServices.jsx; src/main/googleAuth.js; src/main/googleServices.js; src/main/googleMcp.js; src/main/googleDocs.js; src/main/googleDriveFiles.js; src/main/calendarStore.js; src/components/CalendarPage.jsx; src/main/tools/calendarTools.js.
