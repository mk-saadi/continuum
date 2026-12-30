'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

function install(getOwner, electron = require('electron'), directory = path.join(__dirname, '../../../dist/companion')) {
  const { BrowserWindow, ipcMain, screen, app, globalShortcut } = electron;
  const file = path.join(app.getPath('userData'), 'companion.json');
  const prefs = { pin: true, compact: false, shortcut: 'CommandOrControl+Shift+Space' };
  try { Object.assign(prefs, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch {}
  let mascotSize = 156;
  let win, binding, timer, registered, ready = false;
  const liveOwner = () => {
    const window = getOwner();
    return window && !window.isDestroyed() ? window : null;
  };
  const owner = () => liveOwner()?.webContents;
  const send = (target, channel, data) => {
    if (target && !target.isDestroyed()) target.send('companion:' + channel, data);
  };
  let cursorTimer;
  function stopCursor() {
    clearInterval(cursorTimer);
    cursorTimer = null;
  }
  function save() {
    clearTimeout(timer);
    try { fs.writeFileSync(file, JSON.stringify(prefs), { mode: 0o600 }); }
    catch (e) { console.warn('Companion preferences', e.message); }
  }
  function remember() {
    if (!win || win.isDestroyed()) return;
    prefs[prefs.compact ? 'small' : 'large'] = win.getBounds();
    clearTimeout(timer);
    timer = setTimeout(save, 500);
  }
  function bounds() {
    const b = prefs[prefs.compact ? 'small' : 'large'];
    const area = (b ? screen.getDisplayMatching(b) : screen.getPrimaryDisplay()).workArea;
    const width = Math.min(area.width, prefs.compact ? mascotSize : b?.width || 430);
    const height = Math.min(area.height, prefs.compact ? mascotSize : b?.height || 610);
    const right = area.x + area.width - width, bottom = area.y + area.height - height;
    return { width, height, x: Math.max(area.x, Math.min(right, b?.x ?? right - 24)),
      y: Math.max(area.y, Math.min(bottom, b?.y ?? bottom - 24)) };
  }
  const options = () => ({ ...binding, pin: prefs.pin, compact: prefs.compact, privacy: prefs.privacy,
    shortcut: prefs.shortcut, registered: !!registered, restore: prefs.restore });
  function publish() {
    if (ready) send(win?.webContents, 'binding', options());
    send(owner(), 'attached', binding && {...binding, compact:prefs.compact});
  }
  function destroy() { if (win && !win.isDestroyed()) { remember(); win.destroy(); } }
  function attach(id, focus = true) {
    if (typeof id !== 'string' || !id || !owner()) return;
    if (!win) {
      win = new BrowserWindow({ ...bounds(), title: 'Continuum', minWidth: prefs.compact ? mascotSize : 320, minHeight: prefs.compact ? mascotSize : 300,
        resizable: !prefs.compact, show: false, frame: false, transparent: true, hasShadow: false, alwaysOnTop: prefs.pin, backgroundColor: '#00000000',
        webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true,
          preload: path.join(__dirname, 'preload.js') } });
      const child = win;
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      child.webContents.on('will-navigate', e => e.preventDefault());
      child.webContents.on('render-process-gone', () => { if (!child.isDestroyed()) child.destroy(); });
      child.on('move', remember).on('resize', remember).on('close', remember);
      child.on('closed', () => {
        stopCursor();
        win = null; ready = false; binding = null; save(); publish();
      });
      child.webContents.on('did-start-loading', () => {
        stopCursor();
        ready = false;
        if (binding) binding = { id:binding.id, key:randomUUID() };
      });
      child.webContents.on('did-finish-load', () => {
        if (win !== child) return;
        ready = true; publish();
        if (focus) child.show(); else child.showInactive();
      });
      child.loadFile(path.join(directory, 'window.html')).catch(() => { if (!child.isDestroyed()) child.destroy(); });
    }
    if (id !== binding?.id) binding = { id, key: randomUUID() };
    prefs.last = id; save(); if (ready) publish();
    if (ready && focus) { win.show(); win.focus(); }
  }
  function register(shortcut) {
    if (registered === shortcut && shortcut) return true;
    try {
      if (shortcut && !globalShortcut.register(shortcut, () => {
        if (win) { win.show(); win.focus(); }
        else send(owner(), 'summon', prefs.last);
      })) return false;
    } catch { return false; }
    if (registered) globalShortcut.unregister(registered);
    registered = shortcut; prefs.shortcut = shortcut;
    return true;
  }
  register(prefs.shortcut);
  ipcMain.handle('companion:preferences', (event, patch) => {
    if (!event.sender || event.sender !== owner() || event.senderFrame !== event.sender.mainFrame)
      throw new Error('Open Settings in Continuum.');
    if (patch) {
      if (typeof patch.shortcut === 'string' && !register(patch.shortcut))
        throw new Error('Shortcut unavailable. The previous shortcut is still active.');
      for (const key of ['privacy','restore']) if (typeof patch[key] === 'boolean') prefs[key] = patch[key];
      save();
      if (ready) send(win.webContents,'binding',options());
    }
    return {shortcut:prefs.shortcut,registered:!!registered,privacy:!!prefs.privacy,restore:!!prefs.restore};
  });
  app.on('will-quit', () => { if (registered) globalShortcut.unregister(registered); });
  const reposition = () => { if (win) win.setBounds(bounds()); };
  screen.on('display-removed', reposition);
  screen.on('display-metrics-changed', reposition);
  function listen(name, target, fn) {
    ipcMain.on('companion:' + name, (event, value) => {
      if (!event.sender || event.sender !== target() || event.senderFrame !== event.sender.mainFrame) return;
      fn(value);
    });
  }
  listen('open', owner, data => attach(data.id, !data.restore));
  listen('init', owner, () => {
    if (binding && ready) publish();
    else if (prefs.restore && prefs.last) send(owner(), 'restore', prefs.last);
  });
  listen('detach', owner, key => { if (key && key === binding?.key) destroy(); });
  listen('state', owner, state => {
    if (!ready || !binding || state?.key !== binding.key) return;
    // Settings use main-window CSS pixels. BrowserWindow bounds already
    // account for display scaling, but not the owner's page zoom.
    const size = state.mascot?.size;
    if (Number.isInteger(size) && size >= 80 && size <= 240) {
      const scaled = Math.round(size * owner().getZoomFactor());
      if (scaled !== mascotSize) {
        mascotSize = scaled;
        if (prefs.compact) {
          const next = bounds();
          win.setResizable(true);
          win.setMinimumSize(scaled, scaled);
          win.setBounds(next);
          win.setResizable(false);
        }
      }
    }
    if (state.controls?.tool && state.controls.activity === 'Working') {
      const category = require('../turnDigest').classifyTool(state.controls.tool);
      state.controls.activity = { read:'Reading a file', edit:'Editing files', command:'Running a command',
        web:'Browsing', delegate:'Working with agents' }[category] || 'Working';
    }
    if (state.controls) delete state.controls.tool;
    send(win.webContents, 'update', state);
  });
  listen('trackCursor', () => win?.webContents, enabled => {
    stopCursor();
    if (!enabled || !prefs.compact || !ready) return;
    let previous;
    cursorTimer = setInterval(() => {
      if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
      // Both positions use desktop DIPs, including on displays with negative origins.
      const point = screen.getCursorScreenPoint();
      const {x:left, y:top} = win.getContentBounds();
      const zoom = win.webContents.getZoomFactor();
      const x = (point.x - left) / zoom, y = (point.y - top) / zoom;
      if (previous?.x === x && previous.y === y) return;
      send(win.webContents, 'cursor', previous = {x, y});
    }, 33);
  });
  listen('action', () => win?.webContents, data => {
    if (!binding || data?.key !== binding.key) return;
    switch (data.type) {
      case 'close': destroy(); return;
      case 'move':
        if (prefs.compact && Number.isFinite(data.value?.x) && Number.isFinite(data.value?.y)) {
          const {x,y} = data.value;
          const area = screen.getDisplayNearestPoint({x:Math.round(x+mascotSize/2),y:Math.round(y+mascotSize/2)}).workArea;
          win.setPosition(Math.round(Math.max(area.x,Math.min(x,area.x+area.width-mascotSize))),
            Math.round(Math.max(area.y,Math.min(y,area.y+area.height-mascotSize))));
        }
        return;
      case 'pin': prefs.pin = !prefs.pin; win.setAlwaysOnTop(prefs.pin); break;
      case 'compact': {
        remember();
        const target = !prefs.compact;
        stopCursor();
        prefs.compact = target;
        const next = bounds();
        win.setResizable(true);
        win.setMinimumSize(target ? mascotSize : 320, target ? mascotSize : 300);
        win.setBounds(next);
        if (target) win.setResizable(false);
        send(owner(), 'attached', {...binding, compact:target});
        break;
      }
      case 'privacy': prefs.privacy = !prefs.privacy; break;
      case 'allModels':
      case 'reveal': liveOwner()?.show(); liveOwner()?.focus(); break;
      default: break;
    }
    if (['pin','compact','privacy'].includes(data.type)) {
      save(); send(win.webContents, 'binding', options()); return;
    }
    if (['reveal','new','draft','send','stop','answer','decision','files','remove','model','load','unload','allModels','withdraw'].includes(data.type))
      send(owner(), 'command', { ...data, id: binding.id });
  });
  return { destroy, disconnected() {
    if (binding) { binding = { id:binding.id, key:randomUUID() }; send(win?.webContents,'binding',options()); }
  } };
}
module.exports = { install };
