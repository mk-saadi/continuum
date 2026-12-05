const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
 const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prompt-edit-'));
 const browser = new BrowserWindow({show:false,width:1200,height:900,webPreferences:{sandbox:true}});
 try {
  await esbuild.build({stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
   import React from 'react'; import {createRoot} from 'react-dom/client';
   import {ChatInterface} from './src/components/main-app/ChatInterface';
   const root=createRoot(document.getElementById('root'));
   window.api={getSessionAgent:async()=>null,getEffectiveSettings:async()=>({effective:{}})};
   window.renderMode=workspace=>{
    window.session={id:'session',project_id:workspace?'project':null,messages:[{id:1,role:'user',content:'Original prompt'},{id:2,role:'assistant',content:'Old response'}]};
    const api={loadDisplaySession:async()=>window.session,getAllSessions:async()=>[],getOrCreateSession:async()=>{await new Promise(r=>window.prepared=r);}};
    const palace={api,sessionId:'session',enabled:false,setDraftTokens(){},refresh:async()=>{},schedule(){},finishMessage:async()=>window.session.messages.at(-1)};
    root.render(<ChatInterface key={String(workspace)} tabSaved tabActive baseUrl="http://fixture.invalid" palace={palace} selectedModel="model" models={[{id:'model',name:'Model'}]} engineRunning activeProjectId={workspace?'project':null} projects={[{id:'project',name:'Project'}]} avatarSettings={{showAvatars:false,modelAvatars:{}}} />);
   }; window.renderMode(false);
  `},bundle:true,loader:{'.css':'empty'},outfile:path.join(dir,'fixture.js'),plugins:[{name:'stubs',setup(b){
   b.onResolve({filter:/useAppToast\.jsx$/},()=>({path:'toast',namespace:'toast'})); b.onLoad({filter:/.*/,namespace:'toast'},()=>({contents:'export function useToastMessage(){} export function useAppToast(){return ()=>{}}'}));
   b.onResolve({filter:/desktopChat\.mjs$/},()=>({path:'chat',namespace:'stub'}));
   b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:
    'export async function indexDesktopDocuments(){} export async function runDesktopChat(options){window.runOptions=options; options.onText("New streaming response"); return await new Promise(resolve=>{window.finishRun=()=>{window.session.messages=[{id:1,role:"user",content:options.newContent},{id:3,role:"assistant",content:"New streaming response"}]; resolve({text:"New streaming response",message:window.session.messages[1]});};});}'}));
  }}]});
  await fs.writeFile(path.join(dir,'index.html'),'<div id="root"></div><script src="fixture.js"></script>');
  await browser.loadFile(path.join(dir,'index.html'));
  console.log(await browser.webContents.executeJavaScript(`(async()=>{
   const wait=()=>new Promise(r=>setTimeout(r,140)); const check=(v,m)=>{if(!v)throw Error(m)};
   for(const workspace of [false,true]){
    window.renderMode(workspace); await wait();await wait();
    const edit=document.querySelector('[aria-label="Edit message"]');check(edit,'edit available '+workspace+': '+document.body.textContent);edit.click();await wait();
    const input=document.querySelector('textarea[aria-label="Edit message"]');check(input,'edit field opens');
    const surface=input.closest('.modern-composer.material-chat-composer.sk-composer');
    check(surface,'editor reuses current composer surface');
    check(!surface.querySelector('button'),'edit actions stay outside textarea surface');
    if(!workspace)check(input.closest('[data-message-id]').classList.contains('w-full'),'casual editor uses full row width');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Edited prompt');input.dispatchEvent(new Event('input',{bubbles:true}));await wait();
    input.closest('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await wait();
    check(!document.body.textContent.includes('Old response'),'old reply hidden before session preparation '+workspace);
    check(/Processing prompt|Prompt processing|Working|Generating/.test(document.body.textContent),'working indicator visible before session preparation '+workspace);
    check(document.body.textContent.includes('Edited prompt')&&!document.body.textContent.includes('Original prompt'),'edited prompt visible immediately '+workspace);
    check(document.querySelectorAll('[data-message-id]').length===2 || workspace,'one prompt and working reply');
    window.prepared();await wait();await wait();
    check(!document.body.textContent.includes('Old response'),'stale saved snapshot does not restore old reply');
    check(document.body.textContent.includes('New streaming response'),'replacement streams '+workspace);
    check(window.runOptions.branchMessageId===1&&window.runOptions.newContent==='Edited prompt','branch request uses edit');
    window.finishRun();await wait();await wait();
    check(document.body.textContent.includes('Edited prompt')&&!document.body.textContent.includes('Old response'),'completed branch remains visible');
   }return 'Prompt edit UI checks passed for casual and workspace';
  })()`));
 }catch(e){console.error(e);process.exitCode=1;}finally{browser.destroy();await fs.rm(dir,{recursive:true,force:true});app.exit(process.exitCode || 0);}
});
