import { applyStreamStatus } from '../lib/tabUnread.mjs';
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  TAB_STORAGE_KEY,
  closeAllTabsState,
  closeTabState,
  cycleActiveTabState,
  dropOrphanTabs,
  insertTabState,
  moveTabState,
  navigateSessionTabState,
  parseTabState,
  serializeTabState,
  updateTabState,
  updateTabsBySessionState,
} from '../lib/tabState.mjs';
import { PERMISSION_MODE_DEFAULTS } from '../lib/permissionModes.mjs';
import { fetchSessionGroups } from '../lib/sessionGroups.mjs';

const TabContext = createContext(null);
const UtilityNavigationContext = createContext(null);
const newTab = (modelId = '', projectId = null) => ({
  id: `tab_${crypto.randomUUID()}`,
  sessionId: crypto.randomUUID(),
  title: 'New chat',
  modelId,
  projectId,
  permissionMode: projectId
    ? PERMISSION_MODE_DEFAULTS.workspace
    : PERMISSION_MODE_DEFAULTS.casual,
  view: 'chat',
  saved: false,
  status: 'idle',
});
const newDefaultTab = () => newTab(localStorage.getItem('lastSelectedModelPath') || '');
const singleTab = (tab) => ({ tabs: [tab], activeTabId: tab.id });

function readStoredState() {
  let raw = null;
  try {
    raw = localStorage.getItem(TAB_STORAGE_KEY);
  } catch {
    return null; // Storage can be unavailable (disabled, quota, private mode).
  }
  const parsed = raw ? parseTabState(raw) : null;
  // Tasks now has a permanent destination; restore its former tabs as chats.
  if (parsed) parsed.tabs = parsed.tabs.map(tab => tab.view === 'tasks' ? { ...tab, view: 'chat' } : tab);
  return parsed;
}

