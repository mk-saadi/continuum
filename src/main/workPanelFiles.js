'use strict';

const store = require('./attachmentStore');

function list(sessionId) {
  store.checkSession(sessionId);
  return require('./db').db.prepare(`
    SELECT a.id, a.version_id, a.omitted, m.session_id, v.name, v.size,
           COALESCE(v.mime_type,a.mime_type) AS mime_type, a.file_path
    FROM message_attachments a JOIN messages m ON m.id=a.message_id
    LEFT JOIN attachment_versions v ON v.id=a.version_id
    WHERE m.session_id=? AND m.role='user' ORDER BY a.id DESC
  `).all(sessionId);
}

async function render(bytes, mime, page) {
  if (mime === 'application/pdf') {
    const { PDFParse } = require('pdf-parse');
    const parser = new PDFParse({ data: new Uint8Array(bytes) });
    try {
      const result = await parser.getScreenshot({ partial: [page], desiredWidth: 1200, imageDataUrl: true, imageBuffer: false });
      if (!result.pages.length) throw new Error('Page unavailable.');
      return { image: result.pages[0].dataUrl, pages: result.total };
    } finally {
      await parser.destroy();
    }
  }
  if (mime === 'audio/mpeg' || mime === 'audio/wav') {
    return { audio: `data:${mime};base64,${bytes.toString('base64')}` };
  }
  if (mime.startsWith('text/') || mime === 'application/json') {
    const start = (page - 1) * 100000;
    const text = bytes.toString('utf8');
    return { text: text.slice(start, start + 100000), pages: Math.max(1, Math.ceil(text.length / 100000)) };
  }
  const text = await require('./attachmentDocuments').extractDocumentBytes(bytes, mime);
  return { text: text ?? 'No inline preview is available for this file type.' };
}

async function preview({ sessionId, id, page = 1 }) {
  if (!Number.isSafeInteger(page) || page < 1) throw new Error('Invalid page.');
  const row = store.authorize({ id }, sessionId);
  if (row.omitted || !row.version_id) throw new Error('Attachment unavailable.');
  const { bytes } = await store.verified(store.version(row.version_id));
  const result = await render(bytes, row.mime_type, page);
  const current = store.authorize({ id }, sessionId);
  if (current.omitted || current.version_id !== row.version_id) throw new Error('Attachment changed. Reopen it from Home.');
  return result;
}

module.exports = { list, preview };
