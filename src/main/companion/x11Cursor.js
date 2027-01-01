const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');

// Chromium on X11 can keep returning the last point inside an app window.
// Use one optional helper per tracking session, with at most one query in flight.
function x11Cursor(win, publish) {
  if (process.platform !== 'linux' || !process.env.DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland') return;
  const handle = win.getNativeWindowHandle?.();
  if (!handle || handle.length < 4) return;
  let script;
  try { script = fs.readFileSync(path.join(__dirname,'x11Cursor.py'),'utf8'); }
  catch { return; }
  const child = spawn('/usr/bin/python3',['-IS','-c',script,String(handle.readUInt32LE())],
    {stdio:['pipe','pipe','ignore']});
  let pendingSince = 0, stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    child.kill();
  }
  child.once('error',stop);
  child.once('exit',()=>{stopped=true;});
  child.stdin.once('error',stop);
  createInterface({input:child.stdout}).on('line',line=>{
    pendingSince = 0;
    const [x,y] = line.split(' ').map(Number);
    if (!stopped && Number.isFinite(x) && Number.isFinite(y)) publish(x,y);
  });
  return {stop, query() {
    if (pendingSince && Date.now() - pendingSince > 1500) stop();
    if (stopped) return false;
    if (!pendingSince) {
      pendingSince = Date.now();
      child.stdin.write('\n');
    }
    return true;
  }};
}
module.exports = {x11Cursor};
