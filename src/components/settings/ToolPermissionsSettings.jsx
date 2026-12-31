import { useActiveEffect } from "../../context/ViewActivity.jsx";
import React, { useState } from "react";
import { NumberField } from "../FormControls";

import { SettingsCard, SettingsCheckRow, SettingsMessage } from "./SettingsSection";
import { LuShieldCheck } from "react-icons/lu";
import SubagentModelSelect from '../SubagentModelSelect.jsx';



const limits = [
	{
		key: "maxConsecutiveToolFailures",
		label: "Consecutive failures",
		min: 1,
		fallback: 5,
	},
	{ key: "maxTotalToolFailures", label: "Total failures", min: 1, fallback: 10 },
];

export default function ToolPermissionsSettings() {
	const [settings, setSettings] = useState(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");

	useActiveEffect(() => {
		let active = true;
		window.api
			.getAppSettings()
			.then((value) => {
				if (active) setSettings(value);
			})
			.catch((cause) => {
				if (active) setError(cause.message);
			});
		return () => {
			active = false;
		};
	}, []);

	async function update(key, value) {
		if (!settings || saving) return;
		setSaving(true);
		setError("");
		try {
			setSettings(await window.api.saveAppSettings({ [key]: value }));
			// App settings (memory, MCP) reshape the prepared prompt;
			// listeners refresh their context measurements.
			window.dispatchEvent(new Event("generation-settings-changed"));
		} catch (cause) {
			setError(cause.message);
		} finally {
			setSaving(false);
		}
	}

	return (
		<>
            <SettingsCard icon={LuShieldCheck} title="Automatic tool review"
                description="Let a separate model review eligible requests from main chat, subagents, and Crew. It receives your task and complete tool arguments, has no tools, and cannot override permission blocks.">
                <SettingsCheckRow role="switch" label="Review eligible requests automatically"
                    hint="Off by default. Reviews use the selected model and may incur provider charges. Human-only requests still need you; failed reviews defer the action."
                    checked={settings?.automaticToolReview ?? false} disabled={!settings || saving}
                    onChange={event => update('automaticToolReview', event.target.checked)} />
                {settings?.automaticToolReview && <div className="mt-3 space-y-3">
                    <SubagentModelSelect purpose="approval" label="Approval reviewer model" disabled={saving} />
                    <NumberField label="Review timeout (seconds)" min={5} max={120} step={1}
                        value={settings.approvalReviewTimeoutSeconds ?? 30} disabled={saving}
                        onChange={event => setSettings(previous => ({ ...previous, approvalReviewTimeoutSeconds: event.target.value }))}
                        onBlur={event => update('approvalReviewTimeoutSeconds', Number(event.target.value))} />
                    <p className="text-xs text-[var(--text-muted)]">Following the chat model uses a separate review request. Local reviews share model capacity. Up to 32 reviews per run; three consecutive non-approvals pause automatic review for that run.</p>
                </div>}
            </SettingsCard>
            <SettingsCard icon={LuShieldCheck} title="Delegated browser access"
                description="Subagents and Crew share these limits. Extra assignments wait automatically. The main agent keeps separate access.">
                <div className="space-y-3">
                    {Object.entries({browserConcurrency:'Concurrent browser assignments per workspace', childTabLimit:'Tabs per assignment'}).map(([key,label])=>
                        <NumberField key={key} label={label} min={1} max={12} step={1}
                            value={settings?.[key] ?? 3} disabled={!settings || saving}
                            onChange={event => setSettings(previous => ({ ...previous, [key]: event.target.value }))}
                            onBlur={event => update(key, Number(event.target.value))} />)}
                </div>
            </SettingsCard>
            <SettingsCard icon={LuShieldCheck} title="Git publication"
                description="Choose whether agents may publish local commits using Continuum’s Git tools. Local commits remain available.">
                <SettingsCheckRow role="switch" label="Allow agent Git pushes"
                    hint="Applies to native Git pushes in every permission mode. Arbitrary shell programs and external MCP servers have their own access."
                    checked={settings?.allowAgentGitPush ?? true} disabled={!settings || saving}
                    onChange={event => update('allowAgentGitPush', event.target.checked)} />
            </SettingsCard>
			<SettingsCard
				icon={LuShieldCheck}
				title="Stop after tool failures"
				description="End a run when either limit is reached."
			>
				<div className="space-y-3">
					{limits.map(({ key, label, min, fallback }) => (
						<NumberField
							key={key}
							label={label}
							min={min}
							step={1}
							value={settings?.[key] ?? fallback}
							disabled={!settings || saving}
							onChange={(event) => {
								const value = event.target.value;
								setSettings((previous) => ({ ...previous, [key]: value }));
							}}
							onBlur={(event) => {
                                const value = Number(event.target.value);
                                if (!Number.isSafeInteger(value) || value < 1) {
                                    setError("Failure limits must be positive whole numbers.");
                                    return;
                                }
                                update(key, value);
                            }}
						/>
					))}
				</div>
			</SettingsCard>
			<SettingsMessage>{error}</SettingsMessage>
		</>
	);
}
