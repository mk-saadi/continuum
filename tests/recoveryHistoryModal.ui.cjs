// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/recoveryHistoryModal.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'recovery-modal-ui-'));
  const window = new BrowserWindow({ show: false, width: 1400, height: 900, webPreferences: { sandbox: true } });
  try {
    await esbuild.build({
      stdin: { contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import RecoveryHistoryModal from './src/components/chat/RecoveryHistoryModal';
        import { applyTheme } from './src/lib/themes.mjs';
        window.setTheme = (theme, style) => {applyTheme(document.documentElement, theme); Object.assign(document.documentElement.dataset,{style,appearance:style});};
        window.restored = [];
        const detail = {
          id: 9, kind: 'op', tool: 'write_project_file', pinned: false, createdAt: '2026-10-14 06:00:00',
          originChat: 'abc12345', coverage: { complete: false, skipped: [{ path: 'big.bin', reason: 'too_large' }], excluded: [] },
          op: null, totalPaths: 2, truncated: false,
          paths: [
            { path: 'a.txt', recorded: 'file', current: 'file', status: 'modified',
              diff: { identical: false, truncated: false, hunks: [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, oldLines: ['old'], newLines: ['new'] }] } },
            { path: 'same.txt', recorded: 'file', current: 'file', status: 'unchanged', recordedSize: 4 },
            { path: 'big.bin', recorded: 'uncaptured', current: 'file', status: 'unavailable', reason: 'too_large' },
          ],
        };
        window.api = {
          getRecoveryHistory: async () => ({ mine: [
            { id: 9, kind: 'op', tool: 'write_project_file', pinned: false, createdAt: '2026-10-14 06:00:00', originChat: 'abc12345', mine: true, coverageComplete: false, skipped: [{ path: 'big.bin', reason: 'too_large' }], excludedCount: 0, changedTotal: null, changedKinds: null },
            { id: 4, kind: 'shell', tool: 'execute_command', pinned: true, createdAt: '2026-10-14 05:00:00', originChat: 'abc12345', mine: true, coverageComplete: true, skipped: [], excludedCount: 0, changedTotal: 2, changedKinds: { modified: 1, created: 1, deleted: 0, renamed: 0, other: 0 } },
          ], other: [
            { id: 2, kind: 'op', tool: 'write_project_file', pinned: false, createdAt: '2026-10-14 04:00:00', originChat: 'def67890', mine: false, coverageComplete: true, skipped: [], excludedCount: 0, changedTotal: null, changedKinds: null },
          ] }),
          getRecoveryDetail: async (sessionId, id) => {
            if (id === 999) throw new Error('Unknown recovery checkpoint: 999.');
            return detail;
          },
          previewRecoveryRestore: async (sessionId, id, options) => (window.previewOptions=options, {
            complete: false, strategy: 'preview', dryRun: true, preRestoreCheckpointId: null,
            restored: [{ path: 'a.txt', action: 'restored' }],
            removed: [], skipped: [{ path: 'big.bin', reason: 'uncapturable' }], warnings: [],
          }),
          restoreRecoveryCheckpoint: async (sessionId, id, options) => {
            window.restoreOptions=options;
            window.restored.push(id);
            return { complete: true, restored: [{ path: 'a.txt', action: 'restored' }], removed: [], skipped: [], warnings: [], preRestoreCheckpointId: 10, strategy: 'per-path' };
          },
          pinRecoveryCheckpoint: async (sessionId, id, pinned) => ({ checkpointId: id, pinned }),
        };
        createRoot(document.getElementById('root')).render(
          <RecoveryHistoryModal sessionId="chat-1" projectName="demo" running={false} onClose={() => { window.closed = true; }} />);
      `, loader: 'jsx', resolveDir: process.cwd() },
      bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(directory, 'fixture.js'),
      define: { 'process.env.NODE_ENV': '"test"' },
    });
    const assets = path.resolve('dist/assets');
    const css = (await fs.readdir(assets)).filter(name => /^(index|App)-.*\.css$/.test(name));
    const { pathToFileURL } = require('node:url');
    await fs.writeFile(path.join(directory, 'index.html'), '<html><head>' + css.map(name => '<link rel="stylesheet" href="' + pathToFileURL(path.join(assets, name)).href + '">').join('') + '<link rel="stylesheet" href="fixture.css"></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
    await window.loadFile(path.join(directory, 'index.html'));
    const scenario = `(async () => {
      const tick = () => new Promise(resolve => setTimeout(resolve, 50));
      const check = (condition, message) => { if (!condition) throw new Error(message); };
      const text = () => document.body.textContent;
      for (let i = 0; i < 80 && !text().includes('Workspace Recovery'); i++) await tick();
      check(document.querySelector('dialog').open, 'modal opens over content');
      check(document.querySelector('dialog').classList.contains('material-dialog'), 'recovery uses shared Material frame');
      check([...document.querySelectorAll('dialog [class*="material-"]')].every(element => getComputedStyle(element).backdropFilter === 'none'), 'recovery has no nested blur');
      for (let i = 0; i < 80 && !text().includes('This chat (2)'); i++) await tick();
      check(text().includes('Other chats in this workspace'), 'other-chat checkpoints separated, origin kept');
      for (let i = 0; i < 80 && !text().includes('a.txt'); i++) await tick();
      await tick();
      document.querySelectorAll('.recovery-entry').forEach(e => e.getAnimations().forEach(animation => animation.finish()));
      const actions = [...document.querySelector('.recovery-actions').children].filter(e => e.matches('button, .sk-check-row'));
      check(actions.length === 3, 'three bottom controls share one row');
      const rects = actions.map(e => e.getBoundingClientRect());
      check(rects.every(r => r.height === 32 && Math.abs(r.top - rects[0].top) < 1), 'bottom controls have equal height and alignment');
      check(getComputedStyle(document.querySelector('.recovery-paths')).backgroundImage === 'none', 'file reading area has no texture');
      const probe = document.createElement('div');
      probe.style.background = 'color-mix(in srgb, var(--surface) 86%, var(--accent))';
      document.querySelector('.recovery-modal').append(probe);
      check(getComputedStyle(document.querySelector('.recovery-entry[aria-pressed="true"]')).backgroundColor === getComputedStyle(probe).backgroundColor, 'selected history row tint: ' + getComputedStyle(document.querySelector('.recovery-entry[aria-pressed="true"]')).backgroundColor + ' expected ' + getComputedStyle(probe).backgroundColor);
      probe.remove();
      if (document.documentElement.dataset.appearance === 'skeu') {
        const fallback = document.createElement('div');
        fallback.className = 'sk-panel sk-texture-brushed'; document.body.append(fallback);
        const image = getComputedStyle(fallback).backgroundImage;
        check(image.includes('skeu-matte-grain') && !image.includes('repeating-linear-gradient'), 'legacy panel hook resolves to shared matte material');
        check(getComputedStyle(fallback, '::before').display === 'none', 'old brushed overlay is retired');
        fallback.remove();
      }

      check(getComputedStyle(document.querySelector('.recovery-header')).boxShadow === 'none', 'quiet header');
      check(!document.querySelector('.recovery-modal .sk-texture-grain, .recovery-modal .sk-panel'), 'recovery has no old surface hooks');
      check(!text().includes('same.txt'), 'unchanged paths hidden initially');
      const show = [...document.querySelectorAll('label')].find(l => l.textContent.includes('Show unchanged paths')).querySelector('input');
      show.click(); await tick();
      check(text().includes('same.txt'), 'unchanged paths can be shown');
      const search = document.querySelector('[aria-label="Search checkpoint files"]');
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setValue.call(search, 'no-match'); search.dispatchEvent(new Event('input', {bubbles:true})); await tick();
      check(text().includes('No matching differences'), 'search empty state explains filtering');
      check(!text().includes('a.txt'), 'search hides nonmatching paths');
      setValue.call(search, ''); search.dispatchEvent(new Event('input', {bubbles:true})); await tick();
      check(text().includes('How to recover a file'), 'inline help present');
      check(document.querySelector('.recovery-file-identity strong')?.textContent === 'a.txt', 'prominent filename');
      check(text().includes('Saved checkpoint') && text().includes('Current file'), 'comparison sides labeled');
      check(document.querySelectorAll('.recovery-diff-side pre').length === 2, 'separate saved and current content');

      check(text().includes('Partial capture'), 'partial coverage called out, not complete');
      check(text().includes('Not captured') && [...document.querySelectorAll('.recovery-file-reason')].some(element => element.textContent === 'too_large'), 'uncapturable path labeled with reason');
      const preview = [...document.querySelectorAll('button')].find(b => b.textContent === 'Preview restore');
      check(preview && !preview.disabled, 'preview available');
      preview.click(); await tick(); await tick();
      check(text().includes('Preview: partial restore'), 'preview shows partial, not complete');
      const groups = [...document.querySelectorAll('.recovery-preview-groups details')];
      check(groups.length === 2 && groups.every(group => !group.open), 'preview paths start collapsed');
      groups[1].querySelector('summary').click(); await tick();
      check(groups[1].open && groups[1].innerText.includes('big.bin (uncapturable)'), 'preview lists unrestorable paths');
      document.querySelector('input[name="recovery-scope"]:not(:checked)').click(); await tick();
      check([...document.querySelectorAll('button')].find(b=>b.textContent==='Preview selected files').disabled,'empty selected scope cannot preview');
      check(document.querySelector('input[aria-label="Select big.bin"]').disabled,'uncaptured path cannot be selected');
      document.querySelector('input[aria-label="Select a.txt"]').click(); await tick();
      [...document.querySelectorAll('button')].find(b=>b.textContent==='Preview selected files').click();await tick();await tick();
      check(JSON.stringify(window.previewOptions.paths)==='["a.txt"]','preview limited to selected file');
      const restore = [...document.querySelectorAll('button')].find(b => b.textContent === 'Restore 1 selected file…');
      check(restore && !restore.disabled, 'restore offered for loadable checkpoint');
      restore.click(); await tick();
      check(document.querySelector('[role=alertdialog]'), 'explicit confirmation step required');
      const confirm = [...document.querySelectorAll('button')].find(b => b.textContent === 'Confirm restore');
      confirm.click(); await tick(); await tick();
      check((await (async () => window.restored)()).length === 1, 'restore dispatched once after confirm');
      check(JSON.stringify(window.restoreOptions.paths)==='["a.txt"]','restore limited to selected file');
      check(text().includes('pre-restore point was saved first'), 'pre-restore preservation reported');
      check(!window.closed, 'closing state untouched by actions so far');
      const pin = [...document.querySelectorAll('button')].find(b => b.textContent === 'Pin checkpoint');
      check(pin, 'pin control present');
      pin.click(); await tick(); await tick();
      check([...document.querySelectorAll('button')].some(b => b.textContent === 'Unpin checkpoint'), 'pin label updates immediately');
    })().then(() => ({ok:true})).catch(error => ({evalError: error.message}))`;
    for (const theme of ['light', 'dark']) for (const style of ['flat', 'skeu']) {
      await window.loadFile(path.join(directory, 'index.html'));
      await window.webContents.executeJavaScript(`window.setTheme('${theme}','${style}')`);
      const result = await window.webContents.executeJavaScript(scenario);
      if (!result?.ok) throw new Error(`${theme}/${style}: ${result?.evalError ?? "incomplete test"}`);
      await fs.writeFile(`/tmp/${path.basename(directory)}-${theme}-${style}.png`, (await window.webContents.capturePage()).toPNG());
    }
    for (const width of [1366, 1024]) {
      window.setSize(width, 768);
      await window.loadFile(path.join(directory, 'index.html'));
      const dimensions = await window.webContents.executeJavaScript(`(async()=>{
        for(let i=0;i<80&&!document.querySelector('.recovery-file-entry');i++)await new Promise(r=>setTimeout(r,50));
        const list=document.querySelector('.recovery-paths').getBoundingClientRect();
        const modal=document.querySelector('.recovery-modal').getBoundingClientRect();
        return {height:list.height,width:list.width,viewport:innerHeight,bottom:modal.bottom,collapsed:document.querySelector('.recovery-layout').dataset.historyCollapsed};
      })()`);
      if(dimensions.height<240 || dimensions.width<700 || dimensions.bottom>dimensions.viewport+2) throw Error('Laptop review area too small: '+JSON.stringify(dimensions));
      if(width===1024&&dimensions.collapsed!=='true')throw Error('Laptop history should start collapsed');
    }
    console.log('Recovery modal history, detail, preview, confirm-restore, and pin controls passed.');
  } finally {
    window.destroy();
    await fs.rm(directory, { recursive: true, force: true });
  }
}).then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
