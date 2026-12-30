// Run with Electron under xvfb. Checks actual decoding and gallery opening in
// both card renderers, from a persisted/compacted execution step.
const { app, BrowserWindow, protocol } = require('electron');
protocol.registerSchemesAsPrivileged([{scheme:'media',privileges:{standard:true,secure:true,stream:true,supportFetchAPI:true}}]);
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tool-image-ui-'));
  const window = new BrowserWindow({ show: true, width: 1000, height: 800, webPreferences: { sandbox: true } });
  try {
    await window.loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0;background:#162231;color:#eaf4ff;font:24px system-ui;padding:48px"><h1>Browser progress preview</h1><div style="padding:32px;background:#263c50;border-radius:20px"><strong style="color:#83e6b0">✓ Task completed</strong><p>This image is loaded from its saved PNG file.</p></div></body>'));
    await new Promise(resolve => setTimeout(resolve, 150));
    const imageData = (await window.webContents.capturePage()).toPNG().toString('base64');
    const files = require('../src/main/browserScreenshotFiles');
    const saved = files.save(imageData, 'user', directory);
    const working = files.save(imageData, 'analysis', directory);
    protocol.handle('media', request => require('../src/main/localMedia').serveMediaRequest(request, file => file.startsWith(directory + path.sep)));
    const Database = require('better-sqlite3');
    const db = new Database(':memory:');
    db.exec("CREATE TABLE messages(id INTEGER PRIMARY KEY, created_at TEXT, execution_steps TEXT, tool_calls TEXT, variants TEXT, content TEXT DEFAULT '')");
    const old = {type:'tool_call',toolName:'browser',args:{operation:'screenshot'},toolImages:['data:image/png;base64,'+imageData],result:{success:true,image:'[Image attached]'}};
    const temporary = {...old,toolImages:[working.screenshot_url],result:{...old.result,...working,screenshot_retention:'app_session'}};
    db.prepare('INSERT INTO messages(id,created_at,execution_steps,tool_calls,variants) VALUES(1,?,?,?,?)').run('2026-12-15 01:00:00',JSON.stringify([old,temporary]),JSON.stringify([old]),JSON.stringify([{executionSteps:[old]}]));
    files.migrate(db, directory);
    const migrated = db.prepare('SELECT * FROM messages').get();
    if (JSON.stringify(migrated).includes('data:image/')) throw new Error('Legacy screenshot bytes still in database');
    const restored = JSON.parse(migrated.execution_steps);
    if(restored[0].toolImages[0] !== JSON.parse(migrated.tool_calls)[0].toolImages[0]) throw new Error('Duplicate screenshots were not deduplicated');
    files.relocateReferences(db, directory, directory + '-moved');
    if(!JSON.parse(db.prepare('SELECT execution_steps FROM messages').get().execution_steps)[0].result.screenshot_path.startsWith(directory + '-moved')) throw new Error('App Data move broke screenshot references');
    files.relocateReferences(db, directory + '-moved', directory);
    require('../src/main/browserScreenshotRetention').cleanup(db); files.cleanup(directory);
    if (require('node:fs').existsSync(working.screenshot_path) || !require('node:fs').existsSync(saved.screenshot_path)) throw new Error('Screenshot retention removed wrong files');
    if(JSON.parse(db.prepare('SELECT execution_steps FROM messages').get().execution_steps)[1].toolImages) throw new Error('Expired preview retained');
    db.close();
    await require('esbuild').build({ stdin: { contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import ToolEventCard from './src/components/chat/ToolEventCard.jsx';
      import ToolCallBlock from './src/components/ToolCallBlock.jsx';
      import { compactStepsForDisplay } from './src/lib/toolDisplay.mjs';
      import { formatToolResult } from './src/lib/toolResultFormatter.mjs';
      const imageData = ${JSON.stringify(imageData)};
      window.renderNothing = () => root.render(null);
      window.renderSavedScreenshot = () => {
        const stored = JSON.parse(JSON.stringify({id:'saved-browser-shot',type:'tool_call',toolName:'browser',status:'complete',args:{operation:'screenshot',purpose:'user'},result:${JSON.stringify(saved)},toolImages:[${JSON.stringify(saved.screenshot_url)}]}));
        root.render(<ToolCallBlock key="saved-browser-shot" step={stored} />);
      };
      const root = createRoot(document.getElementById('root'));
      window.renderText = () => root.render(<ToolEventCard step={{ id: 'plain-text', type: 'tool_call', toolName: 'read_project_file', status: 'complete', args: { relative_path: 'notes.txt' }, result: 'Plain text contents' }} timeline />);
      window.renderImages = (toolName, legacy = false) => {
        const output = toolName === 'read_project_file'
          ? { type: 'image_url', image_url: { url: 'data:image/png;base64,' + imageData } }
          : { content: [{ type: 'image', mimeType: 'image/png', data: imageData }] };
        const formatted = formatToolResult(output, toolName);
        const step = compactStepsForDisplay(JSON.parse(JSON.stringify([{ id: toolName + legacy,
          type: 'tool_call', toolName, serverName: 'native', status: 'complete', args: { relative_path: 'example.png' },
          result: formatted.displayResult, toolImages: formatted.toolImages }])))[0];
        root.render(legacy ? <ToolCallBlock key={step.id} step={step} /> : <ToolEventCard key={step.id} step={step} timeline />);
      };
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true,
      loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const { pathToFileURL } = require('node:url');
    const assets = path.resolve('dist/assets');
    const css = (await fs.readdir(assets)).filter(name => /^(index|App)-.*\.css$/.test(name));
    await fs.writeFile(path.join(directory, 'index.html'), '<html data-theme="dark" data-theme-mode="dark" data-appearance="flat" data-style="flat"><head>' + css.map(name => '<link rel="stylesheet" href="' + pathToFileURL(path.join(assets, name)).href + '">').join('') + '</head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
    await window.loadFile(path.join(directory, 'index.html'));
    await window.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 100));
      const check = (ok, message) => { if (!ok) throw new Error(message); };
      for (const name of ['read_project_file', 'browser_take_screenshot']) for (const legacy of [false, true]) {
        window.renderImages(name, legacy);
        await wait();
        const trigger = document.querySelector(legacy ? '[aria-label="Tool executions"] > button' : '.tool-call-trigger');
        check(trigger.getAttribute('aria-expanded') === 'false', name + ': starts collapsed');
        check(!document.querySelector('img, pre'), name + ': collapsed rows must not mount media or code');
        trigger.click(); await wait();
        for (let i = 0; i < 30 && !document.querySelector('img[alt="Image viewed by agent"]')?.naturalWidth; i++) await wait();
        const image = document.querySelector('img[alt="Image viewed by agent"]');
        check(image?.naturalWidth > 0, name + ': preview must decode');
        check(image.getBoundingClientRect().height > 0, name + ': preview must be visible after expansion');
        if (name === 'read_project_file') {
          check(image.getBoundingClientRect().width > 150 && image.getBoundingClientRect().width <= 420, 'read preview must be larger and bounded');
          if (!legacy) {
            check(!document.querySelector('.tool-call-detail'), 'image read must not open text details');
            check(!document.querySelector('.tool-call-meta').textContent.includes('lines'), 'image must not report text lines');
            check(!document.querySelector('.tool-call-trigger [title]'), 'native tooltip remains');
          }
          const toggle = () => document.querySelector(legacy ? '[aria-label="Tool executions"] > button' : '.tool-call-trigger');
          check(toggle().tagName === 'BUTTON', 'image read row must be a button');
          check(toggle().getAttribute('aria-expanded') === 'true', 'image read opens on demand');
          check(![...document.querySelectorAll('button')].some(button => /^(Hide|Show) image$/.test(button.textContent)), 'separate hide button must be removed');
          toggle().click(); await wait();
          check(!document.querySelector('img[alt="Image viewed by agent"]'), 'row collapse must unmount preview');
          check(toggle().getAttribute('aria-expanded') === 'false', 'collapsed accessibility state');
          window.renderNothing(); await wait(); window.renderImages(name, legacy); await wait();
          check(!document.querySelector('img[alt="Image viewed by agent"]'), 'collapsed choice must survive remount');
          toggle().click(); await wait();
          check(document.querySelector('img[alt="Image viewed by agent"]'), 'row expand must restore preview');
        }
        check(!document.querySelector('pre')?.textContent.includes('base64'), 'pixels leaked into text log');
        document.querySelector('button[aria-label="Open image viewed by agent"]').click();
        for (let i = 0; i < 30 && !document.querySelector('dialog[open]'); i++) await wait();
        check(document.querySelector('dialog[open]'), name + ' legacy=' + legacy + ': image gallery did not open');
        document.querySelector('button[aria-label="Close media viewer"]').click();
        await wait();
      }
      window.renderText(); await wait();
      check(!document.querySelector('img'), 'text read must not show an image');
      check(![...document.querySelectorAll('button')].some(button => /^(Hide|Show) image$/.test(button.textContent)), 'text read must not show image controls');
      check(!document.querySelector('.tool-call-detail'), 'text read stays row-only');
      check(document.querySelector('.tool-call-trigger').tagName === 'DIV', 'text read must remain non-interactive');
    })()`);
    await window.webContents.executeJavaScript("window.renderImages('read_project_file')");
    await new Promise(resolve => setTimeout(resolve, 200));
    await fs.writeFile('/tmp/read-file-image-row.png', (await window.webContents.capturePage()).toPNG());
    await window.webContents.executeJavaScript('window.renderSavedScreenshot()');
    await new Promise(resolve => setTimeout(resolve, 150));
    await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Tool executions"] > button').click()`);
    await new Promise(resolve => setTimeout(resolve, 500));
    const decoded = await window.webContents.executeJavaScript(`(()=>{const img=document.querySelector('img[alt="Image viewed by agent"]');return !!img&&img.complete&&img.naturalWidth>0})()`);
    if(!decoded) throw new Error('File-backed saved screenshot failed to render');
    await fs.writeFile('/tmp/continuum-saved-screenshot-preview.png', (await window.webContents.capturePage()).toPNG());
    await fs.unlink(saved.screenshot_path);
    await window.webContents.session.clearCache();
    await window.loadFile(path.join(directory, 'index.html'));
    await window.webContents.executeJavaScript('window.renderSavedScreenshot()');
    await new Promise(resolve => setTimeout(resolve, 150));
    await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Tool executions"] > button').click()`);
    await new Promise(resolve => setTimeout(resolve, 500));
    if(!await window.webContents.executeJavaScript('document.body.textContent.includes("Screenshot unavailable")')) throw new Error('Deleted screenshot has no unavailable notice');
    console.log('Tool image preview UI, file-backed reload, migration, cleanup and missing-file checks passed');
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
  finally { window.destroy(); await fs.rm(directory, { recursive: true, force: true }); }
});
