'use strict';
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
function parseEngineDevices(text) {
  return String(text).split(/\r?\n/).flatMap(line => {
    const match = line.match(/^\s*([A-Za-z][\w.-]*):\s*(.*?)\s*\((\d+)\s*MiB,\s*(\d+)\s*MiB free\)/);
    return match ? [{ id: match[1], name: match[2], totalMiB: Number(match[3]), freeMiB: Number(match[4]) }] : [];
  });
}
async function queryEngineDevices({ command, argsFor = (_command, args) => args, env, run = execFile } = {}) {
  try {
    const { stdout, stderr } = await run(command, argsFor(command, ['--list-devices']), { env, timeout: 8000, maxBuffer: 1024 * 1024, windowsHide: true });
    return { available: true, devices: parseEngineDevices(`${stdout}\n${stderr}`) };
  } catch { return { available: false, devices: [], reason: 'Engine GPU detection unavailable.' }; }
}
module.exports = { parseEngineDevices, queryEngineDevices };
