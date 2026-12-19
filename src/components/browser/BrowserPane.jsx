import useHibernationDelay from "../../hooks/useHibernationDelay.js";
import {LuMessageCirclePlus} from 'react-icons/lu';
import React, { useCallback, useEffect, useRef, useState, useContext, useSyncExternalStore } from 'react';
import { FiArrowLeft, FiArrowRight, FiRefreshCw, FiX, FiPlus, FiExternalLink, FiMaximize2, FiMinimize2, FiSliders, FiCheck, FiUnlock, FiLock, FiCompass, FiHome, FiTerminal } from 'react-icons/fi';
import { useTabs } from '../../context/TabContext.jsx';
import '../tabBar.css';
import { TextField } from '../FormControls.jsx';
import './browserPane.css';
import WorkPanelHome from './WorkPanelHome.jsx';
import WorkTerminal from './WorkTerminal.jsx';
import WorkSideChat from './WorkSideChat.jsx';
import { getTabShortcut } from '../../lib/tabShortcuts.mjs';
import { matchShortcut, shortcutBinding, readShortcuts } from '../../lib/keyboardShortcuts.mjs';
import { createBrowserLayoutStore } from '../../lib/browserLayoutState.mjs';
import { BrowserContext } from './BrowserContext.jsx';

export default function BrowserPane({ children, docked = false }) {
  const { activeTab, updateTab } = useTabs();
  const sessionId = activeTab?.view === 'chat' ? activeTab.sessionId : null;
  const [panelModelControls,setPanelModelControls]=useState(null);
  const [dockActive, setDockActive] = useState(false);
  const [layoutStore] = useState(() => { let storage; try { storage = window.localStorage; } catch {} return createBrowserLayoutStore(storage, window.continuumBrowser?.layout); });
  const layoutEntry = layoutStore.forSession(sessionId || `tab:${activeTab?.id || 'none'}`);
  const { open, expanded, width, showControls, showNavigation, home, activeTool, activeTerminalId, activeSideChatId, tabOrder = [] } = useSyncExternalStore(layoutEntry.subscribe, layoutEntry.getSnapshot);
  const setTool = useCallback(value => layoutEntry.set('activeTool',value),[layoutEntry]);
  const setTerminalId = useCallback(value => layoutEntry.set('activeTerminalId',value),[layoutEntry]);
  const rememberTab = useCallback(id => layoutEntry.set('tabOrder',previous => (previous||[]).includes(id) ? previous : [...(previous||[]),id]),[layoutEntry]);
  const [sideChats,setSideChats]=useState([]);
  const updateSideChat=useCallback(tab=>setSideChats(items=>items.some(item=>item.id===tab.id)?items.map(item=>item.id===tab.id?tab:item):[...items,tab]),[]);
  const [allTerminals,setTerminals] = useState([]);
  const setHome = useCallback(value => layoutEntry.set('home', value), [layoutEntry]);
  const setOpen = useCallback(value => layoutEntry.set('open', value), [layoutEntry]);
  const setExpanded = useCallback(value => layoutEntry.set('expanded', value), [layoutEntry]);
  const setWidth = useCallback(value => layoutEntry.set('width', value), [layoutEntry]);
  const setShowControls = useCallback(value => layoutEntry.set('showControls', value), [layoutEntry]);
  const setShowNavigation = useCallback(value => layoutEntry.set('showNavigation', value), [layoutEntry]);
  const [allTabs, setTabs] = useState([]), [selectedByChat, selectByChat] = useState({});
  const [address, setAddress] = useState(''), [notices, setNotices] = useState({});
  const notice = notices[sessionId] || '';
  const setNotice = useCallback(value => setNotices(previous=>({...previous,[sessionId]:String(value).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")})),[sessionId]);
  const sleepDelay = useHibernationDelay();
  useEffect(()=>{api?.lifecycle?.({delayMs:sleepDelay}).catch(()=>{});},[sleepDelay]);
  const [presentationNotices, setPresentationNotices] = useState({});
  const presentationNotice = presentationNotices[sessionId] || '';
  const setPresentationNotice = useCallback(value=>setPresentationNotices(previous=>({...previous,[sessionId]:String(value).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")})),[sessionId]);
  const [viewportWidth, setViewportWidth] = useState(1280), [viewportHeight, setViewportHeight] = useState(900);
  const visible = open && (!docked || dockActive);
  const commandRef = useRef(null), paneRef = useRef(null), addressRef = useRef(null);
  const tabStrip = useRef(null);
  useEffect(() => {
    const element = tabStrip.current;
    if (!element) return;
    const handleWheel = event => {
      if (event.ctrlKey || event.shiftKey || event.deltaX !== 0) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientWidth : 1;
      const previous = element.scrollLeft;
      element.scrollLeft += event.deltaY * unit;
      if (element.scrollLeft !== previous) event.preventDefault();
    };
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, [visible, sessionId, dockActive]);
  const lastPresentation = useRef(null);
  const surface = useRef(null), selection = useRef(null), pending = useRef(new Set()), owner = useRef(sessionId);
  owner.current = sessionId;
  const api = window.continuumBrowser;
  useEffect(() => {
    let previous;
    const sync = () => {
      const style = getComputedStyle(document.documentElement);
      const colors = { thumb: style.getPropertyValue('--scrollbar-thumb').trim() || style.getPropertyValue('--border').trim(),
        hover: style.getPropertyValue('--accent-hover').trim() || style.getPropertyValue('--accent').trim(), accent: style.getPropertyValue('--accent').trim() };
      const key = JSON.stringify(colors);
      if (key !== previous) { previous = key; api?.theme?.(colors).catch(() => {}); }
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {attributes:true});
    return () => observer.disconnect();
  }, [api]);
  const tabs = allTabs.filter(tab => tab.sessionId === sessionId);
  const selected = tabs.some(tab => tab.id === selectedByChat[sessionId]) ? selectedByChat[sessionId] : tabs[0]?.id || null;
  const select = id => { setTool('browser'); rememberTab(id); setHome(false); selectByChat(previous => ({ ...previous, [sessionId]: id })); };
  selection.current = selected;
  const terminals = allTerminals.filter(tab=>tab.sessionId===sessionId);
  const terminal = activeTool==='terminal' ? terminals.find(tab=>tab.id===activeTerminalId) : null;
  const sideChat=activeTool==='sidechat'?sideChats.find(tab=>tab.sessionId===sessionId&&tab.id===activeSideChatId):null;
  const active = activeTool!=='browser' ? null : tabs.find(tab => tab.id === selected);
  const panelTabs = [...tabs,...terminals,...sideChats.filter(tab=>tab.sessionId===sessionId)].sort((a,b)=>{const x=tabOrder.indexOf(a.id),y=tabOrder.indexOf(b.id);return (x<0?100000:x)-(y<0?100000:y);});
  const selectTerminal = id => {setTool('terminal');setTerminalId(id);rememberTab(id);setHome(false);};
  const selectSideChat=id=>{setTool('sidechat');layoutEntry.set('activeSideChatId',id);rememberTab(id);setHome(false);};
  const newSideChat=async()=>{try{const tab=await window.workSideChat.create({sessionId,modelId:activeTab?.modelId});updateSideChat(tab);selectSideChat(tab.id);setNotice('');}catch(error){setNotice(error.message);}};
  useEffect(()=>{if(!sessionId||!visible||!window.workSideChat){setSideChats([]);return;}let live=true;window.workSideChat.list({sessionId}).then(items=>{if(live)setSideChats(previous=>[...previous.filter(tab=>tab.sessionId!==sessionId),...items]);}).catch(error=>setNotice(error.message));return()=>{live=false;};},[sessionId,visible]);
  const selectPanelTab=tab=>{if(tab.kind==='terminal')selectTerminal(tab.id);else if(tab.kind==='sidechat')selectSideChat(tab.id);else select(tab.id);};
  const newTerminal = async () => {try {setNotice('');const tab=await window.workTerminal.create({sessionId,projectId:activeTab?.projectId||null,modelId:activeTab?.modelId||null});if(activeTab?.id)updateTab?.(activeTab.id,{saved:true});setTerminals(items=>items.some(item=>item.id===tab.id)?items.map(item=>item.id===tab.id?tab:item):[...items,tab]);selectTerminal(tab.id);}catch(error){setNotice(error.message);}};
  useEffect(()=>{
    if(!sessionId||!visible||!window.workTerminal)return;let live=true;
    window.workTerminal.list({sessionId}).then(items=>{if(live)setTerminals(previous=>[...previous.filter(tab=>tab.sessionId!==sessionId),...items]);}).catch(error=>setNotice(error.message));
    const off=window.workTerminal.subscribe(event=>{if(event.type==='data')return;if(event.type==='closed')setTerminals(items=>items.filter(item=>item.id!==event.id));else if(event.type==='changed')setTerminals(items=>items.some(item=>item.id===event.id)?items.map(item=>item.id===event.id?event:item):[...items,event]);});
    return()=>{live=false;off();};
  },[sessionId,visible]);
  const update = useCallback(tab => setTabs(items => tab.closed ? items.filter(item => item.id !== tab.id) : items.some(item => item.id === tab.id) ? items.map(item => item.id === tab.id ? { ...item, ...tab } : item) : [...items, tab]), []);
  const add = useCallback(async (url = 'https://www.google.com', chat = owner.current, foreground = true, options = {}) => {
    if (!api) { setNotice('Browsing requires the Continuum desktop app.'); return; }
    if (!chat) { setNotice('Open a chat to browse.'); return; }
    setNotice('');
    const id = crypto.randomUUID(); pending.current.add(id);
    update({ id, sessionId: chat, url, title: 'New tab', loading: true, creating: true });
    if (foreground) { setTool('browser'); rememberTab(id); setHome(false); selectByChat(previous => ({ ...previous, [chat]: id })); }
    try { const tab = await api.create({ id, url, sessionId: chat, ...options }); if (pending.current.has(id)) { pending.current.delete(id); update({...tab,creating:false}); } else await api.close({ id, sessionId: chat }); }
    catch (error) { pending.current.delete(id); setTabs(items=>items.filter(tab=>tab.id!==id)); setNotice(error.message); if (owner.current === chat) setHome(true); }
  }, [api, update, setHome, setTool, rememberTab, setNotice]);
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    api?.list({ sessionId }).then(items => { if (live) { setTabs(previous => [...previous.filter(tab => tab.sessionId !== sessionId), ...items]); const selected = items.find(tab => tab.active); if (selected) selectByChat(previous => ({ ...previous, [sessionId]: selected.id })); } }).catch(error => setNotice(error.message));
    return () => { live = false; };
  }, [api, sessionId]);
  useEffect(() => {
    const toggle = () => setOpen(value => !value);
    window.addEventListener('continuum:toggle-browser', toggle);
    const requested = event => {
      const input = event.detail || {};
      const chat = input.sessionId || owner.current;
      if (chat !== owner.current) return;
      setOpen(true);
      add(input.url || 'https://continuum.invalid/html-preview', chat, true, input.html !== undefined ? { html: input.html } : input.commandId ? { commandId: input.commandId } : {});
    };
    window.addEventListener('continuum:open-browser',requested);
    const off = api?.subscribe(event => { if (event.type === 'shortcut') { if (event.sessionId === owner.current) commandRef.current?.(event.command); } else if (event.type === 'open') { const chat = event.sessionId || owner.current; if (chat === owner.current) { if (event.foreground) setOpen(true); add(event.url, chat, event.foreground === true); } } else update(event); });
    return () => { window.removeEventListener('continuum:toggle-browser', toggle); window.removeEventListener('continuum:open-browser',requested); off?.(); };
  }, [api, add, update, setOpen]);
  useEffect(() => { setAddress(active?.url || ''); }, [active?.url, selected]);
  useEffect(() => {
    if (active?.viewport) { setViewportWidth(active.viewport.width); setViewportHeight(active.viewport.height); }
  }, [active?.viewport?.width, active?.viewport?.height, selected]);
  useEffect(() => {
    let frame, live = true;
    const report = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = surface.current?.getBoundingClientRect();
        const measured = rect && ['x','y','width','height'].every(key => Number.isFinite(rect[key])) && rect.width > 0 && rect.height > 0;
        const hidden = !visible || home || activeTool!=='browser' || !active || active.creating || !measured || !!document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], .app-approval-toast');
        const input = { selectedId: active?.creating ? null : selection.current, id: hidden ? null : selection.current, hidden, sessionId: owner.current, bounds: !hidden && rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null };
        const key = JSON.stringify([input, active?.viewport, active?.error]);
        if (key === lastPresentation.current) return;
        lastPresentation.current = key;
        api?.present(input).then(() => { if (live) setPresentationNotice(''); }).catch(error => { if (!live) return; lastPresentation.current = null; setPresentationNotice(error.message); });
      });
    };
    const resize = new ResizeObserver(report); if (surface.current) resize.observe(surface.current);
    const dialogs = new MutationObserver(records => {
      const selector = 'dialog,[role="dialog"],[role="alertdialog"],.app-approval-toast';
      if (records.some(record => record.type === 'attributes' || [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 && (node.matches(selector) || node.querySelector(selector))))) report();
    }); dialogs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'aria-modal'] });
    window.addEventListener('resize', report); report();
    return () => { live = false; cancelAnimationFrame(frame); resize.disconnect(); dialogs.disconnect(); window.removeEventListener('resize', report); };
  }, [api, visible, selected, sessionId, active?.error, active?.creating, active?.viewport?.width, active?.viewport?.height, width, expanded, showControls, showNavigation, home, terminal?.id, sideChat?.id, activeTool]);
  const action = async (name, options = {}) => {
    setNotice('');
    if (!active) { if (name === 'navigate') await add(options.url); return; }
    try { const result = await api.action({ id: active.id, sessionId, action: name, ...options }); if (result?.id) update(result); }
    catch (error) { setNotice(error.message); }
  };
  const close = (id, restoreSelection = true) => {
    if(sideChats.some(tab=>tab.id===id)){window.workSideChat.close({id,sessionId}).then(()=>{setSideChats(items=>items.filter(tab=>tab.id!==id));if(restoreSelection&&activeSideChatId===id){const next=panelTabs.find(tab=>tab.id!==id);if(next)selectPanelTab(next);else setHome(true);}}).catch(error=>setNotice(error.message));return;}
    if(terminals.some(tab=>tab.id===id)){window.workTerminal.close({id,sessionId}).then(()=>{setTerminals(items=>items.filter(tab=>tab.id!==id));if(restoreSelection && activeTerminalId===id){const next=panelTabs.find(tab=>tab.id!==id);if(next)selectPanelTab(next);else setHome(true);}}).catch(error=>setNotice(error.message));return;}
    pending.current.delete(id); api?.close({ id, sessionId }).catch(error => setNotice(error.message)); setTabs(items => items.filter(tab => tab.id !== id)); };
  const startResize = event => {
    const target = event.currentTarget; target.setPointerCapture(event.pointerId);
    const move = e => setWidth(Math.max(320, Math.min(innerWidth - 280, innerWidth - e.clientX)));
    const finish = () => { target.removeEventListener('pointermove', move); target.removeEventListener('lostpointercapture', finish); };
    target.addEventListener('pointermove', move); target.addEventListener('lostpointercapture', finish);
  };
  commandRef.current = command => {
    if (command === 'browser') { setOpen(value => !value); return; }
    if (!visible) return;
    paneRef.current?.focus();
    if (command === 'back' || command === 'forward') { if (active?.[command]) action(command); }
    else if (command === 'new' || command === 'new-workspace') { setHome(true); }
    else if (command === 'close') { if(sideChat)close(sideChat.id);else if (terminal) close(terminal.id); else if (selected) close(selected); }
    else if (command === 'close-all') {setHome(true);for (const tab of panelTabs) close(tab.id,false);}
    else if (panelTabs.length && ['previous','next'].includes(command)) {
      const index = panelTabs.findIndex(tab => tab.id === (sideChat?.id||terminal?.id||selected));
      const next=panelTabs[(index + (command === 'previous' ? -1 : 1) + panelTabs.length) % panelTabs.length];
      selectPanelTab(next);
    }
  };
  useEffect(() => {
    const sync = () => {
      const overrides = readShortcuts();
      api?.shortcuts?.({ aliases: { next: !('next' in overrides), previous: !('previous' in overrides) }, bindings: Object.fromEntries(['new','new-workspace','close','close-all','previous','next','browser'].map(id => [id, shortcutBinding(id, overrides)])) }).catch(() => {});
    };
    const toggleKey = event => {
      if (event.defaultPrevented || event.target?.closest?.('[data-shortcut-recorder="true"]')) return;
      if (matchShortcut(event, ['browser'])) { event.preventDefault(); event.stopImmediatePropagation(); commandRef.current?.('browser'); }
    };
    sync(); window.addEventListener('continuum:shortcuts-changed',sync); window.addEventListener('keydown',toggleKey,true);
    return () => { window.removeEventListener('continuum:shortcuts-changed',sync); window.removeEventListener('keydown',toggleKey,true); };
  }, [api]);
  const browserKey = event => {
    if(event.target?.closest?.('[data-work-terminal],[data-work-side-chat]'))return;
    if (event.defaultPrevented || event.target?.closest?.('[data-shortcut-recorder="true"]')) return;
    const history = event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing && ['ArrowLeft','ArrowRight','<','>'].includes(event.key);
    const command = history ? (['ArrowLeft','<'].includes(event.key) ? 'back' : 'forward') : getTabShortcut(event);
    if (command) { event.preventDefault(); event.stopPropagation(); commandRef.current?.(command); }
  };
  const button = 'material-orb sk-icon-button material-fill sk-fill browser-pane-button';
  const browsing = allTabs.filter(tab => tab.agentActive).length;
  const reveal = useCallback((chat, id) => { if (owner.current !== chat) return; selectByChat(previous => ({ ...previous, [chat]: id })); setOpen(true);setTool('browser'); setHome(false); }, [setOpen, setHome, setTool]);
  const pane = <aside ref={paneRef} tabIndex={-1} onKeyDownCapture={browserKey} hidden={!visible} className={`browser-pane${expanded ? ' is-expanded' : ''}`} aria-label="Work panel" style={{ width: width ?? '40%' }}>
      {!expanded && <div role="separator" aria-label="Work panel width" aria-orientation="vertical" tabIndex={0} className="browser-pane-divider" onPointerDown={startResize} onKeyDown={event => { if (['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); setWidth(value => Math.max(320, Math.min(innerWidth - 280, (value ?? innerWidth * 0.4) + (event.key === 'ArrowLeft' ? 32 : -32)))); } }} />}
      <div className="browser-pane-tabs app-tabbar material-tabbar sk-toolbar">
        <button className={button} aria-label="Work panel home" aria-pressed={home || (!active && !terminal && !sideChat)} onClick={() => setHome(true)}><FiHome /></button>
        <div ref={tabStrip} className="browser-pane-tab-strip" role="tablist" aria-label="Browser tabs">
        {panelTabs.map(tab => <div className="browser-pane-tab app-page-tab" data-active={!home && tab.id === (sideChat?.id || terminal?.id || (active?selected:null))} key={tab.id}>
          <button className="material-tab-label" role="tab" aria-selected={!home && tab.id === (sideChat?.id || terminal?.id || (active?selected:null))} onClick={() => selectPanelTab(tab)} title={tab.title}>{tab.kind==='sidechat'?<LuMessageCirclePlus aria-hidden="true"/>:tab.kind==='terminal'?<FiTerminal aria-hidden="true"/>:tab.loading?'◌ ':''}{tab.title}</button>
          <button className="material-tab-close" title={tab.kind==='terminal'?'Close terminal and stop its shell and commands':'Close tab'} aria-label={`Close ${tab.title}`} onClick={() => close(tab.id)}><FiX /></button>
        </div>)}
        </div>
        <div className="browser-pane-actions">
        <button className={button} aria-label="New work panel tab" disabled={!sessionId} onClick={() => setHome(true)}><FiPlus /></button>
        <button className={button} aria-label={expanded ? 'Restore work panel split view' : 'Expand work panel'} onClick={() => setExpanded(value => !value)}>{expanded ? <FiMinimize2 /> : <FiMaximize2 />}</button>
        <button className={button} aria-label="Toggle browser navigation" title="Show or hide address bar" aria-expanded={showNavigation} aria-controls="browser-navigation" onClick={() => setShowNavigation(value => !value)}><FiCompass /></button>
        <button className={button} aria-label="Hide work panel" onClick={() => setOpen(false)}><FiX /></button>
        </div>
      </div>
      <form id="browser-navigation" hidden={!showNavigation || home || !!terminal || !active} className="browser-pane-navigation" onSubmit={event => { event.preventDefault(); action('navigate', { url: address }); }}>
        <button type="button" className={button} aria-label="Back" disabled={!active?.back} onClick={() => action('back')}><FiArrowLeft /></button>
        <button type="button" className={button} aria-label="Forward" disabled={!active?.forward} onClick={() => action('forward')}><FiArrowRight /></button>
        <button type="button" className={button} aria-label={active?.loading ? 'Stop loading' : 'Reload page'} disabled={!active} onClick={() => action(active?.loading ? 'stop' : 'reload')}>{active?.loading ? <FiX /> : <FiRefreshCw />}</button>
        <TextField ref={addressRef} className="browser-address" aria-label="Address or search" disabled={!sessionId} value={address} placeholder="Enter address or search" onChange={event => setAddress(event.target.value)} />
        <button type="button" className={button} aria-label="Open in external browser" disabled={!active} onClick={() => action('external')}><FiExternalLink /></button>
        <button type="button" className={button} aria-label="Toggle browser controls" title="Show or hide browser controls" aria-expanded={showControls} aria-controls="browser-controls" onClick={() => setShowControls(value => !value)}><FiSliders /></button>
      </form>
      {active && <div hidden={!showControls || home} id="browser-controls" className="browser-pane-controls">
        <span className={`browser-control-status${active.agentActive ? ' is-working' : ''}`} title={active.paused ? 'User control' : 'Agent control'} aria-label={active.paused ? 'User control' : 'Agent control'}>●</span>
        <button hidden={!active.paused && !active.agentActive} className={button} aria-label={active.paused ? 'Allow agent control' : 'Take control'} title={active.paused ? 'Allow agent control' : 'Take control'} onClick={() => action(active.paused ? 'resume' : 'takeover')}>{active.paused ? <FiUnlock /> : <FiLock />}</button>
        <select aria-label="Website viewport" value={active.viewport ? 'fixed' : 'fit'} onChange={event => action('viewport', event.target.value === 'fit' ? { width: null } : { width: viewportWidth, height: viewportHeight })}><option value="fit">Fit pane</option><option value="fixed">Desktop</option></select>
        <input type="number" aria-label="Viewport width" min="240" max="2560" value={viewportWidth} onChange={event => setViewportWidth(Number(event.target.value))} />
        <span>×</span><input type="number" aria-label="Viewport height" min="240" max="2560" placeholder={active.autoHeight ? 'Auto' : ''} value={active.autoHeight ? '' : viewportHeight} onChange={event => setViewportHeight(Number(event.target.value))} />
        <button className={button} aria-label="Apply viewport" title="Apply viewport" onClick={() => action('viewport', { width: viewportWidth, height: viewportHeight })}><FiCheck /></button>
        <button className={`${button} browser-zoom-reset`} title="Reset website zoom (Ctrl+0)" disabled={!active.paused && active.agentActive} onClick={() => action('zoom-reset')}>{Math.round((active.zoom || 1) * 100)}%</button>
      </div>}
      {(notice || presentationNotice) && <p role="alert" className="browser-pane-notice">{notice || presentationNotice}</p>}
      <div ref={surface} className="browser-pane-surface">
        {visible && !home && sideChat && <WorkSideChat key={sideChat.id} tab={sideChat} modelControls={panelModelControls} onUpdate={updateSideChat}/>}
        {visible && !home && terminal && <WorkTerminal key={terminal.id} tab={terminal} active={visible} onError={error=>setNotice(error?.message||String(error))}/>}
        {visible && (home || (!active && !terminal && !sideChat)) && <WorkPanelHome onSideChat={newSideChat} onTerminal={newTerminal} sessionId={sessionId} tabs={tabs} onBrowse={url => { if (url) { const existing = tabs.find(tab => tab.url === url); if (existing) select(existing.id); else add(url); } else add().then(() => addressRef.current?.focus()); }} />}
        {active?.error && <p role="alert">{active.error}</p>}
      </div>
    </aside>;
  const browserState = { tabs: allTabs, shownId: visible && !home && active ? selected : null, reveal, pane, open: visible, expanded, setDockActive, setPanelModelControls };
  return <BrowserContext.Provider value={browserState}>
    {docked ? children : <div className="browser-workbench"><div className="browser-workbench-app" hidden={open && expanded}>{children}</div>{pane}</div>}
    {!open && browsing > 0 && <button className="browser-pane-background" onClick={() => setOpen(true)}>{browsing} browser task{browsing > 1 ? 's' : ''} · Show browser</button>}
  </BrowserContext.Provider>;
}

export function BrowserDock({ children, active, modelControls }) {
  const browser = useContext(BrowserContext);
  useEffect(() => {
    if (!active || !browser) return;
    browser.setDockActive(true);
    return () => browser.setDockActive(false);
  }, [active, browser?.setDockActive]);
  useEffect(()=>{if(active)browser?.setPanelModelControls(modelControls||null);},[active,modelControls,browser?.setPanelModelControls]);
  return <div className="browser-workbench browser-workbench-docked">
    <div className="browser-workbench-app" hidden={active && browser?.open && browser.expanded}>{children}</div>
    {active && browser?.pane}
  </div>;
}

export function BrowserHeader({ children, active = true }) {
  const browser = useContext(BrowserContext);
  return <div className="browser-chat-header" hidden={active && browser?.open && browser.expanded}>{children}</div>;
}
