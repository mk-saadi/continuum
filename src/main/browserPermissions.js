'use strict';

function secureOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return url.origin;
  } catch {}
  return null;
}

// Keep permission checks in memory. Only explicit choices write to disk.
function installBrowserPermissions(profile, findTab, ask, db) {
  db?.prepare('CREATE TABLE IF NOT EXISTS browser_cookie_choices (pair TEXT PRIMARY KEY, allowed INTEGER NOT NULL CHECK(allowed IN (0,1)))').run();
  const choices = new Map((db?.prepare('SELECT pair, allowed FROM browser_cookie_choices').all() || [])
    .map(row => [row.pair, row.allowed === 1]));
  let pending = false;
  function context(wc, permission, requester) {
    if (permission !== 'storage-access' || !wc || wc.isDestroyed()) return;
    const tab = findTab(wc);
    if (!tab?.presented || (tab.agentActive && !tab.paused)) return;
    const top = secureOrigin(wc.getURL()), frame = secureOrigin(requester);
    if (!top || !frame) return;
    return {top, frame, pair:JSON.stringify([top, frame]), key:JSON.stringify([tab.epoch, top, frame])};
  }
  profile.setPermissionCheckHandler((wc, permission, origin, details) => {
    const current = context(wc, permission, origin);
    if (!current || (details?.embeddingOrigin && secureOrigin(details.embeddingOrigin) !== current.top)) return false;
    return choices.get(current.pair) === true;
  });
  profile.setPermissionRequestHandler(async (wc, permission, done, details) => {
    const current = context(wc, permission, details?.requestingUrl);
    if (!current || details.isMainFrame !== false) return done(false);
    if (choices.has(current.pair)) return done(choices.get(current.pair));
    if (pending) return done(false);
    pending = true;
    let allow = false;
    try {
      const accepted = await ask(current.frame, current.top);
      if (typeof accepted === 'boolean' && context(wc, permission, details.requestingUrl)?.key === current.key) {
        db?.prepare('INSERT OR REPLACE INTO browser_cookie_choices VALUES (?, ?)').run(current.pair, Number(accepted));
        choices.set(current.pair, accepted);
        allow = accepted;
      }
    } catch { /* Deny if the window closes during the prompt. */ }
    finally { pending = false; }
    done(allow);
  });
  return {
    list: () => Array.from(choices, ([pair, allowed]) => {
      const [top, frame] = JSON.parse(pair);
      return {top, frame, allowed};
    }),
    reset({top, frame}) {
      const pair = JSON.stringify([top, frame]);
      db?.prepare('DELETE FROM browser_cookie_choices WHERE pair = ?').run(pair);
      choices.delete(pair);
    }
  };
}
module.exports = {installBrowserPermissions};
