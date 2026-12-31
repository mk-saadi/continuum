'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

// Linux reports mapped ranges, not which weights the GPU actually uses.
// File RSS is already included in process RSS. A nonresident page might
// still be in the kernel page cache, so it is not evidence of disk I/O.
function parseResidency(status, smaps, file) {
  const kib = name => {
    const match = status.match(new RegExp('^' + name + ':\\s+(\\d+) kB', 'm'));
    return match ? Number(match[1]) / 1024 : null;
  };
  const process = { processRamMiB: kib('VmRSS'), processSwapMiB: kib('VmSwap') };
  if (!smaps || !file) return process;
  const shard = file.match(/^(.*)-\d{5}(-of-\d{5}\.gguf)$/i);
  let mapped = 0, resident = 0, selected = false, waiting = false;
  for (const line of smaps.split('\n')) {
    const header = line.match(/^[\da-f]+-[\da-f]+\s+\S+\s+\S+\s+\S+\s+\d+\s*(.*)$/i);
    if (header) {
      if (waiting) return process;
      const name = header[1].replace(/ \(deleted\)$/, '');
      selected = name === file || Boolean(shard && name.length === file.length &&
        name.startsWith(shard[1] + '-') && name.endsWith(shard[2]) &&
        /^\d{5}$/.test(name.slice(shard[1].length + 1, -shard[2].length)));
      waiting = selected;
    } else if (selected) {
      const field = line.match(/^(Size|Rss):\s+(\d+) kB/);
      if (field?.[1] === 'Size') mapped += Number(field[2]);
      if (field?.[1] === 'Rss') { resident += Number(field[2]); waiting = false; }
    }
  }
  if (waiting || resident > mapped) return process;
  return { ...process, mappedRamMiB: resident / 1024, nonresidentMiB: (mapped - resident) / 1024 };
}

function createResidencyProbe(pid, modelPath) {
  let pending, next = 0;
  return () => {
    if (process.platform !== 'linux' || !Number.isSafeInteger(pid) || pid <= 0 || !modelPath) return {};
    if (!pending || Date.now() >= next) {
      next = Date.now() + 5000;
      pending = (async () => {
        const dir = '/proc/' + pid;
        const file = await fs.realpath(modelPath).catch(() => path.resolve(modelPath));
        const [status, smaps] = await Promise.all([
          fs.readFile(dir + '/status', 'utf8'), fs.readFile(dir + '/smaps', 'utf8').catch(() => null),
        ]);
        return parseResidency(status, smaps, file);
      })().catch(() => ({}));
    }
    return pending;
  };
}
module.exports = { createResidencyProbe, parseResidency };
