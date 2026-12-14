import React, { useContext, useEffect, useRef, useState } from 'react';
import { BrowserContext } from './BrowserContext.jsx';

const labels = { open: 'Opening page', navigate: 'Opening page', click: 'Clicking', type: 'Typing', select: 'Choosing an option', press: 'Pressing a key', scroll: 'Scrolling', inspect: 'Reading page', screenshot: 'Inspecting page', viewport: 'Resizing page' };
export default function BrowserLiveCard({ sessionId, running, active = true }) {
  const browser = useContext(BrowserContext);
  const node = useRef(null), started = useRef(0), wasRunning = useRef(false);
  if (running && !wasRunning.current) started.current = Date.now() - 1000;
  wasRunning.current = running;
  const tab = browser?.tabs.filter(item => item.sessionId === sessionId && item.lastAgentAt >= started.current).sort((a, b) => b.lastAgentAt - a.lastAgentAt)[0];
  const show = !!(running && active && tab?.lastAgentAt && browser?.shownId !== tab.id);
  const [frame, setFrame] = useState(null), [visible, setVisible] = useState(false);
  useEffect(() => { setFrame(null); }, [tab?.id]);
  useEffect(() => {
    if (!show || !node.current) { setVisible(false); return; }
    const observer = new IntersectionObserver(entries => setVisible(entries[0]?.isIntersecting === true));
    observer.observe(node.current); return () => observer.disconnect();
  }, [show, tab?.id]);
  useEffect(() => {
    if (!show || !visible || !window.continuumBrowser?.frame) return;
    let disposed = false, timer, force = true;
    const capture = async () => {
      if (disposed) return;
      if (!document.hidden) {
        try {
          const result = await window.continuumBrowser.frame({ id: tab.id, sessionId, force });
          if (!disposed && result?.url) { setFrame(result.url); force = false; }
        } catch { /* A closed/navigating tab can miss a preview frame. */ }
      }
      if (!disposed) timer = setTimeout(capture, tab.agentActive || tab.loading ? 220 : 520);
    };
    capture();
    return () => { disposed = true; clearTimeout(timer); };
  }, [show, visible, tab?.id, sessionId, tab?.agentActive, tab?.loading]);
  if (!show) return null;
  let host = tab.title;
  try { host = new URL(tab.url).hostname; } catch {}
  return <div ref={node} className="browser-live-card-wrap">
    <div className="browser-live-action" role="status">{tab.paused ? 'User control' : labels[tab.lastOperation] || 'Using browser'}</div>
    <button type="button" className="browser-live-card" aria-label={`Show browser: ${host}`} onClick={() => browser.reveal(sessionId, tab.id)}>
      <div className="browser-live-image">{frame ? <img src={frame} alt={`Live browser preview of ${host}`} /> : <span>Loading browser preview…</span>}</div>
      <div className="browser-live-footer"><span>{host}</span><span className="browser-live-status">● {tab.paused ? 'User' : 'Live'}</span></div>
    </button>
  </div>;
}
