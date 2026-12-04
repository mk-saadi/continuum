// CONTINUUM_ELECTRON_TESTS=1 xvfb-run -a node tests/localViewer.electron.test.mjs
// Isolated fixture profile: never opens or modifies the user's Continuum data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright';

const enabled = process.env.CONTINUUM_ELECTRON_TESTS === '1';
test('shared HTML/local viewer, sidebar entry, native tab storage, full view and cleanup', { skip: !enabled, timeout: 120000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'continuum-native-viewer-'));
  let server, ownerServer, application, vite;
  try {
    await mkdir(join(dir, 'a')); await mkdir(join(dir, 'b'));
    await build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';
import {ToastProvider} from 'react-toast-master';
import PreviewHost from './src/components/chat/PreviewHost.jsx';
import LinkPopover from './src/components/chat/LinkPopover.jsx';
import BackgroundCommandCard from './src/components/chat/BackgroundCommandCard.jsx';
import {openPreview} from './src/lib/previewRequests.mjs';
import './src/styles/shared-ui.css';import './src/styles/appearance.css';import './src/styles/skeu-kit.css';import './src/styles/skeu.css';
const code='<h1>HTML tab</h1><input aria-label="HTML draft"><button id="counter" onclick="this.textContent=Number(this.textContent)+1">0</button>';
createRoot(document.getElementById('root')).render(<ToastProvider><button onClick={()=>openPreview({kind:'html',code,sessionId:'a'})}>Run HTML fixture</button><button onClick={()=>openPreview({kind:'local',url:window.fixtureProjectUrl,sessionId:'b'})}>Other workspace</button><aside style={{position:'absolute',right:0,top:0,width:400}}><h2>Workspace controls</h2><BackgroundCommandCard sessionId="a"/></aside><LinkPopover href={location.origin+'/settings?from=chat#section'} sessionId="a">Sandbox project link</LinkPopover><PreviewHost/></ToastProvider>);`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, loader: { '.png': 'dataurl' }, outfile: join(dir, 'app.js'), jsx: 'automatic' });
    const themeFile = (await readdir('dist/assets')).find(name => /^index-.*\.css$/.test(name));
    server = createServer(async (req, res) => {
      if (req.url.startsWith('/project')) {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><title>Local project</title><style>body{font-family:sans-serif;background:#d9eee8;padding:24px}</style><h1>Local project</h1><input id="draft" aria-label="Project draft"><a href="/project/settings">Settings</a><div style="height:1500px">Scroll area</div>'); return;
      }
      if (req.url === '/theme.css') { res.setHeader('Content-Type', 'text/css'); res.end(await readFile(join('dist/assets', themeFile))); return; }
      if (req.url === '/app.js' || req.url === '/app.css') { res.setHeader('Content-Type', req.url.endsWith('css') ? 'text/css' : 'text/javascript'); res.end(await readFile(join(dir, req.url.slice(1)))); return; }
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><script>window.fixtureProjectUrl='+JSON.stringify('http://127.0.0.1:'+server.address().port+'/project')+';</script><html data-theme="dark" data-style="skeu" data-appearance="skeu"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script src="/app.js"></script></body></html>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    ownerServer = createServer((req,res)=>server.emit('request',req,res));
    await new Promise(resolve=>ownerServer.listen(0,'127.0.0.1',resolve));
    const ownerOrigin = `http://127.0.0.1:${ownerServer.address().port}`;
    const originalPreload = await readFile('src/preload.js', 'utf8');
    const viewerBridge = originalPreload.slice(originalPreload.indexOf('  createViewerTab:'), originalPreload.indexOf('  getCommandPreview:'));
    await writeFile(join(dir, 'preload.cjs'), `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('memoryPalace',{${viewerBridge}
getFixturePreviewPolls:()=>globalThis.previewPolls||0,getCommandPreview:async(_session,id)=>{globalThis.previewPolls=(globalThis.previewPolls||0)+1;return id==='fixture-command'?ipcRenderer.invoke('fixture:preview-status'):{available:false}},openCommandPreview:(_session,id,destination)=>ipcRenderer.invoke('fixture:open-preview',{id,destination}),getBackgroundCommands:async()=>[...await ipcRenderer.invoke('fixture:commands'),{command_id:'server',status:'running',background:true,survive_run_completion:true,command_summary:'npm run dev',authorization:{mode:'full_access'},commandEnvironment:{sandboxed:false},stdout:${JSON.stringify(`Local: ${origin}/project`)},started_at:new Date().toISOString()},{command_id:'stale-sandbox',status:'running',background:true,survive_run_completion:true,command_summary:'old workspace dev server',authorization:{mode:'workspace_write'},commandEnvironment:{sandboxed:true},started_at:new Date().toISOString()}],onBackgroundCommand:()=>()=>{}});`);
    await writeFile(join(dir, 'main.cjs'), `const {app,BrowserWindow,ipcMain}=require('electron');app.setPath('userData',${JSON.stringify(join(dir, 'profile'))});
app.whenReady().then(async()=>{const window=new BrowserWindow({width:1280,height:900,frame:false,transparent:true,webPreferences:{preload:${JSON.stringify(join(dir, 'preload.cjs'))},sandbox:true,contextIsolation:true,nodeIntegration:false}});
global.opened=[];
const net=require('node:net');global.gateway=require(${JSON.stringify(resolve('src/main/developmentPreviews.js'))}).createService({readiness:()=>({available:true}),resolveAuthority:()=>({validate(){},expiresAt:Infinity,connect:port=>new Promise((resolve,reject)=>{const socket=net.connect(port===global.fixtureGuestPort?global.fixtureHostPort:port,'127.0.0.1',()=>resolve(socket));socket.once('error',reject);})}),openExternal:async url=>global.opened.push(url)});
ipcMain.handle('fixture:commands',()=>global.fixtureGuestPort?[{command_id:'fixture-command',status:'running',authorization:{mode:'workspace_write'},commandEnvironment:{sandboxed:true},stdout:'Local: http://127.0.0.1:'+global.fixtureGuestPort+'/'}]:[]);
ipcMain.handle('fixture:preview-status',()=>({available:true,...global.gateway.status({},'fixture-command')}));
ipcMain.handle('fixture:open-preview',(_event,{id,destination})=>global.gateway.open({},id,undefined,destination));
app.on('before-quit',()=>global.gateway.shutdown());
require(${JSON.stringify(resolve('src/main/localViewer.js'))}).attach(window,{projectFor:id=>({root_path:${JSON.stringify(dir)}+'/'+(id==='b'?'b':'a')}),gateway:global.gateway,contexts:{forTool:()=>({})},openExternal:async url=>global.opened.push(url)});await window.loadURL(${JSON.stringify(ownerOrigin)});});app.on('window-all-closed',()=>app.quit());`);
    const launch = async () => {
      const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
      return electron.launch({ executablePath: resolve('node_modules/electron/dist/electron'), args: ['--no-sandbox', join(dir, 'main.cjs')], env });
    };
    application = await launch();
    let page = await application.firstWindow();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error=>console.log('renderer error:',error.message));
    await page.waitForLoadState('load');
    assert.equal(await page.evaluate(()=>window.memoryPalace.getFixturePreviewPolls()),0,'collapsed commands do not poll');
    await page.getByText('old workspace dev server', {exact:true}).click();
    await page.getByText('Sandbox preview unavailable.', {exact:false}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Open localhost view'}).count(),0,'stale Workspace Write command cannot fall back to host localhost');
    assert.ok(await page.evaluate(async()=>(await window.memoryPalace.getFixturePreviewPolls())>0),'expanded command probes preview status');
    await page.getByText('old workspace dev server', {exact:true}).click();
    const polls = await page.evaluate(()=>window.memoryPalace.getFixturePreviewPolls());
    await page.waitForTimeout(2200);
    assert.equal(await page.evaluate(()=>window.memoryPalace.getFixturePreviewPolls()),polls,'collapsing stops status polling');
    await page.getByText('npm run dev', { exact: false }).click();
    const sidebarButton = page.getByRole('button', {name:'Open localhost view'});
    await sidebarButton.waitFor(); await sidebarButton.click();
    await page.getByRole('dialog', {name:'Project preview'}).waitFor();
    const nativeIds = () => application.evaluate(({webContents}) => webContents.getAllWebContents().filter(wc=>wc.getURL().includes('/project')).map(wc=>wc.id));
    const waitLocal = async (url, count = 1) => {
      for (let i = 0; i < 150; i++) {
        if (await application.evaluate(({webContents}, {url, count}) => webContents.getAllWebContents().filter(wc => wc.getURL().includes(url) && !wc.isLoading()).length >= count, {url, count})) return;
        await page.waitForTimeout(100);
      }
      throw new Error(`Preview did not finish loading: ${url}`);
    };

    await waitLocal('/project');
    let ids = await nativeIds(); assert.equal(ids.length, 1); const first = ids[0];
    const evaluate = (id, source) => application.evaluate(({webContents}, {id, source}) => webContents.fromId(id).executeJavaScript(source), {id, source});
    await evaluate(first, `localStorage.setItem('workspace','a');sessionStorage.setItem('tab','first');document.cookie='viewer_test=a; Path=/';document.querySelector('#draft').value='unsaved';scrollTo(0,300);`);
    assert.equal(await evaluate(first, `typeof window.memoryPalace+':'+typeof require`), 'undefined:undefined');
    assert.equal(await page.getByRole('button', {name:'New localhost tab'}).count(), 0);
    for (const fullscreen of [true, false]) {
      await application.evaluate(async ({BrowserWindow}, fullscreen) => {
        const window = BrowserWindow.getAllWindows()[0];
        await new Promise(resolve => {
          window.once(fullscreen ? 'enter-full-screen' : 'leave-full-screen', resolve);
          window.setFullScreen(fullscreen);
        });
      }, fullscreen);
      await page.waitForTimeout(300);
      assert.equal(await application.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].contentView.children.length), 1, 'fullscreen transition retains native preview');
      assert.equal(await evaluate(first, `document.querySelector('#draft').value`), 'unsaved');
    }

    // Native content must return after dragging the modal's resize handle.
    const handle = page.getByRole('button', {name:'Resize preview'});
    for (const delta of [-100, 140]) {
      const before = await page.getByRole('dialog').boundingBox();
      const box = await handle.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + delta, box.y + box.height / 2 - 30, {steps:12});
      await page.mouse.up();
      await page.waitForFunction(() => !document.querySelector('dialog').classList.contains('is-resizing'));
      const after = await page.getByRole('dialog').boundingBox();
      assert.ok(delta < 0 ? after.width < before.width : after.width > before.width, 'drag changes modal width');
      const expected = await page.locator('.continuum-preview-surface').evaluate(el => {
        const r = el.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)};
      });
      await application.evaluate(async ({BrowserWindow}, expected) => {
        for(let i=0;i<50;i++) { const view=BrowserWindow.getAllWindows()[0].contentView.children[0]; if(view && JSON.stringify(view.getBounds())===JSON.stringify(expected)) return; await new Promise(r=>setTimeout(r,10)); }
      }, expected);
      assert.deepEqual(await application.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].contentView.children.map(view=>view.getBounds())), [expected], 'resized native preview remains attached');
      assert.equal(await evaluate(first, `document.querySelector('#draft').value`), 'unsaved');
    }
    await page.getByRole('button', {name:'Duplicate preview tab'}).click();
    await page.getByRole('tab').nth(1).waitFor();
    await waitLocal('/project', 2);
    ids = await nativeIds(); assert.equal(ids.length, 2); const second = ids.find(id=>id!==first);
    assert.deepEqual(await evaluate(second, `[localStorage.getItem('workspace'),sessionStorage.getItem('tab'),document.cookie]`), ['a',null,'viewer_test=a']);
    for (const index of [0, 1, 0, 1, 0]) {
      await page.getByRole('tab').nth(index).click();
      const expectedId = index === 0 ? first : second;
      const bounds = await page.locator('.continuum-preview-surface').evaluate(el => {
        const r = el.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)};
      });
      await application.evaluate(async ({BrowserWindow}, {expectedId, bounds}) => {
        for (let i = 0; i < 50; i++) {
          const views = BrowserWindow.getAllWindows()[0].contentView.children.filter(view => view.getVisible());
          if (views.length === 1 && views[0].webContents.id === expectedId && views[0].getVisible() && JSON.stringify(views[0].getBounds()) === JSON.stringify(bounds)) return;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        throw new Error('Tab switch did not restore the visible native surface');
      }, {expectedId, bounds});
      assert.equal(await page.locator('.continuum-preview-loading').first().textContent(), 'Loading…');
      assert.equal(await page.locator('.continuum-preview-loading').first().evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(48, 50, 54)');
      await page.waitForTimeout(200);
      const pixel = await application.evaluate(async ({BrowserWindow, desktopCapturer, screen}, bounds) => {
        const window = BrowserWindow.getAllWindows()[0];
        const host = window.getContentBounds();
        const display = screen.getPrimaryDisplay();
        const sources = await desktopCapturer.getSources({types:['screen'], thumbnailSize:display.size});
        const shot = sources.find(source => source.display_id === String(display.id)) || sources[0];
        const size = shot.thumbnail.getSize();
        const x = Math.round((host.x + bounds.x + bounds.width - 30 - display.bounds.x) * size.width / display.size.width);
        const y = Math.round((host.y + bounds.y + bounds.height - 30 - display.bounds.y) * size.height / display.size.height);
        const bytes = shot.thumbnail.toBitmap();
        const offset = (y * size.width + x) * 4;
        return [bytes[offset + 2], bytes[offset + 1], bytes[offset]];
      }, bounds);
      assert.deepEqual(pixel, [217, 238, 232], 'desktop compositor displays the project background after tab switching');

    }

    assert.deepEqual(await evaluate(first, `[document.querySelector('#draft').value,sessionStorage.getItem('tab'),scrollY]`), ['unsaved','first',300]);
    await page.getByRole('button', {name:'Open preview in browser'}).click();
    assert.deepEqual(await application.evaluate(()=>global.opened), [origin+'/project']);
    await page.getByRole('button', {name:'Fill app viewport'}).click();
    await page.waitForFunction(() => document.querySelector('dialog').classList.contains('is-full-view'));
    const fullBounds = await page.locator('.continuum-preview-surface').evaluate(el => {
      const r = el.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)};
    });
    // The native page fills the surface below the visible toolbar.
    await application.evaluate(async ({BrowserWindow}, expected) => {
      for (let i = 0; i < 50; i++) {
        const view = BrowserWindow.getAllWindows()[0].contentView.children.find(view => view.getVisible());
        if (view && JSON.stringify(view.getBounds()) === JSON.stringify(expected)) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error('Full view native bounds did not match the preview surface');
    }, fullBounds);
    await application.evaluate(({webContents},id)=>{webContents.fromId(id).focus();webContents.fromId(id).sendInputEvent({type:'keyDown',keyCode:'Escape'});},first);
    await page.getByRole('button', {name:'Close preview'}).waitFor();
    await evaluate(first, 'scrollTo(0,0)');
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await evaluate(first, 'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await page.waitForTimeout(200); // Let the native compositor present both surfaces before capture.
    const screenshot = await application.evaluate(async ({desktopCapturer}) => (await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:1280,height:1024}}))[0].thumbnail.toPNG().toString('base64'));
    await writeFile('/tmp/continuum-local-viewer-tabs.png',Buffer.from(screenshot,'base64'));
    await page.getByRole('button', {name:'Close preview'}).click();
    assert.equal((await nativeIds()).length,0);
    await page.getByRole('button', {name:'Other workspace'}).click();
    await waitLocal('/project');
    const other = (await nativeIds())[0];
    assert.deepEqual(await evaluate(other, `[localStorage.getItem('workspace'),document.cookie]`), [null,'']);
    await page.getByRole('button', {name:'Close preview'}).click();
    await page.getByRole('button', {name:'Run HTML fixture'}).click();
    let htmlFrame = page.frameLocator('iframe').first();
    await htmlFrame.getByRole('textbox').fill('HTML draft');
    await page.getByRole('button', {name:'Duplicate preview tab'}).click();
    await page.getByRole('tab').nth(0).click();
    assert.equal(await htmlFrame.getByRole('textbox').inputValue(),'HTML draft');
    await page.getByRole('button', {name:'Close preview'}).click();
    // Exercise a real frontend dev server, including module loading and Vite HMR.
    const viteRoot = join(dir, 'vite-project'); await mkdir(viteRoot);
    await writeFile(join(viteRoot, 'index.html'), '<!doctype html><title>Vite project</title><h1 id="hmr"></h1><input id="draft"><script type="module" src="/src.js"></script>');
    const moduleSource = value => `document.querySelector('#hmr').textContent=${JSON.stringify(value)};if(import.meta.hot)import.meta.hot.accept();`;
    await writeFile(join(viteRoot, 'src.js'), moduleSource('one'));
    const {createServer:createViteServer} = await import('vite');
    vite = await createViteServer({configFile:false,root:viteRoot,server:{host:'127.0.0.1',port:0},logLevel:'silent'});
    await vite.listen();
    const viteUrl = `http://127.0.0.1:${vite.httpServer.address().port}/`;
    await page.evaluate(url=>window.dispatchEvent(new CustomEvent('continuum:open-preview',{detail:{kind:'local',url,sessionId:'a'}})),viteUrl);
    await waitLocal(viteUrl);
    const viteId = await application.evaluate(({webContents},url)=>webContents.getAllWebContents().find(wc=>wc.getURL()===url).id,viteUrl);
    assert.equal(await evaluate(viteId, `document.querySelector('#hmr').textContent`),'one');
    await evaluate(viteId, `document.querySelector('#draft').value='Vite unsaved draft'`);
    await writeFile(join(viteRoot, 'src.js'), moduleSource('two'));
    await evaluate(viteId, `new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('HMR timeout')),10000);const check=()=>{if(document.querySelector('#hmr').textContent==='two'){clearTimeout(timer);observer.disconnect();resolve()}};const observer=new MutationObserver(check);observer.observe(document.body,{subtree:true,childList:true,characterData:true});check();})`);
    assert.equal(await evaluate(viteId, `document.querySelector('#draft').value`),'Vite unsaved draft');
    // A stopped/restarted project must fail inside the viewer and recover on reload.
    const restartedPort = vite.httpServer.address().port;
    await vite.close();
    await page.getByRole('button',{name:'Reload preview'}).click();
    await page.getByRole('alert').filter({hasText:'Could not load this project'}).waitFor();
    assert.equal(application.process().exitCode,null,'project failure must not terminate Electron');
    vite = await createViteServer({configFile:false,root:viteRoot,server:{host:'127.0.0.1',port:restartedPort,strictPort:true},logLevel:'silent'});
    await vite.listen();
    await page.getByRole('button',{name:'Reload preview'}).click();
    await page.getByRole('alert').filter({hasText:'Could not load this project'}).waitFor({state:'detached'});
    await waitLocal(viteUrl);
    assert.equal(await evaluate(viteId,`document.querySelector('#hmr').textContent`),'two');
    await page.getByRole('button', {name:'Close preview'}).click();
    // Use the real authenticated gateway with a test transport, rather than a sandbox helper.
    // Emulate the isolated network: guest port equals Continuum's host port,
    // but the fixture transport routes that guest socket to the Vite server.
    const gateway = await application.evaluate(async (_electron,{guestPort,hostPort})=>{
      global.fixtureGuestPort=guestPort; global.fixtureHostPort=hostPort;
      return global.gateway.create({}, {background_command_id:'fixture-command',guest_port:guestPort});
    },{guestPort:Number(new URL(ownerOrigin).port),hostPort:vite.httpServer.address().port});
    await page.getByText('Sandbox project link',{exact:true}).click();
    await page.getByRole('button',{name:'Open Preview',exact:true}).click();
    const chatUrl = new URL('/settings?from=chat#section',gateway.url).href;
    await waitLocal(chatUrl);
    const chatId = await application.evaluate(({webContents},url)=>webContents.getAllWebContents().find(wc=>wc.getURL()===url).id,chatUrl);
    assert.equal(await evaluate(chatId, `document.querySelector('#hmr').textContent`),'two','chat link opens the project despite host port collision');
    await page.getByRole('button',{name:'Close preview'}).click();
    await page.getByText('Sandbox project link',{exact:true}).click();
    await page.getByRole('button',{name:'Open in browser',exact:true}).click();
    const chatHandoff = await application.evaluate(()=>global.opened.at(-1));
    assert.equal(new URL(chatHandoff).origin,new URL(gateway.url).origin,'browser uses gateway rather than Continuum origin');
    const chatBootstrap=await (await fetch(chatHandoff)).text();
    assert.ok(chatBootstrap.includes('location.replace("/settings?from=chat#section")'));

    await page.evaluate(input=>window.dispatchEvent(new CustomEvent('continuum:open-preview',{detail:input})),{kind:'local',sessionId:'a',commandId:'fixture-command',url:gateway.url});
    await waitLocal(gateway.url);
    const gatewayId = await application.evaluate(({webContents},url)=>webContents.getAllWebContents().find(wc=>wc.getURL()===url).id,gateway.url);
    assert.equal(await evaluate(gatewayId, `document.querySelector('#hmr').textContent`),'two');
    await evaluate(gatewayId, `history.pushState(null,'','/settings?from=viewer#section')`);
    await page.getByRole('button',{name:'Open preview in browser'}).click();
    const handoff = await application.evaluate(()=>global.opened.at(-1));
    const bootstrap = await (await fetch(handoff)).text();
    assert.ok(bootstrap.includes('location.replace("/settings?from=viewer#section")'), 'desktop handoff keeps the selected route');
    await page.getByRole('button',{name:'Close preview'}).click();
    await application.close(); application=null;
    application=await launch(); page=await application.firstWindow();
    await page.getByText('npm run dev', {exact:false}).click(); await page.getByRole('button',{name:'Open localhost view'}).click();
    await waitLocal('/project');
    assert.equal(await evaluate((await nativeIds())[0], `localStorage.getItem('workspace')`),'a');
  } catch(error) { console.log('fixture failure',error); throw error; } finally {
    if(application) { const timeout=setTimeout(()=>application.process().kill('SIGKILL'),5000); try{await application.close();}catch{} clearTimeout(timeout); }
    await vite?.close();
    if(ownerServer) { ownerServer.closeAllConnections(); await new Promise(resolve=>ownerServer.close(resolve)); }
    if(server) { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
    await rm(dir,{recursive:true,force:true});
  }
});
