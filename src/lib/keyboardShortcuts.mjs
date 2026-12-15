export const SHORTCUTS = [
  ['spotlight', 'All commands', 'Ctrl+Shift+p'],
  ['search-chats', 'Search chats', 'Ctrl+k'],
  ['settings', 'Open settings', 'Ctrl+.'],
  ['mascot', 'Enable / disable mascot', 'Ctrl+Shift+m'],
  ['models', 'Open model picker', 'Ctrl+m'],
  ['models-page', 'Open Models page', 'Ctrl+Shift+l'],
  ['left', 'Toggle left sidebar', 'Ctrl+['],
  ['right', 'Toggle right sidebar', 'Ctrl+]'],
  ['tasks', 'Open Tasks', 'Ctrl+Shift+s'],
  ['engine', 'Open Engine', 'Ctrl+Shift+e'],
  ['browser', 'Show / hide work panel', 'Ctrl+Shift+b'],
  ['file', 'Close / reopen workspace file view', 'Ctrl+Shift+f'],
  ['new', 'New casual chat', 'Ctrl+t'],
  ['new-workspace', 'New chat in current workspace', 'Ctrl+Shift+t'],
  ['close', 'Close chat tab', 'Ctrl+w'],
  ['close-all', 'Close all chat tabs', 'Ctrl+Shift+w'],
  ['previous', 'Previous chat tab', 'Ctrl+PageUp'],
  ['next', 'Next chat tab', 'Ctrl+PageDown'],
];
const STORAGE_KEY = 'continuum.keyboardShortcuts';
export function readShortcuts() {
  try { return JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) || '{}') || {}; } catch { return {}; }
}
export function saveShortcuts(value) {
  globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  globalThis.window.dispatchEvent(new Event('continuum:shortcuts-changed'));
}
export function shortcutChord(event) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing || ['Control', 'Meta', 'Shift', 'Alt'].includes(event.key)) return null;
  return `Ctrl+${event.shiftKey ? 'Shift+' : ''}${event.key.toLowerCase()}`;
}
export function shortcutBinding(id, overrides = readShortcuts()) {
  return overrides[id] ?? SHORTCUTS.find(item => item[0] === id)?.[2] ?? '';
}
export function matchShortcut(event, ids, overrides = readShortcuts()) {
  if (event.repeat) return null;
  const chord = shortcutChord(event)?.toLowerCase();
  if (!chord) return null;
  return ids.find(id => shortcutBinding(id, overrides).toLowerCase() === chord) || null;
}
