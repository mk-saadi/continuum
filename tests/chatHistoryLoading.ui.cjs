// Saved-chat hydration must never paint the new-chat welcome screen.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-loading-'));
  const browser = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ entryPoints: [path.resolve('tests/fixtures/chatPagination.jsx')], bundle: true,
      outfile: path.join(dir, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' }, plugins: [{ name: 'delayed-history', setup(build) {
        build.onResolve({ filter: /desktopChat\.mjs$/ }, () => ({ path: path.resolve('tests/fixtures/desktopChatStub.mjs') }));
        build.onLoad({ filter: /chatPagination\.jsx$/ }, async ({ path: filename }) => ({ loader: 'jsx', contents: (await fs.readFile(filename, 'utf8'))
          .replace("import React,", "import { ToastProvider } from 'react-toast-master';\nimport React,")
          .replace('root.render(<Fixture', 'root.render(<ToastProvider><Fixture')
          .replace('tabSaved={tabSaved} />);', 'tabSaved={tabSaved} /></ToastProvider>);')
          .replace('loadDisplaySession: async (id) => store.get(id),', 'loadDisplaySession: async (id) => { await window.waitForHistory(id); return store.get(id); },') }));
      } }] });
    await fs.writeFile(path.join(dir, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    await browser.loadFile(path.join(dir, 'index.html'));
    await browser.webContents.executeJavaScript(`(async()=>{
      const tick=()=>new Promise(resolve=>setTimeout(resolve,40));
      const until=async(fn,label)=>{for(let i=0;i<80;i++){if(fn())return;await tick()}throw Error(label)};
      const check=(value,label)=>{if(!value)throw Error(label)};
      window.pending={};window.waitForHistory=id=>new Promise(resolve=>window.pending[id]=resolve);
      let flashed=false;
      const observer=new MutationObserver(()=>{if(document.querySelector('.casual-empty-greeting'))flashed=true});
      observer.observe(document.getElementById('root'),{childList:true,subtree:true});
      for(const id of ['first','selected']) {
        window.renderScenario({key:id,sessionId:id,tabSaved:true,messages:[{id:1,role:'user',content:'Conversation '+id}]});
        await until(()=>window.pending[id],'History requested');
        check(document.querySelector('.chat-transcript-scroll').getAttribute('aria-busy')==='true','Loading state before history');
        check(!document.querySelector('.casual-empty-greeting')&&!document.querySelector('.casual-empty-suggestions'),'No empty page during saved chat load');
        await tick();window.pending[id]();
        await until(()=>document.querySelector('[data-message-id]'),'History rendered');
        check(!flashed,'Welcome never flashes during saved-chat navigation');
      }
      observer.disconnect();
      window.renderScenario({key:'saved-empty',sessionId:'saved-empty',tabSaved:true,messages:[]});
      await until(()=>window.pending['saved-empty'],'Saved empty requested');check(!document.querySelector('.casual-empty-greeting'),'Unresolved empty is not welcome');
      window.pending['saved-empty']();await until(()=>document.querySelector('.casual-empty-greeting'),'Resolved empty shows welcome');
      window.renderScenario({key:'new',sessionId:'new',tabSaved:false,messages:[]});
      await until(()=>document.querySelector('.casual-empty-greeting'),'Fresh new chat shows welcome');
      check(!window.pending.new,'Unsaved new chat skips history request');
    })()`);
    console.log('Saved-chat loading never flashes the empty state; resolved empty and new chats still show it.');
  } finally { browser.destroy(); await fs.rm(dir, { recursive: true, force: true }); }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
