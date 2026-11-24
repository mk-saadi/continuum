// Focus blank composer space without stealing focus from controls or portals.
export function focusComposerOnClick(event) {
 const container = event.currentTarget;
 const target = event.target;
 if (event.defaultPrevented || event.button !== 0 || !container.contains(target)) return;
 if (target.closest('button, input, textarea, select, a, label, [role="button"], [role="listbox"], [role="dialog"], [contenteditable]:not([contenteditable="false"])')) return;
 if (container.ownerDocument.getSelection()?.toString()) return;
 container.querySelector('textarea')?.focus({ preventScroll: true });
}
