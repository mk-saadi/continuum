// Keep each chat's browser chrome state independent and durable, like sidebars.
export function createBrowserLayoutStore(storage, persistence) {
  const entries = new Map();
  return {
    forSession(id) {
      if (entries.has(id)) return entries.get(id);
      const key = `continuum_browser_layout:${id}`;
      let saved;
      try { saved = JSON.parse(storage?.getItem(key) || 'null'); } catch { /* Best effort. */ }
      let state = { open: saved?.open === true, expanded: saved?.expanded === true,
        showControls: saved?.showControls === true, showNavigation: saved?.showNavigation !== false,
        home: saved?.home === true,
        activeTool: ['terminal','sidechat'].includes(saved?.activeTool) ? saved.activeTool : 'browser',
        activeSideChatId: typeof saved?.activeSideChatId === 'string' ? saved.activeSideChatId : null,
        activeTerminalId: typeof saved?.activeTerminalId === 'string' ? saved.activeTerminalId : null,
        tabOrder: Array.isArray(saved?.tabOrder) ? saved.tabOrder.filter(id=>typeof id==='string') : [],
        width: Number.isFinite(saved?.width) && saved.width >= 320 ? saved.width : null };
      const listeners = new Set();
      let hydrated = !persistence, dirty = false;
      let writes = Promise.resolve();
      const persist = () => { const snapshot = state; writes = writes.catch(() => {}).then(() => persistence?.({sessionId:id,state:snapshot})); };
      const entry = { getSnapshot: () => state,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        set(field, value) {
          const next = typeof value === 'function' ? value(state[field]) : value;
          if (state[field] === next) return;
          state = { ...state, [field]: next };
          dirty = true;
          if (hydrated) persist();
          try { storage?.setItem(key, JSON.stringify(state)); } catch { /* Best effort. */ }
          listeners.forEach(listener => listener());
        } };
      entries.set(id, entry);
      if (persistence) Promise.resolve(persistence({sessionId:id})).then(saved => {
        if (saved && !dirty) state = {...state,...saved};
        hydrated = true;
        if (dirty || !saved) persist();
        listeners.forEach(listener => listener());
      }).catch(() => { hydrated = true; });
      return entry;
    }
  };
}
