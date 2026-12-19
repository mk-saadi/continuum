# Cloud providers

Agent inference requests retry temporary connection failures and transient HTTP 408/429/500/502/503/504/529 responses up to ten times. Delays are 2, 4, 8, 16 seconds, then six 30-second waits, with ±25% jitter; provider Retry-After instructions can extend the wait. Each attempt waits at most 60 seconds for response headers. The main chat shows reconnect status, and Stop cancels both the request and the wait. Completed tool actions are not repeated. Subagents and Crew share this transport and keep their existing model selections and execution limits.

Response streams also recover from dropped connections, unexpected closure without a completion marker, or 60 seconds without data. Header and stream failures share the ten-retry budget for that model response. The main chat retains partial text with an interruption notice and regenerates the interrupted response from the last complete conversation boundary. Incomplete tool arguments are never executed; tools completed before the interruption are not repeated. Subagents and Crew retry their interrupted generation using the same assignment and member model, subject to their existing execution limits.

Switching providers/models and restoring runs after an app restart remain separate recovery stages. Exhausted retries and permanent errors still report the failure through the existing interrupted-run handling. A regenerated answer can repeat some partial text, and an interrupted request may still incur provider charges.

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
