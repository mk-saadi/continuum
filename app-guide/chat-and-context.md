# Chat, generation, context, and attachments

## Global versus chat settings

**Settings → Personalization → Default response preferences** contains the global custom system prompt and response characteristics. Expand **Advanced generation** for sampling controls, edit, and choose **Save defaults**. For per-model settings, expand **Model overrides**, find the model, and expand **Response preferences**. Unset model fields inherit global defaults. **Inherit all global defaults** clears the model profile's prompt, characteristics, sampling, and other saved profile overrides; it is an all-profile reset, not a single-field undo, and does not remove the separate model name/avatar settings.

For creating personas, changing tone or identity, and understanding **Default**, read [Personalization](appearance-and-settings.md#personalization).

The right sidebar changes the current chat. Casual Chat exposes Persona, Generation, and Memory sections; Workspace chat exposes Activity, Agents, Context, and Controls. Workspace **Controls** includes Memory & Context. Existing chat overrides can take priority over defaults. An inherited setting and an explicit chat value are different.

In the Workspace composer, **Run Settings → Code Mode · Experimental** optionally combines native reads with JavaScript. It is off by default and saved per chat. See [Code Mode](tools-and-permissions.md#code-mode-experimental) for supported operations and limits.

## Sampling options

| Option | Meaning |
| --- | --- |
| Temperature | Controls randomness; lower generally favors more predictable choices. |
| Top-P | Limits choices by cumulative probability. |
| Top-K | Limits the number of candidate tokens. |
| Repeat penalty | Discourages repeated tokens; model behavior varies. |
| Max tokens | Caps generated output; -1 means unlimited in the defaults UI, subject to context/provider/runtime limits. |
| System prompt | Persistent behavioral instructions for the relevant scope. |

Model/provider support varies. Do not prescribe one supposedly optimal sampling setup for every model.

## Auto-Compress Long Chats

Use the chat right sidebar's **Auto-Compress Long Chats** control. This checkbox is intentionally absent from the Settings modal. Compression summarizes older conversation state to fit the model's context; it is distinct from permanent memory and from deleting chat history. Turning it off does not erase existing summaries. Original history remains stored until deleted. Finite context still applies when compression is off.

Workspace context and Casual Chat use different summary/recovery paths. Failed compression should not be described as successful recall. Context/activity views provide more evidence than a guess based on a partial streamed reply.

## Attachments

Attach supported files through file selection, drag/drop, or paste. Limits are 10 files, 20 MiB each, and 50 MiB per selection/message. Actual image/audio/video comprehension depends on model/provider support.

Disk-picked and dropped files normally remain **Referenced file**; moving or changing the original can require attention. **Keep a copy** saves a managed snapshot. Pathless pasted files use managed copies. Removing an attachment does not delete a referenced original.

If **Attachments needing attention** blocks sending, use the appropriate offered action: **Locate file**, **Accept changed version**, **Choose new version**, **Use saved copy**, or **Omit attachment**. Stop an active run before changing attachment grants. Do not silently accept changed content.

Offline document chat indexes supported document text locally using a downloaded embedding model. The first download needs connectivity; cached assets support later offline use. PDFs need a text layer; OCR is not included. Retrieval chooses relevant excerpts rather than sending the entire document each turn. A cloud chat still sends selected excerpts to its provider.

## History and branching

Chats support history search, renaming/folders, branching, regeneration, variants, and export. Regeneration uses the currently selected model/endpoint. Editing an earlier user message can discard later conversation state; explain that before suggesting it as a harmless correction. A branch does not automatically authorize files attached only after its branch point.

Sources: src/components/ModelProfileSettings.jsx; src/components/RightSidebar.jsx; docs/chat-history.md; docs/file-attachments.md; docs/offline-document-chat.md.
