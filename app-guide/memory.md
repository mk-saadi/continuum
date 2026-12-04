# Memory and remembering the user

## Why won't it remember me?

Check these separately:

1. **Current chat:** open the right sidebar and check **Enable Memory (Facts & Past Chats)** under Memory & Context. In Casual Chat use Memory; in Workspace chat use Controls.
2. **Default behavior:** **Settings → Memory → Global memory defaults** controls the global memory default. Existing chat/model overrides may differ; a global change does not prove the current chat inherited it.
3. **Saved fact:** look under **Settings → Memory → Saved memories**. A detail mentioned in conversation is not proof that it was saved as a permanent memory.
4. **Retrieval:** saved memories are selected by relevance and budget. Their presence in storage does not guarantee every fact appears in every response.
5. **Context:** this chat's visible history, compressed context, past-chat search, and permanent facts are different sources. Ask what information was forgotten and whether it was saved or only mentioned elsewhere.

Do not diagnose memory failure solely because the model says it cannot remember. Verify available state or explain the checks without claiming they were performed.

## Save a preference manually

**Settings → Memory → Add memory.** Choose **Category** (Preference, Rule, Fact), enter the text in **Rule or preference**, choose whether it is **Essential**, then **Add memory**. The form saves global memories. Saved memories show category/scope and can be deleted.

Use concise, specific facts such as a preferred name or answer style. Essential memories take priority within the shared budget; they are not an unlimited guarantee of injection. The current panel describes a maximum of 10 memories and 2,048 estimated tokens shared across selected memories; oversized facts can be skipped.

## Where are the chat controls?

The Settings Memory tab intentionally contains global memory defaults, saved memories, and the add form. It has no Model overrides list and no current-chat switch. The current-chat memory and Auto-Compress switches belong in the right sidebar.

Disabling memory does not remove messages already in the current conversation or delete saved facts. Deleting a saved memory does not erase its earlier mentions from chat history. Compression is documented separately in chat-and-context.md.

Sources: src/components/MemoryTab.jsx; src/components/ModelProfileSettings.jsx; src/components/RightSidebar.jsx; src/components/main-app/SettingsModal.jsx.

## Searching past chats

Search memory searches stored message text, including saved alternate responses and archived or summarized message rows. It uses keywords: every search word must occur in the same message. Attachments, thinking, and tool outputs are not searched. Matches are excerpts rather than full messages.

Results arrive in pages of up to five matches per selected store, with `has_more` and `next_cursor`. To retrieve all matches, the assistant must repeat the search using `next_cursor` as `cursor`, keeping the same query and filters, until `has_more` is false. An oldest-first search starts a separate pass; it does not fill the gap between two incomplete pages. If the assistant stops early or encounters a time limit, its answer should state that coverage is incomplete. Saved alternate-response matches include a `saved_variant_index`.
