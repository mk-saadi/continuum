// Upward wheel regression: newly mounted tall rows must not push the reader
// toward newer messages. Uses the actual Casual and Workspace transcripts.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const esbuild=require('esbuild');
app.disableHardwareAcceleration();
const fixtureRoot=require('node:fs').mkdtempSync(path.join(os.tmpdir(),'continuum-chart-scroll-2026-12-22-'));
app.setPath('userData',path.join(fixtureRoot,'profile'));
app.setPath('sessionData',path.join(fixtureRoot,'session'));
let win;
app.whenReady().then(async()=>{
 const dir=fixtureRoot;
 console.log('Transcript fixture:',dir);
 await esbuild.build({entryPoints:[path.join(__dirname,'fixtures/chatPagination.jsx')],bundle:true,outfile:path.join(dir,'fixture.js'),loader:{'.png':'file'},define:{'process.env.NODE_ENV':'"test"'},plugins:[{name:'stub-chat',setup(build){build.onResolve({filter:/desktopChat\.mjs$/},()=>({path:path.join(__dirname,'fixtures/desktopChatStub.mjs')}));}}]});
 const assets=path.join(__dirname,'../dist/assets'),url=require('node:url').pathToFileURL(assets+'/').href;
 const css=(await Promise.all((await fs.readdir(assets)).filter(n=>n.endsWith('.css')).map(n=>fs.readFile(path.join(assets,n),'utf8')))).join('\n').replace(/url\(\.\//g,'url('+url);
 await fs.writeFile(path.join(dir,'app.css'),css);
 await fs.writeFile(path.join(dir,'index.html'),'<html data-theme="dark" data-theme-mode="dark" data-appearance="skeu"><head><link rel="stylesheet" href="app.css"><link rel="stylesheet" href="fixture.css"><style>html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
 win=new BrowserWindow({show:false,width:1200,height:900,webPreferences:{sandbox:true,offscreen:true,backgroundThrottling:false}});
 await win.loadFile(path.join(dir,'index.html'));
 const js=async code=>{const r=await win.webContents.executeJavaScript('(async()=>{try{return{value:await eval('+JSON.stringify(code)+')}}catch(e){return{error:String(e.stack)}}})()');if(r?.error)throw Error(r.error);return r?.value;};
 const pause=()=>new Promise(r=>setTimeout(r,150));
 for(const {workspace,mixed} of [{workspace:false,mixed:false},{workspace:true,mixed:false},{workspace:false,mixed:true},{workspace:true,mixed:true}]){
  await js(`window.renderScenario({key:'chart-${workspace}-${mixed}',sessionId:'chart-${workspace}-${mixed}',workspace:${workspace},messages:[...Array.from({length:60},(_,i)=>({id:i+1,role:i%2?'assistant':'user',content:i%4===0 ? String.fromCharCode(96).repeat(3)+'json:chart\\n'+JSON.stringify({type:${mixed} ? ['candlestick','line','bar','area','pie','scatter','radar'][Math.floor(i/4)%7] : 'candlestick',title:'Chart '+i,xAxisKey:'date',series:[{key:'close',label:'Value'}],data:Array.from({length:${mixed}?8:60},(_,j)=>({date:j,open:100,high:110,low:90,close:105}))})+'\\n'+String.fromCharCode(96).repeat(3) : 'Earlier message '+i+'\\n\\n'+('Earlier content. '.repeat(30))})),{id:61,role:'assistant',content:'A chart before the data.\\n\\n'+String.fromCharCode(96).repeat(3)+'json:chart\\n'+JSON.stringify({type:'candlestick',title:'Sixty sessions',xAxisKey:'date',data:Array.from({length:60},(_,i)=>({date:'Day '+i,open:100,high:110,low:90,close:105}))})+'\\n'+String.fromCharCode(96).repeat(3)}]})`);
  for(let n=0;n<40;n++){if(await js(`!!document.querySelector('.chart-data summary')`))break;await pause();}
  await js(`const s=document.querySelector('.chat-transcript-scroll');s.scrollTop=s.scrollHeight;s.dispatchEvent(new Event('scroll',{bubbles:true}));`);await pause();
  
  const before=await js(`({top:document.querySelector('.chat-transcript-scroll').scrollTop,height:document.querySelector('.chat-transcript-scroll').scrollHeight})`);
  await js(`window.turns=[];window.position=()=>{const p=document.querySelector('.chat-transcript-scroll'),top=p.getBoundingClientRect().top;const row=[...p.querySelectorAll('[data-message-id]')].find(r=>r.getBoundingClientRect().bottom>top);return{top:p.scrollTop,id:row?.dataset.messageId,y:row?.getBoundingClientRect().top-top}};void 0;`);const startPosition=await js('window.position()');for(let n=0;n<45;n++){const b=await js('window.position()');
   const at=await js(`(()=>{const pane=document.querySelector('.chat-transcript-scroll').getBoundingClientRect(),table=document.querySelector('.chart-table-scroll')?.getBoundingClientRect();let r=pane;if(table){const visible={left:Math.max(pane.left,table.left),right:Math.min(pane.right,table.right),top:Math.max(pane.top,table.top),bottom:Math.min(pane.bottom,table.bottom)};if(visible.right>visible.left&&visible.bottom>visible.top+10)r=visible;}return{x:Math.round((r.left+r.right)/2),y:Math.round((r.top+r.bottom)/2)}})()`);
   win.webContents.sendInputEvent({type:'mouseMove',x:at.x,y:at.y});
   win.webContents.sendInputEvent({type:'mouseWheel',x:at.x,y:at.y,deltaX:0,deltaY:120,canScroll:true});await pause();const a=await js('window.position()');assert.ok(Number(a.id)<=Number(b.id),`Upward wheel moved from message ${b.id} back down to ${a.id}`);if(a.id===b.id)assert.ok(a.y>=b.y-30,`Visible row jumped downward in history: ${JSON.stringify({b,a})}`);
  }
  const after=await js(`({top:document.querySelector('.chat-transcript-scroll').scrollTop,height:document.querySelector('.chat-transcript-scroll').scrollHeight,table:document.querySelector('.chart-data')?.open})`);
  console.log(JSON.stringify({workspace,mixed,before,after}));
  await fs.writeFile(path.join(dir,`${workspace?'workspace':'casual'}-${mixed?'mixed':'candles'}.png`),(await win.webContents.capturePage()).toPNG());
  const endPosition=await js('window.position()');assert.ok(Number(endPosition.id)<Number(startPosition.id)-3,'Upward scrolling must make progress through older messages');
 }
 win.destroy();app.exit(0);
}).catch(e=>{console.error(e);win?.destroy();app.exit(1);});
