# Getting started

## What Continuum does

Continuum is a desktop AI app with local and cloud chat, workspaces, native tools, MCP connections, saved memories, and local scheduled tasks. Local storage does not mean every feature runs offline: cloud providers, web tools, and initial optional asset downloads need connectivity.

## First conversation

1. Set up either a local GGUF model or a cloud text provider; see the corresponding guide.
2. Open the chat model selector and choose the model you want to use.
3. Start a conversation and send a message. Model capabilities determine which attachments and tools it supports.
4. Open the right sidebar for chat-specific behavior, sampling, memory, and context controls.

Use Casual Chat for general conversation. Use a Workspace when work belongs to a project folder and needs its files, project instructions, editing, commands, or Git review. Choose permissions to match the work; opening a workspace alone does not authorize every external action.

## Navigation

Settings normally opens on **General**. Feature-specific shortcuts can open their relevant Settings tab. Local engine controls are on the engine page, separate from the main Settings modal. Tasks has its own list, editor, results, and history.

| Shortcut | Action |
| --- | --- |
| Ctrl+[ | Toggle left sidebar |
| Ctrl+] | Toggle right sidebar |
| Ctrl+. | Open Settings |
| Ctrl+M | Open model picker |
| Ctrl+Shift+P | Open command spotlight |

Spotlight searches commands, chats, saved messages, workspaces, themes, models, and MCP servers. Use arrows and Enter to select, Escape to go back, and Backspace from an empty submenu. Search more messages continues bounded message search.

## Why can't I send yet?

Check the selected model, engine/provider status, and any attachment warnings. A configured provider is not the same as a selected chat model. A local model must finish loading before it can answer. An attachment needing attention can block sending until resolved.

Sources: README.md; src/components/CommandSpotlight.jsx; src/components/RightSidebar.jsx; src/components/main-app/SettingsModal.jsx.
