'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'local-task-background-'));
const callbacks=new Map();let quitCount=0,shown=0,trays=[];
const fakeApp={isPackaged:true,isReady:()=>true,getPath:()=>directory,getAppPath:()=>process.cwd(),on:(name,fn)=>callbacks.set(name,fn),quit:()=>{quitCount++},setLoginItemSettings:()=>{}};
class FakeTray {constructor(){this.destroyed=false;trays.push(this)}setToolTip(){}setContextMenu(menu){this.menu=menu}on(){}destroy(){this.destroyed=true}}
const original=Module._load;
Module._load=function(name,...args){if(name==='electron')return {app:fakeApp,Tray:FakeTray,Menu:{buildFromTemplate:items=>items},nativeImage:{createFromPath:()=>({resize:()=>({})})}};return original.call(this,name,...args)};
const {initDatabase,closeDatabase}=require('../src/main/db');initDatabase(directory);
const background=require('../src/main/localTaskBackground');
test.after(()=>{closeDatabase();Module._load=original;fs.rmSync(directory,{recursive:true,force:true})});
test('tray and login settings apply locally and quit bypasses close-to-tray',()=>{
 background.initialize(()=>shown++);
 assert.equal(background.read().keepRunningInTray,false);
 assert.throws(()=>background.save({startAtLogin:'yes'}),/Invalid/);
 background.save({keepRunningInTray:true});assert.equal(background.read().keepRunningInTray,true);
 const events={};let hidden=0,prevented=0;
 background.attach({on:(name,fn)=>{events[name]=fn},hide:()=>hidden++});
 events.close({preventDefault:()=>prevented++});assert.equal(hidden,1);assert.equal(prevented,1);
 if(process.platform==='linux'){
  background.save({startAtLogin:true});
  const file=path.join(directory,'autostart','continuum.desktop');
  assert.match(fs.readFileSync(file,'utf8'),/Type=Application/);
  background.save({startAtLogin:false});assert.equal(fs.existsSync(file),false);
 }
 background.save({keepRunningInTray:false});assert.equal(shown,1);assert.equal(trays[0].destroyed,true);
 background.save({keepRunningInTray:true});
 trays.at(-1).menu.at(-1).click();assert.equal(quitCount,1);
 events.close({preventDefault:()=>prevented++});assert.equal(hidden,1);
});
test('desktop entry rejects newline injection and quotes paths',()=>{
 assert.throws(()=>background.desktopEntry('/tmp/app\nExec=oops'),/Invalid/);
 assert.ok(background.desktopEntry('/tmp/a b/App').includes('Exec="/tmp/a b/App"'));
});
