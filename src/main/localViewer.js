'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { realpathSync } = require('node:fs');
const configuredSessions = new WeakSet();

function localUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) throw new Error('Enter a localhost HTTP or HTTPS URL.');
  let url;
  try { url = new URL(value); } catch { throw new Error('Enter a valid localhost HTTP or HTTPS URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !(/^(localhost|\[::1\])$/.test(url.hostname) || /^127(?:\.\d{1,3}){3}$/.test(url.hostname)))
    throw new Error('Only localhost HTTP or HTTPS previews are supported.');
  return url.href;
}

function createViewer({ window, WebContentsView, projectFor, gateway, contexts, openExternal, partitionFor = root => `persist:continuum-viewer-${createHash('sha256').update(realpathSync(root)).digest('hex')}` }) {
  function projectUrl(value) {
    const url = new URL(localUrl(value));
    let owner;
    try { owner = new URL(window.webContents.getURL?.() || ''); } catch {}
    const loopbackAlias = host => ['localhost', '127.0.0.1', '[::1]'].includes(host) ? 'loopback' : host;
    if (owner && ['http:', 'https:'].includes(owner.protocol) && owner.protocol === url.protocol &&
        owner.port === url.port && loopbackAlias(owner.hostname) === loopbackAlias(url.hostname))
      throw new Error('This URL belongs to Continuum. Enter your project’s dev-server URL or port.');
    return url.href;
  }
  const tabs = new Map();
  let active = null, disposed = false;
  const snapshot = tab => ({ id: tab.id, url: tab.url, title: tab.title, loading: tab.loading, error: tab.error || '' });
  const send = (name, payload) => { if (!window.isDestroyed()) window.webContents.send(name, payload); };
  const publish = tab => { if (tabs.get(tab.id) === tab) send('viewer:changed', snapshot(tab)); };
  function owned(id) { const tab = tabs.get(id); if (!tab) throw new Error('Preview tab is closed.'); return tab; }
  function hide(tab) { if (tab.attached && tab.visible) { tab.view.setVisible(false); tab.visible = false; } }
  function detach(tab) { if (tab.attached) { if (!window.isDestroyed()) window.contentView.removeChildView(tab.view); tab.attached = false; tab.visible = false; } }
  function navigate(tab, url) {
    if (tabs.get(tab.id) !== tab) return;
    tab.loading = true; tab.error = ''; publish(tab);
    tab.view.webContents.loadURL(projectUrl(url)).catch(error => {
      if (tabs.get(tab.id) !== tab || error.code === 'ERR_ABORTED' || error.errno === -3) return;
      tab.loading = false; tab.error = 'Could not load this project. Check that its server is running.'; publish(tab);
    });
  }
  function create({ id = randomUUID(), sessionId, url, commandId, deferLoad = false }) {
    if (disposed || tabs.size >= 12) throw new Error('Close a preview tab before opening another (maximum 12).');
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || tabs.has(id)) throw new Error('Invalid preview tab.');
    const project = projectFor(sessionId);
    if (!project?.root_path) throw new Error('Open localhost previews from a workspace chat.');
    url = projectUrl(url);
    const view = new WebContentsView({ webPreferences: { partition: partitionFor(project.root_path),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: false,
      backgroundThrottling: true, spellcheck: false } });
    view.setBackgroundColor('#303236');
    const tab = { id, sessionId, commandId, view, url, title: new URL(url).host, loading: true, error: '', attached: false };
    tabs.set(id, tab);
    const wc = view.webContents;
    const browserSession = wc.session;
    if (!configuredSessions.has(browserSession)) {
      configuredSessions.add(browserSession);
      browserSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
      browserSession.setPermissionCheckHandler(() => false);
      browserSession.on('will-download', event => event.preventDefault());
    }
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    const guard = (event, destination) => { try { projectUrl(destination); } catch { event.preventDefault(); } };
    wc.on('will-navigate', guard);
    wc.on('will-redirect', guard);
    wc.on('will-frame-navigate', event => {
      // Only web subframes: never allow local files, app protocols or custom schemes.
      try { const u = new URL(event.url); if (!['http:', 'https:', 'about:'].includes(u.protocol)) event.preventDefault(); }
      catch { event.preventDefault(); }
    });
    const location = (_event, url) => {
      // Never disclose the gateway's one-use authorization fragment.
      try { if (new URL(url).pathname === '/.continuum-preview') return; tab.url = localUrl(url); tab.title = new URL(url).host; } catch { return; }
      publish(tab);
    };
    wc.on('did-navigate', location);
    wc.on('did-navigate-in-page', (event, url, isMainFrame) => { if (isMainFrame) location(event, url); });
    wc.on('page-title-updated', (event, title) => { event.preventDefault(); tab.title = String(title).slice(0, 160) || new URL(tab.url).host; publish(tab); });
    wc.on('did-start-loading', () => { tab.loading = true; tab.error = ''; publish(tab); });
    wc.on('did-stop-loading', () => { tab.loading = false; publish(tab); });
    wc.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
      if (mainFrame && code !== -3) { tab.loading = false; tab.error = 'Could not load this project. Check that its server is running.'; publish(tab); }
    });
    wc.on('render-process-gone', () => { tab.loading = false; tab.error = 'The preview stopped. Reload to try again.'; detach(tab); publish(tab); });
    wc.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') {
        event.preventDefault(); window.webContents.focus(); send('viewer:escape', { id });
      }
    });
    if (!deferLoad) navigate(tab, url);
    return snapshot(tab);
  }
  async function createCommand({ id, sessionId, commandId, destination = "/" }) {
    const context = contexts.forTool(sessionId, 'read_only');
    const status = gateway.status(context, commandId);
    if (status.status !== 'ready') throw new Error('The project preview is not ready.');
    const result = create({ id, sessionId, commandId, url: status.url, deferLoad: true });
    const tab = owned(result.id);
    try { await gateway.open(context, commandId, async url => { if (tabs.get(tab.id) === tab) navigate(tab, url); }, destination); }
    catch (error) { close(tab.id); throw error; }
    return tabs.has(tab.id) ? snapshot(tab) : result;
  }
  function present({ id, bounds, suspended = false }) {
    for (const tab of tabs.values()) if (tab.id !== id || suspended) hide(tab);
    if (!id || suspended) { active = null; return; }
    const tab = owned(id);
    if (tab.error) { hide(tab); return; }
    const size = window.getContentBounds();
    const zoom = window.webContents.getZoomFactor?.() || 1;
    if (!bounds || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(bounds[key]))) throw new Error('Invalid preview bounds.');
    const x = Math.max(0, Math.min(size.width, Math.round(bounds.x * zoom)));
    const y = Math.max(0, Math.min(size.height, Math.round(bounds.y * zoom)));
    const width = Math.max(0, Math.min(size.width - x, Math.round(bounds.width * zoom)));
    const height = Math.max(0, Math.min(size.height - y, Math.round(bounds.height * zoom)));
    if (!width || !height) return;
    const boundsKey = `${x},${y},${width},${height}`;
    const reattaching = !tab.attached;
    if (reattaching) { window.contentView.addChildView(tab.view); tab.attached = true; }
    // Keep each native surface parented for its lifetime. Reparenting during
    // tab switches can leave its compositor surface blank on desktop drivers.
    if (reattaching || tab.boundsKey !== boundsKey) { tab.view.setBounds({ x, y, width, height }); tab.boundsKey = boundsKey; }
    if (!tab.visible) { tab.view.setVisible(true); tab.visible = true; }
    active = id;
  }
  function close(id) {
    const tab = tabs.get(id); if (!tab) return;
    tabs.delete(id); detach(tab); if (active === id) active = null;
    tab.view.webContents.close({ waitForBeforeUnload: false });
  }
  async function action({ id, action, newId }) {
    const tab = owned(id);
    if (action === 'reload') { tab.error = ''; navigate(tab, tab.url); return snapshot(tab); }
    if (action === 'duplicate') return create({ id: newId, sessionId: tab.sessionId, commandId: tab.commandId, url: tab.url });
    if (action === 'browser') {
      if (tab.commandId) await gateway.open(contexts.forTool(tab.sessionId, 'read_only'), tab.commandId, undefined, new URL(tab.url).pathname + new URL(tab.url).search + new URL(tab.url).hash);
      else await openExternal(localUrl(tab.url));
      return snapshot(tab);
    }
    throw new Error('Unsupported preview action.');
  }
  function dispose() { disposed = true; for (const id of [...tabs.keys()]) close(id); }
  // Keep the native view attached through host resize/fullscreen transitions.
  // Renderer layout reports update its bounds in place; a late native resize
  // event must not hide a surface whose layout was already reported.
  window.webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => { if (isMainFrame && !_inPlace) for (const id of [...tabs.keys()]) close(id); });
  window.once('close', dispose);
  window.once('closed', dispose);
  return { create, createCommand, present, action, close, dispose };
}

function attach(window, dependencies = {}) {
  const { ipcMain, WebContentsView, shell } = require('electron');
  const service = createViewer({ window, WebContentsView, projectFor: dependencies.projectFor || require('./toolPermissions').sessionProject,
    gateway: dependencies.gateway || require('./developmentPreviews').service, contexts: dependencies.contexts || require('./lspExecutionContext'), openExternal: dependencies.openExternal || (url => shell.openExternal(url)) });
  const handlers = {
    'viewer:create': input => input.commandId ? service.createCommand(input) : service.create(input),
    'viewer:present': input => service.present(input),
    'viewer:action': input => service.action(input),
    'viewer:close': input => service.close(input.id),
  };
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, input) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unauthorized preview request.');
      return require('./dataAccess').withDataAccess(() => handler(input || {}));
    });
  }
  window.once('closed', () => { for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel); });
  return service;
}
module.exports = { localUrl, createViewer, attach };
