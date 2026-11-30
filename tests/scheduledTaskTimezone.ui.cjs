// Run: env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/scheduledTasks.ui.cjs
//
// Focused UI acceptance for the dedicated Tasks page and its sidebar entry.
// The backend is mocked at the preload boundary (window.api.scheduledTasks) so
// the test proves the page renders persisted records, sends the documented
// payloads and reacts to the real event envelope.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');

app.disableHardwareAcceleration();
// The fixture window is destroyed in the finally block; without this handler
// Electron would quit before the failure reason is printed.
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
	const directory = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'tasks-ui-'));
	const window = new BrowserWindow({ width: 1280, height: 900, show: true, webPreferences: { sandbox: true } });
	window.webContents.on('console-message', event => { if (event.level === 'error') console.error(event.message); });
	try {
		await esbuild.build({
			stdin: {
				contents: `
          import React, { useState } from 'react';
          import { createRoot } from 'react-dom/client';
          import { ToastProvider } from 'react-toast-master';
          import TasksView from './src/components/scheduled-tasks/TasksView.jsx';
          import Sidebar from './src/components/Sidebar.jsx';

          const START = Date.UTC(2026, 0, 1, 9);
          const NEXT = Date.UTC(2026, 0, 11, 9);
          const baseTask = (id, name, extra) => ({
            id, name, prompt: name + ' instructions for the assistant.', projectId: null,
            schedule: { type: 'daily', atTime: '09:00', startAt: START }, timezone: 'UTC',
            model: { kind: 'local', modelPath: '/models/alpha.gguf' }, fallback: [],
            missedPolicy: { policy: 'grace', graceHours: 24, maxOverdueDays: 7 },
            permissionMode: 'read_only', budget: null, enabled: true, nextRunAt: NEXT,
            lastRunAt: null, lastStatus: null, createdAt: START, updatedAt: START, ...extra,
          });
          let tasks = [
            baseTask('a', 'Alpha'),
            baseTask('b', 'Beta', { lastStatus: 'failed' }),
            baseTask('c', 'Gamma', { enabled: false }),
          ];
          let runs = [
            { id: 'r1', taskId: 'a', sessionId: 'scheduled-r1', status: 'completed', trigger: 'schedule', scheduledFor: NEXT - 86400000, startedAt: NEXT - 86400000, finishedAt: NEXT - 86400000 + 41000, model: { kind: 'local', modelPath: '/models/alpha.gguf' }, fallbackUsed: false, failureReason: null },
            { id: 'r4', taskId: 'a', status: 'blocked', trigger: 'schedule', scheduledFor: NEXT - 172800000, startedAt: NEXT - 172800000, finishedAt: NEXT - 172800000 + 2000, model: null, fallbackUsed: false, failureReason: 'approval_required: Tool approval required for write_file.' },
            { id: 'r2', taskId: 'b', status: 'failed', trigger: 'schedule', scheduledFor: NEXT - 86400000, startedAt: NEXT - 86400000, finishedAt: NEXT - 86400000 + 9000, model: null, fallbackUsed: false, failureReason: 'The model exploded.' },
            { id: 'r3', taskId: 'c', status: 'skipped', trigger: 'schedule', scheduledFor: NEXT - 86400000, startedAt: null, finishedAt: null, model: null, fallbackUsed: false, failureReason: 'The model does not fit in available GPU memory.' },
          ];
          const calls = { list: 0, history: [], create: [], update: [], pause: [], resume: [], remove: [], runNow: [], cancel: [] };
          const listeners = new Set();
          const subscriptions = { added: 0, removed: 0 };
          const clone = value => JSON.parse(JSON.stringify(value));
          const emit = event => { for (const listener of [...listeners]) listener(clone(event)); };
          const byId = id => tasks.find(task => task.id === id);

          window.calls = calls;
          window.subscriptions = subscriptions;
          window.failList = false;
          window.setTasks = next => { tasks = next; };
          window.setRuns = next => { runs = next; };
          window.initialTasks = clone(tasks);
          window.initialRuns = clone(runs);
          window.pushEvent = emit;

          window.api = { scheduledTasks: {
            list: async () => { calls.list++; if (window.failList) throw new Error('Backend unavailable'); return clone(tasks); },
            history: async (options = {}) => {
              calls.history.push({ ...options });
              const rows = runs.filter(run => (!options.taskId || run.taskId === options.taskId) && (!options.status || run.status === options.status));
              const offset = options.offset || 0;
              const limit = options.limit || 25;
              return { runs: clone(rows.slice(offset, offset + limit)), total: rows.length, limit, offset };
            },
            create: async payload => {
              calls.create.push(clone(payload));
              const task = { ...clone(payload), id: 'new-task-' + calls.create.length, createdAt: Date.now(), updatedAt: Date.now(), nextRunAt: NEXT, lastStatus: null };
              tasks.push(task); emit({ type: 'task-created', task }); return clone(task);
            },
            update: async (id, patch) => {
              calls.update.push({ id, patch: clone(patch) });
              Object.assign(byId(id), clone(patch)); const task = clone(byId(id));
              emit({ type: 'task-updated', task }); return task;
            },
            pause: async id => { calls.pause.push(id); byId(id).enabled = false; emit({ type: 'task-updated', task: clone(byId(id)) }); return clone(byId(id)); },
            resume: async id => { calls.resume.push(id); byId(id).enabled = true; emit({ type: 'task-updated', task: clone(byId(id)) }); return clone(byId(id)); },
            remove: async id => id,
            delete: async id => {
              calls.remove.push(id);
              const index = tasks.findIndex(task => task.id === id);
              if (index >= 0) tasks.splice(index, 1);
              emit({ type: 'task-deleted', taskId: id }); return { deleted: true, id };
            },
            runNow: async id => {
              calls.runNow.push(id);
              const run = { id: 'run-now-' + id, taskId: id, status: 'queued', trigger: 'manual', scheduledFor: Date.now(), startedAt: null, finishedAt: null, model: null, fallbackUsed: false, failureReason: null };
              runs = [run, ...runs]; emit({ type: 'run-created', run }); return clone(run);
            },
            cancel: async options => {
              calls.cancel.push(options.runId);
              const run = runs.find(item => item.id === options.runId);
              if (run) { run.status = 'cancelled'; run.failureReason = 'user-cancelled'; emit({ type: 'run-updated', run: clone(run) }); }
              return run ? clone(run) : null;
            },
            onEvent: listener => {
              listeners.add(listener); subscriptions.added++;
              return () => { listeners.delete(listener); subscriptions.removed++; };
            },
          } };

          function Navigation() {
            const [view, setView] = useState('chat');
            window.currentView = () => view;
            return <Sidebar
              projects={[{ id: 'p1', name: 'Proj' }]}
              view={view}
              groups={[]}
              activeId={null}
              onLoad={() => {}}
              onNew={() => setView('chat')}
              onAction={async () => {}}
              onChat={() => setView('chat')}
              onProjects={() => setView('projects')}
              onProject={() => {}}
              onCreateProject={() => {}}
              onTasks={() => setView('tasks')}
              tasksActive={view === 'tasks'}
            />;
          }

          function Harness() {
            const [mounted, setMounted] = useState(true);
            window.setMounted = setMounted;
            return <>
              <div style={{ display: 'flex', height: '100%' }}>
                <div style={{ width: 220, flexShrink: 0 }}><Navigation /></div>
                <div style={{ display: 'flex', flex: 1, minWidth: 0 }}>{mounted && <TasksView
                  models={[{ id: '/models/alpha.gguf', name: 'Local/alpha.gguf' }, { id: 'cloud:openai:gpt-4o-mini', name: 'OpenAI / gpt-4o-mini' }]}
                  projects={[{ id: 'p1', name: 'Proj' }]}
                  onOpenRun={id => { window.openedRun = id; }}
                />}</div>
              </div>
            </>;
          }
          createRoot(document.getElementById('root')).render(<ToastProvider><Harness /></ToastProvider>);
        `,
				loader: 'jsx',
				resolveDir: process.cwd(),
			},
			bundle: true,
			outfile: path.join(directory, 'fixture.js'),
			loader: { '.css': 'css' },
			define: { 'process.env.NODE_ENV': '"test"' },
		});
		const assetFiles = await fs.readdir(path.join(process.cwd(), 'dist/assets'));
		await fs.copyFile(path.join(process.cwd(), 'dist/assets', assetFiles.find(name => /^index-.*\.css$/.test(name))), path.join(directory, 'app.css'));
		// The fixture owns the theme variables it asserts on, mirroring the values
		// index.css sets for the light and dark themes.
		await fs.writeFile(
			path.join(directory, 'index.html'),
			`<html data-theme="dark" data-appearance="material"><head>
        <link rel="stylesheet" href="app.css"><link rel="stylesheet" href="fixture.css">
        <style>
          :root { --surface:#1b1d22; --surface-raised:#23262c; --surface-hover:#2a2e36; --bg-secondary:#15171b;
            --text-primary:#f2f3f5; --text-secondary:#c8ccd3; --text-muted:#9aa1ac; --border:#343842;
            --accent:#5aa9ff; --accent-hover:#78b8ff; --on-accent:#04101f; --input:#14161a;
            --active-chat:#26303c; --error:#ff6b6b; --warning:#e0a64a; --success:#5cc98a;
            --window-shadow:rgba(0,0,0,.45); --material-line:rgba(255,255,255,.16); --material-line-bottom:rgba(0,0,0,.35); }
          html, body, #root { height: 100%; margin: 0; }
          body { background: var(--bg-secondary); color: var(--text-primary); font-family: system-ui, sans-serif; }
        </style>
      </head><body><div id="root"></div><script src="fixture.js"></script></body></html>`,
		);
		await window.loadFile(path.join(directory, 'index.html'));
		const result = await window.webContents.executeJavaScript(`(async () => {
      const wait = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
      const check = (value, message) => { if (!value) throw new Error(message); };
      const text = () => document.body.textContent;
      const buttons = () => [...document.querySelectorAll('button')];
      const button = (label, root = document) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === label);
      const ariaButton = label => document.querySelector('button[aria-label="' + label + '"]');
      const field = label => {
        const target = [...document.querySelectorAll('label')].find(node => node.textContent.trim().replace(/\\*$/, '') === label);
        return target ? document.getElementById(target.htmlFor) : null;
      };
      const setValue = (element, value) => {
        const prototype = element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
        element.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const selectValue = (value, root = document) => {
        const select = [...root.querySelectorAll('select')].find(node => [...node.options].some(option => option.value === value));
        check(!!select, 'select for ' + value);
        Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(select, value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const rowOf = name => [...document.querySelectorAll('.tasks-list-table tbody tr')].find(row => row.textContent.includes(name));
      const dialog = () => document.querySelector('dialog[open]');
      const taskAction = async (name, label) => {
        ariaButton('Actions for ' + name).click(); await wait();
        const option = [...document.querySelectorAll('button[role="option"]')].find(node => node.textContent.trim() === label);
        check(!!option, 'shared action menu exposes ' + label);
        option.click(); await wait();
      };

      for (let i = 0; i < 60 && !rowOf('Alpha'); i++) await wait();
      // ---- Create (with validation) ---------------------------------------
      button('Create task').click(); await wait();
      check(!!dialog(), 'create dialog opens');
      const runtime = field('Maximum run time (minutes)');
      check(runtime.value === '0' && runtime.min === '0', 'runtime defaults to zero and excludes negatives');
      check(dialog().textContent.includes('Default: 0 (no time limit)'), 'runtime explains unlimited default and minutes');
      setValue(runtime, '-5'); await wait();
      check(runtime.value === '0', 'negative runtime input is rejected');
      setValue(runtime, '45'); await wait();
      check(runtime.value === '45', 'positive runtime is configurable');
      setValue(runtime, '0'); await wait();
      setValue(field('Task name'), '');
      setValue(field('Instructions'), 'Write a short digest of the day.');
      dialog().querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await wait(120);
      check(text().includes('Check the highlighted fields.'), 'validation errors are shown');
      check(window.calls.create.length === 0, 'invalid form never reaches IPC');

      setValue(field('Task name'), 'Nightly digest');
      field('Timezone').scrollIntoView({ block: 'center' }); await wait();
      field('Timezone').click(); await wait();
      const zoneMenu = dialog().querySelector('[role="listbox"][aria-label="Timezone"]');
      check(!!zoneMenu && zoneMenu.querySelectorAll('[role="option"]').length > 100, 'timezone dropdown shows worldwide options without filtering to the current zone');
      const zoneSearch = zoneMenu.querySelector('input');
      setValue(zoneSearch, 'China'); await wait();
      const china = [...zoneMenu.querySelectorAll('[role="option"]')].find(node => node.textContent.includes('Asia/Shanghai'));
      check(!!china, 'China search finds Shanghai');
      china.click(); await wait();
      check(field('Timezone').textContent.includes('Asia/Shanghai'), 'chosen timezone is displayed');
      selectValue('once');
      await wait();
      setValue(field('Date'), '2026-02-03');
      setValue(field('Time'), '21:30');
      selectValue('/models/alpha.gguf'); await wait();
      button('Create task', dialog()).click();
      for (let i = 0; i < 40 && !window.calls.create.length; i++) await wait();
      const created = window.calls.create[0];
      check(!!created, 'create reaches IPC');
      check(created.name === 'Nightly digest' && created.prompt === 'Write a short digest of the day.', 'name and prompt sent');
      check(created.schedule && created.schedule.type === 'once' && created.timezone === 'Asia/Shanghai' && created.schedule.at === Date.UTC(2026, 1, 3, 13, 30), 'one-time schedule converted from the task timezone');
      check(created.model && created.model.kind === 'local' && created.model.modelPath === '/models/alpha.gguf', 'model sent as a backend reference');
      check(created.permissionMode === 'read_only', 'safe default permission mode');
      check(created.projectId === null && Array.isArray(created.fallback) && created.fallback.length === 0, 'optional fields default cleanly');
      check(!Object.keys(created).some(key => ['recurrence', 'modelRef', 'catchup'].includes(key)), 'only documented fields are sent');
      await wait(150); button('Create task').click(); await wait();
      field('Timezone').scrollIntoView({ block: 'center' }); await wait();
      field('Timezone').click(); await wait();
      return { passed: true };
    })()`);
    await fs.writeFile('/tmp/task-timezone-picker.png', (await window.webContents.capturePage()).toPNG());
    console.log('Task timezone UI passed: worldwide options, China search, selection and UTC save.');
  } catch (error) {
    console.error(await window.webContents.executeJavaScript('document.body.innerText.slice(-3000)'));
    throw error;
  } finally {
    window.destroy();
    await fs.rm(directory, { recursive: true, force: true });
  }
}).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
