import React, { useEffect, useState } from 'react';
import { FiChevronLeft, FiChevronRight } from 'react-icons/fi';

export default function WorkFile({ tab }) {
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    let revision = 0;
    const refresh = async event => {
      if (event?.detail?.sessionId && event.detail.sessionId !== tab.sessionId) return;
      const request = ++revision;
      setPreview(null);
      try {
        const value = await window.api.previewChatDocument({ sessionId: tab.sessionId, id: tab.fileId, page });
        if (request === revision) setPreview(value);
      } catch (error) {
        if (request === revision) setPreview({ error: error.message });
      }
    };
    refresh();
    window.addEventListener('attachments-changed', refresh);
    return () => { revision++; window.removeEventListener('attachments-changed', refresh); };
  }, [tab, page]);

  return <section className="work-file" aria-label={tab.title}>
    <header className="sk-surface-panel">
      <strong>{tab.title}</strong>
      {preview?.pages > 1 && <>
        <button className="ui-secondary-button material-control sk-button" aria-label="Previous page" disabled={page === 1} onClick={() => setPage(page - 1)}><FiChevronLeft/></button>
        {page} / {preview.pages}
        <button className="ui-secondary-button material-control sk-button" aria-label="Next page" disabled={page === preview.pages} onClick={() => setPage(page + 1)}><FiChevronRight/></button>
      </>}
    </header>
    <div key={page} className="work-file-content sk-surface-inset">
      {!preview && <p role="status">Loading preview…</p>}
      {preview?.error && <p role="alert">{preview.error}</p>}
      {preview?.image && <img src={preview.image} alt={`Page ${page} of ${tab.title}`}/>}
      {preview?.audio && <audio controls src={preview.audio}/>}
      {preview?.text != null && <pre>{preview.text || 'Empty file'}</pre>}
    </div>
  </section>;
}
