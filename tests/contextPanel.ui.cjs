// Deterministic rendered UI acceptance. No model or provider is used.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'summary-panel-ui-'));
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await require('esbuild').build({ stdin: { contents: `
      import React from 'react'; import { createRoot } from 'react-dom/client';
      import ContextUsage from './src/components/ContextUsage';
      import {useMemoryPalace} from './src/components/MemoryPalace';
      import ContextPanel from './src/components/ContextPanel';
      import {updateRequestTelemetry} from './src/lib/contextDisplay.mjs';
      const root = createRoot(document.getElementById('root'));
      function Both() {
        const palace=useMemoryPalace('model', {contextLength:262000}, 'saved', null, {engineReady:true});
        window.palace=palace;
        return <><ContextUsage palace={palace}/><ContextPanel active sessionId="saved" modelId="model"
          measurement={palace.measured} liveTelemetry={palace.liveTelemetry} runTelemetry={palace.turnTelemetry}/></>;
      }
      window.showBoth=()=>root.render(<Both/>);
      window.updateTelemetry = updateRequestTelemetry;
      window.renderPanel = (sessionId, props={}) => root.render(<ContextPanel sessionId={sessionId} modelId="model" active {...props}/>);
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    await fs.writeFile(path.join(directory, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    await window.loadFile(path.join(directory, 'index.html'));
    const result = await window.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 100));
      const check = (ok, message) => { if (!ok) throw new Error(message); };
      let fail = false, release, completed = 2; window.compressionListeners = new Set();
      window.memoryPalace = {
        getSessionSummary: async id => { if (fail) throw new Error('write unavailable'); if (id === 'slow') return new Promise(resolve => { release = resolve; });
          return { text: id === 'empty' ? null : '## Objective\\nFinish the task <img src=x onerror=alert(1)>', status: id === 'empty' ? 'deferred' : 'completed', compactionCount: id === 'empty' ? 0 : completed }; },
        getContextUsage: async () => ({ totalTokens: 500 }),
        onCompressionComplete: callback => { window.compressionListeners.add(callback); return () => window.compressionListeners.delete(callback); },
      };
      const text = () => document.getElementById('root').textContent;
      window.renderPanel('saved'); await wait(); await wait();
      check(!text().includes('Compaction summary') && !text().includes('Finish the task'), 'duplicate summary removed');
      check(text().includes('Completed compactions: 2'), 'saved count renders');
      completed = 3; for (const callback of window.compressionListeners) callback({sessionId:'saved', compressed:true}); await wait(); await wait();
      check(text().includes('Completed compactions: 3'), 'count updates on completion');
      check(!document.querySelector('#root img'), 'summary is escaped');
      for (const old of ['Original task brief','Rolling summary','Archived messages','Current checkpoint']) check(!text().includes(old), 'retired panel absent: ' + old);
      window.renderPanel('empty'); await wait(); await wait();
      check(text().includes('Completed compactions: 0') && !text().includes('Deferred'), 'zero count without summary status');
      window.renderPanel('slow'); await wait();
      window.renderPanel('saved'); await wait(); await wait();
      release({ text: 'UNRELATED_OLD_SUMMARY', compactionCount: 99 }); await wait();
      check(!text().includes('UNRELATED_OLD_SUMMARY') && !text().includes('Completed compactions: 99'), 'stale session fetch cannot publish');
      const measurement = {sessionId:'saved',modelId:'model',tokens:237630,method:'approximate-full-request',budgetContract:{capacityTokens:1048576,usableInputTokens:1047424}};
      let live = window.updateTelemetry(null,{sessionId:'saved',modelId:'model',runId:'run',requestSequence:1,promptTokens:84000,cachedTokens:42000,cacheCreationTokens:0});
      live = window.updateTelemetry(live,{sessionId:'saved',modelId:'model',runId:'run',requestSequence:2,promptTokens:170000,dispatched:true,isEstimate:true});
      window.renderPanel('saved',{measurement,liveTelemetry:live}); await wait();
      check(text().includes('Last measured input: 84,000'), 'measured input stays primary during next dispatch');
      check(text().includes('Cached input: 42,000 tokens') && text().includes('Cache hit: 50.0% of input'), 'cache remains paired with measured request');
      check(text().includes('Cache writes: 0 tokens'), 'explicit zero cache writes shown');
      check(text().includes('In-flight request estimate: 170,000'), 'dispatch estimate shown separately');
      window.renderPanel('saved',{measurement,runTelemetry:{modelId:'model',sessionId:'saved',lastPromptTokens:156000}}); await wait();
      check(text().includes('Last measured input: 156,000'), 'measured input remains after completion');
      check(text().includes('Cached input: Not reported') && text().includes('Cache hit: Not reported'), 'missing cache is not a zero or stale hit');
      window.renderPanel('saved',{measurement,runTelemetry:{modelId:'model',sessionId:'saved',lastPromptTokens:1000,lastCachedTokens:0,lastCacheCreationTokens:0}}); await wait();
      check(text().includes('Cached input: 0 tokens') && text().includes('Cache hit: 0.0% of input'), 'persisted measured miss shown');
      check(text().includes('Prepared next request (estimated): 237,630'), 'prepared estimate separate after completion');
      fail = true; for (const callback of window.compressionListeners) callback({sessionId:'saved', compressed:true}); await wait();
      check(text().includes('write unavailable') && document.querySelector('[role="alert"]'), 'failure is visible');
      fail=false;
      window.api={getEffectiveSettings:async()=>({effective:{memoryEnabled:true}})};
      const budgetContract={capacityTokens:262000,usableInputTokens:260848,reservedOutputTokens:1024,autoCompactionTriggerTokens:234763};
      window.memoryPalace.getCoreMemories=async()=>[];
      window.memoryPalace.measureContext=async()=>({...measurement,tokens:27553,budgetContract});
      window.showBoth();await wait();
      const phase={sessionId:'saved',modelId:'model',runId:'local',requestSequence:1};
      const ring=()=>document.querySelector('[aria-label="Context usage"]').getAttribute('aria-valuenow');
      window.palace.noteLivePhase({...phase,promptTokens:27809,dispatched:true,isEstimate:false,budgetContract});await wait();
      check(ring()==='11' && text().includes('27,809 / 262,000'), 'ring and sidebar use full capacity');
      window.palace.noteLivePhase({...phase,promptTokens:27809,cachedTokens:25500});await wait();
      window.palace.noteLivePhase({...phase,requestSequence:2,promptTokens:99000,dispatched:true,isEstimate:true,budgetContract:{reservedOutputTokens:8000}});await wait();
      check(ring()==='11' && text().includes('Cached input: 25,500') && text().includes('234,763'), 'estimate preserves measured context and cache');
      window.palace.noteLivePhase({...phase,requestSequence:2,promptTokens:200000,cachedTokens:27809});await wait();
      check(ring()==='76' && text().includes('200,000 / 262,000'), 'measured growth');
      window.palace.noteLivePhase({...phase,requestSequence:3,promptTokens:27809,budgetContract});await wait();
      window.palace.clearLiveTelemetry();await wait();
      check(ring()==='11' && text().includes('27,809 / 262,000'), 'real compaction drop and completion');
      return { ring:true, summaryRemoved: true, count: true, liveUpdate: true, isolated: true, failure: true };
    })()`);
    assert.ok(result.isolated && result.summaryRemoved && result.count && result.liveUpdate && result.failure); console.log(JSON.stringify(result));
  } finally { window.destroy(); await fs.rm(directory, { recursive: true, force: true }); app.quit(); }
}).catch(error => { console.error(error); app.exit(1); });
