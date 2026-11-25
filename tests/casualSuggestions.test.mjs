import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberViewedChat, lastViewedChat, imageSuggestionProvider, latestTaskResult, rememberWorkedWorkspace, lastWorkedWorkspace, suggestionRotation, rotateSuggestions } from '../src/lib/casualSuggestions.mjs';
test('continue selects last viewed rather than last modified, excluding current and deleted chats', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  rememberViewedChat('older', storage); rememberViewedChat('deleted', storage); rememberViewedChat('current', storage);
  const groups = [{ sessions: [{ id: 'older', title: 'Older chat' }, { id: 'newer' }, { id: 'current' }] }];
  assert.equal(lastViewedChat(groups, 'current', storage).id, 'older');
  storage.getItem = () => '{broken';
  assert.equal(lastViewedChat(groups, 'current', storage), null);
});
test('task suggestions include unsuccessful terminal runs and use completion time', () => {
  for (const status of ['completed', 'failed', 'interrupted']) {
    const result = latestTaskResult({ runs: [{ id: 'active', status: 'running', scheduledFor: 500 }, { id: 'old', status: 'completed', finishedAt: 10 }, { id: 'latest', taskId: 't', status, finishedAt: 50, sessionId: null }] }, [{ id: 't', name: 'Daily summary' }]);
    assert.equal(result.id, 'latest'); assert.equal(result.name, 'Daily summary');
  }
  assert.equal(latestTaskResult(undefined, undefined), null);
});
test('image action requires configured executable default image provider, not input vision or video', () => {
  const provider = { id: 'image', category: 'media', mediaType: 'image', configured: true, apiType: 'openai-images' };
  const defaults = { default_image_provider_id: 'image' };
  assert.equal(imageSuggestionProvider([provider], defaults), provider);
  for (const patch of [{ configured: false }, { category: 'text' }, { mediaType: 'video' }, { apiType: 'unsupported' }]) assert.equal(imageSuggestionProvider([{ ...provider, ...patch }], defaults), null);
  assert.equal(imageSuggestionProvider([provider], {}), provider);
});

test('workspace history is separate from chat history and skips deleted workspaces', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  rememberWorkedWorkspace('invoice', storage);
  rememberWorkedWorkspace('deleted', storage);
  rememberViewedChat('chat', storage);
  assert.equal(lastWorkedWorkspace([{ id: 'invoice', name: 'invoice-website' }], storage).id, 'invoice');
  assert.equal(lastWorkedWorkspace([], storage), null);
  storage.getItem = () => '{}';
  assert.equal(lastWorkedWorkspace([{ id: 'invoice' }], storage).id, 'invoice');
});

test('existing workspace activity supplies a suggestion before visit tracking exists', () => {
  const storage = { getItem: () => null };
  const projects = [{ id: 'old', updated_at: '2026-11-20' }, { id: 'recent', updated_at: '2026-11-24' }];
  assert.equal(lastWorkedWorkspace(projects, storage).id, 'recent');
  assert.equal(lastWorkedWorkspace(projects, storage, [{ sessions: [{ project_id: 'old', last_active_at: '2026-11-25' }] }]).id, 'old');
});
test('new chat rotates at most three suggestions while revisiting stays stable', () => {
  const values = new Map(); const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const items = ['chat', 'workspace', 'task', 'image'];
  assert.deepEqual(rotateSuggestions(items, suggestionRotation('one', storage)), ['chat', 'workspace', 'task']);
  assert.deepEqual(rotateSuggestions(items, suggestionRotation('two', storage)), ['workspace', 'task', 'image']);
  assert.equal(suggestionRotation('one', storage), 0);
  for (let i = 0; i < 10; i++) assert.equal(rotateSuggestions(items, suggestionRotation('chat-'+i, storage)).length, 3);
});
