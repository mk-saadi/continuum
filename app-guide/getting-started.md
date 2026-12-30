# Getting started

## What Continuum does

Continuum is a desktop AI app with local and cloud chat, workspaces, native tools, MCP connections, saved memories, and local scheduled tasks. Local storage does not mean every feature runs offline: cloud providers, web tools, and initial optional asset downloads need connectivity.

## First conversation

1. Set up a local GGUF or Basalt model, or a cloud text provider; see the corresponding guide. Download local weights from **Models**, or use files already in your configured Model Directory.
2. Open the chat model selector and choose the model you want to use.
3. Start a conversation and send a message. Model capabilities determine which attachments and tools it supports.
4. Open the right sidebar for chat-specific behavior, sampling, memory, and context controls.

Use Casual Chat for general conversation. Use a Workspace when work belongs to a project folder and needs its files, project instructions, editing, commands, or Git review. Choose permissions to match the work; opening a workspace alone does not authorize every external action.

The separate [Work panel](workspaces-and-files.md#work-panel) holds browser,
terminal and temporary side-chat tabs, plus recent sites and this chat's saved
files. Open it with the split-panel header icon or **Ctrl+Shift+B**. The right
sidebar remains the place for chat/workspace controls.

For multi-step work, the main agent can keep one saved [Task plan](workspaces-and-files.md#task-plans) per Workspace chat. Use [subagents](agents-and-skills.md#what-is-a-sub-agent) for scoped delegation, or start a writable Workspace message with `@crew` for named members and assignments linked to that same plan. The lead manages overall progress; Crew handles member work, checks, and review. Input/output token caps are optional. Check **Settings → Agents & Skills** for the models actually assigned to subagents and Crew; selecting a cloud chat model does not override separate role settings.

## Navigation

Settings normally opens on **General**. Feature-specific shortcuts can open their relevant Settings tab. Local engine controls are on the engine page, separate from the main Settings modal. Tasks has its own list, editor, results, and history. **Models** (the cube icon beside Tasks and Engine) opens Hugging Face discovery and downloads; **Discover models** in the model picker opens the same page. Manage transfers through **Downloads** at the top right of Models.

These are the default bindings; you can change them in **Settings → Keyboard Shortcuts**. On Mac, use Command in place of Ctrl.

| Shortcut | Action |
| --- | --- |
| Ctrl+T | New casual chat, including when you are in a workspace |
| Ctrl+Shift+T | New chat in the current workspace; does nothing outside a workspace |
| Ctrl+Shift+S | Open Tasks |
| Ctrl+Shift+E | Open Engine |
| Ctrl+Shift+F | Close or reopen the workspace file view |
| Ctrl+K | Search chats in the current workspace, or casual/all chats when no workspace is selected |
| Ctrl+Shift+P | Open command spotlight (All Commands) |
| Ctrl+. | Open Settings |
| Ctrl+M | Open model picker |
| Ctrl+Shift+L | Open Models page |
| Ctrl+Shift+M | Enable / disable the in-app mascot |
| Ctrl+Shift+Space (Cmd+Shift+Space on macOS) | Open or focus the [floating window](appearance-and-settings.md#floating-window-and-desktop-mascot) globally |
| Ctrl+[ | Toggle left sidebar |
| Ctrl+] | Toggle right sidebar |
| Ctrl+Shift+B | Show / hide Work panel |
| Ctrl+W | Close the current chat tab |
| Ctrl+Shift+W | Close all chat tabs |
| Ctrl+PageUp | Previous chat tab |
| Ctrl+PageDown | Next chat tab |

The file-view shortcut works in an active workspace chat. It reopens the last file viewed in that workspace during the current app session; if no file has been opened, it does nothing. It does not choose a new file for you. Closing a file view is separate from closing a chat tab. Chat-tab close shortcuts do nothing on Tasks, Engine, or Models.

**Alt+1 through Alt+9** select the first through ninth chat/workspace tab from left to right in the tab bar. The order follows tab rearrangement; Tasks, Engine, Models, and the new-tab button are not counted. A shortcut does nothing if that position has no tab. These fixed bindings are not configurable in Settings → Keyboard Shortcuts and do not activate while a modal dialog is handling keyboard input.

Ctrl+Shift+Tab and Ctrl+Tab also switch to the previous and next chat tabs while those actions retain their default bindings.

To change a binding, see [Configure keyboard shortcuts](appearance-and-settings.md#keyboard-shortcuts).

Spotlight searches commands, chats, saved messages, workspaces, themes, models, and MCP servers. Use arrows and Enter to select, Escape to go back, and Backspace from an empty submenu. Search more messages continues bounded message search. All Commands includes Tasks, Engine, New workspace chat, and Close / reopen file view. Settings, the model-picker modal, and sidebar toggles are accessed through their controls or keyboard shortcuts rather than entries in All Commands.

## Why can't I send yet?

Check the selected model, engine/provider status, and any attachment warnings. A configured provider is not the same as a selected chat model. A local model must finish loading before it can answer. An attachment needing attention can block sending until resolved.

Sources: src/lib/keyboardShortcuts.mjs; src/lib/tabShortcuts.mjs; src/components/TabBar.jsx; src/components/settings/KeyboardShortcuts.jsx; README.md; src/components/CommandSpotlight.jsx; src/components/RightSidebar.jsx; src/components/main-app/SettingsModal.jsx.

When an agent successfully finishes in a chat you are not viewing, its tab shows an accent-colored circle in place of the chat or workspace icon. Opening that chat clears the unread-response circle. Cancelled or interrupted runs do not create this indicator.
