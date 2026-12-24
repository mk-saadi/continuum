// Actual ChatInterface + chart disclosure in a virtualized transcript.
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
 for(const workspace of [false,true]){
  await js(`window.renderScenario({key:'chart-${workspace}',sessionId:'chart-${workspace}',workspace:${workspace},messages:[...Array.from({length:60},(_,i)=>({id:i+1,role:i%2?'assistant':'user',content:'Earlier message '+i+'\\n\\n'+('Earlier content. '.repeat(30))})),{id:61,role:'assistant',content:'A chart before the data.\\n\\n'+String.fromCharCode(96).repeat(3)+'json:chart\\n'+JSON.stringify({type:'candlestick',title:'Sixty sessions',xAxisKey:'date',data:Array.from({length:60},(_,i)=>({date:'Day '+i,open:100,high:110,low:90,close:105}))})+'\\n'+String.fromCharCode(96).repeat(3)}]})`);
  for(let n=0;n<40;n++){if(await js(`!!document.querySelector('.chart-data summary')`))break;await pause();}
  await js(`document.querySelector('.chart-data summary').click()`);await pause();
  await js(`const s=document.querySelector('.chat-transcript-scroll');s.scrollTop=s.scrollHeight;s.dispatchEvent(new Event('scroll',{bubbles:true}));`);await pause();
  const table=await js(`(()=>{const t=document.querySelector('.chart-table-scroll');t.scrollTop=t.scrollHeight;return{height:t.clientHeight,scroll:t.scrollHeight}})()`);
  assert.ok(table.height<=320&&table.scroll>table.height,'Long chart data must stay in a bounded scrollable table');
  const before=await js(`({top:document.querySelector('.chat-transcript-scroll').scrollTop,height:document.querySelector('.chat-transcript-scroll').scrollHeight})`);
  for(let n=0;n<12;n++){
   const at=await js(`(()=>{const pane=document.querySelector('.chat-transcript-scroll').getBoundingClientRect(),table=document.querySelector('.chart-table-scroll')?.getBoundingClientRect();let r=pane;if(table){const visible={left:Math.max(pane.left,table.left),right:Math.min(pane.right,table.right),top:Math.max(pane.top,table.top),bottom:Math.min(pane.bottom,table.bottom)};if(visible.right>visible.left&&visible.bottom>visible.top+10)r=visible;}return{x:Math.round((r.left+r.right)/2),y:Math.round((r.top+r.bottom)/2)}})()`);
   win.webContents.sendInputEvent({type:'mouseMove',x:at.x,y:at.y});
   win.webContents.sendInputEvent({type:'mouseWheel',x:at.x,y:at.y,deltaX:0,deltaY:400,canScroll:true});await pause();
  }
  const after=await js(`({top:document.querySelector('.chat-transcript-scroll').scrollTop,height:document.querySelector('.chat-transcript-scroll').scrollHeight,table:document.querySelector('.chart-data')?.open})`);
  console.log(JSON.stringify({workspace,before,after}));
  await fs.writeFile(path.join(dir,workspace?'workspace.png':'casual.png'),(await win.webContents.capturePage()).toPNG());
  assert.ok(after.top<before.top-500,'Expanded chart data must allow upward transcript scrolling');
 }
 win.destroy();app.exit(0);
}).catch(e=>{console.error(e);win?.destroy();app.exit(1);});
