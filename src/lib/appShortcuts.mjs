import { matchShortcut } from './keyboardShortcuts.mjs';
export function getAppShortcut(event) {
  return matchShortcut(event, ['spotlight', 'search-chats', 'left', 'right', 'settings', 'models', 'mascot', 'tasks', 'engine', 'file']);
}
