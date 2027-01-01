import { knobDragValue } from "../lib/knobValue.mjs";
import Tooltip from "./Tooltip.jsx";
import React, { forwardRef, useId, useState, useRef, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import "../styles/knob.css";
import "../styles/form-controls.css";
import { fixedPortalPosition } from "../lib/portalCoordinates.mjs";
import { LuCheck, LuChevronDown, LuSearch, LuStar, LuX } from "react-icons/lu";

const fieldFrame = "material-well sk-well flex min-h-8 items-center text-[var(--text-primary)]";

function FieldShell({ id, label, hint, required, children, className = "" }) {
	return (
		<div className={`min-w-0 ${className}`}>
			{label && (
				<label
					htmlFor={id}
					className="mb-1 block text-xs font-semibold text-[var(--text-primary)]"
				>
					{label}
					{required && (
						<span
							className="ml-1 text-[var(--accent)]"
							aria-hidden="true"
						>
							*
						</span>
					)}
				</label>
			)}
			{children}
			{hint && (
				<p
					id={`${id}-hint`}
					className="mt-1.5! text-[11px] leading-relaxed text-[var(--text-muted)]"
				>
					{hint}
				</p>
			)}
		</div>
	);
}

// Shared dropdown placement for the custom selects: keeps the menu inside the
// viewport and any containing <dialog>, flipping above the trigger when there
// is no room below. Returns coordinates for the fixed-position menu.
function useMenuCoords({ isOpen, openTop, triggerRef, menuRef, setIsOpen, menuMinWidth = 220 }) {
	const [menuCoords, setMenuCoords] = useState({ top: 0, left: 0, width: 0 });
	useLayoutEffect(() => {
		if (!isOpen) return;
		const trigger = triggerRef.current;
		const menu = menuRef.current;
		if (!trigger || !menu) return;
		const owner = trigger.closest("dialog");
		const placeMenu = () => {
			const rect = trigger.getBoundingClientRect();
			const boundary = owner?.getBoundingClientRect();
			// Remain inside the modal's clipping boundary and the viewport.
			const leftEdge = Math.max(8, (boundary?.left ?? 0) + 8);
			const rightEdge = Math.min(window.innerWidth - 8, (boundary?.right ?? window.innerWidth) - 8);
			const topEdge = Math.max(8, (boundary?.top ?? 0) + 8);
			const bottomEdge = Math.min(window.innerHeight - 8, (boundary?.bottom ?? window.innerHeight) - 8);
			if (rect.bottom < topEdge || rect.top > bottomEdge) {
				setIsOpen(false);
				return;
			}
			const width = Math.min(Math.max(rect.width, menuMinWidth), rightEdge - leftEdge);
			const below = Math.max(0, bottomEdge - rect.bottom - 6);
			const above = Math.max(0, rect.top - topEdge - 6);
			const desiredHeight = Math.min(menu.scrollHeight + 2, 288);
			const upwards = openTop
				? above >= desiredHeight || above >= below
				: below < desiredHeight && above > below;
			const maxHeight = Math.min(288, upwards ? above : below);
			const height = Math.min(desiredHeight, maxHeight);
			const next = fixedPortalPosition(
				{
					left: Math.max(leftEdge, Math.min(rect.left, rightEdge - width)),
					top: upwards ? rect.top - 6 - height : rect.bottom + 6,
					width,
					maxHeight,
				},
				owner,
			);
			setMenuCoords((previous) =>
				Object.keys(next).every((key) => previous[key] === next[key]) ? previous : next,
			);
		};
		placeMenu();
		window.addEventListener("resize", placeMenu);
		document.addEventListener("scroll", placeMenu, true);
		const observer = new ResizeObserver(placeMenu);
		observer.observe(trigger);
		observer.observe(menu);
		return () => {
			window.removeEventListener("resize", placeMenu);
			document.removeEventListener("scroll", placeMenu, true);
			observer.disconnect();
		};
	}, [isOpen, openTop, menuMinWidth]);
	return menuCoords;
}

export const TextField = forwardRef(function TextField(
	{ label, hint, id: suppliedId, className, inputClassName = "", frameClassName, leadingIcon, trailingAdornment, required, ...inputProps },
	ref,
) {
	const generatedId = useId();
	const id = suppliedId || generatedId;
	return (
		<FieldShell
			id={id}
			label={label}
			hint={hint}
			required={required}
			className={className}
		>
			<div className={`text-field-frame ${frameClassName || fieldFrame}`}>
				{leadingIcon && <span className="shrink-0" aria-hidden="true">{leadingIcon}</span>}
				<input
					{...inputProps}
					id={id}
					ref={ref}
					required={required}
					aria-describedby={hint ? `${id}-hint` : undefined}
					className={`min-w-0 w-full bg-transparent px-3 py-1.5 text-sm outline-none ui-radius-inherit placeholder:text-[var(--text-muted)] ${inputClassName} appearance-none! tabular-nums [-moz-appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
				/>
				{trailingAdornment}
			</div>
		</FieldShell>
	);
});

export const NumberField = forwardRef(function NumberField(props, ref) {
	return (
		<TextField
			{...props}
			ref={ref}
			type="number"
		/>
	);
});

// React.Children does not descend into fragments. Conditional option groups
// must be flattened before building the custom dropdown and selected label.
function flattenSelectOptions(children) {
	return React.Children.toArray(children).flatMap((child) => {
		if (!React.isValidElement(child)) return [];
		if (child.type === React.Fragment) return flattenSelectOptions(child.props.children);
		return child.type === "option" ? [child] : [];
	});
}

export const SelectField = forwardRef(function SelectField(
	{
		menuHandle,
        onOpenChange,
		label,
		hint,
		id: suppliedId,
		className,
		triggerClassName = "",
		required,
		children,
		value,
		onChange,
		placeholder = "Select...",
		disabled,
		openTop = false,
		menuMinWidth = 220,
		icon,
		items = [], // Array of { value, label, description, icon, group }
		dropdownFooter, // ReactNode OR Function({ close }) => ReactNode
		tooltip,
		triggerLabel, // Override text shown on the main button
		iconOnly = false, // Opt-in compact trigger; caller supplies an accessible label
		hideChevron = false,
		bareTrigger = false, // Icon actions embedded in compact rows.
		...selectProps
	},
	ref,
) {
	const generatedId = useId();
	const id = suppliedId || generatedId;
	const [isOpen, setIsOpen] = useState(false);
    useEffect(() => { onOpenChange?.(isOpen); }, [isOpen, onOpenChange]);

	const triggerRef = useRef(null);
	const menuRef = useRef(null);
	const menuCoords = useMenuCoords({ isOpen, openTop, triggerRef, menuRef, setIsOpen, menuMinWidth });

	const options =
		items.length > 0
			? items
			: flattenSelectOptions(children)
					.map((child) => ({
						value: child.props.value,
						label: child.props.children,
                        disabled: child.props.disabled,
					}));

	const selectedOption = options.find((opt) => String(opt.value) === String(value));

	const handleOpen = () => {
		if (!disabled) setIsOpen(true);
	};
	React.useImperativeHandle(menuHandle, () => ({open: handleOpen}), [disabled]);

	useEffect(() => {
		if (!isOpen) return;
		const handleClickOutside = (e) => {
			if (
				menuRef.current &&
				!menuRef.current.contains(e.target) &&
				triggerRef.current &&
				!triggerRef.current.contains(e.target)
			) {
				setIsOpen(false);
			}
		};
		document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, [isOpen]);

	useEffect(() => {
		if (isOpen && menuRef.current) {
			const firstItem = menuRef.current.querySelector('button[role="option"]');
			firstItem?.focus();
		}
	}, [isOpen]);

	return (
		<FieldShell
			id={id}
			label={label}
			hint={hint}
			required={required}
			className={className}
		>
			<div style={bareTrigger ? { minHeight: 0, height: "100%" } : undefined} className={`flex min-h-8 items-center text-[var(--text-primary)] select-field-frame relative ${iconOnly ? "select-field-icon-only" : ""}`}>
				<select
					{...selectProps}
					ref={ref}
					value={value}
					onChange={onChange}
					required={required}
					disabled={disabled}
					className="sr-only"
					aria-hidden="true"
					tabIndex={-1}
				>
					<option
						value=""
						disabled
					>
						{placeholder}
					</option>
					{items.length > 0
						? items.map((opt) => (
								<option
									key={opt.value}
									value={opt.value}
                                    disabled={opt.disabled}
								>
									{opt.label}
								</option>
							))
						: children}
				</select>

				<Tooltip content={tooltip}>
					<button
						type="button"
						id={id}
						aria-label={iconOnly ? `${selectProps["aria-label"] || label || "Select"}: ${selectedOption?.label ?? placeholder}` : selectProps["aria-label"]}
						ref={triggerRef}
						disabled={disabled}
						aria-haspopup="listbox"
						aria-expanded={isOpen}
						aria-describedby={hint ? `${id}-hint` : undefined}
						onClick={() => (isOpen ? setIsOpen(false) : handleOpen())}
						data-bare-trigger={bareTrigger || undefined}
                            style={bareTrigger ? { padding: 0, background: "transparent", border: 0, boxShadow: "none", minHeight: 0, height: "100%", justifyContent: "center" } : undefined}
						className={`select-field-trigger material-control sk-button material-fill sk-fill flex min-h-8 min-w-0 cursor-pointer w-full appearance-none items-center justify-between px-2.5 py-1 text-xs text-[var(--text-primary)] disabled:cursor-not-allowed ${triggerClassName}`}
					>
						<div className={`flex items-center gap-1.5 truncate ${iconOnly ? "" : "pr-2"}`}>
							{icon && (
								<span className="flex shrink-0 items-center text-[var(--text-muted)]">
									{icon}
								</span>
							)}
							<span
								className={iconOnly ? "sr-only" :
									!selectedOption && !triggerLabel ? "text-[var(--text-primary)]" : "truncate"
								}
							>
								{triggerLabel !== undefined
									? triggerLabel
									: selectedOption
										? selectedOption.label
										: placeholder}
							</span>
						</div>
						{!hideChevron && (
							<LuChevronDown
								size={14}
								aria-hidden="true"
								className={`shrink-0 text-[var(--text-muted)] transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
							/>
						)}
					</button>
				</Tooltip>

				{isOpen &&
					createPortal(
						<div
							ref={menuRef}
							role="listbox"
							aria-label={label || "Select options"}
							style={{
								left: menuCoords.left,
								top: menuCoords.top,
								width: menuCoords.width,
								maxHeight: menuCoords.maxHeight,
								margin: 0,
							}}
							className="select-field-menu material-popover sk-menu fixed z-[9999] overflow-y-auto p-1 text-[var(--text-primary)]"
							onMouseDown={(e) => e.stopPropagation()}
							onKeyDown={(event) => {
								if (event.key === "Escape") {
									event.preventDefault();
									setIsOpen(false);
									triggerRef.current?.focus();
								}
								if (event.key === "Tab") setIsOpen(false);
								if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
									event.preventDefault();
									const items = [
										...event.currentTarget.querySelectorAll('button[role="option"]'),
									];
									const index = items.indexOf(document.activeElement);
									items[
										event.key === "Home"
											? 0
											: event.key === "End"
												? items.length - 1
												: (index +
														(event.key === "ArrowDown" ? 1 : -1) +
														items.length) %
													items.length
									]?.focus();
								}
							}}
						>
							{options.map((opt, index) => (
                                <React.Fragment key={opt.value}>
                                  {opt.group && opt.group !== options[index - 1]?.group && (
                                    <div role="presentation" className={`px-2.5 pt-2 pb-1 text-[11px] font-medium text-[var(--text-muted)] ${index ? "mt-1 border-t border-[var(--border)]" : ""}`}>{opt.group}</div>
                                  )}
								<button
									key={opt.value}
									type="button"
									role="option"
                                    disabled={opt.disabled}
                                    aria-disabled={opt.disabled || undefined}
									aria-selected={String(opt.value) === String(value)}
									className={`material-list-item sk-list-row sk-hover-surface ui-radius-control flex w-full cursor-pointer items-center justify-between px-2.5 py-1 my-0.5 text-left text-[12px] ${
										String(opt.value) === String(value) ? "font-medium" : ""
									}`}
									onClick={() => {
										onChange?.({ target: { value: opt.value } });
										setIsOpen(false);
										triggerRef.current?.focus();
									}}
								>
									<div className="flex items-center gap-2 truncate pr-4">
										{opt.icon && (
											<span
												className={`shrink-0 ${String(opt.value) === String(value) ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}`}
											>
												{opt.icon}
											</span>
										)}
										<span className="truncate">{opt.label}</span>
									</div>
									{opt.description ? (
										<span
											className={`shrink-0 text-[11px] ${String(opt.value) === String(value) ? "text-[var(--accent)] font-medium" : "text-[var(--text-muted)]"}`}
										>
											{opt.description}
										</span>
									) : (
										String(opt.value) === String(value) && (
											<LuCheck
												size={14}
												className="shrink-0 text-[var(--accent)]"
											/>
										)
									)}
								</button>
                                </React.Fragment>
							))}

							{/* Custom Footer Form Injection */}
							{dropdownFooter && (
								<div className="mt-1 border-t border-[var(--border)] pt-1">
									{typeof dropdownFooter === "function"
										? dropdownFooter({
												close: () => {
													setIsOpen(false);
													triggerRef.current?.focus();
												},
											})
										: dropdownFooter}
								</div>
							)}
						</div>,
						triggerRef.current?.closest("dialog") ?? document.body,
					)}
			</div>
		</FieldShell>
	);
});

