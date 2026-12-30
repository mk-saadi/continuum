// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/chatPreviewPerformance.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-previews-'));
  const win = new BrowserWindow({show:true, webPreferences:{sandbox:true}});
  try {
    const {PNG_BASE64} = await import('./fixtures/visionImages.mjs');
    await require('esbuild').build({stdin:{loader:'jsx',resolveDir:process.cwd(),contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import AttachmentPreview from './src/components/chat/AttachmentPreview.jsx';
      import CasualActivity from './src/components/chat/CasualActivity.jsx';
      const src='data:image/png;base64,${PNG_BASE64}';
      window.requests=[]; window.opens=[];
      window.api={
        previewAttachment:async ({attachment,thumbnail})=>{
          requests.push([attachment.id,thumbnail]);
          return {dataUrl:src};
        },
        openAttachment:async ({attachment})=>opens.push(attachment.id)
      };
      const files=['image/png','video/mp4','application/pdf','text/plain','application/zip'].map((mime_type,i)=>({
        id:i+1,version_id:i+1,session_id:'test',mime_type,name:'file'+i
      }));
      const steps=['read_project_file','browser','execute_command'].map(toolName=>({
        type:'tool_call',id:toolName,toolName,status:'complete',args:{},result:'log',
        get toolImages(){window.imageReads++;return [src]}
      }));
      window.imageReads=0;
      createRoot(document.querySelector('main')).render(<>
        <CasualActivity steps={steps} stateKey="fixture" />
        <AttachmentPreview attachments={files}/>
        <div style={{height:4000}}/>
        <AttachmentPreview attachments={[{...files[0],id:10,version_id:10,name:'offscreen'}]}/>
      </>);
    `},bundle:true,loader:{'.png':'dataurl'},outfile:path.join(dir,'fixture.js')});
    await fs.writeFile(path.join(dir,'index.html'),'<main></main><script src="fixture.js"></script>');
    await win.loadFile(path.join(dir,'index.html'));
    await win.webContents.executeJavaScript(`(async()=>{
      const check=(ok,msg)=>{if(!ok)throw Error(msg)};
      const tick=()=>new Promise(r=>setTimeout(r,100));
      const click=async selector=>{document.querySelector(selector).click();await tick()};
      for(let i=0;i<30&&!requests.length;i++)await tick();
      check(requests.length && requests.every(([id,thumb])=>id===1&&thumb),'Only nearby thumbnails requested');
      check(!document.querySelector('video,pre,.tool-call-card') && !imageReads,'Closed activity accessed tools');
      await click('summary');
      check(document.querySelectorAll('.tool-call-card').length===3,'Missing tools');
      check(!document.querySelector('.tool-call-card img, .tool-call-detail, pre'),'Closed tool mounted details');
      await click('[data-tool="read_project_file"] button');
      check(document.querySelector('.tool-call-card img'),'No expanded preview');
      await click('summary');
      check(!document.querySelector('.tool-call-card, .tool-call-detail'),'Activity retained children');
      await click('[aria-label="View image file0"]');
      check(requests.filter(([,thumb])=>!thumb).length===1&&document.querySelector('dialog img'),'Original not loaded on demand');
      await click('[aria-label="Next media"]');
      check(requests.at(-1)[0]===2&&document.querySelector('dialog video'),'Video not loaded on navigation');
      await click('[aria-label="Close media viewer"]');
      check(!document.querySelector('video, dialog'),'Viewer did not unmount');
      for(const i of [2,3,4])await click('[aria-label="Open attachment file'+i+'"]');
      check(opens.join()==='3,4,5'&&requests.every(([id])=>id<=2),'Document preview read');
      document.querySelector('[aria-label="View image offscreen"]').scrollIntoView();
      await tick();
      check(requests.some(([id,thumb])=>id===10&&thumb),'Scrolled thumbnail not loaded');
    })()`);
    console.log('Mixed attachments, on-demand originals, viewport and Activity unmount passed');
  } finally {
    await fs.rm(dir,{recursive:true,force:true});
    win.destroy();
  }
}).then(()=>app.exit(0)).catch(error=>{console.error(error);app.exit(1)});
