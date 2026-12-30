// Built-in presets come from JSON. The renderer receives saved IDs and labels over IPC.
import spec from './permissionModes.json' with { type: 'json' };

export let PERMISSION_MODES = Object.freeze([...spec.modes]);
export let PERMISSION_MODE_LABELS = Object.freeze({ ...spec.labels });
export const PERMISSION_MODE_DEFAULTS = Object.freeze({ ...spec.defaults });

export const BUILTIN_MODES = Object.freeze([...spec.modes]);
const listeners = new Set();
export function subscribeModes(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const modeSnapshot = () => PERMISSION_MODES;
export function setCustomModes(entries) {
  PERMISSION_MODES = Object.freeze([...spec.modes,...entries.map(m => m.id)]);
  PERMISSION_MODE_LABELS = Object.freeze({...spec.labels,...Object.fromEntries(entries.map(m => [m.id,m.label]))});
  for (const listener of listeners) listener();
}
export function isPermissionMode(mode) {
  return PERMISSION_MODES.includes(mode);
}

/**
 * Whether a project record represents an actual workspace (a connected root
 * directory). Mirrors toolPermissions.projectRoot: a project without a root
 * has nothing to write into, so it behaves like a casual chat for permission
 * purposes.
 */
export function hasWorkspace(project) {
  if (!project || typeof project !== 'object') return false;
  const raw = project.rootDirectory ?? project.root_path ?? project.rootPath;
  return typeof raw === 'string' && raw.trim().length > 0;
}

/**
 * Mirror of toolPermissions.normalizeMode: workspace_write without a
 * workspace runs as ask_approval, so workspace_write is not a valid choice
 * in that context. Every helper below funnels through this one rule, which
 * is what keeps the UI from showing a mode the backend would rewrite.
 */
export function normalizePermissionMode(mode, project) {
  if (mode === 'workspace_write' && !hasWorkspace(project)) return 'ask_approval';
  return mode;
}

/**
 * "What modes are valid for this chat context?" — the exact question the
 * permission selector asks. Casual chats (no workspace root) offer
 * read_only / ask_approval / full_access; workspace chats offer all four.
 */
export function availablePermissionModes(project) {
  return PERMISSION_MODES.filter(mode => normalizePermissionMode(mode, project) === mode);
}

/**
 * The mode a chat in this context starts with when the user never chose one:
 * the project's configured default for project chats, the casual default
 * otherwise, normalized against the workspace so the shown default is always
 * a mode the backend honors as-is.
 */
export function defaultPermissionMode(project) {
  if (!project || typeof project !== 'object') return PERMISSION_MODE_DEFAULTS.casual;
  const stored = [project.permissionMode, project.permission_mode].find(isPermissionMode);
  return normalizePermissionMode(stored ?? PERMISSION_MODE_DEFAULTS.workspace, project);
}

/**
 * Resolve the mode a chat should show, with stored selections taking
 * precedence over context defaults:
 *
 *   stored for this session (or, when reloading the chat the tab is already
 *   showing, the tab's stored mode) -> that mode, context-normalized
 *   no stored mode                  -> the context default
 *
 * This is the single decision point behind chat loading, so opening or
 * reloading a chat never overwrites an intentional user selection.
 */
export function resolveChatPermissionMode({ sessionId, currentSessionId = null, tabMode, sessionMode, project }) {
  const stored = sessionMode
    ?? (sessionId != null && sessionId === currentSessionId ? tabMode : undefined);
  if (stored?.startsWith?.("permission-") && !isPermissionMode(stored)) return "read_only";
  if (isPermissionMode(stored)) return normalizePermissionMode(stored, project);
  return defaultPermissionMode(project);
}
