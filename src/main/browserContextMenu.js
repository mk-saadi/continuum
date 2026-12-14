'use strict';
const path = require('node:path');
const webUrl = value => { try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password; } catch { return false; } };
const mediaUrl = value => webUrl(value) || /^(blob:|data:(image|video|audio)\/)/i.test(value || '');
function template({ params: p, wc, openTab, external, clipboard }) {
  const items = [];
  const add = (label, click, enabled = true) => items.push({ label, click, enabled });
  const line = () => { if (items.length && items.at(-1).type !== 'separator') items.push({ type: 'separator' }); };
  if (webUrl(p.linkURL)) {
    add('Open link in new tab', () => openTab(p.linkURL));
    add('Open link in external browser', () => external(p.linkURL));
    add('Copy link address', () => clipboard.writeText(p.linkURL));
    add('Download linked file…', () => wc.downloadURL(p.linkURL)); line();
  }
  if (['image','video','audio'].includes(p.mediaType) && mediaUrl(p.srcURL)) {
    const kind = p.mediaType;
    if (webUrl(p.srcURL)) add(`Open ${kind} in new tab`, () => openTab(p.srcURL));
    if (kind === 'image') add('Copy image', () => wc.copyImageAt(p.x, p.y));
    add(`Copy ${kind} address`, () => clipboard.writeText(p.srcURL));
    add(`Save ${kind} as…`, () => wc.downloadURL(p.srcURL)); line();
  }
  if (p.isEditable) {
    add('Cut', () => wc.cut(), !!p.editFlags?.canCut);
    add('Copy', () => wc.copy(), !!p.editFlags?.canCopy);
    add('Paste', () => wc.paste(), !!p.editFlags?.canPaste);
    add('Select all', () => wc.selectAll()); line();
  } else if (p.selectionText) { add('Copy', () => wc.copy()); line(); }
  add('Back', () => wc.navigationHistory.goBack(), wc.navigationHistory.canGoBack());
  add('Forward', () => wc.navigationHistory.goForward(), wc.navigationHistory.canGoForward());
  add('Reload', () => wc.reload()); line();
  add('Inspect element', () => wc.inspectElement(p.x, p.y));
  return items;
}
function download({ event, item, contents, owned, downloadsPath }) {
  if (!owned(contents)) { event.preventDefault(); return; }
  // Without setSavePath Electron prompts for a destination for every item,
  // handles cancellation, and confirms overwrites using the native Save As UI.
  item.setSaveDialogOptions({ title: 'Save downloaded file', defaultPath: path.join(downloadsPath, path.basename(item.getFilename()) || 'download') });
}
module.exports = { template, download };
