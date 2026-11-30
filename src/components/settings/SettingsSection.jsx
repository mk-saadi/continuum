import Tooltip from "../Tooltip.jsx";
import React, { createContext, useContext, useId } from "react";
import { CheckboxField } from "../FormControls";

// Opt in per settings subtree; unconverted tabs keep their existing materials.
export const SettingsMaterialContext = createContext(false);

// Shared primitives for every settings panel. They encode the card recipe from
// docs/right-sidebar-design-language-report.md so all ten tabs read as one
// surface: one hairline border, --surface fill, 12px padding, a soft theme
// shadow, 12px semibold titles and 11px muted body copy.

export const settingsCard =
	"ui-radius-surface border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[0_2px_4px_var(--window-shadow)]";

// Native inputs/selects/textarea share the same frame as FormControls so a
// hand-written field still matches a TextField/SelectField sitting next to it.
export const settingsField =
	"sk-field min-h-8 w-full ui-radius-surface border border-[var(--control-border)] bg-[var(--input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none transition-colors hover:border-[var(--edit-border)] hover:bg-[var(--surface-hover)] focus:border-[var(--accent)] focus:ring-1 focus:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50";

export const settingsLabel = "mb-1 block text-xs font-semibold text-[var(--text-primary)]";

const buttonBase =
	"inline-flex cursor-pointer items-center justify-center gap-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40";

const buttonVariants = {
	primary:
		"ui-radius-surface bg-[var(--accent)] px-3 py-2 font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)]",
	secondary:
		"ui-radius-control border border-[var(--border)] bg-[var(--bg-secondary)] px-2.5 py-1.5 font-medium transition-colors hover:bg-[var(--surface-hover)]",
	ghost:
		"ui-radius-control px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]",
};

export function SettingsCard({
	as: Element = "section",
	icon: Icon,
	title,
	description,
	descriptionLive = false,
	action,
	children,
	className = "",
	embedded = false,
	...rest
}) {
	const material = useContext(SettingsMaterialContext);
	const headingId = useId();
	const hasHeader = Boolean(title || description || action);
	return (
		<Element
			aria-labelledby={title ? headingId : undefined}
			className={`${embedded ? "settings-embedded-section" : `settings-card ${material ? "material-panel sk-panel p-3" : settingsCard}`} ${className}`}
			{...rest}
		>
			{hasHeader && (
				<div className={`flex items-start justify-between gap-3 ${children ? "mb-3" : ""}`}>
					<div className="min-w-0">
						{title && (
							<div className="flex items-center gap-2">
								{Icon && (
									<Icon
										size={16}
										aria-hidden="true"
										className="shrink-0 text-[var(--accent)]"
									/>
								)}
								<h3
									id={headingId}
									className="text-xs font-semibold text-[var(--text-primary)]"
								>
									{title}
								</h3>
							</div>
						)}
						{description && (
							<p
								aria-live={descriptionLive ? "polite" : undefined}
								className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]"
							>
								{description}
							</p>
						)}
					</div>
					{action && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{action}</div>}
				</div>
			)}
			{children}
		</Element>
	);
}

export function SettingsButton({ variant = "secondary", className = "", type = "button", tooltip, ...props }) {
	const material = useContext(SettingsMaterialContext);
	const materialClasses = variant === "primary" ? "material-primary sk-button sk-primary" : variant === "ghost" ? "material-list-item sk-list-row" : "material-control sk-button";
	return (
		<Tooltip content={tooltip}>
			<button
				type={type}
				className={`${buttonBase} ${variant === "secondary" ? "ui-secondary-button material-control sk-button px-2.5 py-1.5 font-medium" : material ? `${materialClasses} material-fill sk-fill px-2.5 py-1.5 font-medium` : `${variant === "primary" ? "material-primary sk-button sk-primary " : ""}${buttonVariants[variant] || buttonVariants.secondary}`} ${className}`}
				{...props}
			/>
		</Tooltip>
	);
}

export function SettingsIconButton({ label, icon: Icon, size = 16, className = "", tooltip, ...props }) {
	return (
		<Tooltip content={tooltip}>
			<button
				type="button"
				aria-label={label}
				className={`settings-secondary-icon ui-secondary-button material-control sk-button flex size-7 shrink-0 cursor-pointer items-center justify-center focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
				{...props}
			>
				{Icon ? <Icon size={size} aria-hidden="true" /> : null}
			</button>
		</Tooltip>
	);
}

export function SettingsHint({ children, className = "" }) {
	if (!children) return null;
	return (
		<p className={`mt-2 text-[11px] leading-relaxed text-[var(--text-muted)] ${className}`}>
			{children}
		</p>
	);
}

export function SettingsMessage({ tone = "error", children, className = "" }) {
	if (!children) return null;
	const toneClass =
		tone === "error"
			? "font-medium text-[var(--error)]"
			: tone === "success"
				? "text-[var(--accent)]"
				: "text-[var(--text-secondary)]";
	return (
		<p
			role={tone === "error" ? "alert" : "status"}
			className={`mt-2 text-[11px] leading-relaxed ${toneClass} ${className}`}
		>
			{children}
		</p>
	);
}

export function SettingsEmpty({ children, className = "" }) {
	const material = useContext(SettingsMaterialContext);
	return (
		<p
			className={`${material ? "material-empty sk-empty material-fill sk-fill" : "ui-radius-control border border-dashed border-[var(--border)]"} px-4 py-6 text-center text-[11px] leading-relaxed text-[var(--text-muted)] ${className}`}
		>
			{children}
		</p>
	);
}

// A compact checkbox row for use inside a card. CheckboxField is its
// standalone sibling: this one has no card frame of its own.
export function SettingsCheckRow(props) {
 const material = useContext(SettingsMaterialContext);
 return <CheckboxField {...props} compact material={material} />;
}

// A status dot plus label, matching the sidebar's status vocabulary.
export function SettingsStatus({ active, pulse = false, children, className = "" }) {
	return (
		<span className={`inline-flex min-w-0 items-center gap-2 text-[11px] ${className}`}>
			<span
				aria-hidden="true"
				className={`size-2 shrink-0 ui-radius-round ${
					active ? "bg-[var(--accent)]" : "bg-[var(--text-muted)]"
				} ${active && pulse ? "animate-pulse" : ""}`}
			/>
			<span className="min-w-0 truncate">{children}</span>
		</span>
	);
}
