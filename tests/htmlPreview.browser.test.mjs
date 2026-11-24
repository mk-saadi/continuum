// Opt in with CONTINUUM_BROWSER_TESTS=1; requires installed Chromium and loopback access.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';

test('HTML preview runs isolated scripts, resizes, reloads and fills only the viewport', { skip: process.env.CONTINUUM_BROWSER_TESTS !== '1' }, async () => {
	const dir = await mkdtemp(join(tmpdir(), 'continuum-html-preview-'));
	let server, browser;
	try {
		await build({ stdin: { contents: `import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import PreviewHost from './src/components/chat/PreviewHost.jsx';
import {openPreview} from './src/lib/previewRequests.mjs';
import './src/styles/shared-ui.css';
import './src/styles/appearance.css';
import './src/styles/skeu-kit.css';
import './src/styles/skeu.css';
import './src/styles/neumorphism.css';
function App(){return <><button onClick={()=>openPreview({kind:'html',code:${JSON.stringify('<style>body{background:#e4f3ef;font-family:sans-serif;padding:24px}</style><h1>HTML preview</h1><button id="counter" onclick="this.textContent=Number(this.textContent)+1">0</button><script>window.isolated=false;try{void parent.document.body}catch{window.isolated=true}</script>')},sessionId:'fixture'})}>Run HTML</button><PreviewHost/></>};
window.api={secret:'unavailable'};createRoot(document.getElementById('root')).render(<App/>);`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, outfile: join(dir, 'app.js'), jsx: 'automatic' });
		const themeFile = (await readdir('dist/assets')).find(name => /^index-.*\.css$/.test(name));
		server = createServer(async (req, res) => {
			if (req.url === '/theme.css') { res.setHeader('Content-Type', 'text/css'); res.end(await readFile(join('dist/assets', themeFile))); return; }
			if (req.url === '/app.js' || req.url === '/app.css') {
				res.setHeader('Content-Type', req.url.endsWith('.css') ? 'text/css' : 'text/javascript');
				res.end(await readFile(join(dir, req.url.slice(1))));
			} else res.end(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https:; connect-src 'self'"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>`);
		});
		await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
		browser = await chromium.launch({ headless: true, channel: 'chromium' });
		const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
		await page.goto(`http://127.0.0.1:${server.address().port}`);
		await page.getByRole('button', { name: 'Run HTML' }).click();
		const dialog = page.getByRole('dialog');
		assert.equal(await dialog.evaluate(el => document.activeElement === el), true, 'opening focuses the container');
		assert.equal(await dialog.locator('button:focus').count(), 0);
		await page.keyboard.press('Tab');
		assert.equal(await page.getByRole('button', { name: 'New localhost tab' }).evaluate(el => document.activeElement === el), true, 'toolbar remains keyboard accessible');
		const frame = page.frameLocator('iframe');
		await frame.locator('#counter').click();
		await page.frames().find(frame => frame.parentFrame()).waitForFunction(() => document.querySelector('#counter')?.textContent === '1');
		assert.equal(await frame.locator('#counter').textContent(), '1');
		assert.equal(await frame.locator('body').evaluate(() => window.isolated && !window.api), true);
		const shadows = [];
		for (const appearance of ['flat', 'neumorphism', 'skeu']) {
			await page.evaluate(value => { document.documentElement.dataset.style = value; document.documentElement.dataset.appearance = value; document.documentElement.dataset.theme = 'dark'; }, appearance);
			await page.getByRole('button', { name: 'Fill app viewport' }).hover();
			await page.getByRole('tooltip').filter({hasText: 'Fill app viewport'}).waitFor();
			assert.equal(await dialog.locator('button[title]').count(), 0);
			shadows.push(await dialog.evaluate(el => getComputedStyle(el).boxShadow));
			await page.screenshot({path: `/tmp/continuum-html-preview-${appearance}.png`});
			await page.mouse.move(0, 0);
		}
		assert.equal(new Set(shadows).size, 3, 'each appearance uses its own dialog material');
		const before = await dialog.boundingBox();
		await page.mouse.move(before.x + before.width - 8, before.y + before.height - 8);
		await page.mouse.down();
		await page.mouse.move(before.x + before.width - 103, before.y + before.height - 83, { steps: 10 });
		await page.mouse.up();
		const resized = await dialog.boundingBox();
		assert.ok(resized.width < before.width - 50, 'resize handle changes width');
		await page.getByRole('button', { name: 'Reload preview' }).click();
		await frame.locator('#counter').waitFor();
		assert.equal(await frame.locator('#counter').textContent(), '0');
		await page.getByRole('button', { name: 'Fill app viewport' }).click();
		assert.deepEqual(await dialog.boundingBox(), { x: 0, y: 0, width: 1200, height: 850 });
		assert.equal(await page.getByRole('button', { name: 'Close preview' }).isVisible(), false);
		assert.equal(await page.evaluate(() => document.fullscreenElement), null);
		await page.screenshot({ path: '/tmp/continuum-html-preview-full.png' });
		await frame.locator('#counter').focus();
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'Close preview' }).waitFor();
		assert.equal((await dialog.boundingBox()).width, resized.width);
		await page.screenshot({ path: '/tmp/continuum-html-preview-modal.png' });
		await frame.locator('#counter').focus();
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'detached' });
		assert.equal(await page.getByRole('button', { name: 'Run HTML' }).evaluate(el => el === document.activeElement), true);
	} finally {
		await browser?.close();
		if (server) await new Promise(resolve => server.close(resolve));
		await rm(dir, { recursive: true, force: true });
	}
});
