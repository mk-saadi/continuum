const path = require('node:path');
const {hudPlacement, HUD_HEIGHT} = require('../../lib/mascotHud.mjs');

// Keep a transparent, click-through surface large enough for the expanded HUD.
// Switching cards must never wait for a native resize to catch up with the DOM.
function statusPanel({BrowserWindow,screen}, directory, parent) {
  let panel, ready=false, card, disposeTimer;
  function hide() {
    card=null;
    if (!panel || panel.isDestroyed()) return;
    panel.hide();
    if (ready) panel.webContents.send('companion:card',null);
    clearTimeout(disposeTimer);
    disposeTimer=setTimeout(dispose,15000);
  }
  function dispose() {
    clearTimeout(disposeTimer);
    if (panel && !panel.isDestroyed()) panel.destroy();
    panel=null;ready=false;card=null;
  }
  function reposition() {
    const win=parent();
    if (!ready || !card || !win || win.isDestroyed() || !win.isVisible() || !panel || panel.isDestroyed()) return;
    const b=win.getBounds(), area=screen.getDisplayMatching(b).workArea;
    const width=Math.min(294,area.width), height=Math.min(HUD_HEIGHT,area.height);
    const {left,anchor,below,edge}=hudPlacement(b.x-area.x,b.y-area.y,b.width,b.height,area,width);
    const top=Math.max(0,Math.min(area.height-height,below ? edge : edge-height));
    panel.setBounds({x:area.x+left,y:area.y+top,width,height});
    panel.webContents.send('companion:anchor',{below,anchor,edge:edge-top});
  }
  function paint() {
    if (!ready || !card || !panel || panel.isDestroyed()) return;
    if (!panel.isVisible()) reposition();
    panel.webContents.send('companion:card',card);
    if (!panel.isVisible() && parent()?.isVisible()) panel.showInactive();
  }
  function show(value) {
    if (!value) return hide();
    clearTimeout(disposeTimer);
    card=value;
    if (!panel || panel.isDestroyed()) {
      ready=false;
      const child=panel=new BrowserWindow({title:'Mascot status',parent:parent(),show:false,
        transparent:true,frame:false,resizable:false,focusable:false,skipTaskbar:true,hasShadow:false,
        alwaysOnTop:parent().isAlwaysOnTop(),width:294,height:HUD_HEIGHT,
        webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'panel-preload.js')}});
      child.setIgnoreMouseEvents(true);
      child.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      child.webContents.once('did-finish-load',()=>{if(panel===child){ready=true;paint();}});
      child.loadFile(path.join(directory,'panel.html')).catch(()=>{if(panel===child)dispose();});
    } else paint();
  }
  return {hide,show,dispose,reposition};
}
module.exports={statusPanel};
