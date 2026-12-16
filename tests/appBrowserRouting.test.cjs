const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const routing = require('../src/main/appBrowserRouting');
test('child URL openers route to the owning in-app browser and reject non-web URLs', async () => {
  const events = [];
  routing.attach({ isDestroyed: () => false, webContents: { send: (...args) => events.push(args) } });
  const env = routing.environment('chat-one');
  const run = args => new Promise((resolve, reject) => {
    const child = spawn(env.BROWSER, args, { env, stdio: 'ignore' });
    child.on('error', reject); child.on('exit', resolve);
  });
  assert.equal(await run(['https://example.com/path?q=1']), 0);
  assert.deepEqual(events, [['browser-pane:open', { url: 'https://example.com/path?q=1', sessionId: 'chat-one', foreground: true }]]);
  assert.equal(await run(['file:///etc/passwd']), 1);
  assert.equal(events.length, 1);
  assert.throws(() => routing.open('javascript:alert(1)'));
});
