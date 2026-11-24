'use strict';
// Controlled transport plus the actual bundled browser; not sandbox acceptance.
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createService } = require('../src/main/developmentPreviews');
const { PlaywrightWorkspaces, connectWorkspaceBrowser } = require('../src/main/playwrightWorkspaces');
const { nativePlaywrightConfig } = require('../src/main/nativePlaywright');
(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-browser-'));
  const project = http.createServer((req, res) => {
    assert.ok(!String(req.headers.cookie).includes('continuum_'));
    res.end('<html><title>Nectar fixture</title><button onclick="this.textContent=\'Selected\'">Nectar</button></html>');
  });
  const controller = new AbortController();
  const authority = { expiresAt: Date.now() + 60000, signal: controller.signal,
    validate() { if (controller.signal.aborted) throw Error('revoked'); },
    connect() { return new Promise((resolve, reject) => { const s = net.connect(project.address().port, '127.0.0.1'); s.once('connect', () => resolve(s)); s.once('error', reject); }); } };
  const gateway = createService({ readiness: () => ({available: true}), resolveAuthority: () => authority });
  const pool = new PlaywrightWorkspaces(connectWorkspaceBrowser);
  try {
    await new Promise(resolve => project.listen(0, '127.0.0.1', resolve));
    const preview = await gateway.create({}, {background_command_id: 'owned', guest_port: project.address().port});
    const {client} = await pool.connection({name: 'playwright-native', definition: nativePlaywrightConfig(root)}, 'chat', root);
    let credential;
    await gateway.authenticateBrowser({}, 'owned', async cookie => { credential = cookie.value; await client.authenticatePreview(cookie); });
    const destination = preview.url + 'route?q=yes#section';
    for (let i = 0; i < 2; i++) {
      const result = await client.callTool({name: 'browser_navigate', arguments: {url: destination}});
      assert.ok(!result.isError, JSON.stringify(result));
      assert.match(JSON.stringify(result), /Nectar fixture/);
      assert.ok(!JSON.stringify(result).includes(credential));
    }
    assert.equal(gateway.status({}, 'owned').url, preview.url);
    const screenshot = await client.callTool({name: 'browser_take_screenshot', arguments: {filename: path.join(root, 'preview.png')}});
    assert.ok(!screenshot.isError, JSON.stringify(screenshot));
    assert.ok((await fs.stat(path.join(root, 'preview.png'))).size > 0);
    await assert.rejects(gateway.authenticateBrowser({}, 'owned', () => { throw Error(credential); }), error => !error.message.includes(credential));
    controller.abort();
    const result = await client.callTool({name: 'browser_navigate', arguments: {url: preview.url + 'revoked'}});
    assert.ok(result.isError, JSON.stringify(result));
    console.log('Bundled browser gateway authentication, destination, repeat navigation, screenshot, failure redaction and revocation passed (controlled transport).');
  } finally {
    await pool.closeWhere(() => true); await gateway.shutdown();
    await new Promise(resolve => project.close(resolve)); await fs.rm(root, {recursive: true, force: true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
