import { matchShortcut } from './keyboardShortcuts.mjs';
export function getAppShortcut(event) {
  return matchShortcut(event, ['spotlight', 'search-chats', 'left', 'right', 'settings', 'models', 'models-page', 'mascot', 'tasks', 'engine', 'file']);
}
