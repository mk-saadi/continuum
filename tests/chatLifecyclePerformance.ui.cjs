// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/chatLifecyclePerformance.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-lifecycle-'));
  let window;
  try {
    await esbuild.build({ stdin: { contents: `
      import React, { useRef, useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { useCompactionActivity } from './src/hooks/useCompactionActivity.js';
      import { useTranscriptVirtual } from './src/components/main-app/useTranscriptVirtual.js';
      const intervals = new Map(); let timerId = 10000;
      window.setInterval = (callback, ms) => { if (ms !== 2500) throw new Error('Unexpected interval'); intervals.set(++timerId, callback); return timerId; };
      window.clearInterval = id => intervals.delete(id);
      window.pollTick = () => { for (const callback of intervals.values()) callback(); };
      window.pollCount = () => intervals.size;
      window.reads = 0; const listeners = new Set();
      window.listenerCount = () => listeners.size;
      const api = { listCompactionActivity: async () => { window.reads++; return []; },
        onCompactionActivity: (id, callback) => { listeners.add(callback); return () => listeners.delete(callback); } };
      window.emit = event => { for (const callback of listeners) callback(event); };
      const messages = Array.from({ length: 120 }, (_, id) => ({ id: String(id) }));
      function Pane() {
        const [active, setActive] = useState(true); window.activate = setActive;
        const events = useCompactionActivity(api, 'session', true, active);
        const scrollRef = useRef(null);
        const virtual = useTranscriptVirtual({ messages, sessionId: 'session', scrollRef });
        window.virtual = virtual;
        return <><output>{events.length}</output><div ref={scrollRef} style={{ height: 200, overflow: 'auto' }} onScroll={event => virtual.onScroll(event.currentTarget)}>
          <div style={{ height: virtual.topSpacer }} />
          <div data-transcript-list>{virtual.mountedMessages.map(message => <div key={message.id} data-message-id={message.id} ref={virtual.getMeasureRef(message.id)} style={{ height: 100 }}>{message.id}</div>)}</div>
          <div style={{ height: virtual.bottomSpacer }} />
        </div></>;
      }
      function App() { const [mounted, setMounted] = useState(true); window.mount = setMounted; return mounted ? <Pane /> : null; }
      createRoot(document.getElementById('root')).render(<App />);
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, outfile: path.join(directory, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    await fs.writeFile(path.join(directory, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    window = new BrowserWindow({ show: true, webPreferences: { sandbox: true } });
    await window.loadFile(path.join(directory, 'index.html'));
    const result = await window.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 100));
      const check = (value, message) => { if (!value) throw new Error(message); };
      await wait();
      check(window.pollCount() === 1 && window.listenerCount() === 1, 'Active pane owns one timer and subscription');
      window.pollTick(); await wait();
      const activeReads = window.reads;
      window.activate(false); await wait();
      const backgroundReads = window.reads;
      window.pollTick(); await wait();
      check(window.pollCount() === 0 && window.reads === backgroundReads, 'Inactive pane does not poll');
      check(window.listenerCount() === 1, 'Inactive pane retains live subscription');
      window.emit({ id: 'event', session_id: 'session', sequence: 1, revision: 1 }); await wait();
      check(document.querySelector('output').textContent === '1', 'Inactive pane still receives live activity');
      window.activate(true); await wait();
      check(window.reads > backgroundReads && window.pollCount() === 1, 'Activation reconciles immediately');
      check(document.querySelector('output').textContent === '0', 'Activation reconciles removed activity');
      const beforeHidden = window.reads;
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      window.pollTick(); await wait();
      check(window.reads === beforeHidden, 'Hidden document does not poll');
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      const tail = [...document.querySelectorAll('[data-message-id]')].at(-1).dataset.messageId;
      const originalRef = window.virtual.getMeasureRef(tail);
      for (let cycle = 0; cycle < 3; cycle++) {
        window.virtual.scrollToKey('0'); await wait(); await wait();
        check(!document.querySelector('[data-message-id="' + tail + '"]'), 'Tail leaves mounted range');
        window.virtual.scrollToKey(tail); await wait(); await wait();
      }
      check(window.virtual.getMeasureRef(tail) !== originalRef, 'Detached row callback is released rather than retained forever');
      check(document.querySelectorAll('[data-message-id]').length < 30, 'Mounted transcript stays bounded');
      window.mount(false); await wait();
      check(window.pollCount() === 0 && window.listenerCount() === 0, 'Unmount clears timers and subscriptions');
      return { activePolling: activeReads, inactivePolling: 'none', liveEvents: 'preserved', callbackEviction: 'passed', cleanup: 'passed' };
    })()`);
    console.log(JSON.stringify(result));
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { window?.destroy(); await fs.rm(directory, { recursive: true, force: true }); app.exit(process.exitCode ?? 0); }
});
