const {app,BrowserWindow,WebContentsView,session}=require('electron');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createBrowserPane}=require('../src/main/browserPane');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'browser-sleep-')));
app.whenReady().then(async()=>{
  let requests=0,busy=false;
  const server=http.createServer((req,res)=>{if(req.url==='/favicon.ico'){res.setHeader('Content-Type','image/svg+xml');return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7"/></svg>');}
    requests++;res.end('<title>Sleep fixture</title><h1>Awake</h1>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${server.address().port}/`;
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
  await win.loadURL('data:text/html,host');
  const views=[];
  class View extends WebContentsView{constructor(options){super(options);views.push(this);}}
  const saved={tabs:Array.from({length:25},(_,i)=>({id:`saved-${i}`,sessionId:`chat-${i}`,url,title:`Saved ${i}`})),selected:[],visits:[]};
  const persistence={readBrowser:()=>saved,hasSession:()=>true,writeBrowser:()=>{}};
  const pane=createBrowserPane({window:win,WebContentsView:View,session,openExternal:()=>{},persistence,hibernationDelay:100,isSessionBusy:()=>busy});
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const until=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await wait(25);}throw Error('Timed out');};
  const show=id=>pane.present({id,sessionId:`chat-${id.split('-')[1]}`,bounds:{x:0,y:0,width:500,height:500}});
  try{
    assert.equal(pane.list({sessionId:'chat-24'}).length,1);
    assert.equal(views.length,0,'restored tabs allocate no browser views');
    assert.equal(requests,0,'unvisited saved sites make no requests');
    show('saved-24'); await until(()=>requests>0);
    assert.equal(views.length,1,'only selected page wakes');
    await wait(180);assert.equal(pane.list({sessionId:'chat-24'})[0].hibernated,false,'visible tab stays alive');
    await until(()=>pane.list({sessionId:'chat-24'})[0].favicon);
    const icon=pane.list({sessionId:'chat-24'})[0].favicon;
    const firstContents=views[0].webContents;
    busy=true;assert.equal(pane.canHibernate({sessionId:'chat-24'}),false);pane.present({hidden:true});await wait(180);
    assert.equal(pane.list({sessionId:'chat-24'})[0].hibernated,false,'ongoing work prevents sleep');
    busy=false;await until(()=>pane.list({sessionId:'chat-24'})[0].hibernated);
    await until(()=>firstContents.isDestroyed());
    assert.equal(pane.list({sessionId:'chat-24'})[0].title,'Sleep fixture');
    assert.equal(pane.list({sessionId:'chat-24'})[0].favicon,icon);
    show('saved-24');await until(()=>requests>=2);
    assert.equal(views.length,2,'wake recreates a view');
    assert.equal(pane.list({sessionId:'chat-0'})[0].hibernated,true,'other panels remain asleep');
    pane.lifecycle({delayMs:0});pane.present({hidden:true});await wait(180);
    assert.equal(pane.list({sessionId:'chat-24'})[0].hibernated,false,'Never disables timed sleep');
    for(let i=0;i<24;i++)pane.create({id:`new-${i}`,sessionId:'new-chat',url,deferLoad:true});
    assert.equal(pane.list({sessionId:'new-chat'}).length,24,'more than 20 websites can stay open');
    assert.ok(pane.storageContents().length>20,'there is no live website cap');
    busy=true;
    pane.create({id:'busy-extra',sessionId:'busy',url,deferLoad:true});
    assert.equal(pane.hasTab('busy-extra'),true,'ongoing work does not impose a website count limit');
    pane.close({id:'saved-0'});assert.equal(pane.list({sessionId:'chat-0'}).length,0,'sleeping tabs close without waking');
    console.log('PASS: lazy restoration, timed view destruction, wake, busy protection, Never, unlimited live websites and dormant close');
  }finally{pane.dispose();win.destroy();server.close();}
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
