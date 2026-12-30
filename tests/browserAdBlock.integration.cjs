// Run under Electron. All HTTP traffic stays on the fixture's loopback server.
const { app, BrowserWindow, WebContentsView, session } = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createBrowserPane } = require('../src/main/browserPane');
app.setPath('userData', require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'block-test-')));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * 127.0.0.1');
app.commandLine.appendSwitch('no-proxy-server');
setTimeout(() => app.exit(2), 20000).unref();
app.whenReady().then(async () => {
  const hits = [];
  const server = http.createServer((req, res) => {
    const address = new URL(req.url, 'http://' + req.headers.host);
    hits.push(address.pathname);
    if (address.pathname === '/redirect') {
      res.writeHead(302,{Location:'http://nhentai.net/api/_/popunder?fixture'});
      return res.end();
    }
    res.setHeader('Cache-Control','no-store');
    if (address.pathname === '/ads.js') {
      res.setHeader('Content-Type','application/javascript');
      return res.end('window.loadedAd = true');
    }
    res.setHeader('Content-Type','text/html');
    res.end('<script src="http://ad.doubleclick.net:' + server.address().port + '/ads.js"></script><ins class="adsbygoogle" data-ad-slot="123">Ad</ins>');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const win = new BrowserWindow({show:false});
  const profile = session.fromPartition('persist:continuum-browser');
  const views = [];
  class View extends WebContentsView { constructor(options) { super(options); views.push(this); } }
  const pane = createBrowserPane({window:win, WebContentsView:View, session});
  const url = 'http://news.example.org:' + server.address().port;
  pane.create({id:'page',url,deferLoad:true});
  const wc = views[0].webContents;
  async function check(address, expected) {
    await wc.loadURL(address);
    assert.equal(await wc.executeJavaScript('!!window.loadedAd'), expected, address);
  }
  await check(url,true); // real Chromium resolver maps the ad host to loopback
  // Simulate public DNS for the filter only. Chromium still connects locally.
  profile.resolveHost = async () => ({endpoints:[{address:'1.1.1.1'}]});
  await check(url,false);
  assert.equal(pane.list({sessionId:null})[0].adBlock.blocked,1);
  await check(url + '/login',true);
  await check(url.replace('news.example.org','127.0.0.1'),true);
  await check(url,false);
  pane.action({id:'page',action:'ad-block',preference:'site'});
  await check(url,true);
  pane.action({id:'page',action:'ad-block',preference:'site'});
  const context = {sessionId:'fixture'};
  const agent = await pane.agent({operation:'open',url},context);
  const agentWC = views[1].webContents;
  assert.equal(await agentWC.executeJavaScript('!!window.loadedAd'),true);
  await agentWC.loadURL(url);
  assert.equal(await agentWC.executeJavaScript('!!window.loadedAd'),true, 'agent page between actions');
  await check(url,false); // simultaneous manual tab in the same profile
  pane.action({id:'page',action:'ad-block',preference:'automation'});
  await pane.agent({operation:'navigate',tab_id:agent.tab_id,url},context);
  assert.equal(await agentWC.executeJavaScript('!!window.loadedAd'),false);
  const until = async predicate => {
    for (let n=0; n<80; n++) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve,25));
    }
    throw Error('Timed out waiting for ' + predicate);
  };
  await until(() => wc.executeJavaScript('getComputedStyle(document.querySelector(".adsbygoogle")).display === "none"'));
  // Use the fixture as an HTTP proxy to exercise the exact popup path without
  // sending any traffic off-device or adding a port to the filter pattern.
  await profile.setProxy({mode:'fixed_servers',proxyRules:'127.0.0.1:' + server.address().port});
  await wc.loadURL('http://nhentai.net/');
  for (const target of ['/api/_/popunder?fixture','/redirect']) {
    const before = pane.list({sessionId:null})[0].adBlock.blocked;
    await wc.executeJavaScript(`document.body.onclick = () => window.open('${target}','_blank'); document.body.click(); true`,true);
    await until(() => pane.list({sessionId:null})[0].adBlock.blocked > before);
    await until(() => pane.list({sessionId:null}).length === 1);
    assert.equal(hits.includes('/api/_/popunder'),false);
  }
  const count = pane.list({sessionId:null})[0].adBlock.blocked;
  await wc.executeJavaScript("const pop = window.open('about:blank','_blank'); pop.location='/api/_/popunder?fixture'; true",true);
  await until(() => pane.list({sessionId:null})[0].adBlock.blocked > count);
  await until(() => pane.list({sessionId:null}).length === 1);
  assert.equal(hits.includes('/api/_/popunder'),false);
  await wc.executeJavaScript("window.open('/chapter','_blank');true",true);
  await until(() => hits.includes('/chapter'));
  profile.resolveHost = async () => ({endpoints:[{address:'192.168.1.2'}]});
  await wc.executeJavaScript("window.open('/api/_/popunder?private','_blank');true",true);
  await until(() => hits.includes('/api/_/popunder'));
  await until(() => pane.list({sessionId:null}).length === 3);
  pane.dispose();
  win.destroy();
  server.close();
  console.log('PASS: Electron request cancellation, private DNS, login, localhost, site exception, automation, cosmetic hiding, direct and redirected popunders');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
