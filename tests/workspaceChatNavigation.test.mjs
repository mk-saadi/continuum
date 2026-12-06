import test from 'node:test';
import assert from 'node:assert/strict';
import { insertTabState, navigateSessionTabState } from '../src/lib/tabState.mjs';

test('new chats and middle-clicked sessions open immediately right of the active tab', () => {
  const tabs = ['a', 'b', 'c', 'd'].map(id => ({ id, sessionId: id, view: 'chat', status: 'idle' }));
  for (const activeTabId of ['a', 'b', 'd']) {
    const state = { tabs, activeTabId };
    const candidate = { id: 'new', sessionId: 'next', projectId: 'workspace' };
    for (const next of [insertTabState(state, candidate), navigateSessionTabState(state, candidate, { newTab: true })]) {
      const expected = tabs.map(tab => tab.id);
      expected.splice(expected.indexOf(activeTabId) + 1, 0, 'new');
      assert.deepEqual(next.tabs.map(tab => tab.id), expected);
      assert.equal(next.activeTabId, 'new');
      assert.equal(next.tabs.find(tab => tab.id === 'new'), candidate);
    }
    assert.deepEqual(state.tabs.map(tab => tab.id), ['a', 'b', 'c', 'd']);
  }
});

test('opening an existing session selects it without moving or duplicating it', () => {
  const tabs = ['a', 'b', 'c'].map(id => ({ id, sessionId: id, view: 'chat' }));
  const next = navigateSessionTabState({ tabs, activeTabId: 'a' }, { id: 'new', sessionId: 'c' }, { newTab: true });
  assert.equal(next.tabs, tabs);
  assert.equal(next.activeTabId, 'c');
});

test('insertion without an active tab falls back to the end', () => {
  assert.deepEqual(insertTabState({ tabs: [{ id: 'a' }], activeTabId: 'missing' }, { id: 'new' }), {
    tabs: [{ id: 'a' }, { id: 'new' }], activeTabId: 'new',
  });
});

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
