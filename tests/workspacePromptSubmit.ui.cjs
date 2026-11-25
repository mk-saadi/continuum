// Run with Electron under xvfb; uses the production pane key and send flow.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'workspace-submit-'));
  const browser = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    const appSource = await fs.readFile('src/App.jsx', 'utf8');
    const paneKey = appSource.match(/<TabPane\s+(?:\/\/[^\n]*\n\s*)?key=\{([^\n]+)\}/)[1];
    await esbuild.build({ entryPoints: [path.resolve('tests/fixtures/chatPagination.jsx')], bundle: true,
      outfile: path.join(dir, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' }, plugins: [{ name: 'workspace-submit', setup(build) {
        build.onResolve({ filter: /desktopChat\.mjs$/ }, () => ({ path: path.resolve('tests/fixtures/desktopChatStub.mjs') }));
        build.onLoad({ filter: /chatPagination\.jsx$/ }, async ({ path: filename }) => {
          let source = await fs.readFile(filename, 'utf8');
          source = source.replace('getOrCreateSession: async () => {},', 'getOrCreateSession: async (id) => { if (!store.has(id)) store.set(id, {id, messages: []}); },')
            .replace('const [sessionId, setSessionId] = useState(initialSessionId);', 'const [sessionId, setLocalSessionId] = useState(initialSessionId); const setSessionId = id => { setLocalSessionId(id); window.paneSessionChanged(id); }; const [view, setView] = useState("project");')
            .replace('view="chat"', 'view={view}')
            .replace('onChat={() => {}}', 'onChat={() => setView("chat")}')
            .replace('renderWorkspace={() => null}', 'renderWorkspace={({startProjectChat, busy}) => <button disabled={busy} onClick={() => startProjectChat("project", "workspace prompt", "ask_approval")}>Send workspace prompt</button>}')
            .replace('root.render(<ToastProvider><Fixture key={key} initialSessionId={sessionId} messages={messages} tabSaved={tabSaved} /></ToastProvider>);', 'root.render(<Shell initialSessionId={sessionId} messages={messages} />);');
          source += `\nfunction Shell({initialSessionId, messages}) { const [sessionId, setSessionId] = useState(initialSessionId); window.paneSessionChanged = setSessionId; const tab = {id: 'pane', sessionId}; return <ToastProvider><Fixture key={${paneKey}} initialSessionId={sessionId} messages={messages} tabSaved={false} /></ToastProvider>; }`;
          return { loader: 'jsx', contents: source };
        });
      } }] });
    await fs.writeFile(path.join(dir, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    await browser.loadFile(path.join(dir, 'index.html'));
    await browser.webContents.executeJavaScript(`(async()=>{
      const until=async(fn,label)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,30))}throw Error(label)};
      window.renderScenario({key:'workspace',sessionId:'draft',messages:[],tabSaved:false});
      await until(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Send workspace prompt'&&!b.disabled),'Workspace ready');
      [...document.querySelectorAll('button')].find(b=>b.textContent==='Send workspace prompt').click();
      await until(()=>window.__runDesktopChatCalls===1,'Workspace prompt submitted automatically');
      await new Promise(r=>setTimeout(r,400));
      if(window.__runDesktopChatCalls!==1)throw Error('Duplicate send');
      if(window.__inferencePrepared.sessionId==='draft')throw Error('Wrong session');
      if(!window.__inferenceMessages.some(m=>m.role==='user'&&m.content==='workspace prompt'))throw Error('Missing prompt');
      if(localStorage.getItem('chat_draft_'+window.__inferencePrepared.sessionId))throw Error('Submitted draft retained');
    })()`);
    console.log('Workspace prompt reaches generation exactly once in the new session and clears its draft.');
  } finally { browser.destroy(); await fs.rm(dir, {recursive:true,force:true}); }
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
