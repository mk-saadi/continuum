const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'approval-queue-ui-'));
  const win = new BrowserWindow({ show: true, width: 420, height: 700, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import ToolApprovalQueue from './src/components/main-app/ToolApprovalQueue.jsx';
      window.shown = []; window.responses = [];
      window.chatAPI = {
        markToolApprovalShown: async id => window.shown.push(id),
        respondToToolApproval: async (...args) => { window.responses.push(args); window.setApprovals(items => items.filter(item => item.approvalId !== args[1])); },
        deferToolApprovals: async id => { window.deferredSession = id; window.setApprovals([]); },
      };
      function Harness() {
        const [approvals, setApprovals] = useState([1,2,3].map(id => ({ requestId:'run-'+id, approvalId:'a'+id, name:'execute_command',
          args:{command:'npm test'}, worker:{name:'Member '+id, role:'workspace_worker',task:'Verify assigned changes'} })));
        window.setApprovals = setApprovals;
        return <ToolApprovalQueue reviews={[{approvalId:"old", review:{reason:"Past review"}}]} approvals={approvals} sessionId="chat" />;
      }
      createRoot(document.getElementById('root')).render(<React.StrictMode><Harness /></React.StrictMode>);
    ` }, bundle: true, outfile: path.join(directory, 'app.js') });
    await fs.writeFile(path.join(directory, 'index.html'), '<style>body{margin:0;--border:#555;--bg-secondary:#222;--text-primary:#eee;--input:#333;font:14px sans-serif}button{cursor:pointer}pre{white-space:pre-wrap}</style><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    await win.loadFile(path.join(directory, 'index.html'));
    await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const check = (condition, text) => { if (!condition) throw Error(text); };
      await wait(180);
      const queue = document.querySelector('[aria-label="Tool approval queue"]');
      check(queue.textContent.includes('3 approvals waiting'), 'queue displays all three requests');
      check(queue.querySelectorAll('[role="alertdialog"]').length === 3, 'all member cards are accessible');
      check(new Set([...queue.querySelectorAll('[role="alertdialog"]')].map(card => card.getAttribute('aria-labelledby'))).size === 3, 'cards have unique accessible names');
      check(queue.textContent.includes('Member 2'), 'worker identity is visible');
      const bounds = queue.getBoundingClientRect();
      check(bounds.left >= 0 && bounds.right <= innerWidth, 'queue fits narrow viewport');
      const items = queue.querySelector('.app-approval-queue-items');
      check(items.scrollHeight > items.clientHeight, 'long queue scrolls');
      items.scrollTop = items.scrollHeight; await wait(120);
      check(window.shown.includes('a3'), 'visible card acknowledges presentation');
      items.scrollTop = 0; await wait(120);
      const card = queue.querySelector('[role="alertdialog"]');
      [...card.querySelectorAll('button')].find(button => button.textContent === 'Defer').click(); await wait(100);
      check(window.responses[0].join('|') === 'run-1|a1|defer', 'defer retains worker request identity');
      check(queue.textContent.includes('2 approvals waiting'), 'siblings remain pending');
      [...queue.querySelectorAll('button')].find(button => button.textContent === 'Continue unattended').click(); await wait(100);
      check(window.deferredSession === 'chat', 'unattended action is scoped to this chat');
      check(!document.querySelector('[aria-label="Tool approval queue"]'), 'settled queue disappears');
    })()`);
    console.log('PASS: grouped approvals, worker identity, narrow layout, scrolling, visibility acknowledgement, defer, and unattended routing.');
  } finally { win.destroy(); await fs.rm(directory, { recursive: true, force: true }); }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
