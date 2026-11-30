const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp('/tmp/subagent-summary-ui-');
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await require('esbuild').build({ stdin: { contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import ToolEventCard from './src/components/chat/ToolEventCard.jsx';
      const answer = 'Detailed finding. '.repeat(3000) + 'FINAL_FINDING';
      window.step = {id:'child',type:'tool_call',toolName:'spawn_sub_agent',status:'complete',args:{task:'Analyze.'},result:answer};
      createRoot(document.getElementById('root')).render(<ToolEventCard step={window.step} defaultExpanded/>);
    `, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, outfile: path.join(directory, 'app.js'), loader: { '.css': 'empty' } });
    await fs.writeFile(path.join(directory, 'index.html'), '<div id="root"></div><script src="app.js"></script>');
    await win.loadFile(path.join(directory, 'index.html'));
    await win.webContents.executeJavaScript(`(async () => {
      await new Promise(resolve => setTimeout(resolve, 100));
      const check = (value, message) => {if (!value) throw Error(message)};
      const panel = document.querySelector('[role="tabpanel"]');
      check(panel.textContent.includes('[Summary truncated in chat]'), 'Chat shows the preview notice');
      check((panel.textContent.match(/Summary truncated/g) || []).length === 1, 'Only one truncation notice is rendered');
      check(!panel.textContent.includes('FINAL_FINDING'), 'Chat omits the long summary ending');
      check(window.step.result.endsWith('FINAL_FINDING'), 'Original response stays complete');
      check(window.step.result.length > 20000, 'Fixture crosses both former limits');
    })()`);
    console.log('Subagent chat preview is shortened while the original response remains complete.');
  } finally {
    win.destroy();
    await fs.rm(directory, { recursive: true, force: true });
  }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
