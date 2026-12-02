'use strict';

// Optional desktop lifecycle settings. The scheduler stays in the one Electron
// process; no second worker, OS execution job, or network service is created.
const fs = require('node:fs');
const path = require('node:path');
let tray = null, quitting = false, showWindow = null;
const KEY = 'local-task-background';
function read() {
  const { app } = require('electron');
  const row = require('./db').db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(KEY);
  let saved = {};
  try { saved = row ? JSON.parse(row.value_json) : {}; } catch { /* A damaged preference must not prevent startup. */ }
  if (!saved || typeof saved !== 'object') saved = {};
  return { keepRunningInTray: saved.keepRunningInTray === true, startAtLogin: saved.startAtLogin === true,
    loginAvailable: app.isPackaged === true && ['linux', 'win32', 'darwin'].includes(process.platform) };
}
function desktopEntry(binary) {
  if (/[\r\n\0]/.test(binary)) throw new Error('Invalid application path.');
  const quoted = `"${binary.replace(/[\\"`$]/g, '\\$&')}"`;
  return `[Desktop Entry]\nType=Application\nName=Continuum\nExec=${quoted}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`;
}
function applyLogin(enabled) {
  const { app } = require('electron');
  if (process.platform === 'linux') {
    const file = path.join(app.getPath('appData'), 'autostart', 'continuum.desktop');
    if (enabled) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, desktopEntry(process.env.APPIMAGE || process.execPath), { mode: 0o600 });
    } else fs.rmSync(file, { force: true });
  } else app.setLoginItemSettings({ openAtLogin: enabled });
}
function updateTray(enabled) {
  const { app, Tray, Menu, nativeImage } = require('electron');
  if (!enabled) { tray?.destroy(); tray = null; return; }
  if (tray) return;
  const icon = nativeImage.createFromPath(path.join(app.getAppPath(), 'assets', 'continuum-notification.png')).resize({ width: 20, height: 20 });
  tray = new Tray(icon);
  tray.setToolTip('Continuum · local tasks');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Continuum', click: () => showWindow?.() },
    { type: 'separator' },
    { label: 'Quit Continuum', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('double-click', () => showWindow?.());
}
function initialize(show) {
  showWindow = show;
  const { app } = require('electron');
  app.on('before-quit', () => { quitting = true; });
  const settings = read();
  try { updateTray(settings.keepRunningInTray); } catch (error) { console.error('Could not initialize tray:', error.message); }
}
function attach(window) {
  window.on('close', event => {
    // Only hide when the tray actually exists: never leave an unreachable app.
    if (!quitting && tray && read().keepRunningInTray) { event.preventDefault(); window.hide(); }
  });
}
function save(patch) {
  if (!patch || typeof patch !== 'object' || Object.keys(patch).some(key => !['keepRunningInTray', 'startAtLogin'].includes(key)) || Object.values(patch).some(value => typeof value !== 'boolean')) throw new Error('Invalid background settings.');
  const before = read(), next = { ...before, ...patch };
  if (next.startAtLogin && !before.loginAvailable) throw new Error('Start at login is available in the installed desktop app.');
  // Apply OS settings before persisting success. Failure is visible to the user.
  updateTray(next.keepRunningInTray);
  try {
    if (patch.startAtLogin != null && next.startAtLogin !== before.startAtLogin) applyLogin(next.startAtLogin);
    require('./db').db.prepare('INSERT INTO app_settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run(KEY, JSON.stringify({ keepRunningInTray: next.keepRunningInTray, startAtLogin: next.startAtLogin }));
  } catch (error) { updateTray(before.keepRunningInTray); throw error; }
  // Turning off tray mode should reveal the window before destroying access.
  if (before.keepRunningInTray && !next.keepRunningInTray) showWindow?.();
  return read();
}
module.exports = { read, save, initialize, attach, desktopEntry };
