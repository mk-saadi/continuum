const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { localUrl, createViewer } = require('../src/main/localViewer');

test('local viewer rejects remote URLs, app/file protocols and embedded credentials', () => {
  for (const value of ['http://localhost:3000/a', 'https://127.0.0.1:4000/', 'http://[::1]:8080', 'http://127.4.5.6:123/']) assert.ok(localUrl(value));
  for (const value of ['https://example.com', 'file:///tmp/a.html', 'javascript:alert(1)', 'media://a', 'http://localhost.evil.test', 'http://user:pass@localhost:3000', '//localhost:3000']) assert.throws(() => localUrl(value));
});

function fixture() {
  const views = [], attached = new Set(), events = [], external = [];
  class View {
    constructor(options) {
      this.options = options;
      const wc = this.webContents = new EventEmitter();
      wc.session = Object.assign(new EventEmitter(), { setPermissionRequestHandler(fn) { this.permissions = fn; }, setPermissionCheckHandler(fn) { this.check = fn; } });
      wc.setWindowOpenHandler = fn => wc.popup = fn;
      wc.loadURL = async url => { wc.loaded = url; };
      wc.close = () => { wc.closed = true; wc.emit('destroyed'); };
      views.push(this);
    }
    setBackgroundColor(color) { this.backgroundColor = color; }
    setVisible(visible) { this.visible = visible; }
    setBounds(bounds) { this.bounds = bounds; this.boundsCount = (this.boundsCount || 0) + 1; }
  }
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, getContentBounds: () => ({ width: 1000, height: 800 }),
    webContents: Object.assign(new EventEmitter(), { send: (name, value) => events.push([name, value]), focus() {} }),
    contentView: { addChildView: view => {view.attachCount = (view.attachCount || 0) + 1; attached.add(view);}, removeChildView: view => attached.delete(view) },
  });
  const service = createViewer({ window, WebContentsView: View, projectFor: id => id === 'missing' ? null : { root_path: `/workspace/${id}` },
    partitionFor: root => `persist:${root}`, openExternal: async url => external.push(url),
    contexts: { forTool: id => ({ sessionId: id }) },
    gateway: { status: () => ({ status: 'ready', url: 'http://127.1.2.3:6000/' }), open: async (_ctx, _id, opener) => opener ? opener('http://127.1.2.3:6000/.continuum-preview#SECRET') : external.push('authorized') } });
  return { service, window, views, attached, events, external };
}

test('native tabs isolate app APIs, retain views while switching and clean up on close', async () => {
  const f = fixture();
  f.service.create({ id: 'one', sessionId: 'a', url: 'http://localhost:3000' });
  f.service.create({ id: 'two', sessionId: 'a', url: 'http://localhost:3000/settings' });
  f.service.create({ id: 'other', sessionId: 'b', url: 'http://localhost:3000' });
  assert.equal(f.views[0].options.webPreferences.partition, f.views[1].options.webPreferences.partition);
  assert.notEqual(f.views[0].options.webPreferences.partition, f.views[2].options.webPreferences.partition);
  assert.equal(f.views[0].backgroundColor, '#303236');
  assert.equal(f.views[0].options.webPreferences.nodeIntegration, false);
  assert.equal(f.views[0].options.webPreferences.sandbox, true);
  assert.equal(f.views[0].options.webPreferences.backgroundThrottling, true);
  assert.equal(f.views[0].options.webPreferences.preload, undefined);
  const bounds = { x: 20, y: 80, width: 900, height: 600 };
  f.service.present({ id: 'one', bounds });
  assert.ok(f.attached.has(f.views[0]));
  f.service.present({ id: 'one', bounds });
  assert.equal(f.views[0].boundsCount, 1, 'identical presentation skips native bounds updates');
  assert.equal(f.views[0].attachCount, 1, 'layout refresh must not reattach an active native view');
  f.service.present({ id: 'two', bounds });
  assert.ok(f.attached.has(f.views[0]) && f.attached.has(f.views[1]));
  assert.equal(f.views[0].visible, false);
  assert.equal(f.views[1].visible, true);
  assert.equal(f.views[0].webContents.closed, undefined);
  f.service.present({ id: 'two', bounds, suspended: true });
  assert.ok(f.views.filter(view => f.attached.has(view)).every(view => !view.visible));
  await f.service.action({ id: 'two', action: 'browser' });
  assert.equal(f.external[0], 'http://localhost:3000/settings');
  f.service.close('two');
  assert.equal(f.views[1].webContents.closed, true);
  f.service.dispose();
  assert.ok(f.views.every(view => view.webContents.closed));
});

