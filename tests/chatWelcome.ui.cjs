// Controlled rendering of the real ChatInterface; no model requests are sent.
const {app, BrowserWindow} = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const {pathToFileURL} = require('node:url');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-welcome-'));
    let window;
    try {
        await require('esbuild').build({entryPoints:[path.join(__dirname,'fixtures/chatPagination.jsx')],bundle:true,
            outfile:path.join(directory,'fixture.js'),define:{'process.env.NODE_ENV':'"test"'},loader:{'.png':'dataurl'},
            plugins:[{name:'controlled-chat',setup(build){build.onResolve({filter:/desktopChat\.mjs$/},()=>({path:path.join(__dirname,'fixtures/desktopChatStub.mjs')}));}}]});
        const assets=path.join(__dirname,'../dist/assets');
        const styles=(await fs.readdir(assets)).filter(name=>name.endsWith('.css')).map(name=>`<link rel="stylesheet" href="${pathToFileURL(path.join(assets,name)).href}">`).join('');
        await fs.writeFile(path.join(directory,'index.html'),`<html><head>${styles}<style>html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>`);
        window=new BrowserWindow({width:1000,height:850,show:true,webPreferences:{sandbox:true,backgroundThrottling:false}});
        await window.loadFile(path.join(directory,'index.html'));
        await window.webContents.executeJavaScript(`(async()=>{
            window.applyWelcomeTheme();
            const wait=ms=>new Promise(r=>setTimeout(r,ms));
            const check=(v,m)=>{if(!v)throw Error(m)};
            for(const workspace of [false,true]) for(const provider of ['local','cloud']) for(const loaded of [false,true]) {
                window.renderScenario({key:[workspace,provider,loaded].join('-'),sessionId:'welcome',messages:[],workspace,provider,engineRunning:loaded,tabSaved:false});
                for(let i=0;i<40&&!document.querySelector('[data-chat-empty]');i++)await wait(50);
                await wait(180);
                const body=document.querySelector('[data-chat-empty]');check(body,'Shared empty layout');
                check(!!body.querySelector('h1')&&body.querySelector('h1').textContent.includes(workspace?'work on':'your mind'),'Mode-specific welcome');
                check(body.querySelectorAll('[data-new-chat-mascot]').length===1,'One inline mascot');
                check(!body.textContent.includes('Load the engine')&&!body.textContent.includes('active port'),'No misleading engine fallback');
                check(!body.querySelector('[data-transcript-list]').parentElement.checkVisibility(),'Empty transcript does not consume layout');
                const title=body.querySelector('h1').getBoundingClientRect(),composer=body.querySelector('.modern-composer').getBoundingClientRect();
                check(title.bottom<composer.top,'Welcome precedes composer');
                if(workspace)check(composer.bottom<innerHeight-50,'Workspace composer belongs to centered welcome group');
                check(!workspace||!body.querySelector('.casual-empty-suggestions'),'Casual suggestions stay scoped to casual chat');
                const input=body.querySelector('textarea[aria-label="Message"]'),art=body.querySelector('[data-new-chat-mascot] canvas');
                input.focus();await wait(80);
                check(art.dataset.gazeSource==='cursor','Empty focused composer keeps cursor tracking');
                const type=text=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,text);input.dispatchEvent(new Event('input',{bubbles:true}));input.setSelectionRange(text.length,text.length);};
                type('Hello');await wait(80);check(art.dataset.gazeSource==='composer','Typing starts composer gaze');const shortX=Number(art.dataset.gazeX);
                type('Hello, I am writing a longer sentence for the mascot to follow.');await wait(80);
                check(Number(art.dataset.gazeX)>shortX,'Longer sentence moves eye target across composer');
                const endX=Number(art.dataset.gazeX);
                input.setSelectionRange(0,0);input.dispatchEvent(new Event('select'));await wait(80);
                check(Number(art.dataset.gazeX)<endX,'Moving caret back moves gaze back');
                const target=art.dataset.gazeX+','+art.dataset.gazeY;
                window.dispatchEvent(new PointerEvent('pointermove',{clientX:innerWidth,clientY:0,pointerType:'mouse'}));await wait(80);
                check(art.dataset.gazeSource==='composer'&&art.dataset.gazeX+','+art.dataset.gazeY===target,'Mouse movement does not steal focused gaze');
                type('A long wrapped sentence '.repeat(35));await wait(100);
                check(Number.isFinite(Number(art.dataset.gazeY)),'Wrapped caret remains a valid gaze target');
                if(!workspace&&provider==='local'&&loaded) {
                    type('Pause while writing');await wait(100);
                    check(art.dataset.gazeSource==='composer','Fresh typing watches composer');
                    await wait(15200);check(art.dataset.gazeSource==='cursor','15 seconds without typing restores cursor tracking');
                    input.dispatchEvent(new Event('click'));window.dispatchEvent(new Event('resize'));await wait(80);
                    check(art.dataset.gazeSource==='cursor','Clicking or resizing does not restart timed-out gaze');
                    type('Pause while writing again');await wait(80);
                    check(art.dataset.gazeSource==='composer','Typing again restarts composer gaze');
                }
                type('');await wait(80);check(art.dataset.gazeSource==='cursor','Clearing focused composer immediately restores cursor gaze');
                input.blur();await wait(80);check(art.dataset.gazeSource==='cursor','Blur restores cursor tracking');

            }
        })()`);
        await new Promise(resolve=>setTimeout(resolve,1200));
        await window.webContents.executeJavaScript(`(()=>{const c=document.querySelector('[data-new-chat-mascot] canvas');if(!c||!c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0))throw Error('Welcome mascot did not paint');})()`);
        await fs.writeFile('/tmp/continuum-workspace-welcome.png',(await window.webContents.capturePage()).toPNG());
        window.setSize(420,700);
        await new Promise(resolve=>setTimeout(resolve,250));
        await window.webContents.executeJavaScript(`(()=>{const r=document.querySelector('.modern-composer').getBoundingClientRect();if(r.left<0||r.right>innerWidth||r.bottom>innerHeight)throw Error('Small viewport overflow');})()`);
        await window.webContents.executeJavaScript(`(async()=>{
            const wait=ms=>new Promise(r=>setTimeout(r,ms));
            window.renderScenario({key:'first-send',sessionId:'first-send',messages:[],workspace:false,engineRunning:true,tabSaved:false});await wait(300);
            const input=document.querySelector('textarea[aria-label="Message"]');input.focus();
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Hello from the welcome page');input.dispatchEvent(new Event('input',{bubbles:true}));await wait(100);
            if(!document.querySelector('.casual-empty-suggestions'))throw Error('Suggestions must remain before sending');
            input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
            for(let i=0;i<40&&document.querySelector('[data-chat-empty]');i++)await wait(50);
            if(document.querySelector('[data-chat-empty]')||document.querySelector('.casual-empty-suggestions'))throw Error('Sending must remove welcome and suggestions');
        })()`);
        console.log('Chat welcome passed: real Workspace/Casual UI, loaded/unloaded local and cloud selections, single mascot, composer layout, small viewport.');
    } catch(error) { console.error(error);process.exitCode=1; }
    finally {window?.destroy();await fs.rm(directory,{recursive:true,force:true});app.quit();}
});
