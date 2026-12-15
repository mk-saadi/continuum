import {LuMessageCirclePlus} from 'react-icons/lu';
import React, {useEffect, useState} from 'react';
import {FiGlobe, FiTerminal} from 'react-icons/fi';
import AttachmentPreview from '../chat/AttachmentPreview.jsx';

export default function WorkPanelHome({sessionId, tabs, onBrowse, onTerminal, onSideChat}) {
  const [sites,setSites] = useState([]), [files,setFiles] = useState([]), [problem,setProblem] = useState('');
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      try {
        const [history,chat] = await Promise.all([window.continuumBrowser?.history?.({sessionId}), window.api?.loadDisplaySession?.(sessionId)]);
        if (!live) return;
        setSites(history || []);
        const unique = new Map();
        for (const message of chat?.messages || []) for (const file of message.attachments || []) unique.set(file.id || file.file_path,{...file,session_id:sessionId});
        setFiles([...unique.values()].reverse()); setProblem('');
      } catch { if (live) setProblem('Could not load chat files. Reopen the home page to retry.'); }
    };
    setSites([]); setFiles([]); refresh();
    window.addEventListener('attachments-changed',refresh); window.addEventListener('focus',refresh);
    return () => {live=false;window.removeEventListener('attachments-changed',refresh);window.removeEventListener('focus',refresh);};
  },[sessionId]);
  const recent = sites.length ? sites : tabs.filter(tab => !tab.url.includes('continuum.invalid'));
  return <div className="work-panel-home">
    <h2>Work panel</h2>
    <p className="work-panel-muted">Tools and files for this chat</p>
    <div className="work-panel-tools">
      <button onClick={() => onBrowse()}><FiGlobe/> Browser</button>
      <button onClick={onTerminal} disabled={!sessionId}><FiTerminal/> Terminal</button>
      <button disabled={!sessionId} onClick={onSideChat}><LuMessageCirclePlus/> Side chat</button>
    </div>
    <h3>Recent sites</h3>
    {recent.length ? <div className="work-panel-sites">{recent.slice(0,12).map(site => <button key={site.url} onClick={() => onBrowse(site.url)} title={site.url}><FiGlobe/><span>{site.title || new URL(site.url).hostname}<small>{new URL(site.url).hostname}{site.count > 1 ? ` · ${site.count} visits` : ''}</small></span></button>)}</div> : <p className="work-panel-muted">Sites you visit in this chat will appear here.</p>}
    <h3>Chat files</h3>
    <AttachmentPreview attachments={files}/>
    {!files.length && <p className="work-panel-muted">Attachments and saved generated media will appear here.</p>}
    {problem && <p role="status">{problem}</p>}
  </div>;
}
