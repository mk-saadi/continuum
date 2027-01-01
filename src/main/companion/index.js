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
  const panel=require('./statusPanel').statusPanel(electron,directory,()=>win);
  const {menuItems,workerStates,offerFolder}=require('./mascotActions');
  let workerTimer, latest, lastWorkers;
  function clearMascot() {
    clearInterval(workerTimer);
    workerTimer=null;latest=null;lastWorkers=null;
    panel.dispose();
  }
  function workers() {
    if (!latest || !binding || !prefs.compact) return;
    let counts;
    try { counts=workerStates(binding.id,latest); }
    catch (error) {
      clearInterval(workerTimer);workerTimer=null;
      console.warn('Mascot worker status unavailable',error.message);
      return;
    }
    const signature=JSON.stringify(counts);
    if (lastWorkers===signature) return;
    lastWorkers=signature;
    send(win.webContents,'update',{key:binding.key,workers:counts});
  }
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
      child.on('move', panel.reposition).on('resize', panel.reposition);
      child.on('move', remember).on('resize', remember).on('close', remember);
      child.on('hide',panel.hide);
      child.on('closed', () => {
        clearMascot();
        stopCursor();
        win = null; ready = false; binding = null; save(); publish();
      });
      child.webContents.on('did-start-loading', () => {
        clearMascot();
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
    if (id !== binding?.id) { clearMascot(); binding = { id, key: randomUUID() }; }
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
    if (state.palette) panel.theme(state.palette);
    if (state.status) {
      if (!prefs.compact) return;
      const detail=state.status;
      if (latest?.request!==detail.request) { lastWorkers=null;clearInterval(workerTimer);workerTimer=null; }
      if (detail.tool) detail.category=({read:'Reading a file…',edit:'Editing files…',command:'Running a command…',
        web:'Browsing…',delegate:'Working with agents…'})[require('../turnDigest').classifyTool(detail.tool)];
      if (!detail.active && latest?.active) workers();
      latest=detail;
      const {children,...safe}=detail;
      send(win.webContents,'update',{key:binding.key,status:safe});
      if (detail.active && (detail.crew || children.length)) {
        if (!workerTimer) { workerTimer=setInterval(workers,1500);workers(); }
      } else { clearInterval(workerTimer);workerTimer=null; }
      return;
    }
    if (state.openCreated && prefs.compact) {
      attach(state.openCreated);
      handleAction({key:binding.key,type:'compact'});
      return;
    }
    if (state.choices) {
      if (!prefs.compact) return;
      const key=binding.key;
      const items=menuItems({...state.choices,privacy:prefs.privacy,run:latest?.stopRun,busy:latest?.busy},(type,value)=>{
        if (key!==binding?.key || !prefs.compact) return;
        if (type==='chooseFolder') return folder(key);
        if (type==='switch') return attach(value);
        if (type==='stop') return handleAction({key,type,run:value});
        handleAction({key,type,value});
      });
      electron.Menu.buildFromTemplate(items).popup({window:win});
      return;
    }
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
  listen('measured',panel.target,panel.measured);
  async function folder(key,source) {
    try {
      if (!source) {
        const selected=await electron.dialog.showOpenDialog(win,{properties:['openDirectory']});
        if (selected.canceled) return;
        source=selected.filePaths[0];
      }
      if (key!==binding?.key || !prefs.compact) return;
      const value=await offerFolder(electron.dialog,win,source);
      if (value && key===binding?.key && prefs.compact)
        send(owner(),'command',{key,type:'folder',value});
    } catch (e) { if (key===binding?.key) send(win.webContents,'update',{key,error:e.message}); }
  }
  listen('folder',()=>win?.webContents,({key,path})=>{
    if (binding && binding.key===key && prefs.compact && typeof path==='string') void folder(key,path);
  });
  listen('action', () => win?.webContents, handleAction);
  function handleAction(data) {
    if (!binding || data?.key !== binding.key) return;
    switch (data.type) {
      case 'urlDrop': {
        if (!prefs.compact || typeof data.value!=='string') return;
        let url;
        try {url=new URL(data.value);} catch {return;}
        if (!['http:','https:'].includes(url.protocol)) return;
        const key=binding.key;
        const choose=(type,value)=>{
          if (binding?.key!==key || !prefs.compact) return;
          if (type==='browser') { liveOwner()?.show();liveOwner()?.focus(); }
          send(owner(),'command',{key,type,value});
        };
        electron.Menu.buildFromTemplate([
          {label:url.hostname.slice(0,70),enabled:false},
          {label:'Open in Work panel browser',click:()=>choose('browser',url.href)},
          {label:'Investigate in chat…',click:()=>choose('insert','Investigate '+url.href)}
        ]).popup({window:win});
        return;
      }
      case 'card': if (prefs.compact) panel.show(data.value); return;
      case 'menu': if (prefs.compact) send(owner(),'command',{type:'menu',key:binding.key});return;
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
        clearMascot();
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
      case 'browser': {
        if (typeof data.value !== 'string' || prefs.compact || prefs.privacy) return;
        let url;
        try { url = new URL(data.value); } catch { return; }
        if (!['http:', 'https:'].includes(url.protocol)) return;
        const main = liveOwner();
        if (!main) return;
        if (main.isMinimized?.()) main.restore();
        main.show();
        main.focus();
        send(main.webContents, 'command', {key:binding.key, type:'browser', value:url.href});
        return;
      }
      case 'allModels':
      case 'reveal': {
        const main=liveOwner();
        if (main?.isMinimized?.()) main.restore();
        main?.show(); main?.focus(); break;
      }
      default: break;
    }
    if (['pin','compact','privacy'].includes(data.type)) {
      save(); send(win.webContents, 'binding', options()); return;
    }
    if (['reveal','new','project','insert','draft','send','stop','answer','decision','files','remove','model','load','unload','allModels','withdraw'].includes(data.type))
      send(owner(), 'command', { ...data, id: binding.id });
  }
  return { destroy, disconnected() {
    clearMascot();
    if (binding) { binding = { id:binding.id, key:randomUUID() }; send(win?.webContents,'binding',options()); }
  } };
}
module.exports = { install };
