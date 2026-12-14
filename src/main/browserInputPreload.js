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
