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
  async function checkComposer(steering) {
    await until(()=>ui('!!document.querySelector("#models .select-field-trigger")'),'model picker mounted');
    const boxes = await ui(`['#attach','#models .select-field-trigger','#send',...(!document.querySelector('#stop') ? [] : ['#stop'])].map(selector=>{
      const {top,height}=document.querySelector(selector).getBoundingClientRect();
      return [top,height];
    })`);
    assert.equal(await ui('!!document.querySelector("footer .tool button[title]")'),false);
    assert.equal(await ui(`getComputedStyle(document.querySelector('#attach')).borderRadius===getComputedStyle(document.querySelector('#models .select-field-trigger')).borderRadius`),true);
    assert.equal(boxes.length,steering ? 4 : 3);
    for (const box of boxes) assert.deepEqual(box,[boxes[0][0],32]);
  }
  app.on('browser-window-created',(_,win)=>{
    if (win.getParentWindow()) return;
    child=win;
    child.webContents.on('console-message',(_,level,msg)=>console.log('child',msg));
  });
  try {
    const production = await fs.readFile('src/preload.js','utf8');
    await fs.writeFile(path.join(dir,'preload.js'),"const {contextBridge,ipcRenderer}=require('electron');\n"+production.slice(production.indexOf("contextBridge.exposeInMainWorld('desktopCompanion'")));
    const built = path.join(dir,'companion');
    await (await import('../scripts/build-companion.mjs')).buildCompanion(built);
    let menu;
    const Menu={buildFromTemplate:items=>({popup:()=>{menu=electron.Menu.buildFromTemplate(items);}})};
    const companion = require('../src/main/companion').install(()=>owner,{...electron,Menu,globalShortcut:{register:()=>true,unregister(){}}},built);
    await esbuild.build({entryPoints:['tests/fixtures/chatPagination.jsx'],bundle:true,loader:{'.png':'dataurl','.css':'empty'},
      outfile:path.join(dir,'fixture.js'),define:{'process.env.NODE_ENV':'"test"'},plugins:[{name:'companion',setup(build){
        build.onLoad({filter:/desktopChatStub\.mjs$/},async({path:filename})=>({
          contents: (await fs.readFile(filename,'utf8')).replace('window.__inferenceMessages = options.messages;', `
            window.__inferenceMessages=options.messages; window.sourceSurface=options.responseSurface;
            window.pushChunk=options.onText; window.recover=options.onRecovery;
            window.setSteps=options.onExecutionSteps;
            await new Promise(resolve=>window.processingDone=resolve);
            options.onExecutionSteps([{type:'thought',id:'think',status:'running',content:'private reasoning'}]);
            await new Promise(resolve=>window.thinkingDone=resolve);
            options.onExecutionSteps([]);
          `)
        }));
        build.onResolve({filter:/desktopChat\.mjs$/},()=>({path:path.resolve('tests/fixtures/desktopChatStub.mjs')}));
        build.onLoad({filter:/chatPagination\.jsx$/},async ({path:filename})=>{
          const source = await fs.readFile(filename,'utf8') + `
            import BrowserPane from '../../src/components/browser/BrowserPane.jsx';
            import {TabProvider,useTabs} from '../../src/context/TabContext.jsx';
            import {useCompanionTabs} from '../../src/hooks/useCompanionTabs.jsx';
            import {updateMascotSettings} from '../../src/lib/mascotStore.mjs';
            import {mascotEvent, mascotComposing} from '../../src/lib/mascotActivity.mjs';
            import MascotArtwork from '../../src/components/mascot/MascotArtwork.jsx';
            const preview=document.body.appendChild(document.createElement('div'));
            preview.id='reference';
            preview.style.cssText='position:fixed;left:0;top:0;pointer-events:none';
            const previewRoot=createRoot(preview);
            window.setGlass=updateMascotSettings;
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
              window.target=useCompanionTabs([{id:'project',name:'Project'}]);
              return null;
            }
            window.memoryPalace={
              getPlan:async()=>null,
              onPlanUpdated:fn=>{window.pushPlan=fn;return ()=>{window.pushPlan=null}},
              getOrCreateSession:async(id,model_id,project_id)=>{window.newRow={id,model_id,project_id}},
              moveSession:async(id,folder_name)=>({...window.newRow,folder_name:window.folder=folder_name})
            };
            window.testTabs=()=>{
              window.chatAPI={};
              window.continuumBrowser={list:async()=>[],subscribe:()=>()=>{},present:async()=>{},frame:async()=>null,
                create:async data=>{window.openedLink=data;return data}};
              root.render(<TabProvider><BrowserPane docked><Tabs/></BrowserPane></TabProvider>);
            };
          `;
          return {contents:source.replace('onSelectModel={() => {}}','onSelectModel={id=>window.selected=id}').replace('window.chatAPI = {};', `
            window.api = {stageAttachments: async files => {
              window.pastedBytes = await files[0].text();
              return files.map(f=>({name:f.name,size:f.size,mime_type:f.type}));
            }};
            window.terminalAPI = {
              status:async()=>({engines:[]}),
              onStatus(fn){window.engineReady=fn;return ()=>{window.engineReady=null;}}
            };
            window.chatAPI = {
              async respondToRecovery(...args){window.replies.push(args);window.recover({state:'resolved'});},
              onStreamStatus(fn){ window.emitStream=fn; }, onAskUser(fn){window.question=fn;},
              onToolApproval(fn){window.approval=fn;},
              async steer(data){ window.steered=data; return { record:{...data,id:'instruction',state:'queued'} }; },
              async respondToAskUser(request,id,text){ window.answered=[request,id,text]; },
              async respondToToolApproval(request,id,choice){ window.decision=[request,id,choice]; }
            };
          `).replace('window.api = {\n  listAgents:', 'Object.assign(window.api,{\n  listAgents:').replace('};\n\nfunction createApi()', '});\n\nfunction createApi()').replace('const [tabActive,',`
            const [binding,setBinding]=useState(null);
            React.useEffect(()=>window.desktopCompanion.subscribe('attached',setBinding),[]);
            const [tabActive,`).replace('<ChatInterface','<ChatInterface companion={binding} modelControls={{modelId:"test-model",cloudProviders:[{configured:true,id:"fixture",name:"Test cloud"}],cloudFavorites:{fixture:["alternative"]},models:[{id:"test-model",name:"Muse Glimmer"},{id:"next",name:"Another model"},...Array.from({length:18},(_,i)=>({id:"extra"+i,name:"Extra model "+i}))],engineRunning:true,onLoadModel:async id=>window.loaded=id,onUnloadModel:async id=>window.unloaded=id}}').replace('showAvatars: false','showAvatars:true,modelAvatars:{}').replace('models={[]}', 'models={[{id:"test-model",name:"Muse Glimmer"},{id:"next",name:"Another model"}]}'), loader:'jsx'};
        });
      }}]});
    await fs.writeFile(path.join(dir,'index.html'),'<div id="root"></div><script src="fixture.js"></script>');
    owner.webContents.on('console-message',(_,level,msg)=>{if(level>=3)console.log('owner',msg);});
    await owner.loadFile(path.join(dir,'index.html'));
    const themeCss = await fs.readFile('src/index.css','utf8');
    await owner.webContents.insertCSS(themeCss.match(/\[data-theme="(?:light|dark|gruvbox|ayu-dark)"\]\s*\{[^}]+\}/g).join('\n'));
    for (const file of ['radius','scrollbars','shared-ui','appearance','skeu','skeu-surfaces','chat-surfaces']) {
      await owner.webContents.insertCSS(await fs.readFile('src/styles/'+file+'.css','utf8'));
    }
    await run(`document.body.insertAdjacentHTML('beforeend','<div class="material-titlebar sk-toolbar" hidden></div>')`);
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
      for (const theme of ['dark','ayu-dark','light','gruvbox']) {
        const mode = theme.endsWith('dark') ? 'dark' : 'light';
        await run(`Object.assign(document.documentElement.dataset,{theme:'${theme}',themeMode:'${mode}',style:document.documentElement.dataset.appearance});void 0`);
        const palette = await run(`['bg-primary','text-muted','accent'].map(name=>getComputedStyle(document.documentElement).getPropertyValue('--'+name).trim())`);
        assert.ok(palette.every(Boolean));
        await until(()=>ui(`document.documentElement.dataset.theme==='${theme}'`),'live theme switch');
        assert.deepEqual(await ui(`['bg-primary','text-muted','accent'].map(name=>getComputedStyle(document.documentElement).getPropertyValue('--'+name).trim())`),palette);
        const surfaces = `['.chat-conversation-body','.material-titlebar','.material-chat-composer'].map(selector=>{
          const style=getComputedStyle(document.querySelector(selector));
          return [style.backgroundColor,style.backgroundImage,...(selector.includes('composer')?[style.borderColor,style.boxShadow]:[])];
        })`;
        assert.deepEqual(await ui(surfaces),await run(surfaces),theme+' '+id);
        if (theme==='gruvbox') {
          assert.equal((await ui(surfaces))[0][0],'rgb(242, 229, 188)');
          assert.equal(await ui('getComputedStyle(document.body).borderWidth'),'1px');
        }
        if (theme==='dark' && process.env.CAPTURE_COMPANION) {
          await wait(180);
          await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,id+'-dark.png'),(await child.capturePage()).toPNG());
        }
        assert.equal(await ui(`getComputedStyle(document.querySelector('#text'),'::placeholder').color===getComputedStyle(document.querySelector('#activity')).color`),true);
      }
      assert.equal(await ui('document.querySelector("header").textContent.includes("Continuum")'),false);
      assert.equal(await ui('getComputedStyle(document.querySelector("header"),"::after").backgroundImage.includes("linear-gradient")'),true);
      await wait(950);
      assert.equal(await ui('document.documentElement.dataset.appearance'),id==='workspace'?'skeu':'flat');
      assert.equal(await ui('document.getElementById("mascot").dataset.state'),'idle');
      if (process.env.CAPTURE_COMPANION) await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,id+'.png'),(await child.capturePage()).toPNG());
      assert.equal(await ui('!!document.querySelector("#load,#settings")'),false);
      await ui('document.querySelector("#models .select-field-trigger").click()');
      await until(()=>ui('document.querySelectorAll(".select-field-menu [role=option]").length===21'),'shared picker');
      await wait(150);
      const scrollStyle = selector => `(()=>{const style=getComputedStyle(document.querySelector('${selector}'));return [style.scrollbarWidth,style.scrollbarColor]})()`;
      const reference = await run(scrollStyle('.chat-transcript-scroll'));
      assert.equal(reference[0],'thin');
      assert.notEqual(reference[1],'auto');
      for (const selector of ['#scroll','.select-field-menu'])
        assert.deepEqual(await ui(scrollStyle(selector)),reference);
      assert.ok(await ui('document.querySelector(".select-field-menu").scrollHeight > document.querySelector(".select-field-menu").clientHeight'));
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
      await checkComposer(false);
      await ui(`document.getElementById("text").value="Check ${id}"; document.getElementById("text").dispatchEvent(new Event("input")); document.getElementById("send").click()`);
      await until(()=>run('window.__runDesktopChatCalls===1'),'send through original pane');
      assert.equal(await run('window.sourceSurface'),'main');
      assert.deepEqual(await run('window.__inferenceMessages'),[{role:'user',content:'Check '+id}]);
      await until(()=>ui('document.getElementById("activity").textContent==="Processing prompt…"'),'prefill');
      await run("window.setChatActive(true);window.recover({state:'waiting',attempt:2,maxRetries:10,delayMs:5000})");
      await until(()=>ui('document.getElementById("activity").textContent.includes("Connection unavailable · retry 2 of 10")'),'companion retry');
      await until(()=>run(`[...document.querySelectorAll('p[role=status]')].some(p=>p.textContent.includes("Connection unavailable · retry 2 of 10")) && !document.querySelector(".agent-processing-text")`),'inline chat retry');
      await run("window.replies=[];window.loaded=window.selected=null;window.recover({state:'decision',requestId:'req',decisionId:'pick',canRetry:true})");
      const recoveryButton = label => `document.querySelector('[data-transcript-list] button[aria-label="${label}"]')`;
      await until(()=>run(`!!${recoveryButton('Switch model and retry')}`),'inline model switch');
      assert.equal(await run(`!!document.querySelector('select[aria-label="Recovery model"]')`),false);
      await run(`${recoveryButton('Switch model and retry')}.click()`);
      await until(()=>run(`!!document.querySelector('.composer-model-select button[aria-expanded=true]')`),'open composer picker');
      const choice=id==='casual'?'Alternative':'Another model';
      await run(`[...document.querySelectorAll('.select-field-menu [role=option]')].find(b=>b.innerText.toLowerCase().includes('${choice.toLowerCase()}')).click()`);
      if (id==='workspace') {
        await until(()=>run('window.loaded==="next"'),'recovery loads local model');
        assert.deepEqual(await run("window.replies"),[]);
        await run("window.engineReady({engines:[{modelPath:'next',isLoaded:true,contextStatus:'ready'}]})");
      }
      const expected=id==='casual'?'cloud:fixture:alternative':'next';
      await until(()=>run(`window.selected==='${expected}'`),'recovery updates model');
      assert.deepEqual(await run("window.replies"),[['req','pick','switch',expected]]);
      await run("window.recover({state:'decision',requestId:'req',decisionId:'again',canRetry:true})");
      await until(()=>run(`!!${recoveryButton('Keep trying')} && !${recoveryButton('Keep trying')}.disabled`),'inline retry');
      await run(`${recoveryButton('Keep trying')}.click()`);
      await until(()=>run("window.replies[1]?.[2]==='retry'"),'retry same request');
      await run("window.recover({state:'decision',requestId:'req',decisionId:'blocked',canRetry:false,reason:'context-or-size'})");
      await until(()=>run(`!!${recoveryButton('Stop')} && !${recoveryButton('Keep trying')}`),'non-retryable provider decision');
      await run(`${recoveryButton('Stop')}.click()`);
      await until(()=>run("window.replies[2]?.[2]==='stop'"),'stop same request');
      const floatingButton = label => `document.querySelector('#history #recovery button[aria-label="${label}"]')`;
      await run("window.loaded=window.selected=null;window.recover({state:'decision',requestId:'req',decisionId:'floating',canRetry:true})");
      await until(()=>ui(`!!${floatingButton('Switch model and retry')}`),'floating inline controls');
      assert.ok(await ui(`[...document.querySelectorAll('#recovery button')].every(b=>b.offsetWidth===32 && b.offsetHeight===32 && getComputedStyle(b).borderRadius==='50%')`));
      await ui(`${floatingButton('Switch model and retry')}.click()`);
      await until(()=>ui('!!document.querySelector("#models button[aria-expanded=true]")'),'floating composer picker');
      await ui(`[...document.querySelectorAll('.select-field-menu [role=option]')].find(b=>b.innerText.toLowerCase().includes('${choice.toLowerCase()}')).click()`);
      if (id==='workspace') {
        await until(()=>run('window.loaded==="next"'),'floating prepares local model');
        assert.equal(await run('window.replies.length'),3);
        await run("window.engineReady({engines:[{modelPath:'next',isLoaded:true,contextStatus:'ready'}]})");
      }
      await until(()=>run(`window.selected==='${expected}'`),'floating resumes same run');
      assert.deepEqual(await run("window.replies[3]"),['req','floating','switch',expected]);
      await until(()=>ui('!document.querySelector("#recovery button")'),'clear resolved actions');
      for (const [label,choice,index] of [['Keep trying','retry',4],['Stop','stop',5]]) {
        await run(`window.recover({state:'decision',requestId:'req',decisionId:'${choice}',canRetry:true})`);
        await until(()=>ui(`!!${floatingButton(label)}`),'floating '+label);
        await ui(`${floatingButton(label)}.click()`);
        await until(()=>run(`window.replies[${index}]?.[2]==='${choice}'`),'same request '+choice);
        await until(()=>ui('!document.querySelector("#recovery button")'),'resolved '+choice);
      }
      await run("window.recover({state:'connected'});window.processingDone()");
      await until(()=>ui('document.getElementById("activity").textContent==="Thinking…"'),'thinking');
      assert.ok(await ui(`!!document.querySelector('#history article #activity') && !document.querySelector('#lower #activity') && !document.body.innerText.includes('private reasoning')`));
      const sessions=require('../src/main/subagents/sessionManager');
      const testWorker=sessions.startSession(sessions.createSession({parentSessionId:id}));
      await run(`window.setSteps([{type:'tool_call',id:'spawn',toolName:'spawn_sub_agent',status:'running'}]); window.mascotEvent('${id}','workers',{type:'begin'});
        window.mascotEvent('${id}','workers',{type:'tool',id:'testWorker',toolName:'spawn_sub_agent',childSessionId:'${testWorker.id}',status:'running'})`);
      const workerText=()=>ui('document.querySelector("#history article #workers")?.innerText');
      await until(async()=>await workerText()==='Subagents 1 · 1 working · 0 done','floating chat worker');
      assert.equal(await ui('document.getElementById("activity").textContent'),'');
      await run(`window.pushPlan({sessionId:'${id}',plan:{steps:[{status:'completed'},{status:'pending'}]}})`);
      const progressText=()=>ui('document.querySelector("#history article #runProgress .hud-time")?.textContent');
      await until(()=>ui('document.querySelector("#runProgress .hud-steps")?.textContent==="1/2" && document.querySelectorAll("#runProgress .hud-on").length===1'),'inline plan');
      const elapsedBefore=await progressText();
      assert.match(elapsedBefore,/s$/);
      await until(async()=>await progressText()!==elapsedBefore,'inline elapsed time');
      await run(`window.pushPlan({sessionId:'${id}',plan:null})`);
      sessions.completeSession(testWorker);
      await until(async()=>await workerText()==='Subagents 1 · 0 working · 1 done','floating chat worker finished');
      await run(`window.mascotEvent('${id}','workers',{type:'end'})`);
      await until(async()=>await workerText()==='','clear worker counts');
      assert.equal(await progressText(),undefined);
      await run('window.thinkingDone()');
      await until(()=>ui('!!document.querySelector(".live") && document.querySelector(".live").textContent.includes("Streamed")'),'live text');
      await until(()=>ui('document.querySelector(".live strong")?.textContent==="Streamed" && !!document.querySelector(".live table")'),'live markdown before completion');
      await run("window.setChatActive(true)");
      await until(()=>run('!!document.querySelector(".assistant-markdown table")'),'main live markdown');
      await wait(350);
      await run(`window.pushChunk("\\nNew paragraph")`);
      await until(()=>ui('document.querySelector(".live p:last-child")?.textContent==="New paragraph"'),'new paragraph after table');
      for (const [read,selector] of [[ui,'.live'],[run,'.assistant-markdown']]) {
        assert.ok(await read(`[...document.querySelectorAll('${selector} .stream-reveal')].some(node=>node.textContent.includes('New paragraph'))`),selector);
      }
      await ui('window.liveTable=document.querySelector(".live table");true');
      const start = events.length;
      await run(`(async()=>{for(let i=0;i<40;i++){window.pushChunk("abcdefghij");await new Promise(resolve=>setTimeout(resolve,10))}})()`);
      await until(()=>ui('document.querySelector(".live")?.textContent.endsWith("abcdefghij".repeat(40))'),'buffer delivered');
      assert.ok(await ui('window.liveTable===document.querySelector(".live table")'));
      await run("window.setChatActive(false)");
      const deltas = events.slice(start).filter(e=>e.append);
      assert.equal(deltas.map(e=>e.append).join('').length,400);
      assert.ok(deltas.length<=6);
      console.log(id, '40 chunks delivered in', deltas.length, 'appends');
      await ui(`window.originalMedia=window.matchMedia;window.matchMedia=q=>q.includes('prefers-reduced-motion')?{matches:true}:window.originalMedia(q);true`);
      await run('window.pushChunk(" reduced")');
      await until(()=>ui('document.querySelector(".live")?.textContent.endsWith(" reduced")'),'reduced motion update');
      assert.equal(await ui('document.querySelectorAll(".live .stream-reveal").length'),0);
      await ui('window.matchMedia=window.originalMedia;true');
      await run(`window.emitStream({sessionId:'${id}',status:'generating',runId:'run-${id}'})`);
      await until(()=>ui('document.getElementById("text").placeholder.startsWith("Steer")'),'steering enabled');
      await checkComposer(true);
      if (process.env.CAPTURE_COMPANION) await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,id+'-steer.png'),(await child.capturePage()).toPNG());
      await ui(`document.getElementById('text').value='new constraint';document.getElementById('text').dispatchEvent(new Event('input'));document.getElementById('send').click()`);
      await until(()=>run(`window.steered?.sessionId==='${id}'`),'steering');
      assert.equal(await run('window.steered.responseSurface'),'main');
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
      await until(()=>ui('!document.getElementById("stop")'),'finished');
      await until(()=>ui('document.querySelector("#history").textContent.includes("Streamed")'),'response');
      await until(()=>ui('!!document.querySelector(".markdown:not(.live) table")'),'shared markdown');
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
        const panel=()=>child.getChildWindows().find(w=>w.isVisible());
        const cardText=()=>panel()?.webContents.executeJavaScript('document.body.innerText');
        await ui('document.querySelector("#mascot").dispatchEvent(new PointerEvent("pointerenter"))');
        await until(()=>face('excited'),'idle hover greeting');
        await wait(200);
        assert.ok(!panel());
        await until(async()=>!!(await cardText())?.includes('IDLE'),'hover card');
        await ui('document.querySelector("#mascot").dispatchEvent(new PointerEvent("pointerleave"))');
        await until(()=>!panel(),'hide hover card');
        await until(()=>face('idle'),'short hover settles');
        await ui('document.querySelector("#mascot").dispatchEvent(new PointerEvent("pointerenter"))');
        await until(()=>face('annoyed'),'prolonged hover reaction');
        await ui('document.querySelector("#mascot").dispatchEvent(new PointerEvent("pointerleave"))');
        await until(()=>face('idle'),'annoyed reaction settles');
        const clickMascot=(clickCount=1)=>{
          for (const type of ['mouseDown','mouseUp'])
            child.webContents.sendInputEvent({type,x:45,y:45,button:'left',clickCount});
        };
        clickMascot();
        await until(async()=>!!(await cardText())?.includes('IDLE'),'pin HUD');
        assert.equal(await panel().webContents.executeJavaScript("document.querySelector('.hud-status')===null"),true);
        await ui('document.querySelector("#mascot").dispatchEvent(new PointerEvent("pointerleave"))');
        await wait(150);
        assert.ok(panel());
        const themedCard=()=>panel()?.webContents.executeJavaScript("!!document.querySelector('section').style.getPropertyValue('--glass-stops')");
        assert.equal(await themedCard(),false);
        await run("window.setGlass({glassMode:'theme',colorMode:'theme'})");
        await until(themedCard,'desktop HUD adopts theme');
        await run("window.setGlass({glassMode:'black',colorMode:'expression'})");
        await until(async()=>await themedCard()===false,'desktop HUD restores black glass');
        clickMascot();
        await until(()=>!panel(),'unpin HUD');
        await ui('document.querySelector("#mascot").dispatchEvent(new PointerEvent("pointerenter"))');
        await until(()=>panel(),'hover again');
        clickMascot();
        const hudBounds = panel().getBounds();
        await panel().webContents.executeJavaScript(`(() => {
          const host=document.querySelector('section');
          window.hudFrames=[];
          const sample=()=>{
            const r=host.getBoundingClientRect();
            window.hudFrames.push({height:r.height,visible:r.top>=-.5 && r.bottom<=innerHeight+.5,
              edge:host.classList.contains('below') ? r.top : r.bottom});
          };
          sample();
          new MutationObserver(sample).observe(host,{childList:true});
        })()`);
        await run(`window.mascotEvent('${id}','fresh',{type:'begin'})`);
        await until(()=>face('thinking'),'thinking');
        await run("window.mascotEvent('casual','fresh',{type:'recovery',recovery:{state:'waiting',attempt:1,maxRetries:10,delayMs:5000}})");
        await until(async()=>!!(await cardText())?.includes('Connection unavailable'),'mascot retry');
        await until(()=>face('confused'),'disconnected expression');
        assert.deepEqual(panel().getBounds(),hudBounds,'expansion keeps the same native window bounds');
        await run("window.mascotEvent('casual','fresh',{type:'recovery',recovery:{state:'connected'}})");
        for (const [toolName,expression] of [['spawn_sub_agent','subagents'],['manage_crew','crew'],['run_tests','terminal']]) {
          await run(`window.mascotEvent('${id}','fresh',{type:'tool',id:'step',toolName:'${toolName}',status:'running'})`);
          await until(()=>face(expression),expression);
        }
        await until(async()=>!!(await cardText())?.includes('Running tests'),'tool bubble');
        const database=require('../src/main/db');
        const db=database.initDatabase(dir);
        db.exec(`INSERT INTO sessions(id) VALUES('casual');
          INSERT INTO crews(id,session_id,objective) VALUES('crew','casual','test');
          INSERT INTO crew_tasks(id,crew_id,description) VALUES ('a','crew','a'),('b','crew','b'),('c','crew','c'),('d','crew','d'),('e','crew','e');
          INSERT INTO crew_dispatches(task_id,run_id,member,status) VALUES
            ('a','run','Ada','running'),('b','run','Bob','queued'),('c','run','Cam','settled'),
            ('d','run','Ada','settled'),('e','previous','Other','running');`);
        const registry=require('../src/main/subagents/sessionManager');
        const agent=registry.startSession(registry.createSession({parentSessionId:'casual'}));
        await run(`window.mascotEvent('casual','fresh',{type:'run-started',runId:'run'});
          window.mascotEvent('casual','fresh',{type:'step-update',executionSteps:[
            {id:'s1',type:'tool_call',toolName:'spawn_sub_agent',childSessionId:'${agent.id}',status:'completed'},
            {id:'s2',type:'tool_call',toolName:'spawn_sub_agent',childSessionId:'finished',status:'completed'},
            {id:'c1',type:'tool_call',toolName:'manage_crew',status:'completed'}]})`);
        await until(async()=>!!(await cardText())?.includes('Crew 3'),'worker counts');
        assert.match(await cardText(),/Subagents 2 · 1 working · 1 done/);
        assert.match(await cardText(),/Crew 3 · 1 working · 1 done/);
        await ui('document.querySelector("#mascot").dispatchEvent(new PointerEvent("pointerenter"))');
        await until(async()=>!!(await cardText())?.includes('Running tests'),'active hover');
        if (process.env.CAPTURE_COMPANION) {
          await wait(150);
          await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,'status-card.png'),(await panel().capturePage()).toPNG());
        }
        await ui('document.querySelector("#mascot").dispatchEvent(new PointerEvent("pointerleave"))');
        await run(`window.mascotEvent('${id}','fresh',{type:'end',outcome:'completed',reply:'Here is your response preview.'})`);
        await until(async()=>!!(await cardText())?.includes('Here is your response preview.'),'completion bubble');
        await until(()=>face('happy'),'happy briefly');
        const frames=await panel().webContents.executeJavaScript('window.hudFrames');
        assert.ok(frames.some((f,i)=>i && f.height>frames[i-1].height));
        assert.ok(frames.some((f,i)=>i && f.height<frames[i-1].height));
        assert.ok(frames.every(f=>f.visible && Math.abs(f.edge-frames[0].edge)<1),JSON.stringify(frames));
        clickMascot();
        clickMascot(2);
        await until(()=>ui('!document.body.classList.contains("compact")'),'double-click opens chat');
        await ui('document.getElementById("compact").click()');
        await until(()=>ui('document.body.classList.contains("compact")'),'restore mascot');
        database.closeDatabase();
        await wait(8100);
        await until(()=>face('idle'),'settled idle');
        await ui(`document.dispatchEvent(new DragEvent('dragover',{dataTransfer:new DataTransfer()}))`);
        await until(()=>face('files'),'file expression');
        await ui(`(()=>{const d=new DataTransfer();d.items.add(new File(['hello'],'hello.txt',{type:'text/plain'}));document.dispatchEvent(new DragEvent('drop',{dataTransfer:d}));})()`);
        await until(()=>ui('!document.body.classList.contains("compact") && document.querySelector("#files")?.textContent.includes("hello.txt")'),'mascot file drop');
        await ui('document.getElementById("compact").click()');
        await until(()=>ui('document.body.classList.contains("compact")'),'back to mascot');
        await ui(`(()=>{const d=new DataTransfer();d.setData('text/plain','dropped selection');document.dispatchEvent(new DragEvent('drop',{dataTransfer:d}));})()`);
        await until(()=>ui('!document.body.classList.contains("compact") && document.querySelector("#text").value.includes("dropped selection")'),'mascot text drop');
        assert.equal(await run('window.__runDesktopChatCalls'),1);
        await ui('document.getElementById("compact").click()');
        await until(()=>ui('document.body.classList.contains("compact")'),'after drops');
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
    await until(()=>ui('document.querySelector("main").scrollTop + document.querySelector("main").clientHeight >= document.querySelector("main").scrollHeight-2'),'anchored latest');
    child.focus();
    await wait(300);
    assert.equal(await ui('getComputedStyle(document.querySelector(".meta")).transitionDuration'),'0.15s');
    assert.equal(await ui('getComputedStyle(document.querySelector(".meta button svg")).width'),'11px');
    const moveMouse = (x,y) => child.webContents.sendInputEvent({type:'mouseMove',x,y});
    moveMouse(15,15);
    await until(()=>ui('[...document.querySelectorAll(".meta")].every(m=>getComputedStyle(m).opacity==="0")'),'hidden footers');
    for (const role of ['user','assistant']) {
      const [x,y,offset] = await ui(`(()=>{
        const meta=document.querySelector('.${role}-time');
        meta.scrollIntoView({block:'center'});
        const [button,time]=[...meta.children].map(el=>el.getBoundingClientRect());
        return [Math.round(button.x+10),Math.round(button.y+10),button.y+button.height/2-time.y-time.height/2];
      })()`);
      assert.ok(Math.abs(offset)<1);
      await wait(100);

      moveMouse(x,y);
      await until(()=>ui(`getComputedStyle(document.querySelector('.${role}-time')).opacity==='1'`),role+' hover footer');
      if (process.env.CAPTURE_COMPANION) await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,role+'-footer.png'),(await child.capturePage()).toPNG());
    }
    await ui('document.querySelector("main").scrollTop = document.querySelector("main").scrollHeight');
    assert.equal(await ui('document.querySelector(".assistant-time time").dateTime'),'2026-12-30T01:04:05.000Z');
    assert.equal(await ui('document.querySelector(".user-time time").dateTime'),'2026-12-30T01:02:03.000Z');
    assert.doesNotMatch(await ui('document.querySelector("#history").innerText'),/tok\/sec|output|Activity/);
    await ui('window.copies=[]; Object.defineProperty(navigator,"clipboard",{value:{writeText:t=>window.copies.push(t)}});document.querySelector(".user-time button").click();document.querySelector(".assistant-time button").click()');
    assert.deepEqual(await ui('window.copies'),['Request 8','## Result 9\n\n**Verified**']);
    await wait(1300);
    assert.equal(await run('window.sessionMessageCount("long")'),14);
    assert.ok(events.slice(historyStart).every(e=>!e.messages || e.messages.length<=6));
    if (process.env.CAPTURE_COMPANION) await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,'agent.png'),(await child.capturePage()).toPNG());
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
    await run(`window.desktopCompanion.state({key:window.target.key,keep:0,messages:[{role:'assistant',name:'Agent',content:'[Example](https://example.org/docs?a=1)'}]})`);
    await until(()=>ui('!!document.querySelector(".markdown a")'),'web link');
    const hover = async selector => {
      const [x,y] = await ui(`(()=>{const b=document.querySelector('${selector}').getBoundingClientRect();return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)]})()`);
      moveMouse(x,y);
      await until(()=>ui('!!document.querySelector("[role=tooltip]")'),'shared tooltip');
    };
    await hover('#attach');
    assert.equal(await ui('document.querySelector("[role=tooltip]").textContent'),'Attach files');
    moveMouse(10,10);
    await until(()=>ui('!document.querySelector("[role=tooltip]")'),'dismiss tooltip');
    await hover('.markdown a');
    assert.equal(await ui('document.querySelector("[role=tooltip]").textContent'),'https://example.org/docs?a=1');
    await ui('document.querySelector(".markdown a").click()');
    await until(()=>ui(`!!document.querySelector('[aria-label="Link actions"]')`),'link popover');
    if (process.env.CAPTURE_COMPANION) {
      await wait(80);
      await fs.writeFile(path.join(process.env.CAPTURE_COMPANION,'link-actions.png'),(await child.capturePage()).toPNG());
    }
    await ui(`Object.defineProperty(navigator,"clipboard",{value:{writeText:t=>window.linkCopy=t}});document.querySelector('[aria-label="Link actions"] button').click()`);
    assert.equal(await ui('window.linkCopy'),'https://example.org/docs?a=1');
    assert.equal(await run('!!window.openedLink'),false);
    await ui(`document.querySelectorAll('[aria-label="Link actions"] button')[1].click()`);
    await until(()=>run('window.openedLink?.sessionId==="initial" && window.tabState.activeTab.sessionId==="initial"'),'Work panel browser in attached chat');
    assert.equal(await run('window.openedLink.url'),'https://example.org/docs?a=1');
    assert.ok(owner.isVisible());
    await run('window.tabState.openTab("model")');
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
    await ui('document.getElementById("compact").click()');
    await until(()=>ui('document.body.classList.contains("compact")'),'menu mascot');
    await ui('document.querySelector("#mascot").dispatchEvent(new MouseEvent("contextmenu"))');
    await until(()=>menu?.items.some(i=>i.label==='Switch conversation'),'native context menu');
    assert.ok(menu.items.find(i=>i.label==='Switch conversation').submenu.items.length);
    menu.items.find(i=>i.label==='New Workspace chat').submenu.items[0].click();
    await until(()=>run('window.newRow.project_id==="project" && window.newRow.id===window.target.id && !window.target.compact'),'create from mascot menu');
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