export const SearchableSelect = forwardRef(function SearchableSelect(
	{
		label,
		hint,
		id: suppliedId,
		className,
		required,
		value,
		onChange,
		placeholder = "Select...",
		searchPlaceholder = "Search…",
		disabled,
		openTop = false,
		icon,
		items = [], // Array of { value, label, description, icon, group }
		starred = [], // Values currently starred as favorites
		onToggleStar, // (value) => void; omit to hide the star affordance
		triggerLabel,
		hideChevron = false,
		dropdownFooter,
		...selectProps
	},
	ref,
) {
	const generatedId = useId();
	const id = suppliedId || generatedId;
	const [isOpen, setIsOpen] = useState(false);
	const [search, setSearch] = useState("");
	const searchRef = useRef(null);
	const triggerRef = useRef(null);
	const menuRef = useRef(null);
	const menuCoords = useMenuCoords({ isOpen, openTop, triggerRef, menuRef, setIsOpen });

	const normalized = (text) => (text ?? "").toString().toLowerCase();
	const filtered = search
		? items.filter((item) =>
				normalized(`${item.label} ${item.value} ${item.description ?? ""}`).includes(
					normalized(search),
				),
			)
		: items;
	const selectedOption = items.find((item) => String(item.value) === String(value));

	useEffect(() => {
		if (!isOpen) {
			setSearch("");
			return;
		}
		searchRef.current?.focus();
	}, [isOpen]);

	useEffect(() => {
		if (!isOpen) return;
		const handleClickOutside = (e) => {
			if (
				menuRef.current &&
				!menuRef.current.contains(e.target) &&
				triggerRef.current &&
				!triggerRef.current.contains(e.target)
			) {
				setIsOpen(false);
			}
		};
		document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, [isOpen]);

	const focusOption = (key) => {
		const options = [...(menuRef.current?.querySelectorAll('[role="option"]') || [])];
		if (!options.length) return;
		const index = options.indexOf(document.activeElement);
		options[
			key === "Home"
				? 0
				: key === "End"
					? options.length - 1
					: (index + (key === "ArrowDown" ? 1 : -1) + options.length) % options.length
		]?.focus();
	};

	const pick = (itemValue) => {
		onChange?.({ target: { value: itemValue } });
		setIsOpen(false);
		triggerRef.current?.focus();
	};

	return (
		<FieldShell
			id={id}
			label={label}
			hint={hint}
			required={required}
			className={className}
		>
			<div className={`flex min-h-8 items-center text-[var(--text-primary)] select-field-frame relative`}>
				<select
					{...selectProps}
					ref={ref}
					value={value}
					onChange={onChange}
					required={required}
					disabled={disabled}
					className="sr-only"
					aria-hidden="true"
					tabIndex={-1}
				>
					<option
						value=""
						disabled
					>
						{placeholder}
					</option>
					{items.map((item) => (
						<option
							key={item.value}
							value={item.value}
						>
							{item.label}
						</option>
					))}
				</select>

				<button
					type="button"
					id={id}
					ref={triggerRef}
					disabled={disabled}
					aria-haspopup="listbox"
					aria-expanded={isOpen}
					aria-describedby={hint ? `${id}-hint` : undefined}
					onClick={() => (isOpen ? setIsOpen(false) : setIsOpen(true))}
					className="select-field-trigger material-control sk-button material-fill sk-fill flex min-h-8 min-w-0 cursor-pointer w-full appearance-none items-center justify-between px-2.5 py-1 text-xs text-[var(--text-primary)] disabled:cursor-not-allowed"
				>
					<div className="flex items-center gap-1.5 truncate pr-2">
						{icon && (
							<span className="flex shrink-0 items-center text-[var(--text-muted)]">
								{icon}
							</span>
						)}
						<span
							className={
								!selectedOption && !triggerLabel ? "text-[var(--text-primary)]" : "truncate"
							}
						>
							{triggerLabel !== undefined
								? triggerLabel
								: selectedOption
									? selectedOption.label
									: placeholder}
						</span>
					</div>
					{!hideChevron && (
						<LuChevronDown
							size={14}
							aria-hidden="true"
							className={`shrink-0 text-[var(--text-muted)] transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
						/>
					)}
				</button>

				{isOpen &&
					createPortal(
						<div
							ref={menuRef}
							role="listbox"
							aria-label={label || "Select options"}
							style={{
								left: menuCoords.left,
								top: menuCoords.top,
								width: menuCoords.width,
								maxHeight: menuCoords.maxHeight,
								margin: 0,
							}}
							className="select-field-menu material-popover sk-menu fixed z-[9999] flex flex-col overflow-hidden text-[var(--text-primary)]"
							onMouseDown={(e) => e.stopPropagation()}
							onKeyDown={(event) => {
								if (event.key === "Escape") {
									event.preventDefault();
									setIsOpen(false);
									triggerRef.current?.focus();
									return;
								}
								if (event.key === "Tab") {
									setIsOpen(false);
									return;
								}
								if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
									event.preventDefault();
									focusOption(event.key);
								}
							}}
						>
							<div className="shrink-0 border-b border-[var(--border)] p-1.5">
								<div className="text-field-frame material-well sk-well material-fill sk-fill flex items-center gap-2 px-2">
									<LuSearch
										size={13}
										className="shrink-0 text-[var(--text-muted)]"
										aria-hidden="true"
									/>
									<input
										ref={searchRef}
										type="text"
										aria-label={label ? `Search ${label}` : "Search options"}
										placeholder={searchPlaceholder}
										value={search}
										onChange={(event) => setSearch(event.target.value)}
										onKeyDown={(event) => {
											if (event.key === "Enter") {
												event.preventDefault();
												menuRef.current?.querySelector('[role="option"]')?.click();
											} else if (event.key === "ArrowDown") {
												event.preventDefault();
												focusOption("ArrowDown");
											}
										}}
										className="min-w-0 flex-1 bg-transparent py-1.5 text-xs outline-none placeholder:text-[var(--text-muted)]"
									/>
									{search && (
										<button
											type="button"
											aria-label="Clear search"
											onClick={() => setSearch("")}
											className="grid size-5 shrink-0 cursor-pointer place-items-center ui-radius-control hover:bg-[var(--surface-hover)]"
										>
											<LuX
												size={11}
												aria-hidden="true"
											/>
										</button>
									)}
								</div>
							</div>
							<div className="min-h-0 flex-1 overflow-y-auto p-1">
								{filtered.map((item) => {
									const selected = String(item.value) === String(value);
									const isStarred = starred.map(String).includes(String(item.value));
									return (
										<div
											key={item.value}
											role="option"
											tabIndex={0}
											aria-selected={selected}
											onClick={() => pick(item.value)}
											onKeyDown={(event) => {
												if (event.key === "Enter" || event.key === " ") {
													event.preventDefault();
													pick(item.value);
												}
											}}
											className={`material-list-item sk-list-row sk-hover-surface ui-radius-control group flex w-full cursor-pointer items-center justify-between px-2.5 py-1.5 my-0.5 text-left text-[11px] ${selected ? "font-medium" : ""}`}
										>
											<div className="flex min-w-0 items-center gap-2 pr-1">
												{item.icon && (
													<span
														className={`shrink-0 ${selected ? "text-[var(--text-primary)]" : "text-[var(--text-muted)]"}`}
													>
														{item.icon}
													</span>
												)}
												<span className="truncate">{item.label}</span>
											</div>
											<div className="flex shrink-0 items-center gap-0.5">
												{onToggleStar && (
													<button
														type="button"
														aria-label={
															isStarred
																? `Remove ${item.label} from favorites`
																: `Add ${item.label} to favorites`
														}
														aria-pressed={isStarred}
														onClick={(event) => {
															event.stopPropagation();
															onToggleStar(item.value);
														}}
														className={`grid size-6 cursor-pointer place-items-center ui-radius-control hover:bg-[var(--surface-hover)] ${isStarred ? "text-[var(--accent)]" : "text-[var(--text-muted)] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}
													>
														<LuStar
															size={13}
															aria-hidden="true"
															style={
																isStarred
																	? { fill: "currentColor" }
																	: undefined
															}
														/>
													</button>
												)}
												{selected && (
													<LuCheck
														size={14}
														className="shrink-0 text-[var(--accent)]"
													/>
												)}
											</div>
										</div>
									);
								})}
								{!filtered.length && (
									<p className="px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
										No matches for “{search}”.
									</p>
								)}
								{dropdownFooter && (
									<div className="mt-1 border-t border-[var(--border)] pt-1">
										{typeof dropdownFooter === "function"
											? dropdownFooter({
													close: () => {
														setIsOpen(false);
														triggerRef.current?.focus();
													},
												})
											: dropdownFooter}
									</div>
								)}
							</div>
						</div>,
						triggerRef.current?.closest("dialog") ?? document.body,
					)}
			</div>
		</FieldShell>
	);
});

