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
