import Tooltip from "./Tooltip.jsx";
import React, { useContext, useId, useState } from "react";
import { LuImages, LuUserRound } from "react-icons/lu";
import { TextField } from "./FormControls";
import { optimizeImage } from "../utils/imageUtils.mjs";
import {
	SettingsMaterialContext,
	SettingsButton,
	SettingsCard,
	SettingsCheckRow,
	SettingsEmpty,
	SettingsMessage,
	settingsLabel,
} from "./settings/SettingsSection";

const fileButtonClass =
	"inline-flex cursor-pointer items-center justify-center gap-1.5 ui-radius-control border border-[var(--border)] bg-[var(--bg-secondary)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]";

export default function AvatarSettings({ avatars, models, section = 'all', renderModelSettings }) {
	const material = useContext(SettingsMaterialContext);
	const globalInputId = useId();
	const { settings, update } = avatars;
	const [busyId, setBusyId] = useState(null); // null | "global" | model.id
	const [error, setError] = useState("");

	async function change(patch) {
		try {
			await update(patch);
			setError("");
		} catch (err) {
			setError(err.message || "Could not save branding preferences.");
		}
	}

	async function upload(event, targetModelId = null) {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (!file || busyId) return;

		if (file.size > 20 * 1024 * 1024) {
			setError("Choose an image smaller than 20 MB.");
			return;
		}
		setBusyId(targetModelId ?? "global");
		setError("");
		try {
			const url = await optimizeImage(file, 128, 128);
			await change(
				targetModelId
					? (previous) => ({ modelAvatars: { ...previous.modelAvatars, [targetModelId]: url } })
					: { globalAvatarUrl: url },
			);
		} catch (err) {
			setError(err.message);
		} finally {
			setBusyId(null);
		}
	}

	function removeModelAvatar(targetModelId) {
		change((previous) => {
			const modelAvatars = { ...previous.modelAvatars };
			delete modelAvatars[targetModelId];
			return { modelAvatars };
		});
	}

	return (
		<div className="space-y-3">
			{section !== "models" && <SettingsCard
				icon={LuUserRound}
				title="Assistant identity"
				description="Choose the identity shown next to assistant replies."
			>
				<SettingsCheckRow
					role="switch"
					label="Enable avatars"
					checked={settings.showAvatars}
					onChange={(event) => change({ showAvatars: event.target.checked })}
				/>
				<SettingsMessage>{avatars.error}</SettingsMessage>
				<div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3">
					<div>
						<span className={settingsLabel}>Global LLM Avatar</span>
						<input
							id={globalInputId}
							aria-label="Global LLM Avatar"
							type="file"
							accept=".png,.jpg,.jpeg"
							disabled={busyId !== null}
							onChange={(event) => upload(event)}
							className={material ? "peer sr-only" : "block w-full cursor-pointer text-[11px] text-[var(--text-secondary)] file:mr-2 file:cursor-pointer file:ui-radius-control file:border file:border-[var(--border)] file:bg-[var(--bg-secondary)] file:px-2.5 file:py-1.5 file:text-xs file:font-medium file:text-[var(--text-primary)] hover:file:bg-[var(--surface-hover)]"}
						/>
						{material && <label htmlFor={globalInputId} className={`ui-secondary-button material-control sk-button inline-flex items-center px-2.5 py-1.5 text-xs peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--accent)] ${busyId !== null ? "pointer-events-none opacity-40" : ""}`}>Choose image…</label>}
					</div>
					<TextField
						id="global-llm-name"
						label="Global LLM Name"
						value={settings.globalModelName ?? ""}
						onChange={(event) => change({ globalModelName: event.target.value })}
						placeholder="e.g., Assistant"
						maxLength={200}
						hint="Used when a model has no custom name. Existing replies keep their saved names."
					/>
					{settings.globalAvatarUrl && (
						<div className="flex items-center gap-3">
							<img
								src={settings.globalAvatarUrl}
								alt="Global avatar preview"
								className="size-12 ui-radius-control object-cover"
							/>
							<SettingsButton
								disabled={busyId !== null}
								onClick={() => change({ globalAvatarUrl: null })}
							>
								Remove global avatar
							</SettingsButton>
						</div>
					)}
				</div>
			</SettingsCard>}

			{section !== "global" && <SettingsCard
				icon={LuImages}
				title="Model overrides"
				description="Optional names, avatars, and response preferences for individual models. Unset fields inherit global defaults."
			>
				{!models.length ? (
					<SettingsEmpty>No scanned models available.</SettingsEmpty>
				) : (
					<ul className="space-y-4">
						{models.map((model) => (
							<ModelAvatarRow
								key={model.id}
                                settingsPanel={renderModelSettings?.(model)}
								model={model}
								displayName={
									settings.perModelNames?.[model.modelPath || model.path || model.id] || ""
								}
								onNameChange={(name) =>
									change((previous) => ({
										perModelNames: {
											...previous.perModelNames,
											[model.modelPath || model.path || model.id]: name,
										},
									}))
								}
								avatarUrl={
									Object.hasOwn(settings.modelAvatars, model.id)
										? settings.modelAvatars[model.id]
										: null
								}
								busy={busyId === model.id}
								disabled={busyId !== null && busyId !== model.id}
								onUpload={(event) => upload(event, model.id)}
								onRemove={() => removeModelAvatar(model.id)}
							/>
						))}
					</ul>
				)}
			</SettingsCard>}

			<SettingsMessage tone="info">{busyId ? "Preparing avatar…" : ""}</SettingsMessage>
			<SettingsMessage>{error}</SettingsMessage>
		</div>
	);
}

