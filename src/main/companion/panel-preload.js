const {ipcRenderer,contextBridge}=require('electron');
contextBridge.exposeInMainWorld('statusCard',{
  anchor:fn=>ipcRenderer.on('companion:anchor',(_,data)=>fn(data)),
  listen:fn=>ipcRenderer.on('companion:card',(_,data)=>fn(data)),
  measured:(serial,height)=>ipcRenderer.send('companion:measured',{serial,height})
});
