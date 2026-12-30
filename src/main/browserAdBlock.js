'use strict';

const { isIP, BlockList } = require('node:net');
const privateNetworks = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0',8], ['127.0.0.0',8], ['10.0.0.0',8], ['172.16.0.0',12],
  ['192.168.0.0',16], ['169.254.0.0',16], ['100.64.0.0',10],
  ['::',128], ['::1',128], ['fc00::',7], ['fe80::',10],
]) privateNetworks.addSubnet(address, prefix, isIP(address) === 6 ? 'ipv6' : 'ipv4');

function privateAddress(address) {
  return !isIP(address) || privateNetworks.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

function publicUrl(value) {
  const url = URL.parse(value);
  if (!url || !['http:', 'https:'].includes(url.protocol)) return null;
  const host = url.hostname.replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (isIP(host) ? privateAddress(host) : !host.includes('.') || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host)) return null;
  return url;
}

// Load precompiled snapshots on first use. No downloads or list parsing on startup.
const engines = new Map();
function engine(name) {
  if (!engines.has(name)) {
    const file = require('node:path').join(__dirname, 'browserFilters', name + '.bin');
    const bytes = require('node:fs').readFileSync(file);
    engines.set(name, require('@ghostery/adblocker').FiltersEngine.deserialize(bytes));
  }
  return engines.get(name);
}
function matches(url, sourceUrl, type, popup = false) {
  const request = require('@ghostery/adblocker').Request.fromRawDetails({url,sourceUrl,type});
  const result = engine('standard').match(request);
  return result.match || (popup && !result.exception && engine('popup').match(request).match);
}

const login = /(?:^|[./_-])(?:accounts?|auth|oauth2?|sso|sign-?in|log-?in|saml|authorize|callback|captcha|challenge)(?:[./_-]|$)/i;
const types = new Set(['script','image','stylesheet','font','media','xhr','ping','subFrame','other']);

