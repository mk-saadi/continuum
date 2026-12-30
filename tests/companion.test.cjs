const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {install} = require('../src/main/companion');

function fixture(t) {
  const windows = [], ipcMain = new EventEmitter(), screen = new EventEmitter(), app = new EventEmitter();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'desktop-companion-'));
  app.getPath = () => directory;
  const area = {workArea:{x:0,y:0,width:1280,height:800}};
  screen.getDisplayMatching = screen.getPrimaryDisplay = () => area;
  class Window extends EventEmitter {
    constructor(options) {
      super();
      windows.push(this);
      this.options = options;
      this.calls = [];
      this.webContents = Object.assign(new EventEmitter(),{
        mainFrame:{},isDestroyed:()=>this.dead,setWindowOpenHandler:fn=>this.popup=fn,
        send:(channel,data)=>this.calls.push([channel,data])
      });
    }
    getBounds(){return {x:0,y:0,width:430,height:610};}
    setBounds(value){this.bounds=value;}
    isDestroyed(){return !!this.dead;}
    destroy(){this.dead=true;this.emit('closed');}
    show(){this.visible=true;}
    focus(){this.focuses=(this.focuses||0)+1;}
    showInactive(){this.inactive=true;}
    async loadFile(){}
  }
  ipcMain.handle = (name,handler) => { ipcMain[name] = handler; };
  const owner = new Window();
  const controls = install(()=>owner,{BrowserWindow:Window,screen,app,ipcMain,
    globalShortcut:{register:()=>true,unregister(){}}});
  t.after(()=>{ controls.destroy(); fs.rmSync(directory,{recursive:true,force:true}); });
  const emit = (win,event,data,frame=win.webContents.mainFrame) =>
    ipcMain.emit('companion:'+event,{sender:win.webContents,senderFrame:frame},data);
  emit(owner,'open',{id:'a',restore:true});
  const child = windows[1];
  child.webContents.emit('did-finish-load');
  return {child,owner,emit,controls,windows,screen,preferences:ipcMain['companion:preferences'],key:child.calls[0][1].key};
}
test('companion isolates privileged actions by sender, frame and attachment', t=>{
  const {child,owner,emit,key,windows}=fixture(t);
  assert.equal(child.options.webPreferences.sandbox,true);
  assert.equal(child.options.webPreferences.nodeIntegration,false);
  assert.equal(child.popup().action,'deny');
  const action = {type:'decision',key,id:'other',value:{id:'request',choice:'allow'}};
  const count = owner.calls.length;
  emit(owner,'action',action);
  emit(child,'action',action,{});
  emit(child,'action',{...action,type:'engine:chat'});
  assert.equal(owner.calls.length,count);
  emit(child,'action',action);
  assert.equal(owner.calls.at(-1)[1].id,'a');
  emit(owner,'open',{id:'b'});
  assert.equal(windows.length,2);
  const length = owner.calls.length;
  emit(child,'action',action);
  emit(owner,'detach',key);
  assert.equal(owner.calls.length,length);
  assert.ok(!child.dead);
});
test('restore and background updates never request focus, owner teardown closes child', t=>{
  const {child,owner,emit,controls,screen,key}=fixture(t);
  assert.ok(child.inactive);
  emit(owner,'state',{key,activity:'Thinking'});
  assert.equal(child.calls.at(-1)[1].activity,'Thinking');
  screen.emit('display-removed');
  assert.ok(!child.focuses && !owner.focuses);
  controls.disconnected();
  const count=child.calls.length;
  emit(owner,'state',{key,activity:'stale'});
  assert.equal(child.calls.length,count);
  controls.destroy();
  assert.ok(child.dead && !owner.dead);
});

test('only the primary window can change companion preferences', t=>{
  const {preferences,owner,child}=fixture(t);
  const event = win => ({sender:win.webContents,senderFrame:win.webContents.mainFrame});
  assert.throws(()=>preferences(event(child),{shortcut:''}),/Settings/);
  assert.equal(preferences(event(owner),{shortcut:'',privacy:true,restore:true}).registered,false);
  assert.equal(preferences(event(owner)).restore,true);
  assert.equal(child.calls.at(-1)[1].privacy,true);
});

test('detaching after the main window closes never reads destroyed webContents', t => {
  const { owner, child, controls } = fixture(t);
  owner.destroy();
  Object.defineProperty(owner,'webContents',{get(){ throw Error('Object has been destroyed'); }});
  controls.destroy();
  assert.equal(child.isDestroyed(),true);
});
test('browser requests only forward web URLs from the current companion', t=>{
  const {child,owner,emit,key}=fixture(t);
  const count=owner.calls.length;
  for (const value of ['file:///tmp/test','javascript:alert(1)','bad',null])
    emit(child,'action',{key,type:'browser',value});
  emit(child,'action',{key:'stale',type:'browser',value:'https://example.org/'});
  assert.equal(owner.calls.length,count);
  emit(child,'action',{key,type:'browser',value:'https://example.org/',id:'other',html:'ignored'});
  assert.deepEqual(owner.calls.at(-1),['companion:command',{key,type:'browser',value:'https://example.org/'}]);
  assert.ok(owner.visible);
});
