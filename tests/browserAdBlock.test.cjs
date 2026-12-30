const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { installAdBlock, publicUrl } = require('../src/main/browserAdBlock');

function fixture(db, partition = 'browser') {
  let listener;
  const profile = {
    webRequest:{onBeforeRequest:(_, handler) => { listener = handler; }},
    resolveHost: async () => ({endpoints:[{address:'1.1.1.1'}]}),
  };
  const tab = {url:'https://news.example.org/',view:{webContents:{getURL:() => tab.url}}};
  const blocker = installAdBlock(profile, partition, db, id => id === 7 ? tab : undefined, () => {});
  const request = overrides => new Promise(resolve => listener({
    webContentsId:7, method:'GET', resourceType:'script', url:'https://ad.doubleclick.net/ads.js', ...overrides,
  }, result => resolve(result.cancel)));
  return {tab, profile, blocker, request};
}

test('local development and preview pages bypass even external ad scripts', async () => {
  const {tab, request} = fixture();
  for (const host of ['localhost','a.b.localhost.','127.99.1.2','127.1','[::1]','[::ffff:192.168.0.1]',
    '10.1.1.1','172.16.0.0','172.31.255.255','192.168.1.1','[fe80::1]','[fd01::1]','app.local','dev']) {
    tab.url = 'http://' + host + ':4000/';
    assert.equal(publicUrl(tab.url), null, host);
    assert.equal(await request(), false);
  }
  assert.ok(publicUrl('http://172.32.0.1/'));
  tab.url = 'https://public.example.org/';
  for (const extra of [{commandId:'preview'}, {html:''}, {transient:true}]) {
    Object.assign(tab, extra);
    assert.equal(await request(), false);
    delete tab[Object.keys(extra)[0]];
  }
});

test('real Ghostery matching, login exemptions and fail-open DNS', async () => {
  const {tab, request, profile} = fixture();
  assert.equal(await request(), true);
  assert.equal(await request({url:'https://www.google-analytics.com/g.js'}), true);
  for (const change of [{method:'POST'}, {resourceType:'mainFrame'}, {webContentsId:8},
    {url:'https://cdn.example.com/ads.js'}, {url:'https://accounts.google.com/'},
    {url:'https://ad.doubleclick.net/oauth2/callback'}, {frame:{url:'https://id.example.com/login'}},
    {initiatorOrigin:'http://127.0.0.1'}]) assert.equal(await request(change), false);
  tab.pendingPage = 'https://news.example.org/login';
  assert.equal(await request(), false);
  delete tab.pendingPage;
  tab.url = 'https://accounts.example.com/';
  assert.equal(await request(), false);
  tab.url = 'https://www.doubleclick.net/';
  assert.equal(await request(), true, 'EasyList explicitly covers this ad host even first-party');
  tab.url = 'https://news.example.org/';
  profile.resolveHost = async () => ({endpoints:[{address:'1.1.1.1'},{address:'10.1.1.1'}]});
  assert.equal(await request(), false);
  profile.resolveHost = async () => { throw Error('offline'); };
  assert.equal(await request(), false);
  assert.equal(tab.blocked, 3);
});

test('profile settings persist independently, automation opt-in and late takeover', async () => {
  const db = new DatabaseSync(':memory:');
  const {tab, request, blocker, profile} = fixture(db);
  tab.agentActive = true;
  assert.equal(await request(), false);
  tab.agentActive = false;
  tab.automatedPage = true;
  assert.equal(await request(), false);
  blocker.toggle(tab, 'automation');
  assert.equal(await request(), true);
  blocker.toggle(tab, 'site');
  const restored = fixture(db);
  assert.equal(await restored.request(), false);
  assert.equal(restored.blocker.state(restored.tab).automation, true);
  assert.equal(await fixture(db, 'other').request(), true);
  blocker.toggle(tab, 'site');
  blocker.toggle(tab, 'enabled');
  assert.equal(await fixture(db).request(), false);
  blocker.toggle(tab, 'enabled');
  blocker.toggle(tab, 'automation');
  tab.automatedPage = false;
  profile.resolveHost = async () => { tab.agentActive = true; return {endpoints:[{address:'1.1.1.1'}]}; };
  assert.equal(await request(), false);
  db.close();
});

test('concurrent matches share DNS work, corrupt preferences fail open', async () => {
  const db = new DatabaseSync(':memory:');
  const {profile, request} = fixture(db);
  let calls = 0;
  profile.resolveHost = async () => {
    calls++;
    return {endpoints:[{address:'1.1.1.1'}]};
  };
  assert.deepEqual(await Promise.all([request(),request()]), [true,true]);
  assert.equal(calls, 1);
  db.prepare('INSERT INTO browser_adblock VALUES (?,?)').run('browser','{');
  assert.equal(await fixture(db).request(), false);
  db.close();
});

test('bundled lists catch popunders, ad hosts and scripts beyond the original domain list', async () => {
  const {blocker, tab, request} = fixture();
  tab.url = 'https://nhentai.net/';
  const target = tab.url + 'api/_/popunder?fixture';
  assert.equal(blocker.popupMatch(tab,target),true);
  assert.equal(blocker.popupMatch(tab,tab.url + 'chapter/2'),false);
  assert.equal(await request({url:target,resourceType:'mainFrame'}),false);
  assert.equal(await request({url:'https://ads.exoclick.com/ad.js'}),true);
  assert.equal(await request({url:tab.url + 'jquery.popunder.js'}),true);
  assert.equal(blocker.popupMatch(tab,'https://accounts.example.org/oauth/authorize?x=1&popunder=1'),false);
  assert.equal(blocker.popupMatch(tab,'http://localhost:8080/?x=1&popunder=1'),false);
  blocker.toggle(tab,'site');
  assert.equal(blocker.popupMatch(tab,target),false);
  blocker.toggle(tab,'site');
  tab.agentActive = true;
  assert.equal(blocker.popupMatch(tab,target),false);
  tab.agentActive = false;
  tab.url = 'http://localhost:8000/';
  assert.equal(blocker.popupMatch(tab,target),false);
});
