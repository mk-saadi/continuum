const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('companion', {
  action: data => ipcRenderer.send('companion:action', data),
  trackCursor: enabled => ipcRenderer.send('companion:trackCursor', enabled),
  onCursor: fn => ipcRenderer.on('companion:cursor', (_, point) => fn(point)),
  onBinding: fn => ipcRenderer.on('companion:binding', (_, value) => fn(value)),
  onUpdate: fn => ipcRenderer.on('companion:update', (_, value) => fn(value))
});
