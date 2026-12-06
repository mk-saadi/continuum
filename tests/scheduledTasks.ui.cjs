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
			loader: { '.css': 'css', '.png': 'dataurl' },
			define: { 'process.env.NODE_ENV': '"test"' },
		});
		// The fixture owns the theme variables it asserts on, mirroring the values
		// index.css sets for the light and dark themes.
		await fs.writeFile(
			path.join(directory, 'index.html'),
			`<html data-theme="dark" data-appearance="material"><head>
        <link rel="stylesheet" href="fixture.css">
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

      // ---- Navigation -----------------------------------------------------
      for (let i = 0; i < 60 && !rowOf('Alpha'); i++) await wait();
      const tasksNav = [...document.querySelectorAll('aside nav button')].find(b => b.textContent.trim() === 'Tasks');
      check(!!tasksNav, 'sidebar exposes a Tasks entry');
      const newChat = button('✦ New chat');
      check(!!newChat, 'chat home entry present');
      check(newChat.compareDocumentPosition(tasksNav) & Node.DOCUMENT_POSITION_FOLLOWING, 'Tasks sits after the chat home entry');
      check(text().includes('Projects (1)'), 'projects section still present');
      tasksNav.click(); await wait();
      check(window.currentView() === 'tasks', 'Tasks opens the page');
      check(tasksNav.getAttribute('aria-current') === 'page', 'Tasks entry marks the page');

      // ---- List, overview and states --------------------------------------
      check(!!rowOf('Alpha') && !!rowOf('Beta') && !!rowOf('Gamma'), 'all persisted tasks listed');
      const alphaRow = rowOf('Alpha');
      check(alphaRow.textContent.includes('Daily 09:00'), 'recurrence shown');
      check(alphaRow.textContent.includes('Local/alpha.gguf'), 'selected model shown');
      check(alphaRow.textContent.includes('Scheduled'), 'scheduled status shown');
      check(document.querySelector('.tasks-results select[aria-label="Result status"]').value === 'all', 'all runs selected by default');
      check(rowOf('Beta').textContent.includes('Last run failed'), 'failed task differs from blocked');
      check(rowOf('Gamma').textContent.includes('Paused'), 'paused task shown');
      const runtimeInfo = document.querySelector('button[aria-label="How scheduled tasks run"]');
      check(!!runtimeInfo && !document.querySelector('.tasks-runtime-note'), 'runtime notice stays in the compact header');
      runtimeInfo.focus();
      await new Promise(resolve => setTimeout(resolve, 450));
      check(text().includes('Tasks run inside Continuum while the app is open'), 'runtime explanation is accessible on focus');
      runtimeInfo.blur();
      check(!document.querySelector('.tasks-overview'), 'overview cards removed');
      check(Array.from(document.querySelectorAll('.tasks-filters .tasks-filter')).every((button) => /[0-9]+/.test(button.querySelector('.tasks-filter-count')?.textContent ?? '')), 'task filter counts render');

      // A long list scrolls inside the table while its controls stay fixed.
      const tableScroll = document.querySelector('.tasks-table-scroll');
      const tableBody = tableScroll.querySelector('tbody');
      const toolbar = document.querySelector('.tasks-toolbar');
      const toolbarTop = toolbar.getBoundingClientRect().top;
      const extraRows = Array.from({ length: 40 }, () => tableBody.firstElementChild.cloneNode(true));
      extraRows.forEach(row => tableBody.appendChild(row));
      await wait();
      check(tableScroll.scrollHeight > tableScroll.clientHeight, 'long task table has internal overflow');
      tableScroll.scrollTop = tableScroll.scrollHeight;
      await wait();
      check(tableScroll.scrollTop > 0, 'task table scrolls');
      check(toolbar.getBoundingClientRect().top === toolbarTop, 'task search and tabs remain fixed');
      const listPanel = document.querySelector('.tasks-list-panel');
      check(listPanel.scrollHeight <= listPanel.clientHeight + 1, 'task panel does not overflow');
      check(document.querySelector('.tasks-page').scrollHeight <= document.querySelector('.tasks-page').clientHeight + 1, 'long task list does not grow page');
      extraRows.forEach(row => row.remove());
      tableScroll.scrollTop = 0;
      await wait();

      // ---- Results open directly, with independent task/status filters -------
      const results = document.querySelector('.tasks-results');
      check(!!results && !document.querySelector('.tasks-detail'), 'results present without opening task details');
      check(results.querySelectorAll('.tasks-result-row').length === window.initialRuns.length, 'all run statuses shown by default');
      const selectResult = (index, value) => {
        const select = results.querySelectorAll('select')[index];
        Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(select, value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
      };
      selectResult(1, 'completed'); await wait();
      check(results.querySelectorAll('button.tasks-result-row').length === 1, 'completed filter excludes other statuses');
      results.querySelector('button.tasks-result-row').click();
      check(window.openedRun === 'scheduled-r1', 'one click opens completed run chat');
      [...alphaRow.querySelectorAll('button')].find(b => b.textContent.trim() === 'Alpha').click(); await wait();
      check(results.querySelector('select').value === 'a', 'task name filters results');
      check(!document.querySelector('.tasks-detail'), 'task click never opens configuration panel');
      selectResult(1, 'all'); await wait();
      check(results.textContent.includes('Needs attention') && results.textContent.includes('approval_required'), 'all runs includes blocked reasons');
      check(window.calls.history.some(call => call.taskId === 'a'), 'history queried for selected task');
      button('Show all tasks', results).click(); await wait();
      selectResult(1, 'failed'); await wait();
      check(results.querySelector('.tasks-results-scroll').textContent.includes('Beta') && !results.querySelector('.tasks-results-scroll').textContent.includes('Alpha'), 'status filter spans all tasks');
      selectResult(1, 'completed'); await wait();

      await wait();
      check(document.querySelector('.tasks-list-panel').getBoundingClientRect().right <= results.getBoundingClientRect().left, 'desktop panels sit side by side');
      check(document.querySelector('.tasks-page').scrollWidth <= document.querySelector('.tasks-page').clientWidth, 'page has no horizontal overflow');
      // Older results are fetched from persisted history, including deleted tasks.
      const older = Array.from({ length: 28 }, (_, index) => ({ ...window.initialRuns[0], id: 'old-' + index, taskId: index === 27 ? 'deleted' : 'b', sessionId: 'old-chat-' + index, scheduledFor: Date.now() - (index + 1) * 86400000 }));
      window.setRuns(older);
      button('Refresh').click(); await wait(100);
      check(results.querySelectorAll('.tasks-result-row').length === 10, 'first results page has ten items');
      check(results.textContent.includes('Page 1 of 3') && button('Previous', results).disabled, 'pagination starts on first page');
      check(!results.querySelector('.tasks-results-scroll').textContent.includes('Open chat'), 'rows show open icon without redundant text');
      check(results.querySelectorAll('button[aria-haspopup="listbox"]').length === 2, 'filters use shared SelectField controls');
      button('Next', results).click(); await wait(100);
      check(results.querySelectorAll('.tasks-result-row').length === 10 && results.textContent.includes('Page 2 of 3'), 'next page replaces the previous ten rows');
      check(window.calls.history.some(call => call.offset === 10 && call.limit === 10), 'page requests use ten-item offsets');
      button('Next', results).click(); await wait(100);
      check(results.querySelectorAll('.tasks-result-row').length === 8 && button('Next', results).disabled, 'last page contains remaining results');
      const deletedResult = [...results.querySelectorAll('button.tasks-result-row')].find(row => row.textContent.includes('Deleted task'));
      check(!!deletedResult, 'deleted task history remains accessible');
      deletedResult.click(); check(window.openedRun === 'old-chat-27', 'deleted task chat still opens');
      button('Previous', results).click(); await wait(100);
      check(results.textContent.includes('Page 2 of 3'), 'previous navigates back');
      selectResult(1, 'failed'); await wait(100);
      check(results.textContent.includes('Page 1 of 1'), 'changing filters resets pagination');
      selectResult(1, 'completed'); await wait(100);
      window.setRuns(window.initialRuns);
      button('Refresh').click(); await wait(100);

      // ---- Live events touch the right task --------------------------------
      window.pushEvent({ type: 'run-updated', run: { id: 'live-1', taskId: 'b', status: 'running', trigger: 'schedule', scheduledFor: Date.now(), startedAt: Date.now() } });
      await wait(80);
      check(rowOf('Beta').textContent.includes('Running'), 'live run status updates the right row');
      check(!rowOf('Alpha').textContent.includes('Running'), 'unrelated rows are untouched');
      window.pushEvent({ type: 'task-updated', task: { ...{ id: 'b', name: 'Beta renamed', prompt: 'p', schedule: { type: 'daily', atTime: '09:00', startAt: 0 }, timezone: 'UTC', model: { kind: 'local', modelPath: '/models/alpha.gguf' }, fallback: [], missedPolicy: { policy: 'grace', graceHours: 24, maxOverdueDays: 7 }, permissionMode: 'read_only', enabled: true, nextRunAt: Date.UTC(2026,0,11,9), lastStatus: 'failed', createdAt: 0, updatedAt: 0 } } });
      await wait(80);
      check(!!rowOf('Beta renamed'), 'live task rename is applied');
      check(!!rowOf('Alpha'), 'other tasks survive the update');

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
      await wait(80);
      check(!!rowOf('Nightly digest'), 'created task appears from persisted state');

      // ---- Dependency trigger hides clock fields and preserves result choice ----
      button('Create task').click(); await wait();
      setValue(field('Task name'), 'Follow-up');
      setValue(field('Instructions'), 'Review the previous task.');
      selectValue('after_task'); await wait();
      check(!field('Timezone') && !field('Time of day') && !field('Date'), 'dependency has no clock fields');
      selectValue('a', dialog()); await wait();
      const include = dialog().querySelector('input[type="checkbox"]');
      include.click(); await wait();
      selectValue('/models/alpha.gguf'); await wait();
      button('Create task', dialog()).click();
      for (let i = 0; i < 40 && window.calls.create.length < 2; i++) await wait();
      const dependent = window.calls.create[1];
      check(!!dependent, 'dependency save reaches IPC: ' + dialog()?.textContent);
      check(dependent.schedule.type === 'after_task' && dependent.schedule.taskId === 'a', 'dependency predecessor is saved');
      check(dependent.schedule.includeResult === true, 'previous result option is saved');
      check(dependent.missedPolicy.policy === 'until_next', 'latest-only recovery is the default');
      await wait(80);

      // ---- Edit sends a minimal patch -------------------------------------
      await taskAction('Alpha', 'Edit'); await wait();
      check(!!dialog(), 'edit dialog opens');
      setValue(field('Task name'), 'Alpha edited');
      button('Save changes', dialog()).click();
      for (let i = 0; i < 40 && !window.calls.update.length; i++) await wait();
      const patch = window.calls.update[0];
      check(patch && patch.id === 'a', 'update targets the task');
      check(JSON.stringify(patch.patch) === JSON.stringify({ name: 'Alpha edited' }), 'rename sends only the changed field: ' + JSON.stringify(patch.patch));
      await wait(80);
      check(!!rowOf('Alpha edited'), 'edit applied to the list');

      // ---- Pause, resume, run now, cancel ---------------------------------
      await taskAction('Alpha edited', 'Pause');
      for (let i = 0; i < 40 && !window.calls.pause.length; i++) await wait();
      check(window.calls.pause.includes('a'), 'pause reaches IPC');
      await wait(80);
      check(rowOf('Alpha edited').textContent.includes('Paused'), 'paused state shown');
      await taskAction('Alpha edited', 'Resume');
      for (let i = 0; i < 40 && !window.calls.resume.length; i++) await wait();
      check(window.calls.resume.includes('a'), 'resume reaches IPC');

      await taskAction('Alpha edited', 'Run now');
      for (let i = 0; i < 40 && !window.calls.runNow.length; i++) await wait();
      check(window.calls.runNow.includes('a'), 'run now reaches IPC');
      for (let i = 0; i < 40 && !document.querySelector('.app-toast[data-severity="success"]')?.textContent.includes('was queued'); i++) await wait(50);
      check(document.querySelector('.app-toast[data-severity="success"]')?.textContent.includes('was queued'), 'queued run is acknowledged with the custom toast');
      check(!document.querySelector('.tasks-banner--notice'), 'action message does not occupy page space');
      await taskAction('Alpha edited', 'Cancel run');
      for (let i = 0; i < 40 && !window.calls.cancel.length; i++) await wait();
      check(window.calls.cancel.includes('run-now-a'), 'cancel targets the active run');

      // ---- Delete needs confirmation --------------------------------------
      await taskAction('Alpha edited', 'Delete'); await wait();
      check(dialog() && dialog().textContent.includes('history is kept'), 'deletion explains history is preserved');
      button('Delete task', dialog()).click();
      for (let i = 0; i < 40 && !window.calls.remove.length; i++) await wait();
      check(window.calls.remove.includes('a'), 'delete reaches IPC');
      await wait(120);
      check(!rowOf('Alpha edited'), 'deleted task removed from the list');

      // ---- Error and retry -------------------------------------------------
      window.failList = true;
      button('Refresh').click();
      for (let i = 0; i < 40 && !text().includes('Backend unavailable'); i++) await wait();
      check(text().includes('Backend unavailable'), 'failed list shows an error');
      check(!!button('Retry'), 'retry offered');
      window.failList = false;
      button('Retry').click();
      for (let i = 0; i < 40 && !rowOf('Gamma'); i++) await wait();
      check(!!rowOf('Gamma'), 'retry recovers the list');

      // ---- Theme variables drive colours ----------------------------------
      const failedChip = rowOf('Beta').querySelector('.tasks-chip');
      check(!!failedChip, 'failed chip present');
      document.documentElement.style.setProperty('--error', 'rgb(9, 9, 9)');
      check(getComputedStyle(failedChip).color === 'rgb(9, 9, 9)', 'status colour follows the theme variable');
      document.documentElement.dataset.theme = 'light';
      document.documentElement.style.setProperty('--error', 'rgb(200, 10, 10)');
      check(getComputedStyle(failedChip).color === 'rgb(200, 10, 10)', 'light theme re-colours the same chip');

      // ---- Empty state ------------------------------------------------------
      window.setTasks([]);
      button('Refresh').click();
      for (let i = 0; i < 40 && !text().includes('No scheduled tasks yet.'); i++) await wait();
      check(text().includes('No scheduled tasks yet.'), 'empty state shown');
      check(!!button('Create your first task'), 'empty state offers creation');

      // ---- Subscription cleanup --------------------------------------------
      const { added, removed } = window.subscriptions;
      check(added >= 1, 'page subscribed to events');
      window.setMounted(false);
      await wait(80);
      check(window.subscriptions.removed === window.subscriptions.added, 'subscription removed on unmount');
      return { added, removed: window.subscriptions.removed };
    })()`);
		await window.webContents.executeJavaScript(`window.setTasks(window.initialTasks); window.setRuns(window.initialRuns); window.setMounted(true); undefined;`);
        await new Promise(resolve => setTimeout(resolve, 150));
        // Inspect with the app's compiled theme when a production build is available.
        const assets = path.join(process.cwd(), 'dist/assets');
        const styles = (await fs.readdir(assets).catch(() => [])).filter(name => /^(index|App)-.*\.css$/.test(name));
        for (const name of styles) {
          const css = await fs.readFile(path.join(assets, name), 'utf8');
          await window.webContents.executeJavaScript(`{ const style = document.createElement('style'); style.textContent = ${JSON.stringify(css)}; document.head.append(style); }; undefined;`);
        }
        await window.webContents.executeJavaScript(`document.documentElement.dataset.theme = 'dark'; document.documentElement.style.removeProperty('--error'); document.querySelector('.tasks-results select').value = ''; document.querySelector('.tasks-results select').dispatchEvent(new Event('change', {bubbles:true}));`);
        await new Promise(resolve => setTimeout(resolve, 100));
        await window.webContents.executeJavaScript(`(() => {
          const headingButtons = document.querySelectorAll('.tasks-heading-actions button');
          if (Math.abs(headingButtons[0].getBoundingClientRect().height - headingButtons[1].getBoundingClientRect().height) > 1) throw new Error('heading button heights differ');
          const icon = document.querySelector('.tasks-heading-icon');
          document.documentElement.dataset.appearance = 'flat';
          if (getComputedStyle(icon).backgroundImage !== 'none' || getComputedStyle(icon).boxShadow !== 'none') throw new Error('flat icon retains material effects');
          document.documentElement.dataset.appearance = 'material';
          if (getComputedStyle(icon).backgroundImage === 'none') throw new Error('material icon lost its style');
          const panel = document.querySelector('.tasks-results').getBoundingClientRect();
          const page = document.querySelector('.tasks-page').getBoundingClientRect();
          const padding = parseFloat(getComputedStyle(document.querySelector('.tasks-page')).paddingBottom);
          if (Math.abs(panel.bottom - (page.bottom - padding)) > 2) throw new Error('results panel must extend to bottom of page');
          const footer = document.querySelector('.tasks-results-pagination').getBoundingClientRect();
          if (footer.bottom > page.bottom) throw new Error('pagination must remain visible');
        })()`);
        await fs.writeFile('/tmp/tasks-results-desktop.png', (await window.webContents.capturePage()).toPNG());
        window.setSize(700, 900);
        await new Promise(resolve => setTimeout(resolve, 100));
        await window.webContents.executeJavaScript(`(() => {
          const check = (value, message) => { if (!value) throw new Error(message); };
          const tabs = document.querySelector('.tasks-mobile-tabs');
          check(getComputedStyle(tabs).display !== 'none', 'narrow window exposes local tabs');
          tabs.querySelectorAll('button')[1].click();
        })()`);
        await new Promise(resolve => setTimeout(resolve, 50));
        await window.webContents.executeJavaScript(`(() => {
          if (getComputedStyle(document.querySelector('.tasks-list-panel')).display !== 'none') throw new Error('results tab hides list');
          const page = document.querySelector('.tasks-page');
          if (page.scrollWidth > page.clientWidth) throw new Error('narrow results overflow');
        })()`);
        await fs.writeFile('/tmp/tasks-results-narrow.png', (await window.webContents.capturePage()).toPNG());
		console.log('Scheduled tasks UI: navigation, list, direct results, filters, pagination, create/edit, lifecycle, live events, error/empty states and theming passed.');
		console.log(JSON.stringify(result));
	} finally {
		window.destroy();
		await fs.rm(directory, { recursive: true, force: true });
	}
}).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
