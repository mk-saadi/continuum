import React, { useCallback, useEffect, useRef, useState, useContext } from 'react';
import { FiArrowLeft, FiArrowRight, FiRefreshCw, FiX, FiPlus, FiExternalLink, FiMaximize2, FiMinimize2, FiSliders, FiCheck, FiUnlock, FiLock, FiCompass } from 'react-icons/fi';
import { useTabs } from '../../context/TabContext.jsx';
import '../tabBar.css';
import { TextField } from '../FormControls.jsx';
import './browserPane.css';
import { getTabShortcut } from '../../lib/tabShortcuts.mjs';
import { matchShortcut, shortcutBinding, readShortcuts } from '../../lib/keyboardShortcuts.mjs';
import { BrowserContext } from './BrowserContext.jsx';

export default function BrowserPane({ children, docked = false }) {
  const { activeTab } = useTabs();
  const sessionId = activeTab?.view === 'chat' ? activeTab.sessionId : null;
  const [dockActive, setDockActive] = useState(false);
  const [showControls, setShowControls] = useState(false);
  const [showNavigation, setShowNavigation] = useState(true);
  const [open, setOpen] = useState(false), [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(null), [allTabs, setTabs] = useState([]), [selectedByChat, selectByChat] = useState({});
  const [address, setAddress] = useState(''), [notice, setNotice] = useState('');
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
  const tabs = allTabs.filter(tab => tab.sessionId === sessionId);
  const selected = tabs.some(tab => tab.id === selectedByChat[sessionId]) ? selectedByChat[sessionId] : tabs[0]?.id || null;
  const select = id => selectByChat(previous => ({ ...previous, [sessionId]: id }));
  selection.current = selected;
  const active = tabs.find(tab => tab.id === selected);
  const update = useCallback(tab => setTabs(items => tab.closed ? items.filter(item => item.id !== tab.id) : items.some(item => item.id === tab.id) ? items.map(item => item.id === tab.id ? { ...item, ...tab } : item) : [...items, tab]), []);
  const add = useCallback(async (url = 'https://www.google.com', chat = owner.current, foreground = true) => {
    if (!api) { setNotice('Browsing requires the Continuum desktop app.'); return; }
    if (!chat) { setNotice('Open a chat to browse.'); return; }
    const id = crypto.randomUUID(); pending.current.add(id);
    update({ id, sessionId: chat, url, title: 'New tab', loading: true });
    if (foreground) selectByChat(previous => ({ ...previous, [chat]: id }));
    try { const tab = await api.create({ id, url, sessionId: chat }); if (pending.current.has(id)) update(tab); else await api.close({ id, sessionId: chat }); }
    catch (error) { update({ id, sessionId: chat, loading: false, error: error.message }); }
  }, [api, update]);
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    api?.list({ sessionId }).then(items => { if (live) { setTabs(previous => [...previous.filter(tab => tab.sessionId !== sessionId), ...items]); const selected = items.find(tab => tab.active); if (selected) selectByChat(previous => ({ ...previous, [sessionId]: selected.id })); } }).catch(error => setNotice(error.message));
    return () => { live = false; };
  }, [api, sessionId]);
  useEffect(() => {
    const toggle = () => setOpen(value => !value);
    window.addEventListener('continuum:toggle-browser', toggle);
    const off = api?.subscribe(event => { if (event.type === 'shortcut') { if (event.sessionId === owner.current) commandRef.current?.(event.command); } else if (event.type === 'open') add(event.url, event.sessionId, event.foreground === true); else update(event); });
    return () => { window.removeEventListener('continuum:toggle-browser', toggle); off?.(); };
  }, [api, add, update]);
  useEffect(() => () => { for (const id of pending.current) api?.close({ id }).catch(() => {}); pending.current.clear(); }, [api]);
  useEffect(() => { setAddress(active?.url || ''); }, [active?.url, selected]);
  useEffect(() => {
    if (active?.viewport) { setViewportWidth(active.viewport.width); setViewportHeight(active.viewport.height); }
  }, [active?.viewport?.width, active?.viewport?.height, selected]);
  useEffect(() => {
    let frame;
    const report = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = surface.current?.getBoundingClientRect();
        const hidden = !visible || !!document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], .app-approval-toast');
        const input = { selectedId: selection.current, id: hidden ? null : selection.current, hidden, sessionId: owner.current, bounds: !hidden && rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null };
        const key = JSON.stringify([input, active?.viewport, active?.error]);
        if (key === lastPresentation.current) return;
        lastPresentation.current = key;
        api?.present(input).catch(error => { lastPresentation.current = null; setNotice(error.message); });
      });
    };
    const resize = new ResizeObserver(report); if (surface.current) resize.observe(surface.current);
    const dialogs = new MutationObserver(records => {
      const selector = 'dialog,[role="dialog"],[role="alertdialog"],.app-approval-toast';
      if (records.some(record => record.type === 'attributes' || [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 && (node.matches(selector) || node.querySelector(selector))))) report();
    }); dialogs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'aria-modal'] });
    window.addEventListener('resize', report); report();
    return () => { cancelAnimationFrame(frame); resize.disconnect(); dialogs.disconnect(); window.removeEventListener('resize', report); };
  }, [api, visible, selected, sessionId, active?.error, active?.viewport?.width, active?.viewport?.height, width, expanded, showControls, showNavigation]);
  const action = async (name, options = {}) => {
    setNotice('');
    if (!active) { if (name === 'navigate') await add(options.url); return; }
    try { const result = await api.action({ id: active.id, sessionId, action: name, ...options }); if (result?.id) update(result); }
    catch (error) { setNotice(error.message); }
  };
  const close = id => { pending.current.delete(id); api?.close({ id, sessionId }).catch(error => setNotice(error.message)); setTabs(items => items.filter(tab => tab.id !== id)); };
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
    if (command === 'new' || command === 'new-workspace') { add().then(() => addressRef.current?.focus()); }
    else if (command === 'close') { if (selected) close(selected); }
    else if (command === 'close-all') { for (const tab of tabs) close(tab.id); }
    else if (tabs.length && ['previous','next'].includes(command)) {
      const index = tabs.findIndex(tab => tab.id === selected);
      select(tabs[(index + (command === 'previous' ? -1 : 1) + tabs.length) % tabs.length].id);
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
    if (event.defaultPrevented || event.target?.closest?.('[data-shortcut-recorder="true"]')) return;
    const command = getTabShortcut(event);
    if (command) { event.preventDefault(); event.stopPropagation(); commandRef.current?.(command); }
  };
  const button = 'material-orb sk-icon-button material-fill sk-fill browser-pane-button';
  const browsing = allTabs.filter(tab => tab.agentActive).length;
  const reveal = useCallback((chat, id) => { if (owner.current !== chat) return; selectByChat(previous => ({ ...previous, [chat]: id })); setOpen(true); }, []);
  const pane = <aside ref={paneRef} tabIndex={-1} onKeyDownCapture={browserKey} hidden={!visible} className={`browser-pane${expanded ? ' is-expanded' : ''}`} aria-label="Browser" style={{ width: width ?? '40%' }}>
      {!expanded && <div role="separator" aria-label="Browser width" aria-orientation="vertical" tabIndex={0} className="browser-pane-divider" onPointerDown={startResize} onKeyDown={event => { if (['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); setWidth(value => Math.max(320, Math.min(innerWidth - 280, (value ?? innerWidth * 0.4) + (event.key === 'ArrowLeft' ? 32 : -32)))); } }} />}
      <div ref={tabStrip} className="browser-pane-tabs app-tabbar material-tabbar sk-toolbar" role="tablist" aria-label="Browser tabs">
        {tabs.map(tab => <div className="browser-pane-tab app-page-tab" data-active={tab.id === selected} key={tab.id}>
          <button className="material-tab-label" role="tab" aria-selected={tab.id === selected} onClick={() => select(tab.id)} title={tab.title}>{tab.loading ? '◌ ' : ''}{tab.title}</button>
          <button className="material-tab-close" aria-label={`Close ${tab.title}`} onClick={() => close(tab.id)}><FiX /></button>
        </div>)}
        <button className={button} aria-label="New browser tab" disabled={!sessionId} onClick={() => add()}><FiPlus /></button>
        <button className={button} aria-label={expanded ? 'Restore browser split view' : 'Expand browser'} onClick={() => setExpanded(value => !value)}>{expanded ? <FiMinimize2 /> : <FiMaximize2 />}</button>
        <button className={button} aria-label="Toggle browser navigation" title="Show or hide address bar" aria-expanded={showNavigation} aria-controls="browser-navigation" onClick={() => setShowNavigation(value => !value)}><FiCompass /></button>
        <button className={button} aria-label="Hide browser" onClick={() => setOpen(false)}><FiX /></button>
      </div>
      <form id="browser-navigation" hidden={!showNavigation} className="browser-pane-navigation" onSubmit={event => { event.preventDefault(); action('navigate', { url: address }); }}>
        <button type="button" className={button} aria-label="Back" disabled={!active?.back} onClick={() => action('back')}><FiArrowLeft /></button>
        <button type="button" className={button} aria-label="Forward" disabled={!active?.forward} onClick={() => action('forward')}><FiArrowRight /></button>
        <button type="button" className={button} aria-label={active?.loading ? 'Stop loading' : 'Reload page'} disabled={!active} onClick={() => action(active?.loading ? 'stop' : 'reload')}>{active?.loading ? <FiX /> : <FiRefreshCw />}</button>
        <TextField ref={addressRef} className="browser-address" aria-label="Address or search" disabled={!sessionId} value={address} placeholder="Enter address or search" onChange={event => setAddress(event.target.value)} />
        <button type="button" className={button} aria-label="Open in external browser" disabled={!active} onClick={() => action('external')}><FiExternalLink /></button>
        <button type="button" className={button} aria-label="Toggle browser controls" title="Show or hide browser controls" aria-expanded={showControls} aria-controls="browser-controls" onClick={() => setShowControls(value => !value)}><FiSliders /></button>
      </form>
      {active && <div hidden={!showControls} id="browser-controls" className="browser-pane-controls">
        <span className={`browser-control-status${active.agentActive ? ' is-working' : ''}`} title={active.paused ? 'User control' : 'Agent control'} aria-label={active.paused ? 'User control' : 'Agent control'}>●</span>
        <button hidden={!active.paused && !active.agentActive} className={button} aria-label={active.paused ? 'Allow agent control' : 'Take control'} title={active.paused ? 'Allow agent control' : 'Take control'} onClick={() => action(active.paused ? 'resume' : 'takeover')}>{active.paused ? <FiUnlock /> : <FiLock />}</button>
        <select aria-label="Website viewport" value={active.viewport ? 'fixed' : 'fit'} onChange={event => action('viewport', event.target.value === 'fit' ? { width: null } : { width: viewportWidth, height: viewportHeight })}><option value="fit">Fit pane</option><option value="fixed">Desktop</option></select>
        <input type="number" aria-label="Viewport width" min="240" max="2560" value={viewportWidth} onChange={event => setViewportWidth(Number(event.target.value))} />
        <span>×</span><input type="number" aria-label="Viewport height" min="240" max="2560" placeholder={active.autoHeight ? 'Auto' : ''} value={active.autoHeight ? '' : viewportHeight} onChange={event => setViewportHeight(Number(event.target.value))} />
        <button className={button} aria-label="Apply viewport" title="Apply viewport" onClick={() => action('viewport', { width: viewportWidth, height: viewportHeight })}><FiCheck /></button>
        <button className={`${button} browser-zoom-reset`} title="Reset website zoom (Ctrl+0)" disabled={!active.paused && active.agentActive} onClick={() => action('zoom-reset')}>{Math.round((active.zoom || 1) * 100)}%</button>
      </div>}
      {notice && <p role="alert" className="browser-pane-notice">{notice}</p>}
      <div ref={surface} className="browser-pane-surface">
        {!active && <p>{sessionId ? 'Enter an address to start browsing in this chat.' : 'Open a chat to browse.'}</p>}
        {active?.error && <p role="alert">{active.error}</p>}
      </div>
    </aside>;
  const browserState = { tabs: allTabs, shownId: visible ? selected : null, reveal, pane, open: visible, expanded, setDockActive };
  return <BrowserContext.Provider value={browserState}>
    {docked ? children : <div className="browser-workbench"><div className="browser-workbench-app" hidden={open && expanded}>{children}</div>{pane}</div>}
    {!open && browsing > 0 && <button className="browser-pane-background" onClick={() => setOpen(true)}>{browsing} browser task{browsing > 1 ? 's' : ''} · Show browser</button>}
  </BrowserContext.Provider>;
}

export function BrowserDock({ children, active }) {
  const browser = useContext(BrowserContext);
  useEffect(() => {
    if (!active || !browser) return;
    browser.setDockActive(true);
    return () => browser.setDockActive(false);
  }, [active, browser?.setDockActive]);
  return <div className="browser-workbench browser-workbench-docked">
    <div className="browser-workbench-app" hidden={active && browser?.open && browser.expanded}>{children}</div>
    {active && browser?.pane}
  </div>;
}
