import test from 'node:test';
import assert from 'node:assert/strict';
import { SHORTCUTS, matchShortcut, shortcutChord } from '../src/lib/keyboardShortcuts.mjs';
const event = (key, patch = {}) => ({ key, ctrlKey: true, ...patch });
test('new navigation bindings work with Ctrl and Command', () => {
  for (const [key, id] of [['s', 'tasks'], ['e', 'engine'], ['f', 'file'], ['m', 'mascot'], ['l', 'models-page']]) {
    assert.equal(matchShortcut(event(key, { shiftKey: true }), [id], {}), id);
    assert.equal(matchShortcut(event(key, { ctrlKey: false, metaKey: true, shiftKey: true }), [id], {}), id);
  }
});
test('custom and cleared bindings replace defaults immediately', () => {
  assert.equal(matchShortcut(event('e', { shiftKey: true }), ['engine'], { engine: 'Ctrl+Shift+y' }), null);
  assert.equal(matchShortcut(event('y', { shiftKey: true }), ['engine'], { engine: 'Ctrl+Shift+y' }), 'engine');
  assert.equal(matchShortcut(event('t'), ['new'], { new: '' }), null);
  for (const patch of [{ altKey: true }, { isComposing: true }, { repeat: true }]) assert.equal(matchShortcut(event('t', patch), ['new'], {}), null);
  assert.equal(shortcutChord(event('Control')), null);
});
test('default shortcuts have no collisions', () => {
  const chords = SHORTCUTS.map(item => item[2].toLowerCase());
  assert.equal(new Set(chords).size, chords.length);
});