function installAdBlock(profile, partition, db, findTab, changed, closePopup) {
  db?.prepare('CREATE TABLE IF NOT EXISTS browser_adblock (profile TEXT PRIMARY KEY, settings TEXT NOT NULL)').run();
  const saved = db?.prepare('SELECT settings FROM browser_adblock WHERE profile=?').get(partition);
  let settings = { enabled:true, automation:false, exceptions:[] };
  if (saved) {
    try {
      const value = JSON.parse(saved.settings);
      if (typeof value.enabled !== 'boolean' || typeof value.automation !== 'boolean' ||
          !Array.isArray(value.exceptions) || !value.exceptions.every(host => typeof host === 'string')) {
        throw new Error('Invalid blocking preferences');
      }
      settings = value;
    } catch {
      // An unreadable allowlist should never prevent startup or break a login.
      settings.enabled = false;
    }
  }

  function state(tab) {
    const host = publicUrl(tab.url)?.hostname;
    const automated = !!(tab.agentActive || tab.automatedPage);
    return { enabled:settings.enabled, automation:settings.automation, excepted:settings.exceptions.includes(host),
      automated, blocked:tab.blocked || 0, host };
  }
  function toggle(tab, key) {
    const next = {...settings};
    if (key === 'site') {
      const {host, excepted} = state(tab);
      if (!host) return;
      next.exceptions = excepted ? settings.exceptions.filter(item => item !== host) : [...settings.exceptions,host];
    } else if (key === 'enabled' || key === 'automation') next[key] = !settings[key];
    else throw new Error('Unknown blocking preference.');
    db?.prepare('INSERT OR REPLACE INTO browser_adblock VALUES (?,?)').run(partition, JSON.stringify(next));
    settings = next;
  }

  // Coalesce DNS lookups during a burst without keeping stale network decisions.
  const resolving = new Map();
  function resolveTarget(host) {
    if (!resolving.has(host)) {
      let timer;
      const lookup = Promise.race([
        profile.resolveHost(host),
        new Promise(resolve => { timer = setTimeout(() => resolve({endpoints:[]}), 1000); }),
      ]).finally(() => {
        clearTimeout(timer);
        resolving.delete(host);
      });
      resolving.set(host, lookup);
    }
    return resolving.get(host);
  }

  function eligible(tab) {
    if (!tab || !settings.enabled || tab.transient || tab.commandId || tab.html !== undefined) return;
    const {automated, excepted} = state(tab);
    if (excepted || ((automated || tab.pendingJobs) && !settings.automation)) return;
    // Subresources can start before getURL reflects the next login or local page.
    const page = publicUrl(tab.pendingPage || tab.view.webContents.getURL());
    if (page && !settings.exceptions.includes(page.hostname) && !login.test(page.hostname + page.pathname)) return page.href;
  }

  function popupMatch(parent, url) {
    const source = eligible(parent);
    const target = publicUrl(url);
    if (!source || !target || login.test(target.hostname + target.pathname)) return false;
    return matches(target.href, source, 'subFrame', true);
  }

  async function cosmetic(tab) {
    const source = eligible(tab);
    if (!source) return;
    const wc = tab.view.webContents;
    const epoch = tab.epoch;
    const {hostname,domain} = require('@ghostery/adblocker').Request.fromRawDetails({url:source,type:'mainFrame'});
    const {endpoints} = await resolveTarget(hostname);
    if (!endpoints.length || endpoints.some(item => privateAddress(item.address)) || epoch !== tab.epoch || eligible(tab) !== source) return;
    // Only collect selector tokens, in an isolated world. Never run list scripts.
    const tokens = await wc.executeJavaScriptInIsolatedWorld(1002,[{code:`(() => {
      const ids = new Set(), classes = new Set();
      const nodes = document.querySelectorAll('[id],[class]');
      for (let i=0; i<Math.min(nodes.length,5000); i++) {
        const node = nodes[i];
        if (node.id && node.id.length < 128) ids.add(node.id);
        for (const name of node.classList) if (name.length < 128 && classes.size < 5000) classes.add(name);
      }
      return { ids:[...ids], classes:[...classes] };
    })()`}]);
    if (epoch !== tab.epoch || eligible(tab) !== source) return;
    const {styles} = engine('standard').getCosmeticsFilters({
      url:source, hostname, domain, ...tokens, getInjectionRules:false, getExtendedRules:false,
    });
    if (styles) await wc.insertCSS(styles,{cssOrigin:'user'});
  }

  async function decide(details) {
    if (!settings.enabled || details.method !== 'GET') return false;
    const child = findTab(details.webContentsId);
    const popup = details.resourceType === 'mainFrame' && child?.popupParent;
    if (!popup && !types.has(details.resourceType)) return false;
    const tab = popup ? findTab(child.popupParent) : child;
    const source = eligible(tab);
    if (!source) return false;
    const target = publicUrl(details.url);
    if (!target || login.test(target.hostname + target.pathname)) return false;
    for (const value of popup ? [] : [details.frame?.url, details.initiatorOrigin]) {
      if (!value) continue;
      const initiator = publicUrl(value);
      if (!initiator || login.test(initiator.hostname + initiator.pathname)) return false;
    }
    if (!matches(target.href, source, popup ? 'subFrame' : details.resourceType, !!popup)) return false;
    // Only resolve would-be blocks, using the browser profile's own resolver.
    // Split DNS and hosts-file overrides must also be safe for development.
    const {endpoints} = await resolveTarget(target.hostname);
    if (!endpoints.length || endpoints.some(item => privateAddress(item.address))) return false;
    if (findTab(details.webContentsId) !== child || eligible(tab) !== source) return false;
    if (popup) {
      if (child.popupParent !== popup || findTab(popup) !== tab) return false;
      setImmediate(() => { if (child.popupParent === popup) closePopup(child); });
    }
    tab.blocked = (tab.blocked || 0) + 1;
    if (!tab.blockTimer) tab.blockTimer = setTimeout(() => {
      tab.blockTimer = null;
      if (findTab(popup || details.webContentsId) === tab) changed(tab);
    }, 250);
    return true;
  }
  profile.webRequest?.onBeforeRequest({urls:['http://*/*','https://*/*']}, (details, done) => {
    decide(details).then(cancel => done({cancel}), () => done({cancel:false}));
  });
  return {state, toggle, cosmetic, popupMatch, detach:() => profile.webRequest?.onBeforeRequest(null)};
}

module.exports = { installAdBlock, publicUrl };
