// Run with xvfb-run -a node_modules/.bin/electron --no-sandbox tests/browserPane.integration.cjs
const { app, BrowserWindow, WebContentsView, session } = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBrowserPane } = require('../src/main/browserPane');
const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-browser-check-'));
app.setPath('userData', storage);
app.whenReady().then(async () => {
  const server = http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<title>Browser fixture</title><h1>Browser fixture</h1><input id="field"><a href="/next">Next</a>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const win = new BrowserWindow({ width: 1000, height: 700, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL('data:text/html,<h1>Host</h1>');
  const views = [];
  class TrackedView extends WebContentsView { constructor(options) { super(options); views.push(this); } }
  const service = createBrowserPane({ window: win, WebContentsView: TrackedView, session, openExternal: async () => {} });
  const loaded = view => new Promise((resolve, reject) => { if (!view.webContents.isLoading()) return resolve(); view.webContents.once('did-stop-loading', resolve); setTimeout(() => reject(new Error('Load timed out')), 10000).unref(); });
  try {
    service.create({ id: 'first', url }); await loaded(views[0]);
    // Exercise native responsive sizing explicitly. The default emulates a desktop viewport.
    service.action({id:'first',action:'viewport',width:null});
    service.present({ id: 'first', bounds: { x: 400, y: 80, width: 500, height: 550 } });
    assert.deepEqual(await views[0].webContents.executeJavaScript('[innerWidth, innerHeight]'), [500, 550]);
    assert.equal(await views[0].webContents.executeJavaScript('typeof require'), 'undefined');
    await views[0].webContents.executeJavaScript('localStorage.setItem("preference", "saved"); sessionStorage.setItem("tab", "first"); document.cookie="login=fixture; Max-Age=3600; SameSite=Lax"');
    service.create({ id: 'second', url }); await loaded(views[1]);
    assert.deepEqual(await views[1].webContents.executeJavaScript('[localStorage.getItem("preference"), sessionStorage.getItem("tab"), document.cookie]'), ['saved', null, 'login=fixture']);
    service.present({ hidden: true });
    assert.equal(views[0].getVisible(), false); assert.equal(views[1].getVisible(), false);
    service.present({ id: 'first', bounds: { x: 0, y: 80, width: 390, height: 600 } });
    assert.equal(await views[0].webContents.executeJavaScript('sessionStorage.getItem("tab")'), 'first');
    assert.equal(await views[0].webContents.executeJavaScript('innerWidth'), 390);
    const image = await views[0].webContents.capturePage(); assert.equal(image.isEmpty(), false);
    const closedContents = views[0].webContents;
    const destroyed = new Promise(resolve => closedContents.once('destroyed', resolve));
    service.close({ id: 'first' }); await destroyed; assert.equal(closedContents.isDestroyed(), true);
    console.log('PASS: real embedded browsing, viewport resize, hidden/reveal, sandbox, shared cookies/localStorage, tab-local sessionStorage, screenshot and cleanup');
  } finally { service.dispose(); win.destroy(); server.close(); }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
