const RECENT_KEY = 'continuum_recently_viewed_chats';
export function rememberViewedChat(id, storage = localStorage) {
  if (!id) return;
  try {
    const ids = JSON.parse(storage.getItem(RECENT_KEY) || '[]');
    storage.setItem(RECENT_KEY, JSON.stringify([id, ...(Array.isArray(ids) ? ids : []).filter(value => value !== id)].slice(0, 20)));
  } catch { /* Suggestions must not block chat. */ }
}
export function lastViewedChat(groups, currentId, storage = localStorage) {
  try {
    const ids = JSON.parse(storage.getItem(RECENT_KEY) || '[]');
    const sessions = groups.flatMap(group => group.sessions ?? []);
    return Array.isArray(ids) ? ids.filter(id => id !== currentId).map(id => sessions.find(row => row.id === id)).find(Boolean) ?? null : null;
  } catch { return null; }
}
export function imageSuggestionProvider(providers, defaults) {
  const available = (providers ?? []).filter(row => row.category === 'media' && row.mediaType === 'image' && row.configured && ['openrouter', 'openai-images', 'stable-diffusion'].includes(row.apiType));
  return available.find(row => row.id === defaults?.default_image_provider_id) ?? available[0] ?? null;
}
export function latestTaskResult(history, tasks) {
  const run = (history?.runs ?? []).filter(row => ['completed', 'failed', 'interrupted'].includes(row.status))
    .sort((a, b) => (b.finishedAt ?? b.scheduledFor ?? 0) - (a.finishedAt ?? a.scheduledFor ?? 0))[0];
  return run ? { ...run, name: tasks?.find(task => task.id === run.taskId)?.name ?? 'Deleted task' } : null;
}

const WORKSPACE_KEY = 'continuum_recently_viewed_workspaces';
export function rememberWorkedWorkspace(id, storage = localStorage) {
  if (!id) return;
  try {
    const saved = JSON.parse(storage.getItem(WORKSPACE_KEY) || '[]');
    const ids = Array.isArray(saved) ? saved : [];
    storage.setItem(WORKSPACE_KEY, JSON.stringify([id, ...ids.filter(value => value !== id)].slice(0, 20)));
  } catch { /* Workspace history is optional. */ }
}
export function lastWorkedWorkspace(projects, storage = localStorage, groups = []) {
  try {
    const ids = JSON.parse(storage.getItem(WORKSPACE_KEY) || '[]');
    const remembered = Array.isArray(ids) ? ids.map(id => projects.find(project => project.id === id)).find(Boolean) : null;
    if (remembered) return remembered;
  } catch { /* Fall back to existing activity. */ }
  const timestamp = value => Date.parse(value ?? '') || 0;
  const sessions = groups.flatMap(group => group.sessions ?? []).filter(row => projects.some(project => project.id === row.project_id))
    .sort((a, b) => timestamp(b.last_active_at) - timestamp(a.last_active_at));
  return projects.find(project => project.id === sessions[0]?.project_id)
    ?? [...projects].sort((a, b) => timestamp(b.updated_at) - timestamp(a.updated_at))[0] ?? null;
}

export function suggestionRotation(sessionId, storage = sessionStorage) {
  try {
    const saved = JSON.parse(storage.getItem('continuum_suggestion_rotation') || '{}');
    const entries = Array.isArray(saved.entries) ? saved.entries : [];
    const existing = entries.find(entry => entry.id === sessionId);
    if (existing) return existing.offset;
    const offset = Number.isInteger(saved.next) ? saved.next : 0;
    storage.setItem('continuum_suggestion_rotation', JSON.stringify({ next: offset + 1, entries: [...entries, { id: sessionId, offset }].slice(-100) }));
    return offset;
  } catch { return 0; }
}
export function rotateSuggestions(items, offset) {
  const available = items.filter(Boolean);
  if (!available.length) return [];
  const start = offset % available.length;
  return [...available.slice(start), ...available.slice(0, start)].slice(0, 3);
}