export const CheckboxField = forwardRef(function CheckboxField(
 { label, hint, id: suppliedId, className = "", disabled, compact = false, material = true, ...inputProps }, ref,
) {
 const generatedId = useId();
 const id = suppliedId || generatedId;
 const row = <label htmlFor={id}
  className={`group relative flex cursor-pointer items-start gap-3 sk-check-row material-choice sk-hover-surface ${compact
   ? `ui-radius-control px-2 py-1.5 transition-colors hover:bg-[var(--surface-hover)] ${className}`
   : "w-full px-3 py-3 border border-[var(--border)] ui-radius-surface material-control sk-button material-fill sk-fill"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}>
  <input {...inputProps} id={id} ref={ref} type="checkbox" disabled={disabled}
   aria-describedby={hint ? `${id}-hint` : undefined} className="sk-checkbox peer sr-only" />
  <span aria-hidden="true" className={material
   ? "material-checkbox sk-checkbox-face mt-0.5 grid size-4 shrink-0 place-items-center"
   : "sk-checkbox-face mt-0.5 grid size-4 shrink-0 place-items-center ui-radius-small border border-[var(--control-border)] bg-[var(--input)] text-transparent transition-colors peer-checked:border-[var(--accent)] peer-checked:bg-[var(--accent)] peer-checked:text-[var(--on-accent)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--accent)]"}>
   <LuCheck size={12} strokeWidth={3} />
  </span>
  <span className="min-w-0">
   <span className="block text-xs font-medium text-[var(--text-primary)]">{label}</span>
   {hint && <span id={`${id}-hint`} className={`${compact ? "mt-0.5" : "mt-1"} block text-[11px] leading-relaxed text-[var(--text-muted)]`}>{hint}</span>}
  </span>
 </label>;
 return compact ? row : <div className={`min-w-0 ${className}`}>{row}</div>;
});

// Native radio grouping/keyboard behavior, with the shared control surface.
export const RadioField = forwardRef(function RadioField(
 { label, hint, icon, id: suppliedId, className = "", disabled, ...inputProps }, ref,
) {
 const generatedId = useId();
 const id = suppliedId || generatedId;
 return <div className={`min-w-0 ${className}`}>
  <label htmlFor={id} className={`radio-field ui-secondary-button material-control sk-button flex min-w-0 items-center gap-2 ui-radius-control px-3 py-2 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
   <input {...inputProps} ref={ref} id={id} type="radio" disabled={disabled}
    aria-describedby={hint ? `${id}-hint` : undefined} className="radio-field-input peer sr-only" />
   <span aria-hidden="true" className="radio-field-face" />
   {icon && <span aria-hidden="true" className="shrink-0 text-[var(--text-muted)]">{icon}</span>}
   <span className="min-w-0 [overflow-wrap:anywhere]">
    <span className="block text-xs font-medium text-[var(--text-primary)]">{label}</span>
    {hint && <span id={`${id}-hint`} className="mt-1 block text-[11px] leading-relaxed text-[var(--text-muted)]">{hint}</span>}
   </span>
  </label>
 </div>;
});

// A labeled set of RadioFields with native selection, focus and arrow keys.
export const RadioGroupField = forwardRef(function RadioGroupField(
 { label, hint, options, value, onChange, name: suppliedName, id: suppliedId,
   disabled = false, required = false, className = "", ...fieldsetProps }, ref,
) {
 const generatedId = useId();
 const id = suppliedId || generatedId;
 const name = suppliedName || `${id}-options`;
 return <fieldset {...fieldsetProps} ref={ref} id={id} disabled={disabled}
  aria-describedby={hint ? `${id}-hint` : fieldsetProps["aria-describedby"]}
  className={`min-w-0 ${className}`}>
  {label && <legend className="mb-1 block text-xs font-semibold text-[var(--text-primary)]">{label}</legend>}
  <div className="flex flex-wrap gap-2">
   {options.map(option => <RadioField key={option.value} name={name}
    value={option.value} checked={value === option.value} onChange={onChange}
    disabled={disabled || option.disabled} required={required}
    label={option.label} hint={option.hint} icon={option.icon} />)}
  </div>
  {hint && <p id={`${id}-hint`} className="mt-1.5! text-[11px] leading-relaxed text-[var(--text-muted)]">{hint}</p>}
 </fieldset>;
});

export const TextAreaField = forwardRef(function TextAreaField(
	{ label, hint, id: suppliedId, className, inputClassName = "", variant = "default", required, ...inputProps },
	ref,
) {
	const generatedId = useId();
	const id = suppliedId || generatedId;
	return (
		<FieldShell
			id={id}
			label={label}
			hint={hint}
			required={required}
			className={className}
		>
			<div className={variant === "composer" ? "modern-composer material-chat-composer sk-composer relative flex w-full px-3.5 py-2.5 text-[var(--text-primary)]" : "text-field-frame material-well sk-well flex text-[var(--text-primary)]"}>
				<textarea
					{...inputProps}
					id={id}
					ref={ref}
					required={required}
					aria-describedby={hint ? `${id}-hint` : undefined}
					className={`min-w-0 w-full ui-radius-inherit bg-transparent ${variant === "composer" ? "border-0 py-[9px] text-sm leading-relaxed outline-none focus:outline-none focus-visible:outline-none shadow-none" : "px-3 py-2 text-xs outline-none placeholder:text-xs"} placeholder:text-[var(--text-muted)] ${inputClassName}`}
				/>
			</div>
		</FieldShell>
	);
});

export const SliderField = forwardRef(function SliderField(
	{
		label,
		valueLabel,
		hint,
		id: suppliedId,
		className,
		inputClassName = "",
		required,
		onCommit,
		...inputProps
	},
	ref,
) {
	const generatedId = useId();
	const id = suppliedId || generatedId;
	const [isActive, setIsActive] = useState(false);
	// Keep onChange live for previews; callers can persist once the interaction ends.
	const changed = useRef(false);
	function commit(event) {
		if (!changed.current) return;
		changed.current = false;
		onCommit?.(event);
	}

	const labelContent = (
		<span className="flex items-center justify-between gap-2">
			<span>{label}</span>
			{valueLabel !== undefined && <span className="font-normal tabular-nums">{valueLabel}</span>}
		</span>
	);

	const min = Number(inputProps.min) || 0;
	const max = Number(inputProps.max) || 100;
	const value = Number(inputProps.value) || 0;
	const percentage = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));

	return (
		<FieldShell
			id={id}
			label={labelContent}
			hint={hint}
			required={required}
			className={className}
		>
			<div className={`relative flex h-11 items-center ${inputProps.disabled ? "opacity-40" : ""}`}>
				{/* Visual track */}
				<div
					aria-hidden="true"
					className="material-track sk-track pointer-events-none absolute inset-x-0 h-1.5"
				>
					<div
						className="material-track__fill sk-track-fill h-full"
						style={{ width: `${percentage}%` }}
					/>
				</div>

				<div
					aria-hidden="true"
					className={`material-orb sk-icon-button material-fill sk-fill pointer-events-none absolute -translate-x-1/2 ${isActive ? "size-5" : "size-3"}`}
					style={{ left: `calc(${percentage}% + ${8 - percentage * 0.16}px)` }}
				/>

				{/* Real input */}
				<input
					{...inputProps}
					id={id}
					ref={ref}
					type="range"
					required={required}
					aria-describedby={hint ? `${id}-hint` : undefined}
					onChange={(e) => {
						changed.current = true;
						inputProps.onChange?.(e);
					}}
					onPointerDown={(e) => {
						setIsActive(true);
						inputProps.onPointerDown?.(e);
					}}
					onPointerUp={(e) => {
						setIsActive(false);
						inputProps.onPointerUp?.(e);
						commit(e);
					}}
					onPointerCancel={(e) => {
						setIsActive(false);
						inputProps.onPointerCancel?.(e);
						commit(e);
					}}
					onPointerLeave={(e) => {
						if (!e.buttons) setIsActive(false);
						inputProps.onPointerLeave?.(e);
					}}
					onKeyDown={(e) => {
						setIsActive(true);
						inputProps.onKeyDown?.(e);
					}}
					onKeyUp={(e) => {
						setIsActive(false);
						inputProps.onKeyUp?.(e);
						commit(e);
					}}
					onBlur={(e) => {
						setIsActive(false);
						inputProps.onBlur?.(e);
						commit(e);
					}}
					className={`absolute inset-0 w-full h-full m-0 appearance-none bg-transparent cursor-pointer opacity-0 disabled:cursor-not-allowed
                    [&::-webkit-slider-thumb]:appearance-none
                    [&::-webkit-slider-thumb]:size-4
                    [&::-webkit-slider-thumb]:h-11
                    [&::-webkit-slider-thumb]:w-4
                    [&::-moz-range-thumb]:appearance-none
                    [&::-moz-range-thumb]:size-4
                    [&::-moz-range-thumb]:border-none
                    focus-visible:opacity-100 focus-visible:relative focus-visible:z-10
                    focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-[var(--accent)]
                    focus-visible:[&::-moz-range-thumb]:ring-2 focus-visible:[&::-moz-range-thumb]:ring-[var(--accent)]
                    disabled:opacity-0
                    ${inputClassName}`}
				/>
			</div>
		</FieldShell>
	);
});

