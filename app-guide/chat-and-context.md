# Chat, generation, context, and attachments

## Global versus chat settings

**Settings → Personalization → Default response preferences** contains the global custom system prompt and response characteristics. Expand **Advanced generation** for sampling controls, edit, and choose **Save defaults**. For per-model settings, expand **Model overrides**, find the model, and expand **Response preferences**. Unset model fields inherit global defaults. **Inherit all global defaults** clears the model profile's prompt, characteristics, sampling, and other saved profile overrides; it is an all-profile reset, not a single-field undo, and does not remove the separate model name/avatar settings.

For creating personas, changing tone or identity, and understanding **Default**, read [Personalization](appearance-and-settings.md#personalization).

The right sidebar changes the current chat. Casual Chat exposes Persona, Generation, and Memory sections; Workspace chat exposes Activity, Agents, Context, and Controls. Workspace **Controls** includes Memory & Context. Existing chat overrides can take priority over defaults. An inherited setting and an explicit chat value are different.

In the Workspace composer, **Run Settings → Code Mode · Experimental** optionally combines native reads with JavaScript. It is off by default and saved per chat. See [Code Mode](tools-and-permissions.md#code-mode-experimental) for supported operations and limits.

## Inactive chats and hibernation

Chats can stay in the tab bar while their idle interfaces sleep. The default delay is five minutes; configure it under **Settings → General → Tab hibernation**. Ongoing agent work and pending interactions keep the chat awake. Click its tab to return; its draft and previous sidebar and Work panel open/closed state are restored. Closed panels remain closed. See [Tab hibernation](appearance-and-settings.md#tab-hibernation) for timeout choices and website reload behavior.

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

Follow-up turns include saved assistant text and tool exchanges from the selected conversation branch: tool names, arguments, and saved results. These are historical observations, not instructions to execute the tools again. Older exchanges may be summarized by compression. A tool interrupted without a saved result has an unknown outcome and must be checked before repeating it. Previously truncated or unavailable output cannot be reconstructed from history.

The context counter keeps the **last measured input** visible while the next model request is estimated or running, and after the run ends. The Context panel shows in-flight estimates and the prepared next request separately. Until a measured count is available, the main counter is labeled **Estimated**. Measured input can genuinely decrease after compression or another request change; it is not cumulative token usage.

## Attachments

Attach supported files through file selection, drag/drop, or paste. Limits are 10 files, 20 MiB each, and 50 MiB per selection/message. Actual image/audio/video comprehension depends on model/provider support.

Disk-picked and dropped files normally remain **Referenced file**. Later reads can reflect changes to the original. Moving or deleting it can make it unavailable. Pathless pasted files use managed copies. Removing an attachment does not delete a referenced original.

If **Attachments needing attention** blocks sending, use the appropriate offered action: **Locate file**, **Choose new version**, or **Omit attachment**. Use **Restore attachment** to include an omitted file again. Stop an active run before changing attachment grants. Do not silently accept changed content.

Offline document chat indexes supported document text locally using a downloaded embedding model. The first download needs connectivity; cached assets support later offline use. PDFs need a text layer; OCR is not included. Retrieval chooses relevant excerpts rather than sending the entire document each turn. A cloud chat still sends selected excerpts to its provider.

Saved attachments and generated images/videos attached to this conversation are
also collected under **Work panel home → Chat files**. Images/videos open in the
gallery modal. Non-media attachments currently open in the default system app;
Work panel document tabs are not implemented yet. See
[Chat files and generated media](workspaces-and-files.md#chat-files-attachments-and-generated-media).

For visual work, the main agent can [share selected images with subagents and Crew](agents-and-skills.md#delegating-visual-tasks). A worker’s model can have different vision capabilities from the main chat model.

## Remote images in chat

Public image links stay on their original hosts. For supported signed image URLs, Continuum replaces the sensitive link with a local reference and encrypts the original URL in the chat database when secure storage is available. If secure storage is unavailable, new references work only in the current app session. Deleting the chat removes its stored links.

This feature stores the link, not an offline image archive. Displaying a remote image still requires fetching its bytes from the host. A saved link can survive a restart, but the host can expire its signature, remove the file or deny access. If a scheduled report has a missing image, check the original article or request a fresh link. Do not paste signed credentials into chat. [Browser screenshots](workspaces-and-files.md#agent-browsing) have a separate file retention policy.

## Temporary side chats

Use **Work panel → Side chat** for a separate question based on a snapshot of the
main chat's saved text. Its shared composer has independent model, reasoning and
permission settings, defaulting to **Ask for Approval**. Tools can investigate
and perform explicitly requested operations under that policy; subagents are
unavailable. Markdown and rich content use the same renderer as main chat.
Side-chat messages do not automatically enter main-chat
context or history, and disappear when their tab or Continuum closes. To bring
back a conclusion, use **Prepare handoff → Add to main draft**, review it and send
it yourself. See [Side chat](workspaces-and-files.md#side-chat) for context and
lifetime details.

## History and branching

Opening a chat loads the newest 15 conversation messages from the backend. Scrolling backward requests older pages from the selected branch; it does not preload the full display history. In-chat search and message-jump navigation explicitly load full display history so older targets remain accessible. Agent context construction and export keep their separate full-history paths.

Chats support history search, renaming/folders, branching, regeneration, variants, and export. Regeneration uses the currently selected model/endpoint. Editing an earlier user message can discard later conversation state; explain that before suggesting it as a harmless correction. A branch does not automatically authorize files attached only after its branch point.

Sources: src/components/ModelProfileSettings.jsx; src/components/RightSidebar.jsx; docs/chat-history.md; docs/file-attachments.md; docs/offline-document-chat.md.

**Commands → Search chat messages** queries saved user and assistant message content in the backend, including saved reply variants. From a workspace they search all chats in that project; from Casual Chat they search the entire database, including workspace chats. Keywords match loosely: “custom image” can match either word, with exact phrases ranked above messages containing all keywords, then single-keyword matches. **Show more results** continues the ranked backend results. This is separate from the current conversation’s in-chat find bar.

**Commands → Search chats** searches chat names/titles only, using loose keyword matching (exact phrase first, then all keywords, then any keyword). In a workspace it searches only that project’s chats; in Casual Chat it searches chats across the entire database. An empty query lists recent chats. Results are paginated by the backend. Message content is searched separately with **Search chat messages**.

`json:flow` supports up to four parallel cards per row with curved SVG arrows. Default connections split one-to-many, merge many-to-one, and pair equal rows by position. For agent-selected routing, assign unique string `id` values to cards and supply top-level `edges: [{"from":"a","to":"b"}]`; explicit edges replace every default connection and must link adjacent rows. Unequal multi-card rows require explicit edges. Connectors retain the theme color at 60% opacity.

Rich blocks also support **timeline**, **choices**, and Workspace-only **callout** in Basic or Full mode. `json:timeline` uses `{"title":"Milestones","events":[{"date":"Planned","title":"Review","body":"Optional detail"}]}`. It is a display of dated events, separate from the live task plan.

`json:callout` uses `{"tone":"info","title":"Finding","body":"Details with optional `inline code`"}`. Tones are info, success, warning, and error; colors follow the app theme. Casual Chat uses plain prose instead.

`json:choices` uses `{"question":"Which approach?","options":[{"label":"Option A","hint":"Optional detail"},{"label":"Option B"}]}`. Users can select multiple answers, deselect them, or ignore the block. Selecting never sends a message or answers a mid-run `ask_user`. The composer shows a staged-answer notice with a clear action. Normal Send combines the selected question/answers with any typed text; accepted sends clear the selections. Selections are scoped to the open chat and are not saved across closing or restarting it. These blocks do not authorize actions or replace existing permission controls.

Timelines accept optional top-level `subtitle` and `badge` text. Events accept `status: "done" | "current" | "planned"`: completed markers use the theme success color, the current marker uses an accent halo and Current badge, and planned markers are hollow. Omitted or unknown status keeps the ordinary marker. Dates remain separate from status; these milestones do not update the live agent task plan.

Callout bodies support limited inline Markdown: bold, italic, strikethrough, inline code, and HTTP/HTTPS/mailto links. HTML and images are not rendered; headings, lists, tables, and nested rich blocks are not supported as callout formatting. Titles remain plain text.
