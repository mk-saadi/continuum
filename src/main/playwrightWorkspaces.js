'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { resolveNativePlaywright } = require('./nativePlaywright');

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// Resolve existing ancestors as well as existing files: a not-yet-created
// screenshot must not escape through a directory symlink.
async function realTarget(target) {
  try { return await fs.realpath(target); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const existing = await fs.lstat(target).catch(cause => {
      if (cause.code !== 'ENOENT') throw cause;
      return null;
    });
    if (existing?.isSymbolicLink()) throw error;
    const parent = path.dirname(target);
    if (parent === target) throw error;
    return path.join(await realTarget(parent), path.basename(target));
  }
}

async function containedPath(root, filename) {
  if (typeof filename !== 'string' || !filename || filename.includes('\0')) throw new Error('Invalid browser filename.');
  const target = path.resolve(root, filename);
  if (!inside(root, target) || !inside(root, await realTarget(target)))
    throw new Error('Browser artifacts must stay inside the current workspace.');
  return target;
}

class PlaywrightWorkspaces {
  constructor(createConnection) {
    this.createConnection = createConnection;
    this.entries = new Map();
  }
  async connection(server, sessionId, workspace) {
    const root = await fs.realpath(workspace);
    if (!(await fs.stat(root)).isDirectory()) throw new Error('Browser workspace is not a directory.');
    const key = JSON.stringify([server.name, sessionId]);
    let entry = this.entries.get(key);
    if (entry && (entry.server !== server || entry.root !== root)) {
      this.entries.delete(key);
      await this.closeEntry(entry);
      entry = null;
    }
    if (!entry) {
      entry = { server, root, sessionId };
      this.entries.set(key, entry);
      entry.ready = (async () => {
        const folder = createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 16);
        const output = await containedPath(root, path.join('.playwright-mcp', folder));
        await fs.mkdir(output, { recursive: true });
        const definition = resolveNativePlaywright(server.name, server.definition);
        const launch = { ...definition, cwd: root, args: [...definition.args,
          '--isolated', '--output-dir', output, '--file-paths', 'absolute'] };
        const client = await this.createConnection(launch, root);
        if (this.entries.get(key) !== entry) {
          await client.close();
          throw new Error('Browser workspace connection was closed during startup.');
        }
        entry.client = client;
        client.onclose = () => { if (this.entries.get(key) === entry) this.entries.delete(key); };
        return client;
      })().catch(error => {
        if (this.entries.get(key) === entry) this.entries.delete(key);
        throw error;
      });
    }
    return { client: await entry.ready, root };
  }
  async closeEntry(entry) {
    try { await (await entry.ready)?.close(); } catch { /* Failed/invalidated startup already closes itself. */ }
  }
  async closeWhere(predicate) {
    const removed = [];
    for (const [key, entry] of this.entries) if (predicate(entry)) {
      this.entries.delete(key);
      removed.push(entry);
    }
    await Promise.allSettled(removed.map(entry => this.closeEntry(entry)));
  }
}

async function connectWorkspaceBrowser(definition, root) {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
  const { ListRootsRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ headless: true, timeout: 15000,
    executablePath: definition.args[definition.args.indexOf('--executable-path') + 1] });
  try {
    let context;
    const getContext = async () => {
      if (!context) {
        context = await browser.newContext();
        context.on('close', () => { context = null; });
      }
      return context;
    };
    const server = await require('@playwright/mcp').createConnection({
      browser: { isolated: false }, timeouts: { action: 30000, navigation: 60000 }, filePaths: 'absolute', outputDir: definition.args[definition.args.indexOf('--output-dir') + 1],
    }, getContext);
    const client = new Client({ name: 'continuum-workspace-browser', version: '1.0.0' }, { capabilities: { roots: {} } });
    client.setRequestHandler(ListRootsRequestSchema, () => ({ roots: [{ uri: pathToFileURL(root).href, name: path.basename(root) }] }));
    const [local, remote] = InMemoryTransport.createLinkedPair();
    await server.connect(remote);
    await client.connect(local);
    // This capability never crosses MCP or enters tool diagnostics.
    const credentials = new Set();
    client.authenticatePreview = async cookie => {
      credentials.add(cookie.value);
      await (await getContext()).addCookies([cookie]);
    };
    // Keep DOM/ref state between calls, but never let an idle page animate or
    // run timers while the model is thinking. Serialize calls so one call's
    // teardown cannot freeze another call in progress.
    const sessions = new Map();
    const lifecycle = async state => {
      for (const page of context?.pages() ?? []) {
        if (page.isClosed()) continue;
        let session = sessions.get(page);
        if (!session) {
          session = await context.newCDPSession(page);
          sessions.set(page, session);
          page.once('close', () => sessions.delete(page));
        }
        if (state === 'active') {
          await session.send('Debugger.resume').catch(error => {
            if (!/not paused|only perform operation while paused/i.test(error.message)) throw error;
          });
          await session.send('Debugger.disable');
        }
        await session.send('Animation.enable');
        await session.send('Animation.setPlaybackRate', { playbackRate: state === 'frozen' ? 0 : 1 });
        if (state === 'frozen') {
          await session.send('Debugger.enable');
          await session.send('Debugger.pause');
        }
      }
    };
    let queue = Promise.resolve();
    let closing = false;
    const call = client.callTool.bind(client);
    client.callTool = (...args) => {
      const operation = queue.then(async () => {
        if (closing) throw new Error('Browser run has ended.');
        const redact = text => { for (const value of credentials) text = text.split(value).join('[preview credential]'); return text; };
        try {
          await lifecycle('active');
          return JSON.parse(redact(JSON.stringify(await call(...args))));
        } catch (error) { throw new Error(redact(error.message)); }
        finally {
          if (!closing) {
            try { await lifecycle('frozen'); }
            catch (error) {
              // Fail closed: a page we cannot suspend must not keep rendering.
              closing = true;
              await client.close();
              throw new Error(redact(error.message));
            }
          }
        }
      });
      queue = operation.catch(() => {});
      return operation;
    };
    const close = client.close.bind(client);
    client.close = async () => { closing = true; try { await close(); } finally { await browser.close(); } };
    return client;
  } catch (error) { await browser.close(); throw error; }
}

module.exports = { PlaywrightWorkspaces, connectWorkspaceBrowser, containedPath };
