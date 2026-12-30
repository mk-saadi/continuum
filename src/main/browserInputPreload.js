'use strict';
const { ipcRenderer } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  if (location.protocol === 'data:') {
    document.querySelector('button')?.addEventListener('click', () => ipcRenderer.send('browser-pane:input', 'takeover'));
  }
});
window.addEventListener('wheel', event => {
  if (event.ctrlKey) { event.preventDefault(); ipcRenderer.send('browser-pane:input', event.deltaY < 0 ? 'zoom-in' : 'zoom-out'); }
}, { passive: false, capture: true });

// Some Reddit post images link back to the same post in a new tab.
// Leave ordinary links, galleries, modified clicks and other hosts alone.
if (location.protocol === 'https:' && /^(?:www\.|new\.|old\.)?reddit\.com$/.test(location.hostname)) {
  window.addEventListener('click', event => {
    if (!event.isTrusted || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const path = event.composedPath();
    const image = path.find(node => node.tagName === 'IMG');
    const link = path.find(node => node.tagName === 'A');
    if (!image || link?.target !== '_blank' || !link.href || !image.currentSrc) return;
    const target = new URL(link.href);
    const source = new URL(image.currentSrc);
    if (target.origin !== location.origin || target.pathname !== location.pathname || target.search !== location.search) return;
    if (!location.pathname.includes('/comments/') && location.pathname !== '/media') return;
    if (source.protocol !== 'https:' || !['i.redd.it','preview.redd.it'].includes(source.host)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    window.open(source.href, '_blank', 'noopener');
  }, true);
}
