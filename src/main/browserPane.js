'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
let attachedService = null;
const PARTITION = 'persist:continuum-browser';
function browserUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192) throw new Error('Enter an address or search term.');
  let input = value.trim();
  if (!/^[a-z][a-z\d+.-]*:/i.test(input) || /^[\w.-]+:\d+(?:\/|$)/i.test(input)) {
    input = /^(localhost(?::\d+)?|127\.\d+\.\d+\.\d+(?::\d+)?)(\/|$)/i.test(input) ? `http://${input}`
      : !/\s/.test(input) && input.includes('.') ? `https://${input}`
      : `https://www.google.com/search?q=${encodeURIComponent(input)}`;
  }
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only HTTP and HTTPS addresses are supported.');
  return url.href;
}

function createBrowserPane({ window, WebContentsView, session, openExternal, resolveNavigation = async url => ({ url }), storagePath = null }) {
  const tabs = new Map();
  const selectedByChat = new Map();
  let browserBindings = {}, tabAliases = {next:true,previous:true};
  function shortcuts({ bindings, aliases }) {
    if (aliases) tabAliases = {next:aliases.next===true,previous:aliases.previous===true};
    const allowed = ['new','new-workspace','close','close-all','previous','next','browser'];
    browserBindings = Object.fromEntries(Object.entries(bindings || {}).filter(([id,chord]) => allowed.includes(id) && typeof chord === 'string' && chord.length < 80));
  }
  function routeShortcut(tab,event,input) {
      if (input.type === 'keyDown' && (input.control || input.meta) && !input.alt && !input.isComposing) {
        const chord = `ctrl+${input.shift ? 'shift+' : ''}${input.key.toLowerCase()}`;
        let command = Object.keys(browserBindings).find(id => browserBindings[id].toLowerCase() === chord);
        if (!command && input.key.toLowerCase() === 'tab') { const alias = input.shift ? 'previous' : 'next'; if (tabAliases[alias]) command = alias; }
        if (command) {
          event.preventDefault();
          if (!input.isAutoRepeat && tab.presented) { window.webContents.focus(); window.webContents.send('browser-pane:shortcut', { command, sessionId: tab.sessionId }); }
          return true;
        }
      }
    return false;
  }
  let presentationKey = null, saveTimer, restoring = false, restorePending = !!storagePath;
  function saveNow() {
    if (!storagePath || restoring || restorePending) return;
    clearTimeout(saveTimer);
    try {
      const data = { tabs: [...tabs.values()].map(tab => ({ id: tab.id, sessionId: tab.sessionId, url: tab.url, title: tab.title, viewport: tab.viewport, autoHeight: tab.autoHeight, zoom: tab.zoom })), selected: [...selectedByChat] };
      fs.mkdirSync(path.dirname(storagePath), { recursive: true });
      fs.writeFileSync(storagePath + '.tmp', JSON.stringify(data), { mode: 0o600 }); fs.renameSync(storagePath + '.tmp', storagePath);
    } catch (error) { console.warn('Could not save browser tabs:', error.message); }
  }
  function saveSoon() { if (!storagePath || restoring || restorePending) return; clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 150); }
  function restore() {
    if (!restorePending || !storagePath) return;
    restorePending = false; restoring = true;
    try {
      if (!fs.existsSync(storagePath) || fs.statSync(storagePath).size > 131072) return;
      const saved = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
      for (const item of (Array.isArray(saved.tabs) ? saved.tabs : []).slice(0,20)) {
        try {
          create({ id: item.id, sessionId: item.sessionId, url: browserUrl(item.url), deferLoad: true });
          const tab = tabs.get(item.id); tab.needsRestore = true; tab.loading = false; tab.title = String(item.title || tab.title).slice(0,160);
          if (item.viewport === null || (Number.isInteger(item.viewport?.width) && Number.isInteger(item.viewport?.height) && item.viewport.width >= 240 && item.viewport.width <= 2560 && item.viewport.height >= 240 && item.viewport.height <= 2560)) tab.viewport = item.viewport;
          tab.autoHeight = item.autoHeight !== false;
          if (tab.autoHeight && tab.viewport?.width === 1440) tab.viewport = { ...tab.viewport, width: 1280 };
          tab.zoom = typeof item.zoom === 'number' && item.zoom >= .5 && item.zoom <= 2 ? item.zoom : 1;
        } catch { /* Ignore invalid or obsolete saved entries. */ }
      }
      for (const pair of Array.isArray(saved.selected) ? saved.selected : []) if (Array.isArray(pair) && tabs.get(pair[1])?.sessionId === pair[0]) selectedByChat.set(pair[0],pair[1]);
    } catch (error) { console.warn('Could not restore browser tabs:', error.message); }
    finally { restoring = false; }
  }
  const profile = session.fromPartition(PARTITION);
  profile.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  profile.setPermissionCheckHandler(() => false);
  const onDownload = (event, item, contents) => require('./browserContextMenu').download({ event, item, contents,
    owned: wc => [...tabs.values()].some(tab => tab.view.webContents === wc), downloadsPath: require('electron').app.getPath('downloads') });
  profile.on('will-download', onDownload);
  const snapshot = tab => ({ id: tab.id, active: selectedByChat.get(tab.sessionId) === tab.id, visible: !!tab.presented, sessionId: tab.sessionId, paused: tab.paused, lastAgentAt: tab.lastAgentAt || 0, lastOperation: tab.lastOperation || '', agentActive: !!tab.agentActive, viewport: tab.viewport, autoHeight: tab.autoHeight, zoom: tab.zoom || 1, url: tab.url, title: tab.title, loading: tab.loading, error: tab.error,
    back: tab.view.webContents.navigationHistory.canGoBack(), forward: tab.view.webContents.navigationHistory.canGoForward() });
  const publish = tab => { saveSoon(); if (!window.isDestroyed()) window.webContents.send('browser-pane:changed', snapshot(tab)); };
  const owned = id => { const tab = tabs.get(id); if (!tab) throw new Error('Browser tab is closed.'); return tab; };
  function navigate(tab, value) {
    const url = browserUrl(value);
    tab.url = url; tab.error = ''; tab.loading = true; publish(tab);
    tab.view.webContents.loadURL(url).catch(error => {
      if (tabs.has(tab.id) && error.code !== 'ERR_ABORTED' && error.errno !== -3) { tab.error = 'Could not load this page. Check the address and connection.'; tab.loading = false; publish(tab); }
    });
  }
  function create({ id, url, sessionId = null, deferLoad = false }) {
    restore();
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || tabs.has(id) || tabs.size >= 20) throw new Error('Invalid tab or tab limit reached (20).');
    if (sessionId !== null && (typeof sessionId !== 'string' || !sessionId || sessionId.length > 160)) throw new Error('Invalid browser owner.');
    const target = browserUrl(url);
    const view = new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true,
      nodeIntegration: false, webSecurity: true, preload: path.join(__dirname, 'browserInputPreload.js'), backgroundThrottling: true } });
    view.setBackgroundColor('#303236');
    const tab = { id, view, sessionId, paused: false, autoHeight: true, zoom: 1, epoch: 0, controlEpoch: 0, viewport: { width: 1280, height: 900 }, queue: Promise.resolve(), url: target, title: new URL(target).host, loading: true, error: '' };
    tabs.set(id, tab);
    if (!selectedByChat.has(sessionId)) selectedByChat.set(sessionId, id);
    window.contentView.addChildView(view); view.setBounds({ x: 0, y: 0, width: 1280, height: 900 }); view.setVisible(false);
    const wc = view.webContents;
    wc.on('context-menu', (_event, params) => {
      if (tab.agentActive && !tab.paused) return;
      const { Menu, clipboard } = require('electron');
      const items = require('./browserContextMenu').template({ params, wc, clipboard,
        openTab: url => { if (!window.isDestroyed()) window.webContents.send('browser-pane:open', { url: browserUrl(url), sessionId: tab.sessionId, foreground: true }); },
        external: url => openExternal(browserUrl(url)) });
      Menu.buildFromTemplate(items).popup({ window });
    });
    wc.on('before-input-event', (event, input) => {
      if (routeShortcut(tab,event,input)) return;
      if (tab.agentActive && !tab.paused) { event.preventDefault(); return; }
      if (input.control && ['+', '=', '-', '0'].includes(input.key)) {
        event.preventDefault(); if (input.type === 'keyDown') action({ id, action: input.key === '-' ? 'zoom-out' : input.key === '0' ? 'zoom-reset' : 'zoom-in' });
      }
    });
    const guard = (event, destination) => { try { browserUrl(destination); } catch { event.preventDefault(); } };
    wc.on('will-navigate', guard); wc.on('will-redirect', guard);
    wc.on('will-frame-navigate', event => { if (!/^(https?:|about:blank$)/i.test(event.url)) event.preventDefault(); });
    wc.setWindowOpenHandler(({ url }) => {
      try { if (!window.isDestroyed()) window.webContents.send('browser-pane:open', { url: browserUrl(url), sessionId: tab.sessionId }); } catch {}
      return { action: 'deny' };
    });
    const location = (_event, url) => { try { tab.url = browserUrl(url); } catch {} publish(tab); };
    wc.on('did-navigate', location);
    wc.on('did-navigate-in-page', (event, url, main) => { if (main) location(event, url); });
    wc.on('page-title-updated', (_event, title) => { tab.title = String(title).slice(0, 160); publish(tab); });
    wc.on('did-start-navigation', (_event, _url, _inPlace, main) => { if (main) { tab.appliedLayout = null; tab.fitRoom = null; tab.epoch++; tab.inspection = null; tab.shot = null; } });
    wc.on('did-start-loading', () => { tab.loading = true; tab.error = ''; publish(tab); });
    wc.on('did-stop-loading', () => { scheduleFit(tab); tab.loading = false; publish(tab); });
    wc.on('did-fail-load', (_event, code, _description, _url, main) => { if (main && code !== -3) { tab.error = 'Could not load this page. Check the address and connection.'; tab.loading = false; publish(tab); } });
    wc.on('render-process-gone', () => { tab.error = 'This tab stopped. Reload to try again.'; tab.loading = false; view.setVisible(false); publish(tab); });
    if (!deferLoad) navigate(tab, target);
    saveSoon();
    return snapshot(tab);
  }
  function shield(tab) {
    const locked = !!tab.agentActive && !tab.paused && tab.presented;
    if (locked && !tab.shield) {
      tab.shield = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'browserInputPreload.js') } });
      tab.shield.setBackgroundColor('#00000000'); window.contentView.addChildView(tab.shield);
      tab.shield.webContents.on('before-input-event',(event,input)=>routeShortcut(tab,event,input));
      tab.shield.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      tab.shield.webContents.loadURL('data:text/html,' + encodeURIComponent(`<style>html,body{margin:0;width:100%;height:100%;background:transparent}body{display:grid;place-items:center}button{opacity:0;border:1px solid #ffffff44;border-radius:24px;padding:12px 22px;background:#151515;color:white;font:600 14px system-ui;cursor:pointer;box-shadow:0 4px 24px #0004}body:hover button,button:focus-visible{opacity:1}</style><button>Take control</button>`)).catch(() => {});
      wcBlur(tab);
    }
    if (tab.shield) { tab.shield.setBounds(tab.view.getBounds()); tab.shield.setVisible(locked); }
  }
  function wcBlur(tab) { if (tab.view.webContents.isFocused()) window.webContents.focus(); }
  function guestInput(sender, command) {
    for (const tab of tabs.values()) {
      if (sender === tab.shield?.webContents && command === 'takeover' && tab.agentActive && !tab.paused && tab.presented) { action({ id: tab.id, action: 'takeover' }); publish(tab); return; }
      if (sender === tab.view.webContents && (!tab.agentActive || tab.paused) && ['zoom-in', 'zoom-out'].includes(command)) { action({ id: tab.id, action: command }); publish(tab); return; }
    }
  }
  function scheduleFit(tab) {
    clearTimeout(tab.fitTimer);
    tab.fitTimer = setTimeout(() => {
      if (tabs.has(tab.id) && !tab.viewport) require('./browserAutomation').fitPage(tab).catch(() => {});
    }, 100);
  }
  function background(tab) {
    tab.presented = false; tab.shield?.setVisible(false);
    if (tab.agentActive || tab.previewCapturing) {
      // Keep an active background page renderable outside the clipped window.
      // It never opens the pane or overlays user content.
      const size = window.getContentBounds(), old = tab.view.getBounds();
      const next = { x: size.width + 1, y: 0, width: tab.viewport?.width || old.width, height: tab.viewport?.height || old.height };
      if (JSON.stringify(old) !== JSON.stringify(next)) tab.view.setBounds(next);
      if (!tab.view.getVisible()) tab.view.setVisible(true);
    } else if (tab.view.getVisible()) tab.view.setVisible(false);
  }
  function present({ id, selectedId, sessionId, bounds, hidden = false }) {
    restore();
    const selection = selectedId || (!hidden ? id : null);
    if (selection) {
      const target = owned(selection);
      if (sessionId !== undefined && target.sessionId !== sessionId) throw new Error('This browser tab belongs to another chat.');
      selectedByChat.set(target.sessionId, selection); saveSoon();
    }
    const nextKey = JSON.stringify([hidden ? null : id, hidden, hidden ? null : bounds, window.webContents.getZoomFactor(), tabs.get(id)?.viewport, tabs.get(id)?.error]);
    if (presentationKey === nextKey) return;
    presentationKey = nextKey;
    for (const tab of tabs.values()) if (hidden || tab.id !== id) background(tab);
    if (hidden || !id) return;
    const tab = owned(id);
    if (tab.error) return;
    if (tab.needsRestore) { tab.needsRestore = false; navigate(tab, tab.url); }
    if (!bounds || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(bounds[key]))) throw new Error('Invalid browser bounds.');
    const size = window.getContentBounds(), zoom = window.webContents.getZoomFactor();
    const x = Math.max(0, Math.min(size.width, Math.round(bounds.x * zoom))), y = Math.max(0, Math.min(size.height, Math.round(bounds.y * zoom)));
    const width = Math.max(0, Math.min(size.width - x, Math.round(bounds.width * zoom))), height = Math.max(0, Math.min(size.height - y, Math.round(bounds.height * zoom)));
    if (!width || !height) return;
    const previous = tab.view.getBounds();
    if (previous.width !== width || previous.height !== height) { tab.epoch++; tab.shot = null; }
    if (JSON.stringify(previous) !== JSON.stringify({ x, y, width, height })) tab.view.setBounds({ x, y, width, height });
    tab.presented = true; tab.view.setVisible(true);
    if (tab.viewport) require('./browserAutomation').presentation(tab).catch(() => {});
    shield(tab);
    if (!tab.viewport) scheduleFit(tab);
  }
  function close(id) {
    const tab = tabs.get(id); if (!tab) return;
    clearTimeout(tab.fitTimer);
    if (tab.shield) { window.contentView.removeChildView(tab.shield); tab.shield.webContents.close(); }
    tab.epoch++; tab.paused = true; tab.cancel?.();
    tabs.delete(id);
    if (selectedByChat.get(tab.sessionId) === id) { const next = [...tabs.values()].find(other => other.sessionId === tab.sessionId); if (next) selectedByChat.set(tab.sessionId, next.id); else selectedByChat.delete(tab.sessionId); }
    saveSoon();
    if (!window.isDestroyed()) { window.webContents.send('browser-pane:changed', { id, sessionId: tab.sessionId, closed: true }); window.contentView.removeChildView(tab.view); } tab.view.webContents.close({ waitForBeforeUnload: false });
  }
  function action({ id, action, url, width, height }) {
    const tab = owned(id), wc = tab.view.webContents;
    if (tab.agentActive && !['takeover', 'resume', 'external', 'zoom-in', 'zoom-out', 'zoom-reset'].includes(action)) { tab.paused = true; tab.controlEpoch++; tab.cancel?.(); }
    if (action === 'takeover') { tab.paused = true; tab.controlEpoch++; tab.epoch++; tab.cancel?.(); wc.stop(); }
    else if (action === 'resume') { tab.paused = false; tab.controlEpoch++; tab.epoch++; }
    else if (['zoom-in', 'zoom-out', 'zoom-reset'].includes(action)) {
      if (tab.agentActive && !tab.paused) return snapshot(tab);
      tab.zoom = action === 'zoom-reset' ? 1 : Math.max(.5, Math.min(2, Math.round((tab.zoom + (action === 'zoom-in' ? .1 : -.1)) * 10) / 10));
      tab.epoch++; tab.shot = null; tab.inspection = null; tab.fitRoom = null;
      if (tab.viewport) require('./browserAutomation').presentation(tab).catch(() => {}); else scheduleFit(tab);
      publish(tab);
    }
    else if (action === 'viewport') {
      tab.autoHeight = false; tab.zoom = 1;
      if (width === null) { tab.viewport = null; tab.metricsKey = null; tab.fitRoom = null; if (wc.debugger.isAttached()) wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {}); }
      else { if (!Number.isInteger(width) || !Number.isInteger(height) || width < 240 || height < 240 || width > 2560 || height > 2560) throw new Error('Viewport dimensions must be integers from 240 to 2560.'); tab.fitScale = null; wc.setZoomFactor(1); tab.viewport = { width, height }; }
      tab.epoch++; tab.shot = null; tab.inspection = null;
      if (!tab.viewport) scheduleFit(tab);
    }
    else if (action === 'navigate') navigate(tab, url);
    else if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === 'reload') { tab.error = ''; navigate(tab, tab.url); }
    else if (action === 'stop') wc.stop();
    else if (action === 'external') return openExternal(browserUrl(tab.url));
    shield(tab);
    return snapshot(tab);
  }
  function dispose() { saveNow(); restoring = true; for (const id of [...tabs.keys()]) close(id); restoring = false; restorePending = !!storagePath; presentationKey = null; clearTimeout(saveTimer); }
  window.once('closed', () => profile.removeListener('will-download', onDownload));
  function list({ sessionId }) { restore(); return [...tabs.values()].filter(tab => tab.sessionId === sessionId).map(snapshot); }
  async function agent(args, { sessionId, signal, validate = () => {} }) {
    restore();
    require('./tools/browserTool').validate(args);
    if (!sessionId) throw new Error('Browser tools require an owning chat.');
    validate(); signal?.throwIfAborted();
    if (args.operation === 'tabs') return { success: true, active_tab_id: selectedByChat.get(sessionId) || null, tabs: list({ sessionId }) };
    let tab;
    if (args.operation === 'open') {
      const result = create({ id: randomUUID(), url: args.url, sessionId, deferLoad: true }); tab = owned(result.id);
    } else { tab = owned(args.tab_id); if (tab.sessionId !== sessionId) throw new Error('This browser tab belongs to another chat.'); }
    const admittedEpoch = tab.controlEpoch;
    const job = tab.queue.catch(() => {}).then(async () => {
      let cancelled = false, timer, interrupt;
      const interrupted = new Promise((_resolve, reject) => { interrupt = reject; });
      const check = () => {
        signal?.throwIfAborted(); validate();
        if (cancelled || tab.paused || !tabs.has(tab.id) || admittedEpoch !== tab.controlEpoch) throw Object.assign(new Error('Browser control interrupted. The user must allow agent control before retrying.'), { code: 'BROWSER_CONTROL_INTERRUPTED' });
      };
      // Cancellation is local to the owning tab; never closes persistent pages.
      const stop = () => { cancelled = true; if (!tab.view.webContents?.isDestroyed()) tab.view.webContents?.stop(); interrupt(Object.assign(new Error('Browser action cancelled or control taken by the user.'), { code: 'BROWSER_CONTROL_INTERRUPTED' })); };
      // A takeover changes epoch even while a request is waiting in this tab's queue.
      if (tab.paused || admittedEpoch !== tab.controlEpoch) throw Object.assign(new Error('Browser control is with the user. Wait until the user allows agent control.'), { code: 'BROWSER_CONTROL_INTERRUPTED' });
      tab.cancel = stop; signal?.addEventListener('abort', stop, { once: true });
      timer = setTimeout(stop, 30000); timer.unref?.();
      tab.lastAgentAt = Date.now(); tab.lastOperation = args.operation;
      tab.agentActive = true; shield(tab); tab.view.webContents.setBackgroundThrottling(false); if (!tab.presented) background(tab); publish(tab);
      const work = async () => {
        check();
        if (!['open', 'navigate'].includes(args.operation) && !tab.presented && tab.viewport) { await require('./browserAutomation').viewport(tab, tab.viewport.width, tab.viewport.height, 1); check(); }
        if (tab.needsRestore && !['open','navigate','close'].includes(args.operation)) { tab.needsRestore = false; await tab.view.webContents.loadURL(tab.url); check(); }
        if (args.operation === 'close') { tab.cancel = null; close(tab.id); return { success: true, closed: tab.id }; }
        if (['open', 'navigate'].includes(args.operation)) {
          const target = await resolveNavigation(browserUrl(args.url), sessionId, tab.view.webContents, check); check();
          try {
            tab.loading = true; tab.error = ''; publish(tab);
            await tab.view.webContents.loadURL(target.url); check();
            if (tab.viewport && !tab.presented) { await require('./browserAutomation').viewport(tab, tab.viewport.width, tab.viewport.height, 1); check(); }
          } catch (error) { target.cleanupFailedHandoff?.(); throw error; }
          return await require('./browserAutomation').perform(tab, { operation: 'inspect' }, check, publish);
        }
        return await require('./browserAutomation').perform(tab, args, check, publish);
      };
      try { return await Promise.race([work(), interrupted]); } finally {
        clearTimeout(timer); signal?.removeEventListener('abort', stop); if (tab.cancel === stop) tab.cancel = null;
        tab.agentActive = false; if (tabs.has(tab.id)) { shield(tab); if (!tab.previewCapturing) tab.view.webContents.setBackgroundThrottling(true); if (!tab.presented && !tab.previewCapturing) tab.view.setVisible(false); publish(tab); }
      }
    });
    tab.queue = job;
    return job;
  }
  async function frame({ id, sessionId, force = false }) {
    const tab = owned(id);
    if (tab.sessionId !== sessionId) throw new Error('This browser tab belongs to another chat.');
    if (tab.presented || !tab.lastAgentAt) return null;
    if (!tab.previewPromise) {
      tab.previewPromise = (async () => {
        const wc = tab.view.webContents;
        tab.previewCapturing = true; wc.setBackgroundThrottling(false); background(tab);
        try {
          const image = await wc.capturePage({}, { stayHidden: true, stayAwake: true });
          if (image.isEmpty() || !tabs.has(id)) return null;
          const size = image.getSize();
          const small = size.width > 720 ? image.resize({ width: 720, quality: 'good' }) : image;
          const bytes = small.toJPEG(74);
          const unchanged = !force && tab.lastPreview?.equals(bytes);
          tab.lastPreview = bytes;
          return { unchanged, ...(unchanged ? {} : { url: `data:image/jpeg;base64,${bytes.toString('base64')}` }), width: small.getSize().width, height: small.getSize().height };
        } catch { return null; }
        finally {
          tab.previewCapturing = false; tab.previewPromise = null;
          if (tabs.has(id) && !tab.agentActive) { wc.setBackgroundThrottling(true); if (!tab.presented) tab.view.setVisible(false); }
        }
      })();
    }
    let timeout;
    try { return await Promise.race([tab.previewPromise, new Promise(resolve => { timeout = setTimeout(() => resolve(null), 3000); })]); }
    finally { clearTimeout(timeout); }
  }
  return { create, present, list, agent, frame, guestInput, shortcuts, close: input => close(input.id), action, dispose };
}
function attach(window) {
  const { ipcMain, WebContentsView, session, shell, app } = require('electron');
  const service = createBrowserPane({ window, WebContentsView, session, storagePath: path.join(app.getPath('userData'), 'browser-tabs.json'), openExternal: url => shell.openExternal(url), resolveNavigation: async (url, sessionId, wc, check) => {
    check();
    const { isLocalPreviewUrl } = await import('../lib/previewRequests.mjs');
    if (!isLocalPreviewUrl(url) || !require('./toolPermissions').sessionProject(sessionId)?.root_path) return { url };
    const previews = require('./previewIpc').createHandlers();
    const target = await previews.resolveTarget(url, sessionId);
    if (target.commandId) {
      try { await previews.authenticateBrowser(sessionId, target.commandId, cookie => { check(); return wc.session.cookies.set(cookie); }); }
      catch (error) { target.cleanupFailedHandoff?.(); throw error; }
    }
    return target;
  } });
  attachedService = service;
  const input = (event, command) => { if (event.senderFrame === event.sender.mainFrame) service.guestInput(event.sender, command); };
  ipcMain.on('browser-pane:input', input);
  window.once('closed', () => ipcMain.removeListener('browser-pane:input', input));
  for (const name of ['create', 'present', 'close', 'action', 'list', 'frame', 'shortcuts']) ipcMain.handle(`browser-pane:${name}`, (event, input) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unauthorized browser request.');
    const data = input || {};
    if (['action', 'close'].includes(name) && data.sessionId !== undefined && !service.list({ sessionId: data.sessionId }).some(tab => tab.id === data.id)) throw new Error('This browser tab belongs to another chat.');
    return service[name](data);
  });
  window.webContents.on('did-start-navigation', (_event, _url, inPlace, main) => { if (main && !inPlace) service.dispose(); });
  window.once('close', () => service.dispose());
  window.once('closed', () => { if (attachedService === service) attachedService = null; for (const name of ['create', 'present', 'close', 'action', 'list', 'frame', 'shortcuts']) ipcMain.removeHandler(`browser-pane:${name}`); });
}
module.exports = { browserUrl, createBrowserPane, attach, getService: () => { if (!attachedService) throw new Error('Built-in browser requires the running Continuum desktop app.'); return attachedService; } };
