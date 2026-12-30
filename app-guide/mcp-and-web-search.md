# MCP integrations and web search

## Connect a server

**Settings → MCP Integrations → Add MCP server.** Choose **Connection Type**:

- **Local Process:** enter Server Name, Command, and Args. The required executable/runtime must be installed and reachable.
- **Remote URL:** enter Server Name, URL, and Headers where authentication requires them.

The form labels remote connections using the current UI; underlying MCP transport support includes SSE and Streamable HTTP. Advanced definitions can be edited through **Raw JSON editor → MCP Configuration JSON → Save JSON**. Invalid JSON reports an error; do not discard the draft or existing working configuration without reason. Never ask the user to paste secret headers into chat.

Configuration changes hot-reload. Server switches control connections, expandable tool lists control individual tools, and **Enable All / Disable All** changes tool permission switches. Disabling a server preserves its per-tool choices. Deleting a server removes its configuration.

## Auto versus Manual

**MCP tool management mode → Auto (dynamic AI)** lets the assistant dynamically enable MCP servers as needed to reduce baseline prompt overhead. **Manual (user control)** limits it to explicitly enabled tools and disables AI server management. In both modes, external tools you enable yourself are directly visible in Casual and Workspace chats without discovery. Disabled tools remain hidden and action permissions still apply. Bundled Playwright keeps its native task-scoped activation. In Manual mode the assistant cannot enable or restart servers. Tool availability and action approval are separate concerns.

## Default web search

**Settings → MCP Integrations → Default web search → Search provider.** Choose **Native DuckDuckGo (default)** or an enabled configured MCP server. This applies to workspace and casual chats starting with the next message. User-enabled external tools remain directly available. For connections prepared by the assistant in Auto mode, only the selected search capability is loaded automatically.

A selected MCP provider uses its existing approval rules. Select a Search capability when the server has multiple possible search tools; unrelated schemas are not loaded automatically. In Manual mode, keep the selected server and tools enabled. If the chosen provider is unavailable, the assistant reports the problem rather than silently switching to DuckDuckGo.

## Page extraction activity

**Extract page data** (`extract_web_page_data`) fetches a public page and runs an isolated, tool-free subagent to answer the extraction question. Once its child session starts, expand the tool card and choose **Open** (labelled **Show sub-agent activity**) to open the same activity modal used by other subagent calls. The parent waits for the extraction summary; the modal lets you inspect the child's recorded activity and result. It does not give the child unrestricted browser or workspace tools.

## Browser tools and failures

Continuum’s [shared built-in browser](workspaces-and-files.md#browser) supports user/agent tabs, persistent logins, screenshots, viewport resizing, and text/element navigation without an external MCP server or Playwright installation. Prefer it for work in the user’s browser session. Optional bundled Playwright automation is separate and uses compatible browser assets. Initial browser setup may need a download; Linux may require Chromium system libraries. Connection failure can come from missing executables/assets, authentication, networking, transport mismatch, or server errors. Read the specific status/error before diagnosing it.

If the agent sees different ads from you, check [the browser shield and agent setting](workspaces-and-files.md#ad-and-tracker-blocking). The built-in browser exempts agent browsing by default. Its shield does not configure separate Playwright sessions. [Local file previews](workspaces-and-files.md#website-icons-and-local-files) are for manual use. To share a file with the agent, attach it to the chat or use the workspace’s file tools under the current permission mode.

A configured server can have no discovered tools. Enabling the server, discovering its tools, enabling relevant tools, and authorizing a particular action are distinct steps. Do not direct users to the old Memory Palace/Server Config tab layout described in older docs.

Sources: src/components/settings/McpSettingsTab.jsx; src/components/IntegrationsTab.jsx; src/components/ServerConfigTab.jsx; MCP.md (transport/lifecycle details only).

Tools selected in Auto mode stay selected for later prompts in the same conversation, including after restart. Current server/tool switches and permissions still control whether they can be used. Activation is distinct from approval.
