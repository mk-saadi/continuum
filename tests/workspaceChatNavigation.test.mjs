import test from 'node:test';
import assert from 'node:assert/strict';
import { navigateSessionTabState } from '../src/lib/tabState.mjs';

for (const view of ['project', 'chat']) {
  test(`${view} opens a chat in place and retains tab identity`, () => {
    const state = { tabs: [{ id: 'tab', sessionId: 'old', view, status: 'idle' }], activeTabId: 'tab' };
    const next = navigateSessionTabState(state, { id: 'new-tab', sessionId: 'next', view: 'chat' });
    assert.equal(next.tabs.length, 1);
    assert.equal(next.activeTabId, 'tab');
    assert.equal(next.tabs[0].sessionId, 'next');
  });
}
test('busy panes and explicit new tabs remain separate', () => {
  for (const [status, options] of [['generating', {}], ['idle', { newTab: true }]]) {
    const state = { tabs: [{ id: 'tab', sessionId: 'old', view: 'project', status }], activeTabId: 'tab' };
    assert.equal(navigateSessionTabState(state, { id: 'new', sessionId: 'next' }, options).tabs.length, 2);
  }
});
