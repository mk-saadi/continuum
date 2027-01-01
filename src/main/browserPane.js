'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const {localAddress, localPreview, siteIcon} = require('./browserAddress');
const {fileURLToPath} = require('node:url');
const localTab = tab => tab.url.startsWith('file:');
let attachedService = null;
// Chromium's PDF viewer loads the document stream in a nested extension frame.
const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';
function allowBrowserFrame(event) {
  if (/^(https?:|about:blank$)/i.test(event.url)) return true;
  return event.isMainFrame === false && event.url.startsWith(PDF_VIEWER)
    && event.initiator?.url === PDF_VIEWER + 'index.html';
}
const PARTITION = 'persist:continuum-browser';
function addressBarUrl(value) {
  return localAddress(value) || browserUrl(value);
}

function browserUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 8192) throw new Error('Enter an address or search term.');
  if (localAddress(value)) throw Error('Local files can only be opened from the address bar.');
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

function createBrowserPane({ permissionDb, window, WebContentsView, session, openExternal, resolveNavigation = async url => ({ url }), storagePath = null, persistence = null, onSiteVisited = () => {}, isSessionBusy = () => false, browserConcurrency = 3, childTabLimit = 3, hibernationDelay = 300000 }) {
  const tabs = new Map();
  let sleepDelay = hibernationDelay;
  const slots = require('./browserSlots').browserSlots(browserConcurrency);
  let sharedInteraction = Promise.resolve();
  const ownedTabs = scope => [...tabs.values()].filter(tab => tab.scope === scope);
  const retiringPartitions = new Set();
  function cleanPartition(partition) {
    if (!retiringPartitions.has(partition) || [...tabs.values()].some(tab=>tab.partition === partition)) return;
    retiringPartitions.delete(partition);
    const isolated = session.fromPartition(partition);
    isolated.webRequest.onBeforeRequest(null);
    isolated.clearStorageData().catch(()=>{});
    isolated.closeAllConnections().catch(()=>{});
  }
  function detach(tab) {
    const debug = tab.view?.webContents?.debugger;
    if (tabs.has(tab.id) && debug?.isAttached()) debug.sendCommand('Page.setInterceptFileChooserDialog',{enabled:false}).catch(()=>{});
    const scope = tab.scope;
    tab.scope = null;
    const remaining = ownedTabs(scope);
    if (scope.active === tab.id) scope.active = remaining.at(-1)?.id;
    if (!remaining.length) slots.leave(scope);
  }
  function finish(scope) {
    scope.finished = true;
    for (const tab of ownedTabs(scope)) {
      if (!tab.paused) close(tab.id);
      else { detach(tab); tab.agentActive = false; shield(tab); publish(tab); }
    }
    slots.leave(scope);
    if (scope.partition) {
      retiringPartitions.add(scope.partition);
      cleanPartition(scope.partition);
    }
  }
  function partitionFor(scope) {
    if (!scope || scope.shared) return PARTITION;
    if (scope.partition) return scope.partition;
    const partition = 'continuum-child-' + randomUUID();
    const isolated = session.fromPartition(partition, {cache:false});
    isolated.setPermissionCheckHandler(()=>false);
    isolated.setPermissionRequestHandler((_wc,_permission,done)=>done(false));
    isolated.on('will-download',event=>event.preventDefault());
    const {profile,origin} = scope;
    if (profile !== 'workspace_worker') {
      isolated.webRequest.onBeforeRequest({urls:['<all_urls>']}, (details,done)=>{
        try {
          const url = new URL(details.url);
          if (origin && url.origin === origin) return done({});
          const web = require('./tools/webSearch');
          web.publicWebUrl(details.url);
          if (!['GET','HEAD','OPTIONS'].includes(details.method)) return done({cancel:true});
          isolated.resolveHost(url.hostname).then(({endpoints}) => {
            done({cancel:!endpoints?.length || endpoints.some(endpoint=>!web.isPublicAddress(endpoint.address))});
          }).catch(()=>done({cancel:true}));
        } catch { done({cancel:true}); }
      });
    }
    scope.partition = partition;
    return partition;
  }
  const sessionBusy = id => isSessionBusy(id);
  const record = tab => ({ favicon:tab.favicon, automatedPage:!!tab.automatedPage, id:tab.id, sessionId:tab.sessionId, url:tab.url, title:tab.title, ...(tab.html !== undefined ? {html:tab.html} : {}), ...(tab.commandId !== undefined ? {commandId:tab.commandId} : {}), viewport:tab.viewport, autoHeight:tab.autoHeight, zoom:tab.zoom });
  function scheduleSleep(tab) {
    if (tab.delegated || tab.sleepTimer || !sleepDelay || !tab.view || tab.presented) return;
    tab.sleepTimer = setTimeout(() => {
      tab.sleepTimer = null;
      if (!hibernate(tab)) scheduleSleep(tab);
    }, sleepDelay);
    tab.sleepTimer.unref?.();
  }
  function hibernate(tab) {
    if (tab.delegated || tab.url === 'about:blank') return false;
    if ([...tabs.values()].some(child=>child.opener === tab.id && child.presented)) return false;
    if (!tab.view || tab.presented || tab.agentActive || tab.pendingJobs || tab.previewCapturing || sessionBusy(tab.sessionId)) return false;
    const saved = record(tab);
    clearTimeout(tab.sleepTimer); clearTimeout(tab.fitTimer);
    tabs.delete(tab.id);
    if (tab.shield) { window.contentView.removeChildView(tab.shield); tab.shield.webContents.close(); }
    window.contentView.removeChildView(tab.view); tab.view.webContents.close({waitForBeforeUnload:false});
    const sleeping = {...saved, transient:tab.transient, view:null, needsRestore:true, loading:false, error:"", paused:false};
    tabs.set(tab.id, sleeping); publish(sleeping); return true;
  }
  function wake(id) {
    const saved = tabs.get(id);
    if (!saved) throw new Error("Browser tab is closed.");
    if (saved.view) return saved;
    tabs.delete(id);
    try { create({...saved, url:localTab(saved) ? 'https://continuum.invalid/' : saved.url, deferLoad:true}); } catch(error) { tabs.set(id,saved); throw error; }
    const tab=tabs.get(id); Object.assign(tab,{...record(saved),transient:saved.transient,needsRestore:true}); return tab;
  }
  let storageMaintenance = false;
  const checkMaintenance = () => { if (storageMaintenance) throw new Error('Website data cleanup is running. Please wait.'); };
  const selectedByChat = new Map();
  const recent = new Map();
  function activate(chat,id) {
    selectedByChat.set(chat,id);
    recent.set(chat,[id,...(recent.get(chat) || []).filter(other=>other!==id)]);
  }
  const visits = new Map();
  let browserBindings = {}, tabAliases = {next:true,previous:true};
  function shortcuts({ bindings, aliases }) {
    if (aliases) tabAliases = {next:aliases.next===true,previous:aliases.previous===true};
    const allowed = ['new','new-workspace','close','close-all','previous','next','browser'];
    browserBindings = Object.fromEntries(Object.entries(bindings || {}).filter(([id,chord]) => allowed.includes(id) && typeof chord === 'string' && chord.length < 80));
  }
  function routeShortcut(tab,event,input) {
    if (input.type === 'keyDown' && input.alt && !input.control && !input.meta && !input.isComposing && ['ArrowLeft','ArrowRight','<','>'].includes(input.key)) {
      event.preventDefault();
      if (!input.isAutoRepeat && tab.presented) { window.webContents.focus(); window.webContents.send('browser-pane:shortcut', { command: ['ArrowLeft','<'].includes(input.key) ? 'back' : 'forward', sessionId: tab.sessionId }); }
      return true;
    }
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
  let scrollbarTheme = { thumb: '#505b69', hover: '#a0a8b2', accent: '#a0a8b2' };
  function theme(colors = {}) {
    for (const key of ['thumb','hover','accent']) if (typeof colors[key] === 'string' && colors[key].length <= 128 && /^[#a-zA-Z0-9\s.,()%/+-]+$/.test(colors[key])) scrollbarTheme[key] = colors[key];
    for (const tab of tabs.values()) if (tab.view) applyScrollbars(tab);
  }
  function applyScrollbars(tab) {
    tab.scrollbarQueue = (tab.scrollbarQueue || Promise.resolve()).catch(() => {}).then(async () => {
      const wc = tab.view.webContents;
      if (wc.isDestroyed()) return;
      if (tab.scrollbarCss) await wc.removeInsertedCSS(tab.scrollbarCss).catch(() => {});
      const {thumb,hover,accent} = scrollbarTheme;
      const mix = color => `color-mix(in srgb, ${color} 30%, transparent)`;
      const css = `* { scrollbar-width:thin !important; scrollbar-color:${mix(thumb)} transparent !important; }
        ::-webkit-scrollbar {width:4px !important;height:4px !important;}
        ::-webkit-scrollbar-track,::-webkit-scrollbar-corner {background:transparent !important;border-radius:9999px !important;}
        ::-webkit-scrollbar-thumb {background-color:${mix(thumb)} !important;background-clip:padding-box !important;border:2px solid transparent !important;border-radius:9999px !important;}
        ::-webkit-scrollbar-thumb:hover {background-color:${mix(hover)} !important;}
        ::-webkit-scrollbar-thumb:active {background-color:${mix(accent)} !important;}`;
      tab.scrollbarCss = await wc.insertCSS(css, {cssOrigin:'user'});
    }).catch(() => {});
    return tab.scrollbarQueue;
  }
  let presentationKey = null, saveTimer, restoring = false, restorePending = !!(storagePath || persistence);
  function saveNow() {
    if ((!storagePath && !persistence) || restoring || restorePending) return;
    clearTimeout(saveTimer);
    try {
      const saved = [...tabs.values()].filter(tab => !tab.delegated && !localTab(tab) && tab.url !== 'about:blank' && !tab.transient && !tab.announcePopup);
      const ids = new Set(saved.map(tab => tab.id));
      const selected = [];
      for (const [chat, order] of recent) {
        const id = order.find(candidate => ids.has(candidate));
        if (id) selected.push([chat, id]);
      }
      const data = { tabs: saved.map(record), selected, visits: [...visits.values()] };
      if (persistence) { persistence.writeBrowser(data); return; }
      fs.mkdirSync(path.dirname(storagePath), { recursive: true });
      fs.writeFileSync(storagePath + '.tmp', JSON.stringify(data), { mode: 0o600 }); fs.renameSync(storagePath + '.tmp', storagePath);
    } catch (error) { console.warn('Could not save browser tabs:', error.message); }
  }
  function saveSoon() { if ((!storagePath && !persistence) || restoring || restorePending) return; clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 150); }
  function restore() {
    if (!restorePending) return;
    restorePending = false; restoring = true;
    try {
      const saved = persistence?.readBrowser() || (storagePath && fs.existsSync(storagePath) && fs.statSync(storagePath).size <= 24 * 1024 * 1024 ? JSON.parse(fs.readFileSync(storagePath, 'utf8')) : null);
      if (!saved) return;
      for (const site of saved.visits || []) if (site.sessionId && /^https?:/.test(site.url)) visits.set(`${site.sessionId}:${site.url}`,site);
      for (const item of (Array.isArray(saved.tabs) ? saved.tabs : [])) {
        if (persistence && !persistence.hasSession(item.sessionId)) continue;
        try {
          create({ id: item.id, sessionId: item.sessionId, url: browserUrl(item.url), ...(typeof item.html === 'string' ? {html:item.html} : {}), ...(typeof item.commandId === 'string' ? {commandId:item.commandId} : {}), deferLoad: true, dormant: true });
          const tab = tabs.get(item.id); if (typeof item.favicon === 'string' && item.favicon.startsWith('data:image/png;base64,') && item.favicon.length < 16384) tab.favicon = item.favicon;
          tab.automatedPage = !!item.automatedPage; tab.needsRestore = true; tab.loading = false; tab.title = String(item.title || tab.title).slice(0,160);
          if (item.viewport === null || (Number.isInteger(item.viewport?.width) && Number.isInteger(item.viewport?.height) && item.viewport.width >= 240 && item.viewport.width <= 2560 && item.viewport.height >= 240 && item.viewport.height <= 2560)) tab.viewport = item.viewport;
          tab.autoHeight = item.autoHeight !== false;
          if (tab.autoHeight && tab.viewport?.width === 1440) tab.viewport = { ...tab.viewport, width: 1280 };
          tab.zoom = typeof item.zoom === 'number' && item.zoom >= .5 && item.zoom <= 2 ? item.zoom : 1;
        } catch { /* Ignore invalid or obsolete saved entries. */ }
      }
      for (const pair of Array.isArray(saved.selected) ? saved.selected : []) if (Array.isArray(pair) && tabs.get(pair[1])?.sessionId === pair[0]) activate(pair[0],pair[1]);
    } catch (error) { console.warn('Could not restore browser tabs:', error.message); }
    finally { restoring = false; if (persistence) saveNow(); }
  }
  const profile = session.fromPartition(PARTITION);
  const cookieChoices = require('./browserPermissions').installBrowserPermissions(profile,
    wc => [...tabs.values()].find(tab => tab.view?.webContents === wc),
    async (frame, top) => {
      const result = await require('electron').dialog.showMessageBox(window, {
        type:'question', buttons:['Deny', 'Allow', 'Not now'], defaultId:2, cancelId:2,
        message:`Allow ${frame} to use its cookies on ${top}?`,
        detail:'This can help you sign in and lets the embedded site recognize you. Continuum remembers Allow or Deny for these two sites until you reset it in Settings → Storage & Data.'
      });
      return result.response === 2 ? null : result.response === 1;
    }, permissionDb);
  const onDownload = (event, item, contents) => [...tabs.values()].some(tab=>tab.scope && tab.view?.webContents === contents)
    ? event.preventDefault() : require('./browserContextMenu').download({ event, item, contents,
    owned: wc => [...tabs.values()].some(tab => tab.view?.webContents === wc), downloadsPath: require('electron').app.getPath('downloads') });
  profile.on('will-download', onDownload);
  const byContents = new Map();
  const notifyBlock = tab => {
    if (!window.isDestroyed()) window.webContents.send('browser-pane:changed', snapshot(tab));
  };
  const blocker = require('./browserAdBlock').installAdBlock(profile, PARTITION, permissionDb,
    id => byContents.get(id), notifyBlock, child => { if (tabs.get(child.id) === child) close(child.id); });
  window.once('closed', blocker.detach);
  const snapshot = tab => ({ agentOwner:tab.scope?.label ?? null, agentTask:tab.scope?.task ?? null, favicon:tab.favicon || null, adBlock:blocker.state(tab), id: tab.id, surround:tab.surround, active: selectedByChat.get(tab.sessionId) === tab.id, visible: !!tab.presented, sessionId: tab.sessionId, paused: tab.paused, lastAgentAt: tab.lastAgentAt || 0, lastOperation: tab.lastOperation || '', agentActive: !!tab.agentActive, viewport: tab.viewport, autoHeight: tab.autoHeight, zoom: tab.zoom || 1, url: tab.url, title: tab.title, loading: tab.loading, error: tab.error,
    hibernated: !tab.view, back: tab.view?.webContents?.navigationHistory.canGoBack() || false, forward: tab.view?.webContents?.navigationHistory.canGoForward() || false });
  const publish = tab => { if (tab.announcePopup || tabs.get(tab.id) !== tab) return; saveSoon(); if (!window.isDestroyed()) window.webContents.send('browser-pane:changed', snapshot(tab)); };
  const owned = id => wake(id);
  async function navigate(tab, value) {
    const request = Symbol(); tab.navigationRequest = request;
    const local = value.startsWith('file:') ? value : null;
    const url = local || browserUrl(value);
    if (local) {
      tab.title = path.basename(fileURLToPath(url));
      tab.favicon = null;
      tab.localHistory = true;
    }
    tab.url = url; tab.error = ''; tab.loading = true; publish(tab);
    try {
      const check = () => { if (tabs.get(tab.id) !== tab || tab.navigationRequest !== request) throw Object.assign(new Error('Navigation superseded or tab closed.'), {code:'ERR_ABORTED'}); };
      if (local) {
        const target = await localPreview(local); check();
        if (target !== local) (tab.localDocuments ??= new Map()).set(target.slice(target.lastIndexOf('#')),local);
        await tab.view.webContents.loadURL(target);
      } else if (tab.html !== undefined) {
        const { htmlPreviewDocument } = await import('../lib/htmlPreview.mjs'); check();
        const source = htmlPreviewDocument(tab.html, randomUUID());
        await tab.view.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(source));
      } else {
        const target = await resolveNavigation(url, tab.sessionId, tab.view.webContents, check, tab.commandId); check();
        try { await tab.view.webContents.loadURL(target.url); } catch (error) { target.cleanupFailedHandoff?.(); throw error; }
      }
    } catch (error) {
      if (tab.navigationRequest === request && tabs.has(tab.id) && error.code !== 'ERR_ABORTED' && error.errno !== -3) { tab.error = error.message || 'Could not load this page.'; tab.loading = false; publish(tab); }
    }
  }
  function create({ id, url, sessionId = null, deferLoad = false, html, commandId, dormant = false, fromAddressBar = false }, popup = null, scope = null, inheritedPartition = null) {
    if (scope && (scope.finished || ownedTabs(scope).length >= childTabLimit)) throw Error('Delegated browser tab limit reached. Close an unused tab first.');
    checkMaintenance();
    restore();
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || tabs.has(id)) throw new Error('Invalid or duplicate browser tab.');
    if (sessionId !== null && (typeof sessionId !== 'string' || !sessionId || sessionId.length > 160)) throw new Error('Invalid browser owner.');
    if (html !== undefined && (typeof html !== 'string' || Buffer.byteLength(html) > 1024 * 1024)) throw new Error('HTML preview must be at most 1 MiB.');
    if (commandId !== undefined && (typeof commandId !== 'string' || commandId.length > 160)) throw new Error('Invalid project command.');
    const target = popup && url === "about:blank" ? url
      : fromAddressBar === true && !popup && !scope ? addressBarUrl(url) : browserUrl(url);
    if (dormant) {
      const tab={id,sessionId,url:target,title:new URL(target).host,html,commandId,view:null,needsRestore:true,loading:false,error:'',viewport:{width:1280,height:900},autoHeight:true,zoom:1};
      tabs.set(id,tab); if (!selectedByChat.has(sessionId)) activate(sessionId,id); return snapshot(tab);
    }
    const partition = inheritedPartition || partitionFor(scope);
    const view = new WebContentsView({
      ...(popup?.options.webContents ? {webContents:popup.options.webContents} : {}),
      webPreferences: { ...popup?.options.webPreferences, partition, sandbox: true, contextIsolation: true,
      nodeIntegration: false, webSecurity: true, preload: path.join(__dirname, 'browserInputPreload.js'), backgroundThrottling: true } });
    view.setBackgroundColor('#303236');
    const tab = { id, view, sessionId, scope, partition, delegated:!!scope || !!inheritedPartition, agentActive:!!scope, opener: popup?.parent, transient: popup?.transient, ...(html !== undefined ? {html} : {}), commandId, paused: false, autoHeight: true, zoom: 1, epoch: 0, controlEpoch: 0, viewport: { width: 1280, height: 900 }, queue: Promise.resolve(), url: target, title: new URL(target).host, loading: true, error: '' };
    tabs.set(id, tab);
    if (!scope && !selectedByChat.has(sessionId)) activate(sessionId,id);
    window.contentView.addChildView(view); view.setBounds({ x: 0, y: 0, width: 1280, height: 900 }); view.setVisible(false);
    const wc = view.webContents;
    const contentsId = wc.id;
    byContents.set(contentsId, tab);
    wc.once('destroyed', () => { byContents.delete(contentsId); clearTimeout(tab.blockTimer); });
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
    const guard = (event, destination) => { try { browserUrl(destination); if (tab.html !== undefined) { delete tab.html; tab.commandId = undefined; } } catch { event.preventDefault(); } };
    wc.on('will-navigate', guard); wc.on('will-redirect', guard);
    wc.on('will-frame-navigate', event => { if (!allowBrowserFrame(event)) event.preventDefault(); });
    wc.setWindowOpenHandler(({ url, disposition, frameName, postBody }) => {
      if (tab.scope && (tab.paused || ownedTabs(tab.scope).length >= childTabLimit)) return {action:'deny'};
      if (window.isDestroyed() || storageMaintenance || tabs.get(id) !== tab) return {action:'deny'};
      try { if (url !== 'about:blank' && url) browserUrl(new URL(url).href); }
      catch { return {action:'deny'}; }
      // Chromium owns the navigation, POST data, named target and opener.
      return {action:'allow', outlivesOpener:true,
        overrideBrowserWindowOptions:{ webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,partition,preload:path.join(__dirname,'browserInputPreload.js')} },
        createWindow(options) {
          const childId = randomUUID();
          const foreground = !tab.scope && disposition !== 'background-tab' && !!tab.presented && selectedByChat.get(sessionId) === id && (!tab.agentActive || tab.paused);
          // A callback or POST target cannot be safely restored as a GET.
          const transient = !!postBody || !url || url === 'about:blank' || disposition === 'new-window'
            || (!!frameName && frameName.toLowerCase() !== '_blank');
          create({id:childId,sessionId,url:url || 'about:blank',deferLoad:true},{parent:id,options,transient},tab.scope,tab.delegated ? partition : null);
          const child = tabs.get(childId);
          child.automatedPage = tab.agentActive || tab.automatedPage;
          const announce = () => {
            delete child.announcePopup;
            if (tabs.get(childId) !== child || window.isDestroyed()) return;
            if (foreground) activate(sessionId,childId);
            window.webContents.send('browser-pane:changed',{...snapshot(child),opened:true,foreground});
          };
          // Check only the initial navigation chain, including about:blank
          // handoffs. Preserve Chromium's opener and POST semantics.
          if (!postBody) child.popupParent = contentsId;
          let pending = false;
          try { pending = !postBody && blocker.popupMatch(tab,url); }
          catch (error) { console.warn('Popup filter unavailable:',error.message); }
          if (pending) child.announcePopup = announce;
          else announce();
          return child.view.webContents;
        }};
    });
    // Script-initiated window.close() destroys the guest before the host tab.
    wc.once('destroyed', () => {
      if (tabs.get(id) === tab) setImmediate(() => {
        if (tabs.get(id) === tab) close(id);
      });
    });
    const updateIcon = async urls => {
      if (!/^https?:/.test(wc.getURL()) || localTab(tab)) return;
      const token = tab.iconRequest = Symbol();
      const icon = await siteIcon(wc,urls).catch(() => null);
      if (icon && token === tab.iconRequest && tabs.get(id) === tab) {
        tab.favicon = icon;
        publish(tab);
      }
    };
    wc.on('page-favicon-updated', (_event, urls) => updateIcon(urls));
    const location = (_event, url) => {
      const file = url.startsWith('file:') ? url : url.startsWith('data:') && tab.localDocuments?.get(url.slice(url.lastIndexOf('#')));
      if (file && tab.localHistory) {
        tab.url = file;
        tab.title = path.basename(fileURLToPath(file));
        tab.favicon = null;
        publish(tab);
        return;
      }
      try { tab.url = browserUrl(url);
      const key = `${tab.sessionId}:${tab.url}`, previous = visits.get(key);
      if (!tab.delegated && tab.html === undefined && !tab.transient) visits.set(key, {sessionId:tab.sessionId,url:tab.url,title:tab.title,count:(previous?.count || 0)+1,lastVisited:Date.now()});
    } catch {} publish(tab); };
    wc.on('did-frame-navigate', (_event,url) => { try { if (!tab.delegated) onSiteVisited(url); } catch(error) { console.warn('Could not record browser origin:',error.message); } });
    wc.on('did-navigate', (event,url) => {
      tab.pendingPage = null;
      if (url !== 'about:blank') {
        delete tab.popupParent;
        tab.announcePopup?.();
      }
      location(event,url);
    });
    wc.on('did-navigate-in-page', (event, url, main) => { if (main) location(event, url); });
    wc.on('page-title-updated', (_event, title) => { if (localTab(tab)) return; tab.title = String(title).slice(0, 160); const site = visits.get(`${tab.sessionId}:${tab.url}`); if (site) site.title = tab.title; publish(tab); });
    wc.on('did-start-navigation', (_event, url, inPlace, main) => {
      if (!main) return;
      if (!inPlace) {
        tab.pendingPage = url;
        view.setBackgroundColor(url.startsWith('data:text/html') && localTab(tab) ? '#ffffff' : '#303236');
        tab.blocked = 0;
        tab.iconRequest = null;
        const origin = /^https?:/.test(url) ? URL.parse(url)?.origin : null;
        if (origin !== tab.iconOrigin) tab.favicon = null;
        tab.iconOrigin = origin;
      }
      tab.appliedLayout = null; tab.fitRoom = null; tab.epoch++; tab.inspection = null; tab.shot = null;
    });
    wc.on('did-redirect-navigation', (_event,url,_inPlace,main) => { if (main) tab.pendingPage = url; });
    wc.on('did-start-loading', () => { tab.loading = true; tab.error = ''; publish(tab); });
    wc.on('dom-ready', () => {
      applyScrollbars(tab);
      blocker.cosmetic(tab).catch(() => {}); // Navigation can destroy the isolated world.
    });
    wc.on('did-stop-loading', () => {
      tab.pendingPage = null;
      if (!tab.iconRequest && !tab.favicon && /^https?:/.test(wc.getURL())) updateIcon([new URL('/favicon.ico',wc.getURL()).href]);
      scheduleFit(tab); tab.loading = false; sampleSurround(tab); publish(tab); });
    wc.on('did-fail-load', (_event, code, _description, _url, main) => { if (main && code !== -3 && !(code === -20 && tab.popupParent)) { tab.announcePopup?.(); tab.error = 'Could not load this page. Check the address and connection.'; tab.loading = false; publish(tab); } });
    wc.on('render-process-gone', () => { if (tab.scope) return close(tab.id); tab.error = 'This tab stopped. Reload to try again.'; tab.loading = false; view.setVisible(false); publish(tab); });
    if (!deferLoad) navigate(tab, target);
    scheduleSleep(tab);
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
      tab.shield.webContents.loadURL('data:text/html,' + encodeURIComponent(`<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}body{display:grid;place-items:center}.status{position:fixed;top:14px;left:50%;transform:translateX(-50%);padding:9px 16px;border-radius:24px;background:#151515;color:white;font:600 13px system-ui;box-shadow:0 4px 24px #0004;white-space:nowrap}button{opacity:0;border:1px solid #ffffff44;border-radius:24px;padding:12px 22px;background:#151515;color:white;font:600 14px system-ui;cursor:pointer;box-shadow:0 4px 24px #0004}body:hover button,button:focus-visible{opacity:1}</style><div class="status" role="status">${tab.scope ? tab.scope.label.replace(/[^\w .-]/g,'') : 'Agent'} is using the browser</div><button>Take control</button>`)).catch(() => {});
      wcBlur(tab);
    }
    if (tab.shield) { tab.shield.setBounds(tab.view.getBounds()); tab.shield.setVisible(locked); }
  }
  function wcBlur(tab) { if (tab.view.webContents.isFocused()) window.webContents.focus(); }
  function guestInput(sender, command) {
    for (const tab of tabs.values()) {
      if (sender === tab.shield?.webContents && command === 'takeover' && tab.agentActive && !tab.paused && tab.presented) { action({ id: tab.id, action: 'takeover' }); publish(tab); return; }
      if (sender === tab.view?.webContents && (!tab.agentActive || tab.paused) && ['zoom-in', 'zoom-out'].includes(command)) { action({ id: tab.id, action: command }); publish(tab); return; }
    }
  }
  function scheduleFit(tab) {
    clearTimeout(tab.fitTimer);
    tab.fitTimer = setTimeout(() => {
      if (tabs.get(tab.id) === tab && !tab.viewport) require('./browserAutomation').fitPage(tab).catch(() => {});
    }, 100);
  }
  function background(tab, overlay = false) {
    if (!tab.view) return;
    tab.presented = false; tab.shield?.setVisible(false);
    if (overlay) {
      // A transient HTML menu must not send the page through hide/wake or
      // change its viewport. Keep its compositor alive at identical size.
      clearTimeout(tab.sleepTimer); tab.sleepTimer = null;
      const size = window.getContentBounds(), old = tab.view.getBounds();
      const parked = { ...old, x: size.width + 1, y: 0 };
      if (JSON.stringify(old) !== JSON.stringify(parked)) tab.view.setBounds(parked);
      if (!tab.view.getVisible()) tab.view.setVisible(true);
      return;
    }
    scheduleSleep(tab);
    if (tab.agentActive || tab.previewCapturing) {
      // Keep an active background page renderable outside the clipped window.
      // It never opens the pane or overlays user content.
      const size = window.getContentBounds(), old = tab.view.getBounds();
      const next = { x: size.width + 1, y: 0, width: tab.viewport?.width || old.width, height: tab.viewport?.height || old.height };
      if (JSON.stringify(old) !== JSON.stringify(next)) tab.view.setBounds(next);
      if (!tab.view.getVisible()) tab.view.setVisible(true);
    } else if (tab.view.getVisible()) tab.view.setVisible(false);
  }
  function sampleSurround(tab) {
    clearTimeout(tab.colorTimer);
    if (!tab.presented || !tab.inset || tab.loading) return;
    const epoch = tab.epoch;
    tab.colorTimer = setTimeout(async () => {
      const current = () => tabs.get(tab.id) === tab && tab.presented && tab.inset && tab.epoch === epoch;
      if (!current()) return;
      try {
        const {width,height} = tab.view.getBounds();
        const image = await tab.view.webContents.capturePage({x:0,y:0,width,height});
        if (!current() || image.isEmpty()) return;
        // Group nearby colors, then average only the most common group.
        const pixels = image.resize({width:48,height:48,quality:'good'}).toBitmap();
        const groups = new Map();
        let best;
        for (let i=0; i<pixels.length; i+=4) {
          const b=pixels[i], g=pixels[i+1], r=pixels[i+2];
          const key = (r>>4)*256 + (g>>4)*16 + (b>>4);
          const group = groups.get(key) || {n:0,r:0,g:0,b:0};
          group.n++; group.r+=r; group.g+=g; group.b+=b;
          groups.set(key,group);
          if (!best || group.n>best.n) best=group;
        }
        if (!best) return;
        const color = 'rgb(' + [best.r,best.g,best.b].map(v=>Math.round(v/best.n)).join(', ') + ')';
        if (color !== tab.surround) { tab.surround=color; publish(tab); }
      } catch { /* Guest closed or changed during capture. */ }
    }, 180);
  }
  function present({ id, selectedId, sessionId, bounds, hidden = false, overlay = false }) {
    restore();
    const selection = selectedId || (!hidden ? id : null);
    if (selection) {
      const target = tabs.get(selection);
      if (!target) { presentationKey=null; for(const tab of tabs.values()) background(tab); return; }
      if (sessionId !== undefined && target.sessionId !== sessionId) throw new Error('This browser tab belongs to another chat.');
      activate(target.sessionId, selection); saveSoon();
    }
    // During reload/dock mounting there may be no measured website surface yet.
    // Hide native content until the next resize report, without loading a page.
    if (!hidden && id) {
      if (bounds && !['x','y','width','height'].every(key=>Number.isFinite(bounds[key]))) throw new Error('Invalid browser bounds.');
      if (!bounds || bounds.width <= 0 || bounds.height <= 0) hidden = true;
    }
    const nextKey = JSON.stringify([hidden ? null : id, hidden, overlay, hidden ? null : bounds, window.webContents.getZoomFactor(), tabs.get(id)?.viewport, tabs.get(id)?.autoHeight, tabs.get(id)?.error]);
    if (presentationKey === nextKey) return;
    presentationKey = nextKey;
    for (const tab of tabs.values()) if (hidden || tab.id !== id) background(tab, overlay && tab.id === selection);
    if (hidden || !id) return;
    const tab = owned(id);
    if (tab.error) return;
    if (tab.needsRestore) { tab.needsRestore = false; navigate(tab, tab.url); }
    const size = window.getContentBounds(), zoom = window.webContents.getZoomFactor();
    let x = Math.max(0, Math.min(size.width, Math.round(bounds.x * zoom))), y = Math.max(0, Math.min(size.height, Math.round(bounds.y * zoom)));
    let width = Math.max(0, Math.min(size.width - x, Math.round(bounds.width * zoom))), height = Math.max(0, Math.min(size.height - y, Math.round(bounds.height * zoom)));
    if (!width || !height) return;
    tab.surface = {width,height};
    if (tab.viewport && !tab.autoHeight) {
      const scale = Math.min(1,width/tab.viewport.width,height/tab.viewport.height);
      width = Math.round(tab.viewport.width * scale);
      height = Math.round(tab.viewport.height * scale);
      x += Math.round((tab.surface.width-width)/2);
      y += Math.round((tab.surface.height-height)/2);
    }
    tab.inset = width < tab.surface.width || height < tab.surface.height;
    const previous = tab.view.getBounds();
    if (previous.width !== width || previous.height !== height) { tab.epoch++; tab.shot = null; }
    if (JSON.stringify(previous) !== JSON.stringify({ x, y, width, height })) tab.view.setBounds({ x, y, width, height });
    clearTimeout(tab.sleepTimer); tab.sleepTimer=null;
    tab.presented = true; tab.view.setVisible(true);
    if (tab.viewport) require('./browserAutomation').presentation(tab).catch(() => {});
    shield(tab);
    if (!tab.viewport) scheduleFit(tab);
    sampleSurround(tab);
  }
  function close(id) {
    const tab = tabs.get(id); if (!tab) return;
    clearTimeout(tab.fitTimer); clearTimeout(tab.sleepTimer);
    tabs.delete(id);
    if (tab.scope) detach(tab);
    cleanPartition(tab.partition);
    const chat = tab.sessionId;
    const order = (recent.get(chat) || []).filter(other=>tabs.has(other));
    if (order.length) recent.set(chat,order); else recent.delete(chat);
    const wasActive = selectedByChat.get(chat) === id;
    if (wasActive) {
      const next = order[0] || [...tabs.values()].find(other=>other.sessionId===chat && !other.scope)?.id;
      if (next) activate(chat,next); else selectedByChat.delete(chat);
    }
    saveSoon();
    if (!tab.announcePopup && !window.isDestroyed()) window.webContents.send('browser-pane:changed',
      {id,sessionId:chat,closed:true,wasActive,nextId:selectedByChat.get(chat)});
    if (!tab.view) return;
    if (tab.shield) { window.contentView.removeChildView(tab.shield); tab.shield.webContents.close(); }
    tab.epoch++; tab.paused = true; tab.cancel?.();
    if (!window.isDestroyed()) window.contentView.removeChildView(tab.view);
    if (tab.view.webContents && !tab.view.webContents.isDestroyed()) tab.view.webContents.close({waitForBeforeUnload:false});
  }
  function action({ id, action, url, width, height, preference }) {
    checkMaintenance();
    const tab = owned(id), wc = tab.view.webContents;
    if (action === 'ad-block') {
      blocker.toggle(tab, preference);
      for (const item of tabs.values()) notifyBlock(item);
      return snapshot(tab);
    }
    if (['navigate','reload','back','forward','takeover'].includes(action)) tab.automatedPage = false;
    if (tab.agentActive && !['takeover', 'resume', 'external', 'zoom-in', 'zoom-out', 'zoom-reset'].includes(action)) { tab.paused = true; tab.controlEpoch++; tab.cancel?.(); }
    if (action === 'takeover' && tab.scope && wc.debugger?.isAttached())
      wc.debugger.sendCommand('Page.setInterceptFileChooserDialog',{enabled:false}).catch(()=>{});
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
      if (width === null) { tab.viewport = null; tab.metricsKey = null; tab.fitRoom = null; tab.appliedLayout = null; }
      else { if (!Number.isInteger(width) || !Number.isInteger(height) || width < 240 || height < 240 || width > 2560 || height > 2560) throw new Error('Viewport dimensions must be integers from 240 to 2560.'); tab.fitScale = null; wc.setZoomFactor(1); tab.viewport = { width, height }; }
      tab.epoch++; tab.shot = null; tab.inspection = null;
      if (!tab.viewport) scheduleFit(tab);
    }
    else if (action === 'navigate') {
      const address = addressBarUrl(url);
      tab.transient = false; delete tab.html; tab.commandId = undefined;
      navigate(tab, address);
    }
    else if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === 'reload') { tab.error = ''; navigate(tab, tab.url); }
    else if (action === 'stop') wc.stop();
    else if (action === 'external') return openExternal(browserUrl(tab.url));
    shield(tab);
    return snapshot(tab);
  }
  function dispose() { saveNow(); restoring = true; for (const id of [...tabs.keys()]) close(id); restoring = false; restorePending = !!(storagePath || persistence); presentationKey = null; clearTimeout(saveTimer); }
  window.once('closed', () => profile.removeListener('will-download', onDownload));
  function list({ sessionId }) { restore(); return [...tabs.values()].filter(tab => tab.sessionId === sessionId && !tab.announcePopup).map(snapshot); }
  async function agent(args, { sessionId, scope = null, signal, retainControl = false, validate = () => {} }) {
    checkMaintenance();
    restore();
    require('./tools/browserTool').validate(args);
    if (!sessionId) throw new Error('Browser tools require an owning chat.');
    validate(); signal?.throwIfAborted();
    if (scope && (scope.finished || scope.sessionId !== sessionId)) throw Error('Invalid browser assignment.');
    if (args.operation === 'tabs') return { success:true,
      active_tab_id:(scope ? scope.active : selectedByChat.get(sessionId)) || null,
      tabs:list({sessionId}).filter(item=>!localTab(item) && (!scope || tabs.get(item.id)?.scope === scope))
        .map(({adBlock,favicon,...info})=>info) };
    if (scope && scope.profile !== 'workspace_worker' && ['open','navigate'].includes(args.operation)) {
      const target = browserUrl(args.url);
      if (!scope.origin || new URL(target).origin !== scope.origin) require('./tools/webSearch').publicWebUrl(target);
    }
    if (scope && args.operation === 'handoff') throw Error('Only the parent can request handoff.');
    let tab;
    if (args.operation === 'open') {
      if (scope) {
        scope.finish = () => finish(scope);
        await slots.enter(scope,signal);
      }
      try {
        validate(); signal?.throwIfAborted();
        const result = create({ id: randomUUID(), url: args.url, sessionId, deferLoad: true },null,scope);
        tab = owned(result.id);
        if (scope) window.webContents.send('browser-pane:changed',{...result,opened:true,foreground:false});
      } finally { if (scope && !ownedTabs(scope).length) slots.leave(scope); }
    } else {
      const existing=tabs.get(args.tab_id);
      if (existing && existing.sessionId !== sessionId) throw new Error('This browser tab belongs to another chat.');
      if (args.operation === 'handoff') {
        if (!existing?.scope || existing.paused || existing.pendingJobs) throw Error('Handoff requires an idle delegated tab.');
        detach(existing); existing.agentActive=false; existing.controlEpoch++; shield(existing); publish(existing);
        return {success:true,tab_id:existing.id};
      }
      if ((existing?.scope || null) !== scope) throw Error('This browser tab belongs to another agent.');
      tab = owned(args.tab_id);
    }
    if (scope) scope.active = tab.id;
    if (localTab(tab)) throw Error('Local file previews are available only to the user.');
    if (tab.localHistory && ['back','forward'].includes(args.operation)) {
      const history = tab.view.webContents.navigationHistory;
      const index = history.getActiveIndex() + (args.operation === 'back' ? -1 : 1);
      if (index >= 0 && index < history.length() && /^(file|data):/.test(history.getEntryAtIndex(index).url)) {
        throw Error('Local file previews are available only to the user.');
      }
    }
    const admittedEpoch = tab.controlEpoch;
    tab.pendingJobs=(tab.pendingJobs||0)+1;
    // The parent and a shared-login worker can both use the persistent profile.
    // Serialize input there without delaying inspections or isolated agents.
    const sharedInput = tab.partition === PARTITION && require('./tools/browserTool').mutating.includes(args.operation);
    const ready = sharedInput ? Promise.allSettled([tab.queue,sharedInteraction]) : tab.queue.catch(()=>{});
    const job = ready.then(async () => {
      let cancelled = false, timer, interrupt;
      const interrupted = new Promise((_resolve, reject) => { interrupt = reject; });
      const check = () => {
        signal?.throwIfAborted(); validate(); checkMaintenance();
        if (cancelled || (tab.scope || null) !== scope || tab.paused || localTab(tab) || !tabs.has(tab.id) || admittedEpoch !== tab.controlEpoch) throw Object.assign(new Error('Browser control interrupted. The user must allow agent control before retrying.'), { code: 'BROWSER_CONTROL_INTERRUPTED' });
      };
      // Cancellation is local to the owning tab; never closes persistent pages.
      const stop = () => { cancelled = true; if (!tab.view.webContents?.isDestroyed()) tab.view.webContents?.stop(); interrupt(Object.assign(new Error('Browser action cancelled or control taken by the user.'), { code: 'BROWSER_CONTROL_INTERRUPTED' })); };
      // A takeover changes epoch even while a request is waiting in this tab's queue.
      if (tab.paused || admittedEpoch !== tab.controlEpoch) throw Object.assign(new Error('Browser control is with the user. Wait until the user allows agent control.'), { code: 'BROWSER_CONTROL_INTERRUPTED' });
      tab.cancel = stop; signal?.addEventListener('abort', stop, { once: true });
      timer = setTimeout(stop, 30000); timer.unref?.();
      tab.lastAgentAt = Date.now(); tab.lastOperation = args.operation;
      if (['open','navigate'].includes(args.operation) || tab.needsRestore) tab.automatedPage = true;
      tab.agentActive = true; shield(tab); tab.view.webContents.setBackgroundThrottling(false); if (!tab.presented) background(tab); publish(tab);
      const work = async () => {
        check();
        if (scope && scope.profile !== 'workspace_worker') {
          const wc = tab.view.webContents;
          const qa = scope.origin && new URL(wc.getURL() || 'about:blank').origin === scope.origin;
          if (!qa && require('./tools/browserTool').mutating.includes(args.operation)) {
            if (args.operation !== 'click' || !args.ref || !tab.inspection || tab.inspection.id !== args.snapshot_id)
              throw Error('Only inspected links are interactive outside the designated QA origin.');
            const url = await require('./browserPage').world(wc,
              `__continuumBrowser.link(${JSON.stringify(args.ref)},${JSON.stringify(tab.inspection.documentId)})`);
            check();
            require('./tools/webSearch').publicWebUrl(url);
            args = {operation:'navigate',url};
          }
        }
        if (!['open', 'navigate'].includes(args.operation) && !tab.presented && tab.viewport) { await require('./browserAutomation').viewport(tab, tab.viewport.width, tab.viewport.height, 1); check(); }
        if (tab.needsRestore && !['open','navigate','close'].includes(args.operation)) { tab.needsRestore = false; await navigate(tab, tab.url); check(); }
        if (args.operation === 'close') { tab.cancel = null; close(tab.id); return { success: true, closed: tab.id }; }
        if (['open', 'navigate'].includes(args.operation)) {
          const target = await resolveNavigation(browserUrl(args.url), sessionId, tab.view.webContents, check); check();
          try {
            tab.loading = true; tab.error = ''; publish(tab);
            await tab.view.webContents.loadURL(target.url); check();
            if (tab.viewport && !tab.presented) { await require('./browserAutomation').viewport(tab, tab.viewport.width, tab.viewport.height, 1); check(); }
          } catch (error) { target.cleanupFailedHandoff?.(); throw error; }
          return await require('./browserAutomation').perform(tab, { ...args, operation: 'inspect' }, check, publish);
        }
        return await require('./browserAutomation').perform(tab, args, check, publish);
      };
      try { return await Promise.race([work(), interrupted]); } finally {
        clearTimeout(timer); signal?.removeEventListener('abort', stop); if (tab.cancel === stop) tab.cancel = null;
        tab.agentActive = retainControl && admittedEpoch === tab.controlEpoch && !signal?.aborted && !tab.paused; if (tabs.has(tab.id)) { shield(tab); if (!tab.previewCapturing) tab.view.webContents.setBackgroundThrottling(true); if (!tab.presented && !tab.previewCapturing) tab.view.setVisible(false); publish(tab); }
      }
    });
    tab.queue = job;
    if (sharedInput) sharedInteraction = job.catch(()=>{});
    try { return await job; }
    catch (error) {
      if (scope && args.operation === 'open' && !tab.paused && tab.scope === scope) close(tab.id);
      throw error;
    } finally { tab.pendingJobs--; }
  }
  async function frame({ id, sessionId, force = false, overlayPreview = false }) {
    const tab = tabs.get(id);
    if (!tab) return null;
    if (tab.sessionId !== sessionId) throw new Error('This browser tab belongs to another chat.');
    if (!tab.view) return null;
    if (overlayPreview) {
      if (!tab.presented) return null;
      try {
        // Device emulation can make capturePage() default to the logical
        // viewport, larger than the displayed native view. Capture only the
        // visible surface to avoid scaling the already-fitted page twice.
        const { width, height } = tab.view.getBounds();
        const image = await tab.view.webContents.capturePage({ x: 0, y: 0, width, height });
        return image.isEmpty() ? null : { url: image.toDataURL(),
          width: width/tab.surface.width, height: height/tab.surface.height };
      } catch { return null; }
    }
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
  return { cookieChoices, storageReadLocal: (wc,origin) => {
      const tab=[...tabs.values()].find(item=>item.view?.webContents===wc);
      if(!tab) return Promise.reject(new Error('Website closed.'));
      const job=tab.queue.catch(()=>{}).then(async()=>{
        if(wc.isDestroyed()) throw new Error('Website closed.');
        let attached=false, timer;
        try {
          if(!wc.debugger.isAttached()) {wc.debugger.attach('1.3');attached=true;}
          const {entries}=await Promise.race([wc.debugger.sendCommand('DOMStorage.getDOMStorageItems',{storageId:{securityOrigin:origin,isLocalStorage:true}}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Local storage measurement timed out.')),4000);})]);
          return entries;
        } finally {clearTimeout(timer);if(attached&&!wc.isDestroyed()&&wc.debugger.isAttached())wc.debugger.detach();}
      });
      tab.queue=job.catch(()=>{}); return job;
    }, storageContents: () => [...tabs.values()].filter(tab=>tab.view && tab.partition === PARTITION).map(tab => tab.view.webContents),
    updateLimits(settings) {
      childTabLimit = settings.childTabLimit;
      slots.resize(settings.browserConcurrency);
    },
    storageMaintenance: value => { if (value && [...tabs.values()].some(tab=>tab.agentActive)) throw new Error('Finish or stop browser tasks before clearing website data.'); storageMaintenance=value; },
    endRun: sessionId => { for (const tab of tabs.values()) if (!tab.scope && tab.view && tab.sessionId === sessionId) {
      tab.controlEpoch++; tab.cancel?.(); tab.agentActive = false; shield(tab); clearTimeout(tab.sleepTimer); tab.sleepTimer=null; scheduleSleep(tab); publish(tab);
    } },
    hasTab: id => tabs.has(id),
    canHibernate: ({sessionId}) => !sessionBusy(sessionId) && ![...tabs.values()].some(tab=>tab.sessionId===sessionId && (tab.agentActive || tab.pendingJobs || tab.previewCapturing)),
    lifecycle: ({delayMs}) => { if (![0,60000,300000,900000,1800000].includes(delayMs)) throw new Error('Invalid hibernation delay.'); sleepDelay=delayMs; for(const tab of tabs.values()){clearTimeout(tab.sleepTimer);tab.sleepTimer=null;scheduleSleep(tab);} },
    history: ({sessionId}) => { restore(); return [...visits.values()].filter(site => site.sessionId === sessionId).sort((a,b) => b.lastVisited-a.lastVisited).slice(0,24); }, create, present, list, agent, frame, guestInput, shortcuts, theme, close: input => close(input.id), action, dispose };
}
function attach(window) {
  require('./workPanelTerminal').attach(window);
  const { ipcMain, WebContentsView, session, shell, app } = require('electron');
  const persistence = require('./workPanelStore').createWorkPanelStore(require('./db').db);
  const db = require('./db').db;
  db.prepare('CREATE TABLE IF NOT EXISTS browser_storage_origins (origin TEXT PRIMARY KEY, last_visited INTEGER NOT NULL)').run();
  const recordOrigin = value => { const origin = require('./browserStorage').originOf(value); if(origin) db.prepare('INSERT INTO browser_storage_origins(origin,last_visited) VALUES (?,?) ON CONFLICT(origin) DO UPDATE SET last_visited=excluded.last_visited').run(origin,Date.now()); };
  const {browserConcurrency,childTabLimit} = require('./configManager').getAppSettings();
  const service = createBrowserPane({ browserConcurrency, childTabLimit, permissionDb:db, isSessionBusy: sessionId => require('./engineManager').activeStreams.has(sessionId) || require('./mcpManager').activeRuns.has(sessionId) || require('./workPanelSideChat').isSessionBusy(sessionId), onSiteVisited: recordOrigin, persistence, window, WebContentsView, session, storagePath: path.join(app.getPath('userData'), 'browser-tabs.json'), openExternal: url => shell.openExternal(url), resolveNavigation: async (url, sessionId, wc, check, commandId) => {
    check();
    const { isLocalPreviewUrl } = await import('../lib/previewRequests.mjs');
    if (!isLocalPreviewUrl(url) || !require('./toolPermissions').sessionProject(sessionId)?.root_path) return { url };
    const previews = require('./previewIpc').createHandlers();
    let target;
    if (commandId) {
      const status = await previews['session:preview-status']({sessionId,commandId});
      if (status.status !== 'ready') throw new Error('The project preview is not ready.');
      const input = new URL(url), base = new URL(status.url);
      if (input.origin !== base.origin) throw new Error('Project preview does not match the selected command.');
      target = {url:input.href,commandId};
    } else target = await previews.resolveTarget(url, sessionId);
    if (target.commandId) {
      try { await previews.authenticateBrowser(sessionId, target.commandId, cookie => { check(); return wc.session.cookies.set(cookie); }); }
      catch (error) { target.cleanupFailedHandoff?.(); throw error; }
    }
    return target;
  } });
  service.layout = input => persistence.layout(input);
  const storage = require('./browserStorage').createBrowserStorage({profile:session.fromPartition(PARTITION), WebContentsView,
    knownSites:()=>[...(persistence.readBrowser()?.visits || []),...db.prepare('SELECT origin AS url,last_visited AS lastVisited FROM browser_storage_origins').all()],
    contents:service.storageContents, readLocal:service.storageReadLocal, maintenance:service.storageMaintenance});
  service.storageInspect = async () => ({...await storage.inspect(), cookieChoices:service.cookieChoices.list()});
  service.resetCookieChoice = input => {
    service.cookieChoices.reset(input);
    return service.cookieChoices.list();
  }; service.storageClear = storage.clear;
  attachedService = service;
  const input = (event, command) => { if (event.senderFrame === event.sender.mainFrame) service.guestInput(event.sender, command); };
  ipcMain.on('browser-pane:input', input);
  window.once('closed', () => ipcMain.removeListener('browser-pane:input', input));
  for (const name of ['create', 'present', 'close', 'action', 'list', 'frame', 'shortcuts', 'theme', 'history', 'layout', 'storageInspect', 'storageClear', 'resetCookieChoice', 'canHibernate', 'lifecycle']) ipcMain.handle(`browser-pane:${name}`, (event, input) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unauthorized browser request.');
    const data = input || {};
    if (['action', 'close'].includes(name) && data.sessionId !== undefined && !service.list({ sessionId: data.sessionId }).some(tab => tab.id === data.id)) { if (name === 'close' && !service.hasTab(data.id)) return; throw new Error('This browser tab is no longer available in this chat.'); }
    return service[name](data);
  });
  window.webContents.on('did-start-navigation', (_event, _url, inPlace, main) => { if (main && !inPlace) service.dispose(); });
  window.once('close', () => service.dispose());
  window.once('closed', () => { if (attachedService === service) attachedService = null; for (const name of ['create', 'present', 'close', 'action', 'list', 'frame', 'shortcuts', 'theme', 'history', 'layout', 'storageInspect', 'storageClear', 'resetCookieChoice', 'canHibernate', 'lifecycle']) ipcMain.removeHandler(`browser-pane:${name}`); });
}
module.exports = { updateLimits: settings => attachedService?.updateLimits(settings), endRun: sessionId => attachedService?.endRun(sessionId), browserUrl, createBrowserPane, attach, getService: () => { if (!attachedService) throw new Error('Built-in browser requires the running Continuum desktop app.'); return attachedService; } };
