const {ipcRenderer,contextBridge}=require('electron');
contextBridge.exposeInMainWorld('statusCard',{
  listen:fn=>ipcRenderer.on('companion:card',(_,data)=>fn(data)),
  measured:(serial,height)=>ipcRenderer.send('companion:measured',{serial,height})
});
