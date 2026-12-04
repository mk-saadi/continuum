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
            }
        })()`);
        await new Promise(resolve=>setTimeout(resolve,1200));
        await window.webContents.executeJavaScript(`(()=>{const c=document.querySelector('[data-new-chat-mascot] canvas');if(!c||!c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0))throw Error('Welcome mascot did not paint');})()`);
        await fs.writeFile('/tmp/continuum-workspace-welcome.png',(await window.webContents.capturePage()).toPNG());
        window.setSize(420,700);
        await new Promise(resolve=>setTimeout(resolve,250));
        await window.webContents.executeJavaScript(`(()=>{const r=document.querySelector('.modern-composer').getBoundingClientRect();if(r.left<0||r.right>innerWidth||r.bottom>innerHeight)throw Error('Small viewport overflow');})()`);
        console.log('Chat welcome passed: real Workspace/Casual UI, loaded/unloaded local and cloud selections, single mascot, composer layout, small viewport.');
    } catch(error) { console.error(error);process.exitCode=1; }
    finally {window?.destroy();await fs.rm(directory,{recursive:true,force:true});app.quit();}
});
