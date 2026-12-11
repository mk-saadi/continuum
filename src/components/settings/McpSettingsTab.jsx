import { useActiveEffect } from "../../context/ViewActivity.jsx";
import React, { useState } from "react";
import { LuBot, LuPlug, LuSlidersHorizontal } from "react-icons/lu";
import { SelectField } from "../FormControls";
import IntegrationsTab from "../IntegrationsTab";
import { SettingsCard, SettingsMessage } from "./SettingsSection";

const modes = [
	{ value: "auto", label: "Auto (dynamic AI)", Icon: LuBot },
	{ value: "manual", label: "Manual (user control)", Icon: LuSlidersHorizontal },
];

const descriptions = {
	auto: "The AI dynamically enables MCP servers when needed to keep baseline prompt overhead minimal.",
	manual: "External tools you enable below are directly available in Casual and Workspace chats. The assistant cannot enable servers. Bundled Playwright keeps its task-scoped activation.",
};

export default function McpSettingsTab(props) {
	const [mode, setMode] = useState(null);
	const [searchProvider, setSearchProvider] = useState(null);
	const [searchLoaded, setSearchLoaded] = useState(false);
	const [saving, setSaving] = useState(false);
	const [modeError, setModeError] = useState("");

	useActiveEffect(() => {
		let active = true;
		window.api
			.getAppSettings()
			.then((settings) => {
				if (active) { setMode(settings.mcpMode); setSearchProvider(settings.webSearchProvider ?? null); setSearchLoaded(true); }
			})
			.catch((error) => {
				if (active) setModeError(error.message);
			});
		return () => {
			active = false;
		};
	}, []);

	async function selectMode(nextMode) {
		if (saving || mode === nextMode) return;
		setSaving(true);
		setModeError("");
		try {
			const settings = await window.api.saveAppSettings({ mcpMode: nextMode });
			setMode(settings.mcpMode);
			// MCP mode reshapes the prepared prompt (tool schemas, protocol
			// paragraphs); listeners refresh their context measurements.
			window.dispatchEvent(new Event("generation-settings-changed"));
		} catch (error) {
			setModeError(error.message);
		} finally {
			setSaving(false);
		}
	}

	const searchChoices = Object.entries(props.config?.mcpServers ?? {}).filter(([, definition]) =>
		definition.disabled !== true && definition.enabled !== false && definition.uiEnabled !== false
	).map(([name]) => ({ value: name, label: name }));
	const searchValue = searchProvider?.serverName ?? '';
    const searchServer = props.status?.servers?.find(server => server.name === searchValue);
    const searchTools = (searchServer?.tools ?? []).filter(tool => tool.enabled !== false);
    async function selectSearchTool(toolName) {
        setSaving(true); setModeError('');
        try {
            const settings = await window.api.saveAppSettings({ webSearchProvider: { serverName: searchValue, ...(toolName ? { toolName } : {}) } });
            setSearchProvider(settings.webSearchProvider);
            window.dispatchEvent(new Event('generation-settings-changed'));
        } catch (error) { setModeError(error.message); }
        finally { setSaving(false); }
    }

	async function selectSearch(value) {
		setSaving(true); setModeError('');
		try {
			const settings = await window.api.saveAppSettings({ webSearchProvider: value ? { serverName: value } : null });
			setSearchProvider(settings.webSearchProvider);
			window.dispatchEvent(new Event('generation-settings-changed'));
		} catch (error) { setModeError(error.message); }
		finally { setSaving(false); }
	}

	return (
		<>
			<SettingsCard
				icon={LuPlug}
				title="MCP tool management mode"
				description={mode ? descriptions[mode] : "Choose how the assistant may enable MCP servers."}
				descriptionLive
			>
				<div
					className="ui-tab-strip material-tabbar sk-toolbar sk-texture-brushed"
					role="group"
					aria-label="MCP tool management mode"
				>
					{modes.map(({ value, label, Icon }) => (
						<button
							key={value}
							type="button"
							aria-pressed={mode === value}
							disabled={mode === null || saving}
							onClick={() => selectMode(value)}
							className="material-tab sk-tab cursor-pointer text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40"
						>
							<Icon
								aria-hidden="true"
								className="text-sm"
							/>
							{label}
						</button>
					))}
				</div>
				<SettingsMessage>{modeError}</SettingsMessage>
			</SettingsCard>
			<SettingsCard icon={LuPlug} title="Default web search"
				description="Use native DuckDuckGo, or choose a configured MCP server for web search. This applies to workspace and casual chats starting with the next message. User-enabled external tools are directly available. When the assistant prepares a search provider, it selects only the requested search capability.">
				<SelectField label="Search provider" value={searchValue} disabled={!searchLoaded || saving}
					onChange={event => selectSearch(event.target.value)}>
					<option value="">Native DuckDuckGo (default)</option>
					{searchValue && !searchChoices.some(choice => choice.value === searchValue) &&
						<option value={searchValue}>{searchValue} (unavailable)</option>}
					{searchChoices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
				</SelectField>
				{searchValue && <SelectField label="Search capability" value={searchProvider?.toolName ?? ''} disabled={saving || !searchTools.length}
                    onChange={event => selectSearchTool(event.target.value)}>
                    <option value="">Automatic (one unambiguous search capability)</option>
                    {searchProvider?.toolName && !searchTools.some(tool => tool.label === searchProvider.toolName) && <option value={searchProvider.toolName}>{searchProvider.toolName} (unavailable)</option>}
                    {searchTools.map(tool => <option key={tool.label} value={tool.label}>{tool.label}</option>)}
                </SelectField>}
                <p className="mt-2 text-xs text-[var(--text-muted)]">User-enabled external tools remain directly available. Search preparation and tool calls retain their approval rules. If unavailable or ambiguous, choose a capability above; the assistant reports the problem instead of switching providers.</p>
				{mode === 'manual' && searchProvider && <p className="mt-2 text-xs text-[var(--text-muted)]">Manual mode: keep the selected server and its tools enabled below.</p>}
			</SettingsCard>
			<IntegrationsTab {...props} />
		</>
	);
}
