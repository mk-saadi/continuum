// Run under xvfb-run Electron. Real React components, controlled API counters.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'view-suspension-'));
  let window;
  try {
    await esbuild.build({ stdin: { contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { ToastProvider } from 'react-toast-master';
      import { ViewActivity, useActiveEffect } from './src/context/ViewActivity.jsx';
      import HibernatingTab, {useHibernationState} from './src/components/main-app/HibernatingTab.jsx';
      import RightSidebar from './src/components/RightSidebar.jsx';
      import {UIStateProvider,ChatSidebarProvider,useLeftSidebar,useRightSidebar} from './src/context/UIStateContext.jsx';
      import useSessionDraft from './src/hooks/useSessionDraft.js';
      import {getHibernatedTabs} from './src/lib/tabHibernationState.mjs';window.hibernatedTabs=getHibernatedTabs;
      import EngineDashboard from './src/components/EngineDashboard.jsx';
      import GitIdentitySettings from './src/components/GitIdentitySettings.jsx';
      import BackgroundCommandCard from './src/components/chat/BackgroundCommandCard.jsx';
      import SubagentLimitBadge from './src/components/chat/SubagentLimitBadge.jsx';
      import SubagentTranscriptModal from './src/components/chat/SubagentTranscriptModal.jsx';
      let hidden = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      window.hideApp = value => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); };
      const timers = new Map(); let timerId = 0;
      window.setInterval = (callback, ms) => { timers.set(++timerId, { callback, ms }); return timerId; };
      window.clearInterval = id => timers.delete(id);
      window.tick = () => { for (const { callback } of [...timers.values()]) callback(); };
      window.timerCount = () => timers.size;
      window.reads = { telemetry: 0, settings: 0, commands: 0, transcript: 0, summaries: 0, subscriptions: 0, renders: 0, cleanups: 0, paneRenders: 0 };
      window.commandRows = [];
      window.api = {
        getConfig: async () => ({ gitIdentity: { name: 'Saved name', email: 'saved@example.test' } }),
        getEngineTelemetry: async () => { window.reads.telemetry++; return { engines: [], gpu: { available: false } }; },
        getEffectiveSettings: async () => { window.reads.settings++; return { source: 'model', overrides: {}, effective: { systemPrompt: 'Saved prompt', memoryEnabled: true, compactionEnabled: true } }; },
        getChildTranscript: async (id, options) => { window.reads[options?.summaryOnly ? 'summaries' : 'transcript']++; return { found: true, status: 'running', childSessionId: id, turns: [] }; },
      };
      window.memoryPalace = { getBackgroundCommands: async () => { window.reads.commands++; return window.commandRows; }, onBackgroundCommand: () => () => {} };
      function Probe({ label }) {
        window.reads.renders++;
        const [draft, setDraft] = useState('draft'); window.setDraft = setDraft;
        useActiveEffect(() => { window.reads.subscriptions++; return () => { window.reads.subscriptions--; window.reads.cleanups++; }; }, []);
        return <output id="probe">{label}:{draft}</output>;
      }
      function Pane({ label }) { window.reads.paneRenders++; const [draft, setDraft] = useHibernationState('draft','retained'); window.setPaneDraft = setDraft;
        const left=useLeftSidebar(),right=useRightSidebar();window.setLeft=left.setOpen;window.setRight=right.setOpen;
        const composer=useSessionDraft('hibernate-chat');window.setComposer=composer.updateDraft;
        return <output id="pane" data-left={left.open} data-right={right.open} data-composer={composer.input}>{label}:{draft}</output>; }
      function Fixture() {
        const [active, setActive] = useState(false); const [label, setLabel] = useState('first');
        const [busy, setBusy] = useState(false); const [modal, setModal] = useState(false);
        window.activate = setActive; window.relabel = setLabel; window.busy = setBusy; window.modal = setModal;
        return <><ViewActivity active={active}>
          <Probe label={label} /><EngineDashboard /><GitIdentitySettings /><BackgroundCommandCard sessionId="chat" /><SubagentLimitBadge childSessionId="child" />
          {modal && <SubagentTranscriptModal childSessionId="child" onClose={() => setModal(false)} />}
        </ViewActivity>
        <RightSidebar open={active} sessionId="chat" modelId="model" agents={[]} sessionAgent={null} />
        <HibernatingTab tabId="hibernate-tab" active={active} busy={busy} delay={40}><ChatSidebarProvider sessionId="hibernate-chat" tabId="hibernate-tab"><Pane label={label} /></ChatSidebarProvider></HibernatingTab></>;
      }
      createRoot(document.getElementById('root')).render(<ToastProvider><UIStateProvider><Fixture /></UIStateProvider></ToastProvider>);
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, loader: { '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl' }, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    await fs.writeFile(path.join(directory, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
    const errors = [];
    window.webContents.on('console-message', (_, level, message) => { if (level >= 2 && !message.includes('Electron Security Warning')) { errors.push(message); console.error(message); } });
    await window.loadFile(path.join(directory, 'index.html'));
    const run = code => window.webContents.executeJavaScript(code);
    const settle = async (ms = 160) => { await new Promise(resolve => setTimeout(resolve, ms)); };
    await settle();
    assert.equal(await run('reads.settings + reads.commands + reads.summaries + reads.telemetry'), 0, 'closed views do not fetch');
    assert.equal(await run('reads.subscriptions'), 0);
    await run('activate(true)'); await settle();
    assert.deepEqual(errors, []);
    assert.equal(await run('reads.settings'), 1);
    assert.equal(await run('reads.commands'), 1);
    assert.equal(await run('reads.summaries'), 1);
    assert.equal(await run('reads.transcript'), 0, 'badge never fetches full transcript');
    assert.equal(await run('timerCount()'), 0, 'empty command list does not poll');
    await run("setDraft('unsaved'); setPaneDraft('pane draft'); setLeft(true); setRight(false); setComposer('unsent question'); const field = [...document.querySelectorAll('input')].find(input => input.value === 'Saved name'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Unsaved name'); field.dispatchEvent(new Event('input', { bubbles: true }));"); await settle();
    await run('activate(false)'); await settle();
    assert.equal(await run('reads.subscriptions'), 0, 'hiding cleans up subscriptions');
    assert.equal(await run('document.querySelector("#pane")'), null, 'hibernation unmounts the idle pane');
    assert.equal(await run('hibernatedTabs().has("hibernate-tab")'),true,'wrapper publishes actual sleep state');
    const frozen = await run('[reads.renders, reads.paneRenders]');
    await run("relabel('second'); tick()"); await settle();
    assert.deepEqual(await run('[reads.renders, reads.paneRenders]'), frozen, 'hidden and hibernated trees skip parent renders');
    await run('busy(true)'); await settle();
    assert.ok(await run('reads.paneRenders') > frozen[1], 'background work wakes the pane and restores its retained draft');
    assert.equal(await run('hibernatedTabs().has("hibernate-tab")'),false,'busy wake clears sleep state');
    assert.match(await run("document.querySelector('#pane').textContent"), /pane draft/);
    assert.deepEqual(await run("[document.querySelector('#pane').dataset.left,document.querySelector('#pane').dataset.right,document.querySelector('#pane').dataset.composer]"), ['true','false','unsent question'],'wake restores sidebar visibility and the actual composer draft');
    await run('activate(true)'); await settle();
    assert.equal(await run("document.querySelector('#probe').textContent"), 'second:unsaved', 'show catches up without losing state');
    assert.ok(await run("[...document.querySelectorAll('input')].some(el => el.value === 'Unsaved name')"), 'real settings form keeps unsaved edits');
    await run('modal(true)'); await settle();
    assert.ok(await run('reads.transcript') >= 1);
    await run('hideApp(true)'); await settle();
    const hiddenReads = await run('JSON.stringify(reads)');
    await run('tick()'); await settle(1200);
    assert.equal(await run('JSON.stringify(reads)'), hiddenReads, 'hidden app stops effects and modal polling');
    await run('hideApp(false)'); await settle();
    assert.ok(await run('reads.transcript') > JSON.parse(hiddenReads).transcript, 'modal catches up on visibility restore');
    await run('modal(false); activate(false)'); await settle();
    assert.equal(await run('timerCount()'), 0);
    await run("commandRows = [{ command_id: 'run', status: 'running', background: true, command_summary: 'test' }]; activate(true)"); await settle();
    assert.equal(await run('timerCount()'), 1, 'visible running commands reconcile');
    await run('activate(false)'); await settle();
    assert.equal(await run('timerCount()'), 0, 'hidden command panel cancels polling');
    await run("commandRows = [{ command_id: 'run', status: 'completed', background: true, command_summary: 'test', exit_code: 0 }]; activate(true)"); await settle();
    assert.equal(await run('timerCount()'), 0, 'completed background command catches up without a timer');
    assert.deepEqual(errors, [], 'no React errors');
    console.log('PASS: hidden reads/subscriptions, empty command polling, summary badges, retained drafts, idle hibernation, busy wake and app/modal resume.');
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { window?.destroy(); await fs.rm(directory, { recursive: true, force: true }); app.exit(process.exitCode ?? 0); }
});
