// Manual browser integration: node tests/playwrightArtifacts.integration.cjs
// Requires the bundled Playwright browser to be installed.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { PlaywrightWorkspaces, connectWorkspaceBrowser } = require('../src/main/playwrightWorkspaces');
const { nativePlaywrightConfig } = require('../src/main/nativePlaywright');

(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-artifacts-live-'));
  const pool = new PlaywrightWorkspaces(connectWorkspaceBrowser);
  const server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end(`<html><title>${request.url}</title><body style="background:${request.url === '/red' ? '#f88' : '#88f'}"><h1>${request.url}</h1></body></html>`);
  });
  const browser = { name: 'playwright-native', definition: nativePlaywrightConfig(directory) };
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const roots = [path.join(directory, 'workspace red'), path.join(directory, 'workspace blue')];
    await Promise.all(roots.map(root => fs.mkdir(root)));
    const connections = await Promise.all(roots.map((root, i) => pool.connection(browser, `chat-${i}`, root)));
    let artifacts = 0;
    async function call(index, name, args) {
      const result = await connections[index].client.callTool({ name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result));
      for (const part of result.content ?? []) if (part.type === 'text') {
        for (const match of part.text.matchAll(/\]\(([^)]+)\)/g)) {
          const file = match[1].replace(/#L\d+(?:-L?\d+)?$/, '');
          if (!path.isAbsolute(file)) continue;
          assert.ok(file.startsWith(roots[index] + path.sep), file);
          assert.ok((await fs.stat(file)).isFile(), file);
          artifacts++;
        }
      }
      return result;
    }
    await Promise.all(connections.map((_, i) => call(i, 'browser_navigate', { url: `http://127.0.0.1:${server.address().port}/${i ? 'blue' : 'red'}` })));
    for (let i = 0; i < 2; i++) {
      await call(i, 'browser_take_screenshot', { scale: 'css' });
      await call(i, 'browser_take_screenshot', { scale: 'css', filename: 'agent-scratch/check.png' });
      await call(i, 'browser_snapshot', { filename: 'agent-scratch/snapshot.yml' });
      assert.ok((await fs.readFile(path.join(roots[i], 'agent-scratch/check.png'))).subarray(1, 4).equals(Buffer.from('PNG')));
      const snapshot = await fs.readFile(path.join(roots[i], 'agent-scratch/snapshot.yml'), 'utf8');
      assert.ok(snapshot.includes(i ? '/blue' : '/red'), 'chat navigated to the other workspace page');
    }
    assert.ok(artifacts >= 6, `Expected artifact links, got ${artifacts}`);
    console.log(`Live Playwright checks passed: ${artifacts} absolute artifact links inside two isolated workspaces.`);
  } finally {
    await pool.closeWhere(() => true);
    await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
