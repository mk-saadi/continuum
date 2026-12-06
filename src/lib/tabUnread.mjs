export function applyStreamStatus(state, { sessionId, status, completed }, utilityPage = null) {
  return { ...state, tabs: state.tabs.map(tab => tab.sessionId !== sessionId ? tab : {
    ...tab, status, unreadResponse: completed === true
      ? (tab.id !== state.activeTabId || !!utilityPage || (!!tab.view && tab.view !== 'chat'))
      : status === 'generating' ? false : tab.unreadResponse,
  }) };
}
