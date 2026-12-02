# Cloud providers

## How do I add a cloud provider?

**Settings → Cloud Providers → Text Models (LLMs) → + Add Text Provider.** Enter **Name**, **API Type**, **Base URL**, and **API Key**, then use **Test connection** and **Save**. Choose a model from that provider in the chat model selector afterward.

API Type offers **OpenAI-compatible Chat** and **Anthropic Messages**. Choose the protocol the endpoint supports; the friendly provider name does not determine the protocol. Use the provider's documented API base URL, not its public website or dashboard. API keys are stored locally in the app's settings database; do not describe them as necessarily encrypted.

## How do I add OpenRouter?

Follow the text-provider steps above. Name it OpenRouter, select OpenAI-compatible Chat, enter its API base URL and your OpenRouter key, test, and save. Then select an available OpenRouter model in chat. The implementation uses `https://openrouter.ai/api/v1` for its OpenRouter media-provider default; confirm current text endpoint details with the provider if connection errors occur. Do not invent a model ID from a screenshot or assume the user has credit/access.

## What does Test connection do?

It attempts to fetch available models. A successful connection with no returned list does not prove every model or capability works. A successful test also does not guarantee account credit, request limits, or permissions for every model.

Saved provider cards currently show the editable Name and Delete. Do not tell users to expand them to edit connection credentials: the current saved-card UI does not expose those fields. Deleting/recreating is a consequential workaround; explain it before asking the user to do it.

## Image and video providers

**Settings → Cloud Providers → Media Models (Image & Video)** contains **+ Add Image Provider**, **+ Add Video Provider**, and the default image/video model selections for tools. Configure media type, API type, base URL, key as required, and Model ID. **Test / Fetch Models** can offer suggestions; a model ID may also be typed.

Image API choices include OpenRouter Images, OpenAI-compatible Images, and Stable Diffusion Web API. Local Stable Diffusion endpoints may not require a key. Media model configuration is distinct from the text chat model selector. A video configuration UI exists, but native video-generation execution is not established by the current documentation; do not promise working video generation from configuration alone.

## Connection troubleshooting

Check the exact error, protocol/base URL, saved credentials, network availability, account access, and selected model. Authentication, quota, timeout, and incompatible-protocol failures have different remedies. Do not delete a working provider as the first diagnostic step. Cloud requests send relevant prompts and attachments to the provider; local storage does not make these requests offline.

Sources: src/components/CloudProviderSettings.jsx; README.md.
