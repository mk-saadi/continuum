'use strict';
// No downloads or pin overrides. Only a complete, verified replacement activates.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { assemble } = require('./assemble-workspace-network.cjs');
const { audit } = require('./audit-workspace-network.cjs');
const destination = path.resolve(__dirname, '../.continuum-local/resources');
const lock = path.join(path.dirname(destination), 'network-resources.lock');
function prepare({ helper, reviewArchive, output = destination, assembleResources = assemble, assertVersions = require('../src/main/networkRuntimePrerequisites').assertVersions } = {}) {
  assertVersions();
  let previous;
  if (fs.existsSync(output)) {
    previous = audit(output, { localDevelopment: true });
    if (!previous.storedIntegrity || !previous.reviewMaterialsIntegrity)
      throw Error('Existing local resources are corrupt or have invalid pinned artifacts; refusing automatic refresh. ' + previous.integrityBlockers.join(' '));
    helper ??= path.join(previous.root, 'x64/slirp4netns');
    reviewArchive ??= path.join(previous.root, 'review/helper-review.tar.gz');
  }
  if (!helper || !reviewArchive) throw Error('First preparation requires pinned inputs: npm run local:network:prepare -- /absolute/pinned/slirp4netns /absolute/helper-review.tar.gz');
  // Explicit input overrides must also be verified, even when output is current.
  const pins = require('./local-network-resource-pins.cjs');
  const digest = file => require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  for (const [file, pin] of [[helper, require('./assemble-workspace-network.cjs').helperPin], [reviewArchive, pins.reviewArchiveSha256]]) {
    const resolved = path.resolve(file);
    if (fs.realpathSync(resolved) !== resolved || !fs.lstatSync(resolved).isFile() || digest(resolved) !== pin)
      throw Error('Invalid independently pinned input: ' + file);
  }
  fs.accessSync(path.resolve(helper), fs.constants.X_OK);
  if (previous?.payloadIntegrity) return { changed: false };
  const staging = path.join(path.dirname(output), 'resources-staging-' + require('node:crypto').randomUUID());
  const backup = path.join(path.dirname(output), 'resources-previous-' + require('node:crypto').randomUUID());
  let moved = false;
  // Also protect owners started by older app code, before shared leases existed.
  const worker = path.join(output, 'workspace-network/networkExecutionWorker.py');
  for (const pid of fs.readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    let argv;
    try { argv = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'); }
    catch (error) { if (['ENOENT', 'ESRCH'].includes(error.code)) continue; throw error; }
    if (argv.includes(worker)) throw Error('Networking resources are in use by an execution owner. Stop its Background commands before preparing.');
  }
  try {
    assembleResources({ helper, reviewArchive, output: staging, localDevelopment: true, fixture: output !== destination });
    const ready = audit(staging, { localDevelopment: true });
    if (!ready.payloadIntegrity || !ready.reviewMaterialsIntegrity) throw Error('Replacement failed verification: ' + ready.integrityBlockers.join(' '));
    if (previous) { fs.renameSync(output, backup); moved = true; }
    try { fs.renameSync(staging, output); }
    catch (error) { if (moved) fs.renameSync(backup, output); throw error; }
    return { changed: true, previous: moved ? backup : null, stalePayloads: previous?.stalePayloads || [] };
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
}
if (require.main === module) {
  try {
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    const args = process.argv.slice(2);
    if (args[0] !== '--locked') {
      // Shared worker leases prevent replacement while an execution owner lives.
      const result = spawnSync('/usr/bin/flock', ['--exclusive', '--nonblock', '--conflict-exit-code', '75', lock, process.execPath, __filename, '--locked', ...args], { stdio: 'inherit' });
      if (result.status === 75) console.error('Networking resources are in use. Stop owned Background commands before retrying npm run local:network:prepare.');
      process.exitCode = result.status ?? 1;
    } else {
      args.shift();
      if (![0, 2].includes(args.length)) throw Error('Supply both pinned helper and review archive, or neither to refresh verified existing resources.');
      const result = prepare({ helper: args[0], reviewArchive: args[1] });
      console.log(result.changed ? `Local networking resources refreshed and validated. Previous set retained at ${result.previous || '(first preparation)'}.` : 'Local networking resources are current and validated; no rebuild needed.');
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { prepare, lock };