test('navigation restrictions and gateway grants stay inside the main process', async () => {
  const f = fixture();
  const tab = await f.service.createCommand({ id: 'gateway', sessionId: 'a', commandId: 'cmd' });
  assert.ok(!JSON.stringify(tab).includes('SECRET'));
  const wc = f.views[0].webContents;
  wc.emit('did-navigate', {}, 'http://127.1.2.3:6000/.continuum-preview#SECRET');
  wc.emit('did-start-loading');
  assert.ok(!JSON.stringify(f.events).includes('SECRET'));
  let prevented = false;
  wc.emit('will-navigate', { preventDefault() { prevented = true; } }, 'file:///etc/passwd');
  assert.equal(prevented, true);
  assert.deepEqual(wc.popup({ url: 'https://example.com' }), { action: 'deny' });
  assert.throws(() => f.service.create({ sessionId: 'missing', url: 'http://localhost:3000' }), /workspace/);
  f.service.dispose();
});


test('the viewer cannot load Continuum’s own development frontend, including loopback aliases', () => {
  const f = fixture();
  f.window.webContents.getURL = () => 'http://localhost:5173/';
  for (const url of ['http://localhost:5173/', 'http://127.0.0.1:5173/', 'http://[::1]:5173/'])
    assert.throws(() => f.service.create({ sessionId:'a', url }), /belongs to Continuum/);
  assert.equal(f.views.length,0);
  f.service.dispose();
});


test('host resize and fullscreen transitions retain the presented native surface', () => {
  const f = fixture();
  f.service.create({ id: 'one', sessionId: 'a', url: 'http://localhost:3000' });
  const bounds = { x: 0, y: 60, width: 1000, height: 700 };
  f.service.present({ id: 'one', bounds });
  // Native resize may arrive after the renderer has sent its final layout.
  for (const event of ['resize', 'enter-full-screen', 'resize', 'leave-full-screen', 'resize']) {
    f.window.emit(event);
    assert.ok(f.attached.has(f.views[0]), `${event} keeps the project visible`);
  }
  f.service.present({ id: 'one', bounds: { ...bounds, width: 800 } });
  assert.equal(f.views[0].bounds.width, 800);
  assert.equal(f.views[0].attachCount, 1);
  assert.equal(f.views[0].webContents.closed, undefined);
  f.service.dispose();
});


test('tab switching keeps native surfaces parented and only shows the selected tab', () => {
  const f = fixture();
  for (const id of ['one', 'two']) f.service.create({ id, sessionId: 'a', url: 'http://localhost:3000' });
  const bounds = { x: 20, y: 80, width: 900, height: 600 };
  for (const id of ['one', 'two', 'one', 'two', 'one']) {
    f.service.present({ id, bounds });
    const selected = f.views[id === 'one' ? 0 : 1];
    assert.equal(selected.visible, true);
    assert.deepEqual(selected.bounds, bounds);
    assert.ok(f.views.filter(view => view !== selected).every(view => !view.visible));
  }
  assert.equal(f.attached.size, 2);
  assert.ok(f.views.every(view => view.attachCount === 1));
  f.service.dispose();
  assert.equal(f.attached.size, 0);
});
