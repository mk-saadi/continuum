const path = require('node:path');

// A click-through surface keeps the mascot's native hit area and drag origin unchanged.
function statusPanel({BrowserWindow,screen}, directory, parent) {
  let measuredHeight, panel, ready=false, serial=0, card, palette={}, disposeTimer;
  function hide() {
    card=null;
    serial++;
    if (!panel || panel.isDestroyed()) return;
    panel.hide();
    if (ready) panel.webContents.send('companion:card',{serial});
    clearTimeout(disposeTimer);
    disposeTimer=setTimeout(dispose,15000);
  }
  function dispose() {
    clearTimeout(disposeTimer);
    if (panel && !panel.isDestroyed()) panel.destroy();
    panel=null;ready=false;card=null;
  }
  function paint() {
    if (ready && card && panel && !panel.isDestroyed())
      panel.webContents.send('companion:card',{serial:++serial,palette,card});
  }
  function show(value) {
    if (!value) return hide();
    clearTimeout(disposeTimer);
    card=value;
    if (!panel || panel.isDestroyed()) {
      ready=false;
      const child=panel=new BrowserWindow({title:'Mascot status',parent:parent(),show:false,
        transparent:true,frame:false,resizable:false,focusable:false,skipTaskbar:true,hasShadow:false,
        alwaysOnTop:parent().isAlwaysOnTop(),width:294,height:100,
        webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'panel-preload.js')}});
      child.setIgnoreMouseEvents(true);
      child.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      child.webContents.once('did-finish-load',()=>{if(panel===child){ready=true;paint();}});
      child.loadFile(path.join(directory,'panel.html')).catch(()=>{if(panel===child)dispose();});
    } else paint();
  }
  function measured(data) {
    const win=parent();
    if (!card || data.serial!==serial || !win || win.isDestroyed() || !win.isVisible() || !panel || panel.isDestroyed()) return;
    const b=win.getBounds(), area=screen.getDisplayMatching(b).workArea;
    const width=Math.min(294,area.width),height=Math.min(320,Math.max(40,data.height));
    const x=Math.max(area.x,Math.min(area.x+area.width-width,Math.round(b.x+(b.width-width)/2)));
    const y=b.y-height>=area.y ? b.y-height : Math.min(area.y+area.height-height,b.y+b.height);
    measuredHeight=height;
    panel.webContents.send('companion:anchor',{below:y>=b.y,anchor:Math.max(24,Math.min(width-24,b.x+b.width/2-x))});
    panel.setBounds({x,y,width,height});
    panel.showInactive();
  }
  return {hide,show,dispose,measured,reposition(){if(card && measuredHeight) measured({serial,height:measuredHeight});},target:()=>panel&&!panel.isDestroyed()?panel.webContents:null,
    theme(value){palette=value||{};paint();}};
}
module.exports={statusPanel};