export function TabProvider({ children }) {
  // Parse identities synchronously; mount chat panes only after validating
  // durable references, so restoration cannot race session measurement.
  const [state, setState] = useState(() => readStoredState() ?? singleTab(newDefaultTab()));
  // Latest committed state, kept current for the unload backstop and for the
  // close handlers, which need the live tab list before the next render.
  const [utilityPage, setUtilityPage] = useState(null);
  const [utilityTarget, setUtilityTarget] = useState(null);
  const utilityPageRef = useRef(utilityPage);
  utilityPageRef.current = utilityPage;
  const openUtility = useCallback((page, target = null) => { setUtilityTarget(target); setUtilityPage(page); }, []);
  const [restored, setRestored] = useState(false);
  const stateRef = useRef(state);
  // The unload backstop must see the latest rendered selection, including
  // during child layout effects before passive persistence could run.
  stateRef.current = state;
  // The last tab-state payload known to be on disk. Seeded with the state we
  // just restored/created so mounting never rewrites unchanged storage, and
  // advanced only after a write actually succeeds (a failed write is retried).
  const persistedRef = useRef(null);
  // The state whose durability `persistedRef` describes. On mount this is the
  // state we just restored, so the first effect pass skips a redundant
  // re-serialization of the value we serialized during initialization.
  const persistedStateRef = useRef(state);
  if (persistedRef.current === null) {
    persistedRef.current = serializeTabState(state);
  }

  // Pure: computes and returns the next state only. Persistence runs in the
  // effect below, so React may safely re-run this updater (StrictMode) and may
  // batch several updates into one commit without duplicating side effects.
  const commit = useCallback(updater => {
    setState(current => (typeof updater === 'function' ? updater(current) : updater));
  }, []);

  const updateTab = useCallback((id, patch) => {
    const tab = stateRef.current.tabs.find(candidate => candidate.id === id);
    // Only selection changes within the current saved chat are writes. Loading
    // another chat must not overwrite the outgoing chat's selected model.
    if (tab?.saved && tab.sessionId && (!patch.sessionId || patch.sessionId === tab.sessionId)
      && typeof patch.modelId === 'string' && patch.modelId) {
      void window.memoryPalace?.setSessionModel?.(tab.sessionId, patch.modelId)?.catch(console.error);
    }
    commit(current => updateTabState(current, id, patch));
  }, [commit]);

  useEffect(() => {
    const bySession = (sessionId, patch) => commit(current => updateTabsBySessionState(current, sessionId, patch));
    const offStatus = window.chatAPI?.onStreamStatus?.(event => commit(current => applyStreamStatus(current, event, utilityPageRef.current)));
    const offApproval = window.chatAPI?.onToolApproval?.(({ sessionId, resolved }) =>
      bySession(sessionId, { status: resolved ? 'generating' : 'awaiting_approval' }));
    const offLimit = window.chatAPI?.onToolLimitReached?.(({ sessionId, resolved }) =>
      bySession(sessionId, { status: resolved ? 'generating' : 'awaiting_approval' }));
    const offLoop = window.chatAPI?.onLoopPaused?.(({ sessionId, executionState }) =>
      bySession(sessionId, { status: executionState === 'paused_turn_limit' ? 'awaiting_approval' : 'generating' }));
    return () => { offStatus?.(); offApproval?.(); offLimit?.(); offLoop?.(); };
  }, [commit]);
  useEffect(() => {
    if (utilityPage) return;
    commit(current => current.tabs.some(tab => tab.id === current.activeTabId && tab.view === 'chat' && tab.unreadResponse)
      ? { ...current, tabs: current.tabs.map(tab => tab.id === current.activeTabId && tab.view === 'chat' ? { ...tab, unreadResponse: false } : tab) }
      : current);
  }, [state.activeTabId, utilityPage, state.tabs, commit]);
  const openTab = useCallback((modelId = '', projectId = null) => {
    setUtilityPage(null);
    const tab = newTab(modelId, projectId);
    commit(current => insertTabState(current, tab));
    return tab.id;
  }, [commit]);
  const openBackgroundChat = useCallback(session => {
    const tab = { ...newTab(session.model_id, session.project_id), saved: true,
      title: session.title || 'New chat', sessionId: session.id };
    commit(current => current.tabs.some(item => item.sessionId === session.id) ? current
      : { ...current, tabs: [...current.tabs, tab] });
  }, [commit]);
  const openSessionTab = useCallback((session, permissionMode, options = { newTab: true }) => {
    setUtilityPage(null);
    const candidate = { ...newTab(session.model_id || '', session.project_id ?? null), sessionId: session.id,
      title: session.title || 'Untitled chat', saved: true, ...(permissionMode ? { permissionMode } : {}) };
    commit(current => navigateSessionTabState(current, candidate, options));
  }, [commit]);
  const closeTab = useCallback(id => {
    const sessionId = stateRef.current.tabs.find(tab => tab.id === id)?.sessionId;
    if (sessionId) void window.chatAPI?.cancelSession?.(sessionId)?.catch(console.error);
    // commit() overwrites the key with the shortened array, so the closed
    // tab's data is purged immediately rather than lingering.
    commit(current => closeTabState(current, id, newDefaultTab));
  }, [commit]);
  const closeAllTabs = useCallback(() => {
    for (const tab of stateRef.current.tabs) void window.chatAPI?.cancelSession?.(tab.sessionId)?.catch(console.error);
    commit(closeAllTabsState(newDefaultTab));
  }, [commit]);
  const cycleTab = useCallback(direction => { setUtilityPage(null); commit(current => cycleActiveTabState(current, direction)); }, [commit]);
  // Re-selecting the already-active tab is a no-op: returning the same state
  // avoids re-rendering every subscriber and rewriting disk for nothing.
  const activateTab = useCallback(id => { setUtilityPage(null); commit(current =>
    current.activeTabId === id || !current.tabs.some(tab => tab.id === id)
      ? current
      : { ...current, activeTabId: id }); }, [commit]);
  const moveTab = useCallback((fromIndex, toIndex) =>
    commit(current => moveTabState(current, fromIndex, toIndex)), [commit]);
  // Called once the tab's chat is known to exist in the database, so a restart
  // can tell a real session from a blank tab that was never sent. Matched by
  // session id because callers only ever know their own session — binding a
  // tab id at every call site is how this flag silently stopped persisting.
  const markTabSaved = useCallback(sessionId =>
    commit(current => updateTabsBySessionState(current, sessionId, { saved: true })), [commit]);

  // Persist exactly one write per committed change, and only when the durable
  // representation actually changed. Moving the write out of the updater keeps
  // the updater pure; the dedupe means a `status`-only update (streaming,
  // approval routing) serializes identically and is skipped rather than
  // rewriting the whole tab list. Coalescing falls out of React batching:
  // several mutations in one tick commit once and persist once, the latest.
  useLayoutEffect(() => {
    // Persist before paint so reload/close cannot race a pending passive effect.
    // Mount adopts the state serialized during initialization; every later
    // change is serialized once to compare against what is already on disk.
    if (state === persistedStateRef.current) return;
    persistedStateRef.current = state;
    const serialized = serializeTabState(state);
    if (serialized === persistedRef.current) return;
    try {
      localStorage.setItem(TAB_STORAGE_KEY, serialized);
      persistedRef.current = serialized;
    } catch {
      /* Persistence is best-effort; a failed write is retried on the next change. */
    }
  }, [state]);

  // Validate restored tabs before their panes can perform session work.
  // Each effect invocation owns its completion flag (including StrictMode).
  useEffect(() => {
    let active = true;
    (async () => {
      const parsed = readStoredState();
      if (!parsed) { if (active) setRestored(true); return; }
      let live = null;
      let deleted = new Set();
      try {
        // Shares the in-flight listing with mounting panes (dedup only; errors
        // still fall through to keeping tabs).
        deleted = new Set(await window.memoryPalace?.validateSessionReferences?.(parsed.tabs.map(tab => tab.sessionId)) ?? []);
        const groups = await fetchSessionGroups(window.memoryPalace);
        live = new Set(groups?.flatMap(group => group.sessions ?? []).map(session => session.id));
      } catch {
        if (active && deleted.size) commit(current => {
          const tabs = current.tabs.filter(tab => !deleted.has(tab.sessionId));
          return tabs.length ? { ...current, tabs, activeTabId: tabs.some(tab => tab.id === current.activeTabId) ? current.activeTabId : tabs[0].id } : singleTab(newDefaultTab());
        });
        if (active) setRestored(true);
        return; // Unknown: keep tabs rather than discard the user's workspace.
      }
      if (!active || !live) return;
      commit(current => dropOrphanTabs(
        { tabs: current.tabs.filter(tab => !deleted.has(tab.sessionId)), activeTabId: current.activeTabId },
        sessionId => live.has(sessionId),
      ) ?? singleTab(newDefaultTab()));
      setRestored(true);
    })();
    return () => { active = false; };
  }, [commit]);

  useEffect(() => {
    const discard = ({ sessionId }) => commit(current => {
      const tab = current.tabs.find(item => item.sessionId === sessionId);
      return tab ? closeTabState(current, tab.id, newDefaultTab) : current;
    });
    const off = window.memoryPalace?.onSessionDeleted?.(discard);
    const unavailable = event => discard(event.detail);
    window.addEventListener('continuum-session-unavailable', unavailable);
    return () => { off?.(); window.removeEventListener('continuum-session-unavailable', unavailable); };
  }, [commit]);

  // Best-effort flush when the window is going away. The persistence effect
  // above already writes on every committed change, so this only matters if
  // the effect has not flushed yet; it writes the same deduped payload and
  // never resurrects a state older than the last successful write.
  useEffect(() => {
    const flush = () => {
      const serialized = serializeTabState(stateRef.current);
      if (serialized === persistedRef.current) return;
      try {
        localStorage.setItem(TAB_STORAGE_KEY, serialized);
        persistedRef.current = serialized;
      } catch { /* Best effort. */ }
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, []);

  const value = useMemo(() => ({ ...state, activeTab: state.tabs.find(tab => tab.id === state.activeTabId),
    utilityPage, utilityTarget, openUtility, updateTab, openTab, openBackgroundChat, openSessionTab, closeTab, closeAllTabs, cycleTab, activateTab, moveTab, markTabSaved }),
    [state, utilityPage, utilityTarget, openUtility, updateTab, openTab, openBackgroundChat, openSessionTab, closeTab, closeAllTabs, cycleTab, activateTab, moveTab, markTabSaved]);
  return <UtilityNavigationContext.Provider value={openUtility}><TabContext.Provider value={value}>{restored ? children : null}</TabContext.Provider></UtilityNavigationContext.Provider>;
}

export function useTabs() {
  const value = useContext(TabContext);
  if (!value) throw new Error('TabProvider is required.');
  return value;
}
export function useUtilityNavigation() { return useContext(UtilityNavigationContext); }
