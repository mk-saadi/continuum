'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), assert = require('node:assert/strict');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'compaction-summary-ui-'));
  let window;
  try {
    await require('esbuild').build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React,{useState} from 'react'; import {createRoot} from 'react-dom/client';
      import Activity from './src/components/chat/CompactionActivity.jsx';
      import Panel from './src/components/ContextPanel.jsx';
      window.memoryPalace={getSessionSummary:async()=>({compactionCount:2}),getContextUsage:async()=>({}),onCompressionComplete:()=>()=>{}};
      const contract={capacityTokens:75321,configuredContextTokens:75321,runtimeContextTokens:75321,runtimeSlots:1,reservedOutputTokens:1024,reservedSafetyTokens:128,usableInputTokens:74169,autoCompactionTriggerTokens:66752,provider:'local',capacityMethod:'runtime-reported',capacityConfidence:'verified'};
      function App(){ const [event,setEvent]=useState({status:'generating',metadata:{phase:'thinking'}});window.setEvent=setEvent;
        return <main style={{padding:24,display:'grid',gridTemplateColumns:'1fr 300px',gap:24}}><Activity event={event}/><Panel sessionId='test' modelId='model' active measurement={{sessionId:'test',modelId:'model',tokens:41055,method:'server-template-tokenizer',budgetContract:contract}}/></main>;
      } createRoot(document.getElementById('root')).render(<App/>);` }, bundle: true, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const css = (await fs.readdir(path.join(__dirname, '../dist/assets'))).find(file => file.startsWith('index-') && file.endsWith('.css'));
    if (css) await fs.copyFile(path.join(__dirname, '../dist/assets', css), path.join(directory, 'style.css'));
    await fs.writeFile(path.join(directory, 'index.html'), '<link rel="stylesheet" href="style.css"><body style="background:var(--bg-primary);color:var(--text-primary)"><div id="root"></div><script src="fixture.js"></script>');
    window = new BrowserWindow({ show: true, width: 1100, height: 850, webPreferences: { sandbox: true, backgroundThrottling: false } });
    await window.loadFile(path.join(directory, 'index.html'));
    const result = await window.webContents.executeJavaScript(`(async()=>{
      const wait=()=>new Promise(resolve=>setTimeout(resolve,100));await wait();
      window.setEvent({status:'generating',metadata:{phase:'writing',summaryDraft:'LIVE SUMMARY: preserve the objective and continue verification.',reasoningText:'PRIVATE_REASONING'}});await wait();
      const live=document.body.textContent.includes('LIVE SUMMARY')&&!document.body.textContent.includes('PRIVATE_REASONING');
      const capacity=document.body.textContent.includes('Context: 41,055 / 75,321 tokens')&&document.body.textContent.includes('Input budget: 74,169')&&document.body.textContent.includes('66,752');
      window.setEvent({status:'failed',code:'incomplete-summary',metadata:{phase:'thinking',durationMs:386120,compactionUsage:{inputTokens:36635,outputTokens:16384,inputMethod:'server-template-tokenizer',outputMethod:'provider-usage'}}});await wait();
      const text=document.body.textContent;
      const failed=text.includes('Generated: 16,384 tokens (including thinking)')&&text.includes('Output: no completed summary')&&!text.includes('Output: pending')&&!text.includes('Model thinking about the summary');
      return {live,capacity,failed};})()`);
    assert.ok(Object.values(result).every(Boolean), JSON.stringify(result));
    await window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    await fs.mkdir('/tmp/continuum-compaction-fix', { recursive: true });
    await fs.writeFile('/tmp/continuum-compaction-fix/failed.png', (await window.webContents.capturePage()).toPNG());
    await window.webContents.executeJavaScript("window.setEvent({status:'completed',metadata:{compactionSummary:'# Current objective\\nPreserve the requirements and continue verification.',durationMs:80000,compactionUsage:{inputTokens:36635,outputTokens:1500,summaryOutputTokens:1200,inputMethod:'server-template-tokenizer',summaryOutputMethod:'server-template-tokenizer',outputMethod:'provider-usage'}}})");
    await new Promise(resolve => setTimeout(resolve, 100));
    await fs.writeFile('/tmp/continuum-compaction-fix/completed.png', (await window.webContents.capturePage()).toPNG());
    console.log('RESULTS ' + JSON.stringify(result));
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { window?.destroy(); await fs.rm(directory, { recursive: true, force: true }); app.exit(process.exitCode ?? 0); }
});
