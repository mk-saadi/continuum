import { useActiveEffect } from "../../context/ViewActivity.jsx";
import React, { useState } from "react";
import { NumberField } from "../FormControls";

import { SettingsCard, SettingsMessage } from "./SettingsSection";
import { LuShieldCheck } from "react-icons/lu";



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
