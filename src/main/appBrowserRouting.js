'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
let target, directory, server;
function open(url, sessionId) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only web links can open in the app browser.');
  if (!target || target.isDestroyed()) throw new Error('App browser is unavailable.');
  target.webContents.send('browser-pane:open', { url: parsed.href, sessionId, foreground: true });
}
function attach(window) { target = window; }
// Scope OS URL opener overrides to app-owned child processes. Never change the
// user's desktop defaults. The private socket accepts web URLs only.
function environment(sessionId, base = process.env) {
  if (!target || process.platform === 'win32') return { ...base };
  if (!directory) {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-browser-'));
    const socket = path.join(directory, 'router.sock');
    server = http.createServer((req, res) => {
      try {
        const input = new URL(req.url, 'http://localhost');
        open(input.searchParams.get('url'), input.searchParams.get('sessionId') || undefined);
        res.end('Opened in Continuum');
      } catch (error) { res.statusCode = 400; res.end(error.message); }
    });
    server.listen(socket); server.unref();
    const client = path.join(directory, 'client.cjs');
    fs.writeFileSync(client, `const http=require('node:http');const args=process.argv.slice(2);const url=args.find(x=>/^https?:\\/\\//i.test(x));if(!url){console.error('Only web links can open in Continuum.');process.exit(1);}const req=http.get({socketPath:${JSON.stringify(socket)},path:'/?url='+encodeURIComponent(url)+'&sessionId='+encodeURIComponent(process.env.CONTINUUM_BROWSER_SESSION||'')},res=>{res.resume();res.on('end',()=>{process.exitCode=res.statusCode===200?0:1;});});req.on('error',e=>{console.error(e.message);process.exitCode=1;});req.setTimeout(5000,()=>req.destroy(new Error('App browser unavailable')));`);
    const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
    const script = `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quote(process.execPath)} ${quote(client)} "$@"\n`;
    for (const name of ['xdg-open', 'sensible-browser', 'open', 'gio']) fs.writeFileSync(path.join(directory, name), script, { mode: 0o700 });
  }
  return { ...base, PATH: directory + path.delimiter + (base.PATH || ''), BROWSER: path.join(directory, 'xdg-open'), CONTINUUM_BROWSER_SESSION: sessionId || '' };
}
module.exports = { attach, open, environment };
