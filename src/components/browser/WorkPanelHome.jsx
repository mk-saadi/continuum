import React, { useEffect, useState } from 'react';
import { LuMessageCirclePlus } from 'react-icons/lu';
import { FiGlobe, FiTerminal } from 'react-icons/fi';
import AttachmentPreview from '../chat/AttachmentPreview.jsx';

const tool = 'ui-secondary-button material-control sk-button';
export default function WorkPanelHome({sessionId, tabs, onBrowse, onTerminal, onSideChat, onOpenFile}) {
  const [sites, setSites] = useState([]);
  const [files, setFiles] = useState(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let live = true;
    let revision = 0;
    const refresh = async event => {
      if (event?.detail?.sessionId && event.detail.sessionId !== sessionId) return;
      const request = ++revision;
      try {
        const rows = sessionId ? await window.api?.listChatAttachments?.(sessionId) : [];
        if (!live || request !== revision) return;
        setFiles(rows || []);
        setProblem('');
      } catch {
        if (live && request === revision) setProblem('Could not load files for this chat.');
      }
    };
    if (sessionId) window.continuumBrowser?.history?.({sessionId})
      .then(history => { if (live) setSites(history || []); }).catch(() => {});
    refresh();
    const events = ['attachments-changed', 'chat-files-changed', 'focus'];
    events.forEach(name => window.addEventListener(name, refresh));
    return () => {
      live = false;
      events.forEach(name => window.removeEventListener(name, refresh));
    };
  }, [sessionId]);

  const recent = sites.length ? sites : tabs.filter(tab => !tab.url.includes('continuum.invalid'));
  return <div className="work-panel-home">
    <h2>Work panel</h2>
    <div className="work-panel-tools">
      <button className={tool} onClick={() => onBrowse()}><FiGlobe/> Browser</button>
      <button className={tool} onClick={onTerminal} disabled={!sessionId}><FiTerminal/> Terminal</button>
      <button className={tool} disabled={!sessionId} onClick={onSideChat}><LuMessageCirclePlus/> Side chat</button>
    </div>
    <h3>Recent sites</h3>
    {recent.length ? <div className="work-panel-sites sk-surface-inset">
      {recent.slice(0,12).map(site => {
        const host = URL.canParse(site.url) ? new URL(site.url).hostname : '';
        return <button className="sk-hover-surface" key={site.url} onClick={() => onBrowse(site.url)}>
          <FiGlobe/><span>{site.title || host || site.url}<small>{host}{site.count > 1 ? ` · ${site.count} visits` : ''}</small></span>
        </button>;
      })}
    </div> : <p className="work-panel-muted">Sites you visit in this chat will appear here.</p>}
    <h3>Chat files {files?.length > 0 && <small>{files.length}</small>}</h3>
    {problem ? <p role="status">{problem}</p> : files?.length
      ? <AttachmentPreview attachments={files} onOpenFile={onOpenFile}/>
      : <p className="work-panel-muted">{files ? 'Files you share in this chat will appear here.' : 'Loading files…'}</p>}
  </div>;
}
