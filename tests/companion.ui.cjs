// Real Electron windows, production companion/preloads and chat pane, scripted model.
const electron = require('electron');
const { app, BrowserWindow } = electron;
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const esbuild = require('esbuild');
const watchdog = setTimeout(()=>app.exit(1),90000);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
async function until(fn,label) {
  for (let i=0;i<100;i++) { if (await fn()) return; await wait(50); }
  throw Error(label);
}
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'companion-ui-'));
  app.setPath('userData',dir);
  let child, result=0;
  const owner = new BrowserWindow({show:false,webPreferences:{sandbox:true,preload:path.resolve(dir,'preload.js')}});
  const events = [];
  electron.ipcMain.on('companion:state',(_,data)=>events.push(data));
  const run = code => owner.webContents.executeJavaScript(code);
  const ui = code => child.webContents.executeJavaScript(code);
  app.on('browser-window-created',(_,win)=>{
    child=win;
    child.webContents.on('console-message',(_,level,msg)=>console.log('child',msg));
  });
  try {
    const production = await fs.readFile('src/preload.js','utf8');
    await fs.writeFile(path.join(dir,'preload.js'),"const {contextBridge,ipcRenderer}=require('electron');\n"+production.slice(production.indexOf("contextBridge.exposeInMainWorld('desktopCompanion'")));
    const built = path.join(dir,'companion');
    await (await import('../scripts/build-companion.mjs')).buildCompanion(built);
    const companion = require('../src/main/companion').install(()=>owner,{...electron,globalShortcut:{register:()=>true,unregister(){}}},built);
    await esbuild.build({entryPoints:['tests/fixtures/chatPagination.jsx'],bundle:true,loader:{'.png':'dataurl','.css':'empty'},
      outfile:path.join(dir,'fixture.js'),define:{'process.env.NODE_ENV':'"test"'},plugins:[{name:'companion',setup(build){
        build.onLoad({filter:/desktopChatStub\.mjs$/},async({path:filename})=>({
          contents: (await fs.readFile(filename,'utf8')).replace('window.__inferenceMessages = options.messages;', `
            window.__inferenceMessages=options.messages; window.sourceSurface=options.responseSurface;
            window.pushChunk=options.onText;
            await new Promise(resolve=>window.processingDone=resolve);
            options.onExecutionSteps([{type:'thought',id:'think',status:'running',content:'private reasoning'}]);
            await new Promise(resolve=>window.thinkingDone=resolve);
            options.onExecutionSteps([]);
          `)
        }));
        build.onResolve({filter:/desktopChat\.mjs$/},()=>({path:path.resolve('tests/fixtures/desktopChatStub.mjs')}));
        build.onLoad({filter:/chatPagination\.jsx$/},async ({path:filename})=>{
          const source = await fs.readFile(filename,'utf8') + `
            import {TabProvider,useTabs} from '../../src/context/TabContext.jsx';
            import {useCompanionTabs} from '../../src/hooks/useCompanionTabs.jsx';
            import {updateMascotSettings} from '../../src/lib/mascotStore.mjs';
            import {mascotEvent, mascotComposing} from '../../src/lib/mascotActivity.mjs';
            import MascotArtwork from '../../src/components/mascot/MascotArtwork.jsx';
            const preview=document.body.appendChild(document.createElement('div'));
            preview.id='reference';
            preview.style.cssText='position:fixed;left:0;top:0;pointer-events:none';
            const previewRoot=createRoot(preview);
            window.changeSize=(size,state,glassSphere,animation='reduced')=>{
              preview.style.width=preview.style.height=size+'px';
              previewRoot.render(<MascotArtwork glassSphere={glassSphere} shape="ghost" state={state} reduced/>);
              return updateMascotSettings({size,glassSphere,shape:'ghost',animation});
            };
            window.mascotEvent=mascotEvent;
            window.stopTyping=id=>mascotComposing(id,false);
            function Tabs() {
              const tabs=useTabs();
              window.tabState=tabs;
              window.target=useCompanionTabs();
              return null;
            }
            window.memoryPalace={
              getOrCreateSession:async(id,model_id,project_id)=>{window.newRow={id,model_id,project_id}},
              moveSession:async(id,folder_name)=>({...window.newRow,folder_name:window.folder=folder_name})
            };
            window.testTabs=()=>{
              window.chatAPI={};
              root.render(<TabProvider><Tabs/></TabProvider>);
            };
          `;
          return {contents:source.replace('onSelectModel={() => {}}','onSelectModel={id=>window.selected=id}').replace('window.chatAPI = {};', `
            window.api = {stageAttachments: async files => {
              window.pastedBytes = await files[0].text();
              return files.map(f=>({name:f.name,size:f.size,mime_type:f.type}));
            }};
            window.chatAPI = {
              onStreamStatus(fn){ window.emitStream=fn; }, onAskUser(fn){window.question=fn;},
              onToolApproval(fn){window.approval=fn;},
              async steer(data){ window.steered=data; return { record:{...data,id:'instruction',state:'queued'} }; },
              async respondToAskUser(request,id,text){ window.answered=[request,id,text]; },
              async respondToToolApproval(request,id,choice){ window.decision=[request,id,choice]; }
            };
          `).replace('window.api = {\n  listAgents:', 'Object.assign(window.api,{\n  listAgents:').replace('};\n\nfunction createApi()', '});\n\nfunction createApi()').replace('const [tabActive,',`
            const [binding,setBinding]=useState(null);
            React.useEffect(()=>window.desktopCompanion.subscribe('attached',setBinding),[]);
            const [tabActive,`).replace('<ChatInterface','<ChatInterface companion={binding} modelControls={{models:[{id:"test-model",name:"Muse Glimmer"},{id:"next",name:"Another model"}],engineRunning:true,onLoadModel:async id=>window.loaded=id,onUnloadModel:async id=>window.unloaded=id}}').replace('showAvatars: false','showAvatars:true,modelAvatars:{}').replace('models={[]}', 'models={[{id:"test-model",name:"Muse Glimmer"},{id:"next",name:"Another model"}]}'), loader:'jsx'};
        });
      }}]});
    await fs.writeFile(path.join(dir,'index.html'),'<div id="root"></div><script src="fixture.js"></script>');
    owner.webContents.on('console-message',(_,level,msg)=>{if(level>=3)console.log('owner',msg);});
    await owner.loadFile(path.join(dir,'index.html'));
    for (const id of ['casual','workspace']) {
      const zoom = id==='casual' ? 1 : 1.2;
      owner.webContents.setZoomFactor(zoom);
      await run(`window.__runDesktopChatCalls=0; window.renderScenario({key:'${id}',sessionId:'${id}',workspace:${id==='workspace'},messages:[],tabSaved:false})`);
      await until(()=>run(`!!document.querySelector('[aria-label^="Agent Run Settings"]')`),'settings');
      await wait(400);
      await run(`document.querySelector('[aria-label^="Agent Run Settings"]').click()`);
      await until(()=>run(`!![...document.querySelectorAll('[aria-label="Run Settings"] button')].find(b=>b.textContent.includes('Open floating window'))`),'open control');
      await run(`[...document.querySelectorAll('[aria-label="Run Settings"] button')].find(b=>b.textContent.includes('Open floating window')).click()`);
      await until(()=>child && ui('!!document.querySelector("#models .select-field-trigger:enabled") && !!document.querySelector("#text:enabled")'),'connected');
      assert.equal(await ui('typeof window.chatAPI'),'undefined');
      assert.equal(await ui('document.getElementById("workspace").hidden'),id==='casual');
      await run(`document.documentElement.dataset.appearance='${id==='workspace'?'skeu':'flat'}'`);
      await wait(950);
      assert.equal(await ui('document.documentElement.dataset.appearance'),id==='workspace'?'skeu':'flat');
      assert.equal(await ui('document.getElementById("mascot").dataset.state'),'idle');
      if (process.env.CAPTURE_COMPANION) await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,id+'.png'),(await child.capturePage()).toPNG());
      assert.equal(await ui('!!document.querySelector("#load,#settings")'),false);
      await ui('document.querySelector("#models .select-field-trigger").click()');
      await until(()=>ui('document.querySelectorAll(".select-field-menu [role=option]").length===2'),'shared picker');
      await wait(150);
      if (process.env.CAPTURE_COMPANION) await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,id+'-picker.png'),(await child.capturePage()).toPNG());
      await run('window.selected=window.loaded=null');
      await ui('document.querySelectorAll(".select-field-menu [role=option]")[1].click()');
      await until(()=>run('window.selected==="next" && window.loaded==="next"'),'model selection and loading');
      await run('window.setChatActive(false)');
      await ui(`const transfer=new DataTransfer();transfer.items.add(new File(['original bytes'],'sample.txt',{type:'text/plain'}));
        document.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer}))`);
      await until(()=>ui('!!document.querySelector("#files button")'),'file received');
      assert.equal(await run('window.pastedBytes'),'original bytes');
      await ui('document.querySelector("#files button").click()');
      await until(()=>ui('!document.querySelector("#files button")'),'file removed');
      await ui(`document.getElementById('text').value='shared draft'; document.getElementById('text').dispatchEvent(new Event('input'))`);
      await until(()=>run(`[...document.querySelectorAll('textarea')].some(t=>t.value==='shared draft')`),'shared draft');
      await ui('void window.companion.onCursor(p => window.cursorPoint = p)');
      await run("window.changeSize(180,'idle',false,'full')");
      await ui(`document.getElementById('compact').click()`);
      await until(()=>ui('document.body.classList.contains("compact")'),'compact draft');
      assert.equal(await ui('document.getElementById("text").value'),'shared draft');
      assert.equal(await ui('document.body.innerText.trim()'),'');
      assert.equal(await ui('document.querySelector("#mascot").title'),'');
      await until(async () => {
        const local = await ui('window.cursorPoint');
        const cursor = electron.screen.getCursorScreenPoint(), bounds = child.getContentBounds();
        return local && local.x === cursor.x - bounds.x && local.y === cursor.y - bounds.y;
      },'desktop cursor relative to mascot');
      const ink = (selector, sphere) => `(() => {
        const canvas=document.querySelector('${selector}');
        if (!canvas) return null;
        const {width:w,height:h}=canvas;
        const {data}=canvas.getContext('2d').getImageData(0,0,w,h);
        let left=w,right=-1,top=h,bottom=-1;
        for(let y=0;y<h;y++) for(let x=0;x<w;x++) if(data[4*(y*w+x)+3]>${sphere ? 220 : 12}) {
          left=Math.min(left,x);right=Math.max(right,x);
          top=Math.min(top,y);bottom=Math.max(bottom,y);
        }
        return right<0?null:[w,h,right-left+1,bottom-top+1];
      })()`;
      for (const glassSphere of [false,true]) for (const size of [240,80,180]) {
        const state=await ui('document.querySelector("#mascot").dataset.state');
        await run('window.changeSize('+size+','+JSON.stringify(state)+','+glassSphere+')');
        const expected=Math.round(size*zoom);
        await until(()=>child.getBounds().width===expected && child.getBounds().height===expected,'live size '+size);
        let reference, floating;
        await until(async()=>{
          reference=await run(ink('#reference canvas',glassSphere));
          floating=await ui(ink('#mascot',glassSphere));
          return reference && floating && floating[0]===expected && reference.every((v,i)=>Math.abs(v-floating[i])<=1);
        },'matching particle bounds '+size).catch(e=>{ console.log(reference,floating); throw e; });
        if (glassSphere) assert.ok(floating.slice(2).every(d=>Math.abs(d-floating[0]*.84)<=2), JSON.stringify(floating));
        console.log('sphere',glassSphere,'zoom',zoom,'setting',size,'main vs companion',reference,floating);
      }
      await wait(350);
      const shadows=await ui(`(()=>{
        const c=document.getElementById('mascot'),g=c.getContext('2d');
        return [[.065,.5],[.935,.5],[.5,.95]].map(([x,y])=>g.getImageData(x*c.width,y*c.height,1,1).data[3]);
      })()`);
      assert.ok(shadows.every(a=>a>0 && a<220),'soft shadow on both sides and below');
      if (process.env.CAPTURE_COMPANION) {
        await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,id+'-mascot.png'),(await child.capturePage()).toPNG());
        const backdrop=await child.webContents.insertCSS('html:root{background:#171717!important}');
        await wait(120);
        await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,id+'-glass.png'),(await child.capturePage()).toPNG());
        await child.webContents.removeInsertedCSS(backdrop);
      }
      await ui('document.getElementById("mascot").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}))');
      await until(()=>ui('!document.body.classList.contains("compact")'),'full draft');
      await ui(`document.getElementById("text").value="Check ${id}"; document.getElementById("text").dispatchEvent(new Event("input")); document.getElementById("send").click()`);
      await until(()=>run('window.__runDesktopChatCalls===1'),'send through original pane');
      assert.equal(await run('window.sourceSurface'),'floating');
      assert.deepEqual(await run('window.__inferenceMessages'),[{role:'user',content:'Check '+id}]);
      await until(()=>ui('document.getElementById("activity").textContent==="Processing prompt…"'),'prefill');
      await run('window.processingDone()');
      await until(()=>ui('document.getElementById("activity").textContent==="Thinking…"'),'thinking');
      await run('window.thinkingDone()');
      await until(()=>ui('!!document.querySelector(".live") && document.querySelector(".live").textContent.includes("Streamed")'),'live text');
      const start = events.length;
      await run(`(async()=>{for(let i=0;i<40;i++){window.pushChunk("abcdefghij");await new Promise(resolve=>setTimeout(resolve,10))}})()`);
      await until(()=>ui('document.querySelector(".live")?.textContent.endsWith("abcdefghij".repeat(40))'),'buffer delivered');
      const deltas = events.slice(start).filter(e=>e.append);
      assert.equal(deltas.map(e=>e.append).join('').length,400);
      assert.ok(deltas.length<=6);
      console.log(id, '40 chunks delivered in', deltas.length, 'appends');
      await run(`window.emitStream({sessionId:'${id}',status:'generating',runId:'run-${id}'})`);
      await until(()=>ui('document.getElementById("text").placeholder.startsWith("Steer")'),'steering enabled');
      await ui(`document.getElementById('text').value='new constraint';document.getElementById('text').dispatchEvent(new Event('input'));document.getElementById('send').click()`);
      await until(()=>run(`window.steered?.sessionId==='${id}'`),'steering');
      assert.equal(await run('window.steered.responseSurface'),'floating');
      assert.equal(await run('window.steered.runId'),'run-'+id);
      await run(`window.decision=window.answered=null;
        window.question({sessionId:'${id}',requestId:'q',questionId:'q1',stepId:'s',question:'Continue?',options:['Yes']});
        window.approval({sessionId:'${id}',requestId:'a',approvalId:'a1',name:'read',args:{path:'sample'},worker:{name:'Researcher'}})`);
      await until(()=>ui('!!document.querySelector("details")'),'approval');
      await ui(`document.querySelector("details").open=true;
        document.querySelector("details button").click();
        [...document.querySelectorAll("#requests button")].find(b=>b.textContent==="Yes").click()`);
      await until(()=>run('!!window.decision && !!window.answered'),'question and approval');
      assert.deepEqual(await run('window.decision'),['a','a1','allow']);
      assert.deepEqual(await run('window.answered'),['q','q1','Yes']);
      await run(`window.question({sessionId:'${id}',stepId:'s',resolved:true});window.approval({sessionId:'${id}',approvalId:'a1',resolved:true})`);
      await until(()=>ui('!document.querySelector("details")'),'resolved');
      await ui('document.getElementById("compact").click()');
      await until(()=>ui('document.body.classList.contains("compact")'),'compact');
      await ui('document.getElementById("compact").click()');
      await run(`window.emitStream({sessionId:'${id}',status:'idle'});window.__finishStreamingReply()`);
      await until(()=>ui('document.getElementById("stop").hidden'),'finished');
      await until(()=>ui('document.querySelector("#history").textContent.includes("Streamed")'),'response');
      await until(()=>ui('!!document.querySelector(".markdown table")'),'shared markdown');
      assert.equal(await ui('document.getElementById("activity").textContent'),'');
      assert.equal(await run('window.__runDesktopChatCalls'),1);
      await run(`window.desktopCompanion.open('${id}')`);
      assert.equal(BrowserWindow.getAllWindows().length,2);
      if (process.env.CAPTURE_COMPANION) await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,id+'-active.png'),(await child.capturePage()).toPNG());
      await ui('document.getElementById("compact").click()');
      await run(`window.stopTyping('${id}')`);
      const face = name => ui('document.querySelector("#mascot").dataset.state==='+JSON.stringify(name));
      await until(()=>face('idle'),'idle after historical response');
      if (id==='casual') {
        await run(`window.mascotEvent('${id}','fresh',{type:'begin'})`);
        await until(()=>face('thinking'),'thinking');
        await run(`window.mascotEvent('${id}','fresh',{type:'end',outcome:'completed'})`);
        await until(()=>face('happy'),'happy briefly');
        await wait(8100);
        await until(()=>face('idle'),'settled idle');
      }
      await ui('document.getElementById("compact").click()');
      await until(()=>ui('!document.body.classList.contains("compact")'),'restore');
      await ui('setTimeout(() => document.getElementById("close").click(), 20)');
      await until(()=>child.isDestroyed(),'closed');
      assert.ok(!owner.isDestroyed());
      console.log('PASS',id);
    }
    const avatar = 'data:image/png;base64,'+(await fs.readFile('assets/continuum-notification.png')).toString('base64');
    await run(`window.renderScenario({key:'long',sessionId:'long',messages:Array.from({length:14},(_,i)=>({
      id:i+1,role:i%2?'assistant':'user',content:i%2?'## Result '+i+'\\n\\n**Verified**':'Request '+i,
      created_at:'2026-12-30 01:02:03',stats:i%2?{finishedAtMs:Date.UTC(2026,11,30,1,4,5),completionTokens:234,tokensPerSecond:12}:null,
      agent_name:'Senior Developer',agent_avatar_url:i%2?'${avatar}':null
    }))})`);
    await wait(500);
    const historyStart = events.length;
    await run('window.desktopCompanion.open("long")');
    await until(()=>ui('document.querySelectorAll("#history article").length===6 && document.querySelectorAll(".author img").length===3'),'bounded transcript');
    await until(()=>ui('document.querySelector(".author img").naturalWidth>0'),'loaded avatar');
    assert.equal(await ui('document.querySelector(".author strong").textContent'),'Senior Developer');
    assert.equal(await ui('document.querySelector(".markdown h2").textContent'),'Result 9');
    assert.equal(await ui('document.querySelector(".user").textContent'),'Request 8');
    assert.equal(await ui('document.querySelectorAll(".meta button").length'),6);
    assert.equal(await ui('document.querySelector(".assistant-time time").dateTime'),'2026-12-30T01:04:05.000Z');
    assert.equal(await ui('document.querySelector(".user-time time").dateTime'),'2026-12-30T01:02:03.000Z');
    assert.doesNotMatch(await ui('document.querySelector("#history").innerText'),/tok\/sec|output|Activity/);
    await ui('window.copies=[]; Object.defineProperty(navigator,"clipboard",{value:{writeText:t=>window.copies.push(t)}});document.querySelector(".user-time button").click();document.querySelector(".assistant-time button").click()');
    assert.deepEqual(await ui('window.copies'),['Request 8','## Result 9\n\n**Verified**']);
    await wait(1300);
    assert.equal(await run('window.sessionMessageCount("long")'),14);
    assert.ok(events.slice(historyStart).every(e=>!e.messages || e.messages.length<=6));
    if (process.env.CAPTURE_COMPANION) await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,'agent.png'),(await child.capturePage()).toPNG());
    await until(()=>ui('document.querySelector("main").scrollTop + document.querySelector("main").clientHeight >= document.querySelector("main").scrollHeight-2'),'anchored latest');
    const idle = events.length;
    await wait(700);
    assert.equal(events.slice(idle).filter(e=>e.messages || e.append).length,0);
    await ui('setTimeout(()=>document.getElementById("close").click(),20)');
    await until(()=>child.isDestroyed(),'history closed');
    console.log('PASS six displayed, 14 retained, agent avatar and name, idle transcript traffic');
    await run('window.testTabs()');
    await until(()=>run('!!window.tabState'),'TabProvider');
    await run(`window.tabState.openSessionTab({id:'initial',title:'Owner',project_id:'project',model_id:'model'})`);
    await until(()=>run('window.tabState.activeTab.sessionId==="initial"'),'workspace owner');
    await run('window.desktopCompanion.open("initial")');
    await until(()=>run('window.target?.id==="initial"'),'attached owner');
    const original = child;
    await run('window.tabState.openTab("model")');
    await wait(100);
    assert.equal(await run('window.target.id'),'initial');
    await run('window.oldKey=window.target.key;true');
    await ui('document.getElementById("workspace").click()');
    await until(()=>run('window.target?.id===window.newRow?.id && !!window.newRow'),'new workspace chat');
    assert.equal(await run('window.folder'),'Floating');
    assert.equal(await run('window.newRow.project_id'),'project');
    assert.equal(await run('window.tabState.activeTab.sessionId!==window.target.id'),true);
    assert.equal(original,child);
    await ui('document.getElementById("reveal").click()');
    await until(()=>run('window.tabState.activeTab.sessionId===window.target.id'),'revealed');
    await ui('document.getElementById("casual").click()');
    await until(()=>run('window.newRow.project_id===null && window.newRow.id===window.target?.id'),'new casual');
    await run('window.desktopCompanion.detach(window.oldKey)');
    await wait(120);
    assert.ok(!child.isDestroyed());
    owner.hide();
    assert.ok(child.isVisible());
    await run('window.desktopCompanion.detach(window.target.key)');
    await until(()=>child.isDestroyed(),'detach');
    console.log('PASS background tab creation, workspace and Casual folders, reveal, hide and stale detach');
    await run('window.desktopCompanion.open(window.tabState.activeTab.sessionId)');
    await until(()=>!child.isDestroyed() && child.isVisible(),'reopen for shutdown');
    owner.once('closed',()=>companion.destroy());
    owner.destroy();
    await until(()=>child.isDestroyed(),'companion closes with owner');
    console.log('PASS shutdown with floating window open');
  } catch(e) {
    console.error(e); if (!owner.isDestroyed() && owner.webContents.getURL()) console.error(await run('document.body.innerText.slice(-300)'),child && !child.isDestroyed() && await ui('document.body.innerText'));
    result=1;
  } finally { if(child && !child.isDestroyed()) child.destroy(); if(!owner.isDestroyed()) owner.destroy(); await fs.rm(dir,{recursive:true,force:true}); clearTimeout(watchdog); app.exit(result); }
});
