// Run with Electron under xvfb. Checks actual decoding and gallery opening in
// both card renderers, from a persisted/compacted execution step.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'tool-image-ui-'));
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    const imageData = (await import('./fixtures/visionImages.mjs')).largePng();
    await require('esbuild').build({ stdin: { contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import ToolEventCard from './src/components/chat/ToolEventCard.jsx';
      import ToolCallBlock from './src/components/ToolCallBlock.jsx';
      import { compactStepsForDisplay } from './src/lib/toolDisplay.mjs';
      import { formatToolResult } from './src/lib/toolResultFormatter.mjs';
      const imageData = ${JSON.stringify(imageData)};
      const root = createRoot(document.getElementById('root'));
      window.renderImages = (toolName, legacy = false) => {
        const output = toolName === 'read_project_file'
          ? { type: 'image_url', image_url: { url: 'data:image/png;base64,' + imageData } }
          : { content: [{ type: 'image', mimeType: 'image/png', data: imageData }] };
        const formatted = formatToolResult(output, toolName);
        const step = compactStepsForDisplay(JSON.parse(JSON.stringify([{ id: toolName + legacy,
          type: 'tool_call', toolName, serverName: 'native', status: 'complete', args: {},
          result: formatted.displayResult, toolImages: formatted.toolImages }])))[0];
        root.render(legacy ? <ToolCallBlock key={step.id} step={step} /> : <ToolEventCard key={step.id} step={step} timeline />);
      };
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true,
      outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    await fs.writeFile(path.join(directory, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    await window.loadFile(path.join(directory, 'index.html'));
    await window.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 100));
      const check = (ok, message) => { if (!ok) throw new Error(message); };
      for (const name of ['read_project_file', 'browser_take_screenshot']) for (const legacy of [false, true]) {
        window.renderImages(name, legacy);
        await wait();
        for (let i = 0; i < 30 && !document.querySelector('img[alt="Image viewed by agent"]')?.naturalWidth; i++) await wait();
        const image = document.querySelector('img[alt="Image viewed by agent"]');
        check(image?.naturalWidth > 0, name + ': preview must decode');
        check(image.getBoundingClientRect().height > 0, name + ': preview must be visible with collapsed details');
        check(!document.querySelector('pre')?.textContent.includes('base64'), 'pixels leaked into text log');
        document.querySelector('button[aria-label="Open image viewed by agent"]').click();
        for (let i = 0; i < 30 && !document.querySelector('dialog[open]'); i++) await wait();
        check(document.querySelector('dialog[open]'), name + ' legacy=' + legacy + ': image gallery did not open');
        document.querySelector('button[aria-label="Close media viewer"]').click();
        await wait();
      }
    })()`);
    console.log('Tool image preview UI checks passed');
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
  finally { window.destroy(); await fs.rm(directory, { recursive: true, force: true }); }
});
