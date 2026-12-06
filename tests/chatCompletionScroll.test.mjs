import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Exercise the completion layout effect directly, including its session and
// visibility guards, without loading desktop APIs or starting inference.
const source = readFileSync(new URL('../src/components/main-app/ChatInterface.jsx', import.meta.url), 'utf8');
const start = source.indexOf('\tconst hasStreamingMessage =');
const end = source.indexOf('\t// Follow before paint', start);
assert.ok(start >= 0 && end > start);
const effectSource = source.slice(start, end);
function fixture(distance, { visible = true, hidden = false } = {}) {
  const previous = { current: null };
  const calls = [];
  const node = { scrollHeight: 6000, clientHeight: 700, scrollTop: 5300 - distance,
    scrollTo: ({ top }) => { calls.push(top); node.scrollTop = top - node.clientHeight; } };
  const context = {
    messages: [{ streaming: true }], palace: { sessionId: 'a' },
    useRef: () => previous, useLayoutEffect: callback => callback(),
    chatVisibleRef: { current: visible }, document: { hidden }, window: { innerHeight: 900 },
    messagesRef: { current: node }, isUserScrolledUp: { current: true },
    setShowScrollToBottom: value => { context.showLatest = value; },
  };
  const run = () => vm.runInNewContext(`{ ${effectSource} }`, context);
  run();
  return { context, calls, node, finish(sessionId = 'a') {
    context.messages = [{ streaming: false }];
    context.palace.sessionId = sessionId;
    run();
  } };
}
for (const distance of [0, 60, 899]) {
  test(`completion follows when ${distance}px from bottom (<100vh)`, () => {
    const f = fixture(distance); f.finish();
    assert.equal(f.node.scrollTop, 5300);
    assert.equal(f.calls.length, 1);
    assert.equal(f.context.isUserScrolledUp.current, false);
    assert.equal(f.context.showLatest, false);
  });
}
for (const distance of [900, 1200]) {
  test(`completion preserves reading position at ${distance}px (>=100vh)`, () => {
    const f = fixture(distance); const before = f.node.scrollTop; f.finish();
    assert.equal(f.node.scrollTop, before);
    assert.equal(f.calls.length, 0);
    assert.equal(f.context.isUserScrolledUp.current, true);
  });
}
test('background chats and session switches do not jump on completion', () => {
  for (const options of [{ visible: false }, { hidden: true }]) {
    const f = fixture(60, options); f.finish(); assert.equal(f.calls.length, 0);
  }
  const f = fixture(60); f.finish('b'); assert.equal(f.calls.length, 0);
});