function ModelAvatarRow({ settingsPanel, model, displayName, onNameChange, avatarUrl, busy, disabled, onUpload, onRemove }) {
	const material = useContext(SettingsMaterialContext);
	const inputId = useId();
	return (
		<li data-model-profile={model.modelPath || model.path || model.id} className={`${material ? "material-panel sk-panel material-fill sk-fill" : "ui-radius-surface border border-[var(--border)] bg-[var(--bg-secondary)]"} flex flex-wrap items-center gap-3 p-4`}>
			{avatarUrl ? (
				<img
					src={avatarUrl}
					alt={`${model.name || model.id} avatar preview`}
					className="size-10 shrink-0 ui-radius-control object-cover"
				/>
			) : (
				<div className="flex size-10 shrink-0 items-center justify-center ui-radius-control border border-dashed border-[var(--border)] text-[10px] text-[var(--text-muted)]">
					None
				</div>
			)}
			<div className="min-w-0 flex-1">
				<Tooltip content={model.name || model.id}>
					<span
						className="block truncate text-xs font-medium"
					>
						{model.name || model.id}
					</span>
				</Tooltip>
				<TextField
					type="text"
					aria-label={`Display name for ${model.name || model.id}`}
					value={displayName}
					onChange={(event) => onNameChange(event.target.value)}
					placeholder="Use global name or model filename"
					maxLength={200}
					className="mt-1"
				/>
			</div>
			<input
				id={inputId}
				type="file"
				accept=".png,.jpg,.jpeg"
				disabled={disabled || busy}
				onChange={onUpload}
				className="peer sr-only"
			/>
			<label
				htmlFor={inputId}
				className={`${material ? "ui-secondary-button material-control sk-button inline-flex items-center px-2.5 py-1.5 text-xs peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--accent)]" : fileButtonClass} ${disabled || busy ? "pointer-events-none opacity-40" : ""}`}
			>
				{busy ? "Uploading…" : avatarUrl ? "Change" : "Upload"}
			</label>
			{avatarUrl && (
				<SettingsButton
					disabled={disabled}
					onClick={onRemove}
				>
					Remove
				</SettingsButton>
			)}
			{settingsPanel && <div className="w-full">{settingsPanel}</div>}
		</li>
	);
}
