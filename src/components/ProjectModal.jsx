import Tooltip from "./Tooltip.jsx";
import React, { useEffect, useRef, useState } from "react";
import { FiX } from "react-icons/fi";
import { createPortal } from "react-dom";
import { TextField, TextAreaField } from "./FormControls";
import "./projects.css";

export default function ProjectModal({ onClose, onCreate }) {
	const ref = useRef(null);
	const [fields, setFields] = useState({
		name: "",
		description: "",
		custom_instructions: "",
		root_path: null,
	});
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	useEffect(() => {
		const dialog = ref.current;
		dialog.showModal();
		return () => dialog.close();
	}, []);
	async function pickFolder() {
		setBusy(true);
		setError("");
		try {
			const root_path = await window.api.pickDirectory();
			if (root_path) setFields((previous) => ({ ...previous, root_path }));
		} catch (err) {
			setError(err.message);
		} finally {
			setBusy(false);
		}
	}
	async function submit(event) {
		event.preventDefault();
		setBusy(true);
		setError("");
		try {
			await onCreate(fields);
			onClose();
		} catch (err) {
			setError(err.message);
			setBusy(false);
		}
	}
	return createPortal(
		<dialog
			ref={ref}
			className="create-project-modal sk-surface-floating material-dialog sk-window sk-dialog m-auto w-[min(540px,calc(100vw-32px))] max-h-[calc(100dvh-48px)] overflow-hidden p-0"
			aria-labelledby="new-project-title"
			onCancel={(event) => {
				event.preventDefault();
				if (!busy) onClose();
			}}
		>
			<form
				onSubmit={submit}
				className="create-project-form"
			>
				<header className="material-header sk-window-header flex shrink-0 items-start justify-between gap-3 px-7 py-5">
                    <div>
					<h2
						id="new-project-title"
						className="text-sm font-semibold"
					>
						Create a project
					</h2>
					<p className="projects-muted mt-2">Give your work a shared goal and a place to grow.</p>
                    </div>
                    <button type="button" aria-label="Close create project" disabled={busy} onClick={onClose} className="create-project-close ui-secondary-button material-control sk-button flex size-7 shrink-0 cursor-pointer items-center justify-center"><FiX aria-hidden="true" /></button>
				</header>
				<div className="create-project-body">
				<fieldset
					disabled={busy}
					className="grid gap-4"
				>
					<TextField
						label="Name"
						disabled={busy}
						autoFocus
						required
						maxLength={200}
						value={fields.name}
						onChange={(event) => setFields({ ...fields, name: event.target.value })}
						placeholder="e.g. Personal website"
					/>
					<TextAreaField
						label="Goal / Description"
						rows={4}
						disabled={busy}
						value={fields.description}
						onChange={(event) => setFields({ ...fields, description: event.target.value })}
						placeholder="What are you working toward? Markdown is supported."
					/>
					<TextAreaField
						label="Custom Instructions"
						rows={4}
						disabled={busy}
						value={fields.custom_instructions}
						onChange={(event) =>
							setFields({ ...fields, custom_instructions: event.target.value })
						}
						placeholder="Preferences and rules for every chat in this project"
					/>
					<div className="project-field">
						<span>Root folder (optional)</span>
						<Tooltip content={fields.root_path || ""}>
							<span
								className="material-inset sk-well sk-surface-inset break-all px-3 py-2 font-mono text-xs text-[var(--text-muted)]"
							>
								{fields.root_path || "No folder selected"}
							</span>
						</Tooltip>
						<button
							type="button"
							className="ui-secondary-button material-control sk-button px-3 py-2 text-xs font-medium cursor-pointer"
							onClick={pickFolder}
						>
							Choose Folder
						</button>
					</div>
				</fieldset>
				{error && (
					<p
						role="alert"
						className="project-error"
					>
						{error}
					</p>
				)}
				</div>
				<footer className="material-footer sk-window-footer flex shrink-0 justify-end gap-2 px-7 py-4">
					<button
						type="button"
						className="ui-secondary-button material-control sk-button px-3 py-2 text-xs font-medium cursor-pointer"
						disabled={busy}
						onClick={onClose}
					>
						Cancel
					</button>
					<button
						className="material-primary sk-button sk-primary material-fill sk-fill px-3 py-2 text-xs font-semibold"
						disabled={busy || !fields.name.trim()}
					>
						{busy ? "Saving…" : "Create Project"}
					</button>
				</footer>
			</form>
		</dialog>,
		document.body,
	);
}