/** Rotary range input. `size` changes only the dial diameter, in CSS pixels.
 * Drag up/right to increase, down/left to decrease; native range keyboard controls remain available.
 * onChange previews immediately; onCommit runs once when an edited gesture ends.
 */
export const KnobField = forwardRef(function KnobField(
	{ label, valueLabel, hint, id: suppliedId, className, inputClassName = "", size = 72,
	  onCommit, min = 0, max = 100, step = 1, snapStep = 0, ...inputProps }, forwardedRef,
) {
	const generatedId = useId();
	const id = suppliedId || generatedId;
	const drag = useRef(null);
	const changed = useRef(false);
	const [localValue, setLocalValue] = useState(inputProps.defaultValue ?? min);
	const low = Number(min), high = Number(max);
	const value = Number(inputProps.value ?? localValue);
	const fraction = high > low ? Math.max(0, Math.min(1, (value - low) / (high - low))) : 0;
	const diameter = Number.isFinite(Number(size)) ? Math.max(32, Number(size)) : 72;
	function commit(event) {
		if (!changed.current) return;
		changed.current = false;
		onCommit?.(event);
	}
	function finish(event) {
		drag.current = null;
		if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
		commit(event);
	}
	return <FieldShell id={id} label={label} hint={hint} className={className} required={inputProps.required}>
		<div className="knob-field" data-disabled={inputProps.disabled || undefined}>
			<div className="knob-field__dial" style={{ width: diameter, height: diameter }}>
				<svg className="knob-field__scale" viewBox="0 0 100 100" aria-hidden="true">
					{Array.from({ length: 21 }, (_, i) => <line key={i} x1="50" y1="4" x2="50" y2={i % 5 === 0 ? "9" : "6"} transform={`rotate(${-135 + i * 13.5} 50 50)`} />)}
					<path className="knob-field__track" d="M 18.18 81.82 A 45 45 0 1 1 81.82 81.82" pathLength="100" />
					<path className="knob-field__progress" d="M 18.18 81.82 A 45 45 0 1 1 81.82 81.82" pathLength="100" strokeDasharray={`${fraction * 100} 100`} />
				</svg>
				<div className="knob-field__body" aria-hidden="true">
					<div className="knob-field__rotor" style={{ transform: `rotate(${-135 + fraction * 270}deg)` }}><span /></div>
				</div>
				<input {...inputProps} id={id} type="range" min={min} max={max} step={step}
					ref={node => { if (typeof forwardedRef === 'function') forwardedRef(node); else if (forwardedRef) forwardedRef.current = node; }}
					aria-describedby={[inputProps['aria-describedby'], hint && `${id}-hint`].filter(Boolean).join(' ') || undefined}
					className={`knob-field__input ${inputClassName}`}
					onChange={event => { changed.current = true; setLocalValue(Number(event.target.value)); inputProps.onChange?.(event); }}
					onPointerDown={event => {
						inputProps.onPointerDown?.(event);
						if (inputProps.readOnly || high <= low) { event.preventDefault(); return; }
						if (event.defaultPrevented || event.button !== 0 || inputProps.disabled) return;
						event.preventDefault(); event.currentTarget.focus();
						event.currentTarget.setPointerCapture(event.pointerId);
						drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, value };
					}}
					onPointerMove={event => {
						inputProps.onPointerMove?.(event);
						const start = drag.current;
						if (!start || start.id !== event.pointerId) return;
						const raw = start.value + (start.y - event.clientY + event.clientX - start.x) / 160 * (high - low);
						const next = knobDragValue(raw, { min: low, max: high, step, snapStep, fine: event.shiftKey });
						const input = event.currentTarget;
						if (Number(input.value) === next) return;
						// Bypass React's value tracker so its normal onChange receives the native input event.
						Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, next);
						input.dispatchEvent(new Event('input', { bubbles: true }));
					}}
					onPointerUp={event => { inputProps.onPointerUp?.(event); finish(event); }}
					onPointerCancel={event => { inputProps.onPointerCancel?.(event); finish(event); }}
					onLostPointerCapture={event => { inputProps.onLostPointerCapture?.(event); drag.current = null; commit(event); }}
					onKeyDown={event => { inputProps.onKeyDown?.(event); if (inputProps.readOnly) event.preventDefault(); }}
					onKeyUp={event => { inputProps.onKeyUp?.(event); commit(event); }}
					onBlur={event => { drag.current = null; inputProps.onBlur?.(event); commit(event); }}
				/>
			</div>
			{valueLabel !== undefined && <span className="knob-field__value" aria-hidden="true">{valueLabel}</span>}
		</div>
	</FieldShell>;
});

export const PillToggle = forwardRef(function PillToggle(
	{ active, onToggle, icon, label, activeLabel, disabled, title, className = "", ...props },
	ref,
) {
	return (
		<Tooltip content={title}>
			<button
				{...props}
				ref={ref}
				type="button"
				role="switch"
				aria-checked={active}
				data-selected={active}
				disabled={disabled}
				aria-label={title}
				onClick={() => onToggle?.(!active)}
				className={`material-control sk-button flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 px-2.5 py-1 text-xs ${className}`}
			>
				{icon && <span className="text-[var(--text-muted)]">{icon}</span>}
				<span>{active ? activeLabel || label : label}</span>
			</button>
		</Tooltip>
	);
});
