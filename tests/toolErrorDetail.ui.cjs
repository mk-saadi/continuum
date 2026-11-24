// Run: env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/toolErrorDetail.ui.cjs
// Failed tool cards must show the recorded error detail (not just the
// classified one-liner) and Copy error must copy banner + detail.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const writeSync = require('node:fs').writeSync;
const path = require('node:path');
const mark = text => writeSync(2, `${text}\n`);
const esbuild = require('esbuild');
// Focus the reader regression independently of older error-banner wording.
const fileReadOnly = process.argv.includes('--file-read-only');

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'tool-error-ui-'));
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({ stdin: { contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import ToolEventCard from './src/components/chat/ToolEventCard';
      import { compactStepsForDisplay } from './src/lib/toolDisplay.mjs';
      import { subagentMessages } from './src/lib/subagentTranscript.mjs';
      const root = createRoot(document.getElementById('root'));
      window.renderStep = step => root.render(<ToolEventCard step={step} />);
      window.renderRead = step => root.render(<ToolEventCard step={compactStepsForDisplay([step])[0]} defaultExpanded={true} />);
      window.renderChildRead = result => {
        const turns = [
          { role: 'assistant', toolCalls: [{ name: 'read_project_file', arguments: { text: '{"relative_path":"source.js"}' } }] },
          { role: 'tool', text: { text: JSON.stringify(result) } },
        ];
        const step = subagentMessages({ status: 'completed', turns }, 'Inspect', 'child')[1].executionSteps[0];
        window.renderRead(step);
      };
    `, loader: 'jsx', resolveDir: process.cwd() }, bundle: true, outfile: path.join(directory, 'fixture.js'),
      define: { 'process.env.NODE_ENV': '"test"' } });
    await fs.writeFile(path.join(directory, 'index.html'), '<div id="root"></div><script src="fixture.js"></script>');
    await window.loadFile(path.join(directory, 'index.html'));
    await window.webContents.executeJavaScript(`(async () => {
      const wait = () => new Promise(resolve => setTimeout(resolve, 80));
      const check = (condition, message) => { if (!condition) throw new Error(message); };
      window.__copied = null;
      try {
        navigator.clipboard.writeText = text => { window.__copied = text; return Promise.resolve(); };
      } catch {
        navigator.clipboard = { writeText: text => { window.__copied = text; return Promise.resolve(); } };
      }
      const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? '';
      const clickCopyError = async () => {
        window.__copied = null;
        const button = document.querySelector('button[aria-label="Copy error"]');
        if (!button) throw new Error('Copy error button missing');
        button.click();
        await wait(); await wait();
      };
      if (!${fileReadOnly}) {
      // 1. Failed edit: banner one-liner plus the recorded detail underneath.
      window.renderStep({ id: 'e1', type: 'tool_call', toolName: 'edit_project_files', status: 'error',
        error: 'A tool call failed.',
        result: { isError: true, error: 'old_str not found in invoice-backend/src/services/authService.js (edit 1 of 2)' },
        args: { edits: [] } });
      await wait();
      check(alertText().includes('A tool call failed.'), 'banner one-liner missing');
      check(alertText().includes('old_str not found'), 'recorded edit error not shown');
      await clickCopyError();
      check(window.__copied.includes('A tool call failed.'), 'copy lost the summary line');
      check(window.__copied.includes('old_str not found'), 'copy lost the actual error');
      // 2. Failed command: stderr shown; copy carries banner + stderr.
      window.renderStep({ id: 'e2', type: 'tool_call', toolName: 'execute_command', status: 'error',
        error: 'Command exited with status 2.',
        result: { exitCode: 2, stdout: 'partial output\\n', stderr: "ls: cannot access 'sms-collector': No such file\\n" },
        args: { command: 'ls sms-collector' } });
      await wait();
      check(alertText().includes('Command exited with status 2.'), 'exit banner missing');
      check(alertText().includes('cannot access'), 'stderr not shown under banner');
      await clickCopyError();
      check(window.__copied.includes('Command exited with status 2.'), 'copy lost exit line');
      check(window.__copied.includes('cannot access'), 'copy lost stderr');
      // 3. No duplication when result adds nothing beyond the banner.
      window.renderStep({ id: 'e3', type: 'tool_call', toolName: 'read_file', status: 'error',
        error: 'A file path was not found.',
        result: { isError: true, error: 'A file path was not found.' },
        args: { path: 'nope.txt' } });
      await wait();
      check(!document.querySelector('[aria-label="Error details"]'), 'duplicate detail block rendered');
      // 4. Git operations keep their names: never Read/Write/File-written.
      window.renderStep({ id: 'g1', type: 'tool_call', toolName: 'git_sync', status: 'complete',
        result: { output: 'pushed\\n' },
        args: { action: 'push', remote: 'origin', branch: 'main' } });
      await wait();
      const header = document.querySelector('[aria-label="Tool execution"] strong')?.textContent ?? '';
      check(header === 'Git sync', 'git verb wrong: ' + header);
      check(!document.body.textContent.includes('File written'), 'stale File written label shown');
      check(!document.body.textContent.includes('{"output"'), 'git output dumped as JSON');
      }
      // 5. Source ranges survive UI compaction and the child transcript path.
      const page = { success: true, content: 'const value = 1;'.repeat(2000),
        actual_start_line: 201, actual_end_line: 800, total_lines: 1792,
        content_truncated: true, has_more: true, next_start_line: 801 };
      window.renderRead({ id: 'page-main', type: 'tool_call', toolName: 'read_project_file', status: 'complete',
        args: { relative_path: 'source.js' }, result: page });
      await wait();
      check(document.body.textContent.includes('201–800 of 1,792 lines'), 'main source range missing');
      check(document.body.textContent.includes('shortened'), 'bounded page indicator missing');
      check(document.body.textContent.includes('Continue at line 801'), 'continuation missing');
      check(document.body.textContent.includes('Preview shortened for display'), 'UI-only shortening missing');
      check(!document.body.textContent.includes('"content"'), 'file result dumped as JSON');
      window.renderChildRead({ ...page, display_preview: true });
      await wait();
      check(document.body.textContent.includes('201–800 of 1,792 lines'), 'child source range missing');
      check(document.body.textContent.includes('Continue at line 801'), 'child continuation missing');
      window.renderRead({ id: 'legacy-read', type: 'tool_call', toolName: 'read_project_file', status: 'complete',
        args: { relative_path: 'old.js' }, result: JSON.stringify({ content: 'one\\ntwo' }) });
      await wait();
      check(document.body.textContent.includes('2 lines'), 'legacy content line fallback missing');
      check(!document.body.textContent.includes('of 1,792'), 'stale source label leaked');
      return true;
    })()`);
    if (process.env.CONTINUUM_TOOL_CARD_RESULT) await fs.writeFile(process.env.CONTINUUM_TOOL_CARD_RESULT,
      JSON.stringify({ passed: true, checks: ['error details', 'main source range', 'child source range', 'continuation', 'UI preview', 'legacy fallback'] }));
    mark('Tool error detail UI passed.');
  } finally { window.destroy(); await fs.rm(directory, { recursive: true, force: true }); }
}).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
