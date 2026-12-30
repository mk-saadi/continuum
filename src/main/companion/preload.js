const { contextBridge, ipcRenderer, webUtils } = require('electron');
let binding;
ipcRenderer.on('companion:binding',(_,value)=>{binding=value;});
// Only native drops can offer a folder. No renderer API accepts a path.
window.addEventListener('drop',event=>{
  if (!event.isTrusted || !binding?.compact || event.dataTransfer.items.length!==1) return;
  const item=event.dataTransfer.items[0];
  if (!item?.webkitGetAsEntry()?.isDirectory) return;
  const file=item.getAsFile();
  if (file) ipcRenderer.send('companion:folder',{key:binding.key,path:webUtils.getPathForFile(file)});
},true);
contextBridge.exposeInMainWorld('companion', {
  action: data => ipcRenderer.send('companion:action', data),
  trackCursor: enabled => ipcRenderer.send('companion:trackCursor', enabled),
  onCursor: fn => ipcRenderer.on('companion:cursor', (_, point) => fn(point)),
  onBinding: fn => ipcRenderer.on('companion:binding', (_, value) => fn(value)),
  onUpdate: fn => ipcRenderer.on('companion:update', (_, value) => fn(value))
});
