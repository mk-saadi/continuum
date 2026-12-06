'use strict';
// A per-operation, repository-scoped SSH bridge. Only SSH runs on the host;
// Git, hooks/filters, and working-tree writes retain their sandbox profile.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { AsyncLocalStorage } = require('node:async_hooks');
const scope = new AsyncLocalStorage();

function parseSshRemote(value) {
  let host, user, port, repository;
  if (/^ssh:\/\//i.test(value)) {
    const url = new URL(value);
    if (url.password || url.search || url.hash) throw new Error('Unsupported SSH remote URL.');
    host = url.hostname; user = url.username; port = url.port;
    repository = decodeURIComponent(url.pathname);
  } else {
    const match = /^(?:([^@/:]+)@)?([^/:]+):(.+)$/.exec(value);
    if (!match || /^[a-z][a-z0-9+.-]*:\/\//i.test(value) || path.isAbsolute(value)) return null;
    [, user, host, repository] = match;
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host) ||
      (user && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(user)) ||
      !/^[a-zA-Z0-9_./~-]+$/.test(repository) || repository.startsWith('-')) {
    throw new Error('Unsupported SSH remote: use a host and a plain repository path.');
  }
  return { host, user, port, repository };
}

async function withSshTransport(remoteUrl, fn, { spawnSsh = spawn } = {}) {
  const remote = parseSshRemote(remoteUrl);
  if (!remote) return fn();
  // The helper uses only system Python; no user packages or credentials enter Git.
  await fs.access('/usr/bin/python3');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'git-ssh-relay-'));
  const nonce = crypto.randomBytes(32).toString('hex');
  const sockets = new Set();
  const children = new Set();
  const server = net.createServer({ allowHalfOpen: true }, socket => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.setTimeout(120000, () => socket.destroy());
    let header = Buffer.alloc(0);
    const onHeader = chunk => {
      header = Buffer.concat([header, chunk]);
      const end = header.indexOf(10);
      if (end > 4096 || (end < 0 && header.length > 4096)) return socket.destroy();
      if (end < 0) return;
      socket.removeListener('data', onHeader);
      let request;
      try { request = JSON.parse(header.subarray(0, end).toString()); } catch { return socket.destroy(); }
      const commands = ['git-upload-pack', 'git-receive-pack'].map(command => `${command} '${remote.repository}'`);
      if (request.nonce !== nonce || !commands.includes(request.command)) return socket.destroy();
      const args = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-T',
        ...(remote.port ? ['-p', remote.port] : []),
        ...(remote.user ? ['-l', remote.user] : []), remote.host, request.command];
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
      // Run outside the repository so user SSH config cannot resolve local files there.
      const child = spawnSsh('ssh', args, { cwd: os.homedir(), env, stdio: ['pipe', 'pipe', 'pipe'] });
      children.add(child);
      const send = (type, bytes) => {
        if (socket.destroyed) return;
        const frame = Buffer.alloc(5); frame[0] = type; frame.writeUInt32BE(bytes.length, 1);
        if (!socket.write(Buffer.concat([frame, bytes]))) { child.stdout.pause(); child.stderr.pause(); }
      };
      socket.on('drain', () => { child.stdout.resume(); child.stderr.resume(); });
      child.stdin.on('error', () => {});
      child.stdout.on('data', chunk => send(1, chunk));
      child.stderr.on('data', chunk => send(2, chunk));
      child.on('error', () => { send(2, Buffer.from('Unable to start host SSH transport.\n')); });
      child.on('close', code => {
        children.delete(child);
        send(3, Buffer.from(String(code ?? 255))); socket.end();
      });
      socket.on('close', () => child.kill());
      const remainder = header.subarray(end + 1);
      if (remainder.length) child.stdin.write(remainder);
      socket.pipe(child.stdin);
    };
    socket.on('data', onHeader);
  });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const helper = path.join(directory, 'ssh.py');
    await fs.writeFile(helper, `#!/usr/bin/python3
import socket, sys, json, threading, os
s = socket.create_connection(('127.0.0.1', ${server.address().port}), timeout=120)
s.sendall((json.dumps({'nonce': '${nonce}', 'command': sys.argv[-1]})+'\\n').encode())
def upload():
    try:
        while True:
            data = os.read(0, 65536)
            if not data: break
            s.sendall(data)
        s.shutdown(socket.SHUT_WR)
    except OSError: pass
threading.Thread(target=upload, daemon=True).start()
f = s.makefile('rb')
def read_exact(n):
    data = b''
    while len(data) < n:
        part = f.read(n-len(data))
        if not part: sys.exit(255)
        data += part
    return data
while True:
    h = read_exact(5)
    data = read_exact(int.from_bytes(h[1:], 'big'))
    if h[0] == 3: sys.exit(int(data))
    out = sys.stdout.buffer if h[0] == 1 else sys.stderr.buffer
    out.write(data); out.flush()
`, { mode: 0o700 });
    return await scope.run({ helper, directory }, fn);
  } finally {
    for (const socket of sockets) socket.destroy();
    for (const child of children) child.kill();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  }
}
module.exports = { parseSshRemote, withSshTransport, currentSshTransport: () => scope.getStore() };
