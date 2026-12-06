import { matchShortcut, readShortcuts } from './keyboardShortcuts.mjs';
export function getTabShortcut(event) {
  const overrides = readShortcuts();
  const match = matchShortcut(event, ['new', 'new-workspace', 'close', 'close-all', 'previous', 'next'], overrides);
  if (match) return match;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.isComposing && event.key.toLowerCase() === 'tab') {
    const id = event.shiftKey ? 'previous' : 'next';
    if (!(id in overrides)) return id;
  }
  return null;
}

// Fixed tab-position shortcuts, independent of configurable action bindings.
export function getNumberedTabIndex(event) {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing
      || event.getModifierState?.('AltGraph')) return null;
  const digit = /^Digit[1-9]$/.test(event.code ?? '') ? event.code.slice(-1) : event.key;
  return /^[1-9]$/.test(digit ?? '') ? Number(digit) - 1 : null;
}
