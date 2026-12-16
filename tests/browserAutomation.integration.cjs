// Isolated local fixtures; no personal browser profile or external websites.
const { app, BrowserWindow, WebContentsView, session, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createBrowserPane } = require('../src/main/browserPane');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-browser-agent-')));
setTimeout(() => { console.error('Integration deadline exceeded'); app.exit(1); }, 45000).unref();
app.whenReady().then(async () => {
  console.log('fixture starting');
  const server = http.createServer((req, res) => {
    if (req.url === '/trusted') {
      res.setHeader('Content-Type', 'text/html');
      return res.end(`<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'"><button onclick="document.body.dataset.clicked=Number(document.body.dataset.clicked||0)+1">First mail</button>`);
    }
    if (req.url === '/slow') return setTimeout(() => res.end('<h1>Slow</h1>'), 3000);
    res.setHeader('Content-Type', 'text/html');
    res.end(`<title>Browser agent fixture</title><style>body{margin:20px} @media(max-width:500px){body{background:#d0e0ff}} #space{height:1500px}</style><h1>Project form</h1><input aria-label="Name" id="name"><select aria-label="Color" id="color"><option>Red</option><option>Blue</option></select><button onclick="document.querySelector('#result').textContent=document.querySelector('#name').value+' '+document.querySelector('#color').value">Save</button><p id="result">Not saved</p><a href="/next">Next page</a><div id="space"></div>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const win = new BrowserWindow({ width: 1200, height: 900, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await win.loadURL('data:text/html,<h1>Host</h1>');
  const views = [];
  class View extends WebContentsView { constructor(options) { super(options); views.push(this); } }
  let routes = 0;
  const pane = createBrowserPane({ window: win, WebContentsView: View, session, openExternal: async () => {}, resolveNavigation: async value => { routes++; return { url: value }; } });
  const context = { sessionId: 'chat-a' };
  const run = async args => { console.log('operation', args.operation, args.width || ''); const result = await pane.agent(args, context); console.log('done', args.operation); return result; };
  const refFor = (snap, label) => { const line = snap.text.split('\n').find(line => line.includes(label)); assert.ok(line, `Missing ${label}: ${snap.text}`); return line.match(/^\[(\d+)\]/)[1]; };
  try {
    let snap = await run({ operation: 'open', url }); const id = snap.tab_id;
    assert.deepEqual(snap.viewport, { width: 1280, height: 900 });
    pane.theme({thumb:'#ff0000',hover:'#00ff00',accent:'#0000ff'});
    await new Promise(r=>setTimeout(r,80));
    assert.equal(await views[0].webContents.executeJavaScript('getComputedStyle(document.documentElement).scrollbarWidth'),'thin');
    assert.match(await views[0].webContents.executeJavaScript('getComputedStyle(document.documentElement).scrollbarColor'),/color\(srgb 1 0 0/);
    await views[0].webContents.executeJavaScript(`document.documentElement.style.setProperty('scrollbar-width','auto','important')`);
    assert.equal(await views[0].webContents.executeJavaScript('getComputedStyle(document.documentElement).scrollbarWidth'),'thin','User-origin scrollbar CSS overrides site rules');
    pane.theme({thumb:'#00ff00'}); await new Promise(r=>setTimeout(r,80));
    assert.match(await views[0].webContents.executeJavaScript('getComputedStyle(document.documentElement).scrollbarColor'),/color\(srgb 0 1 0/);

    assert.equal(routes, 1); assert.equal(views[0].getVisible(), false);
    assert.equal(pane.list({ sessionId: 'chat-a' }).length, 1); assert.equal(pane.list({ sessionId: 'chat-b' }).length, 0);
    await assert.rejects(pane.agent({ operation: 'inspect', tab_id: id }, { sessionId: 'chat-b' }), /another chat/);
    // Discover offscreen controls without scrolling, then reveal them for input.
    await views[0].webContents.executeJavaScript(`(()=>{
      const area=document.createElement('div'); area.id='horizontal'; area.style='width:250px;height:80px;overflow:auto;margin-top:1600px';
      area.innerHTML='<div style="width:1800px;height:60px"><button style="margin-left:1500px" onclick="document.body.dataset.offscreenClicked=1">Offscreen destination</button></div>';
      document.body.append(area);
      const hidden=document.createElement('div'); hidden.hidden=true; hidden.innerHTML='<button>Hidden secret control</button>'; document.body.append(hidden);
      const pages=document.createElement('div'); for(let i=0;i<260;i++){const b=document.createElement('button');b.textContent='Paged control '+i;pages.append(b);}document.body.append(pages);
    })()`);
    const startScroll = await views[0].webContents.executeJavaScript('[scrollX,scrollY,document.querySelector("#horizontal").scrollLeft]');
    let offscreen = await run({ operation: 'inspect', tab_id: id, query: 'Offscreen destination' });
    assert.match(offscreen.text, /offscreen; revealed automatically/);
    assert.deepEqual(await views[0].webContents.executeJavaScript('[scrollX,scrollY,document.querySelector("#horizontal").scrollLeft]'), startScroll);
    assert.equal((await run({ operation: 'inspect', tab_id: id, query: 'Offscreen destination', scope: 'viewport' })).text, '');
    offscreen = await run({ operation: 'inspect', tab_id: id, query: 'Offscreen destination' });
    await run({ operation: 'click', tab_id: id, ref: refFor(offscreen, 'Offscreen destination'), snapshot_id: offscreen.snapshot_id });
    assert.equal(await views[0].webContents.executeJavaScript('document.body.dataset.offscreenClicked'), '1');
    assert.ok(await views[0].webContents.executeJavaScript('document.querySelector("#horizontal").scrollLeft>0'));
    assert.equal((await run({ operation: 'inspect', tab_id: id, query: 'Hidden secret control' })).text, '');
    const firstPage = await run({ operation: 'inspect', tab_id: id, query: 'Paged control' });
    assert.equal(firstPage.truncated, true); assert.ok(firstPage.next_offset > 0);
    const nextPage = await run({ operation: 'inspect', tab_id: id, query: 'Paged control', offset: firstPage.next_offset });
    assert.ok(nextPage.text.length > 0); assert.notEqual(nextPage.text.split('\n')[0], firstPage.text.split('\n')[0]);
    snap = await run({ operation: 'navigate', tab_id: id, url });
    await run({ operation: 'type', tab_id: id, ref: refFor(snap, 'Name'), snapshot_id: snap.snapshot_id, text: 'Continuum' });
    assert.equal(await views[0].webContents.executeJavaScript('document.querySelector("#name").value'), 'Continuum');
    assert.equal(await views[0].webContents.executeJavaScript('getComputedStyle(document.documentElement).scrollbarWidth'),'thin','Scrollbar style must survive navigation');
    await run({ operation: 'press', tab_id: id, key: 'Tab' });
    assert.equal(await views[0].webContents.executeJavaScript('document.activeElement.id'), 'color', 'Agent keyboard must pass through its own input lock');
    snap = await run({ operation: 'inspect', tab_id: id });
    await run({ operation: 'select', tab_id: id, ref: refFor(snap, 'Color'), snapshot_id: snap.snapshot_id, option: 'Blue' });
    snap = await run({ operation: 'inspect', tab_id: id });
    const saved = await run({ operation: 'click', tab_id: id, ref: refFor(snap, 'Save'), snapshot_id: snap.snapshot_id });
    assert.equal(saved.action_completed,true); assert.match(saved.text,/Continuum Blue/); assert.ok(saved.snapshot_id);
    assert.equal(await views[0].webContents.executeJavaScript('!!document.querySelector("[data-continuum-pointer]")'),true);
    snap = await run({ operation: 'inspect', tab_id: id }); assert.match(snap.text, /Continuum Blue/);
    assert.match(snap.text, /value="Continuum"/); assert.match(snap.text, /value="Blue"/);
    // Deterministically reproduce invisible website bookkeeping during capture.
    const wc = views[0].webContents, capture = wc.capturePage.bind(wc);
    await wc.executeJavaScript(`const housekeeping=document.createElement('div'); housekeeping.id='housekeeping'; housekeeping.hidden=true; document.body.append(housekeeping);`);
    wc.capturePage = async (...args) => {
      const image = await capture(...args);
      await wc.executeJavaScript(`document.querySelector('#housekeeping').dataset.tick=String(Date.now()); (()=>{const button=document.querySelector('button'); button.replaceWith(button.cloneNode(true));})();`);
      return image;
    };
    for (let attempt = 0; attempt < 3; attempt++) {
      const shot = await run({ operation: 'screenshot', tab_id: id });
      assert.equal(shot.success, true); assert.equal(shot.coordinate_clickable, true); assert.ok(shot.screenshot_id);
      assert.equal(nativeImage.createFromDataURL(shot.image.image_url.url).isEmpty(), false);
    }
    const stableShot = await run({ operation: 'screenshot', tab_id: id });
    const savePoint = await wc.executeJavaScript(`(()=>{const r=document.querySelector('button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await run({ operation: 'click', tab_id: id, ...savePoint, screenshot_id: stableShot.screenshot_id });
    // A real geometry change must not discard the image, or authorize old coordinates.
    wc.capturePage = async (...args) => {
      const image = await capture(...args);
      await wc.executeJavaScript(`document.querySelector('button').style.transform='translateX(25px)'`);
      return image;
    };
    const movingShot = await run({ operation: 'screenshot', tab_id: id });
    assert.equal(movingShot.success, true); assert.equal(movingShot.coordinate_clickable, false); assert.equal(movingShot.screenshot_id, null);
    assert.ok(movingShot.image.image_url.url.startsWith('data:image/png'));
    await assert.rejects(run({ operation: 'click', tab_id: id, x: 10, y: 10, screenshot_id: 'invalidated-shot' }), /fresh screenshot|geometry/);
    wc.capturePage = capture;
    snap = await run({ operation: 'inspect', tab_id: id });
    await run({ operation: 'click', tab_id: id, ref: refFor(snap, 'Save'), snapshot_id: snap.snapshot_id });
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      snap = await run({ operation: 'viewport', tab_id: id, width, height }); assert.deepEqual(snap.viewport, { width, height });
      const shot = await run({ operation: 'screenshot', tab_id: id });
      const image = nativeImage.createFromDataURL(shot.image.image_url.url); assert.deepEqual(image.getSize(), { width, height });
      assert.equal(views[0].getVisible(), false);
    }
    pane.present({ id, bounds: { x: 600, y: 100, width: 500, height: 600 } });
    assert.equal(views[0].getVisible(), true);
    assert.equal(await views[0].webContents.executeJavaScript('innerWidth'), 390);
    const debugSend = wc.debugger.sendCommand.bind(wc.debugger);
    wc.debugger.sendCommand = async (method, ...args) => { const result = await debugSend(method, ...args); if (method === 'Page.captureScreenshot') await wc.executeJavaScript(`document.querySelector('#housekeeping').dataset.tick=String(Date.now());`); return result; };
    const visibleShot = await run({ operation: 'screenshot', tab_id: id });
    assert.equal(visibleShot.coordinate_clickable, true); wc.debugger.sendCommand = debugSend;
    assert.deepEqual(nativeImage.createFromDataURL(visibleShot.image.image_url.url).getSize(), { width: 390, height: 844 });
    pane.present({ hidden: true });
    const shot = await run({ operation: 'screenshot', tab_id: id });
    fs.writeFileSync('/tmp/continuum-browser-phase2-page.png', nativeImage.createFromDataURL(shot.image.image_url.url).toPNG());
    const pixels = nativeImage.createFromDataURL(shot.image.image_url.url).toBitmap();
    assert.deepEqual([...pixels.subarray((800 * 390 + 350) * 4, (800 * 390 + 350) * 4 + 3)], [255, 224, 208]);
    await run({ operation: 'scroll', tab_id: id, amount: 0.5 });
    await assert.rejects(run({ operation: 'click', tab_id: id, x: 10, y: 10, screenshot_id: shot.screenshot_id }), /fresh screenshot/);
    snap = await run({ operation: 'navigate', tab_id: id, url });
    const stale = snap;
    await run({ operation: 'navigate', tab_id: id, url: url + 'next' });
    await assert.rejects(run({ operation: 'click', tab_id: id, ref: refFor(stale, 'Save'), snapshot_id: stale.snapshot_id }), /latest inspection/);
    // Desktop minimum-width sites must fit the pane, including the far-right control.
    await run({ operation: 'viewport', tab_id: id, fit: true });
    pane.present({ id, bounds: { x: 600, y: 100, width: 500, height: 600 } });
    await wc.executeJavaScript(`document.body.style.minWidth='1400px';document.body.innerHTML='<div style="display:flex;justify-content:space-between"><h1>Wide desktop page</h1><button id="edge" onclick="document.body.dataset.edge=1" style="background:rgb(255,0,0);width:100px;height:100px">Right edge action</button></div>'`);
    const fitted = await run({ operation: 'inspect', tab_id: id });
    const layout = await wc.executeJavaScript('({width:innerWidth,needs:document.documentElement.scrollWidth,edge:document.querySelector("#edge").getBoundingClientRect().right})');
    assert.ok(layout.needs <= layout.width + 2, JSON.stringify(layout));
    assert.ok(layout.width > views[0].getBounds().width);
    const fittedShot = await run({ operation: 'screenshot', tab_id: id });
    const fittedImage = nativeImage.createFromDataURL(fittedShot.image.image_url.url);
    assert.equal(fittedImage.getSize().width, fittedShot.viewport.width);
    fs.writeFileSync('/tmp/continuum-browser-fit-width.png', fittedImage.toPNG());
    const edgePoint = await wc.executeJavaScript('(()=>{const r=document.querySelector("#edge").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
    await run({ operation: 'click', tab_id: id, screenshot_id: fittedShot.screenshot_id, ...edgePoint });
    assert.equal(await wc.executeJavaScript('document.body.dataset.edge'), '1');
    pane.present({ hidden: true });
    const hiddenFit = await run({ operation: 'screenshot', tab_id: id });
    assert.equal(nativeImage.createFromDataURL(hiddenFit.image.image_url.url).getSize().width, hiddenFit.viewport.width);
    await run({ operation: 'navigate', tab_id: id, url });
    // Both click paths must work when markup-string assignments are forbidden.
    const trusted = await run({ operation: 'navigate', tab_id: id, url: url + 'trusted' });
    await run({ operation: 'click', tab_id: id, ref: refFor(trusted, 'First mail'), snapshot_id: trusted.snapshot_id });
    assert.equal(await wc.executeJavaScript('document.body.dataset.clicked'), '1');
    const trustedShot = await run({ operation: 'screenshot', tab_id: id });
    const trustedPoint = await wc.executeJavaScript('(()=>{const r=document.querySelector("button").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
    await run({ operation: 'click', tab_id: id, screenshot_id: trustedShot.screenshot_id, ...trustedPoint });
    assert.equal(await wc.executeJavaScript('document.body.dataset.clicked'), '2');
    await assert.rejects(require('../src/main/browserPage').world(wc, '(()=>{throw new Error("Detailed page failure")})()'), /Detailed page failure/);
    // The native shield stays above the website between agent calls, until takeover/endRun.
    pane.present({ id, bounds: { x: 600, y: 100, width: 500, height: 600 } });
    await pane.agent({ operation: 'inspect', tab_id: id }, { ...context, retainControl: true });
    assert.equal(pane.list(context)[0].agentActive, true);
    const shield = views.at(-1);
    assert.notEqual(shield, views[0]); assert.equal(shield.getVisible(), true);
    await new Promise(r => setTimeout(r, 150));
    assert.match(await shield.webContents.executeJavaScript('document.body.textContent'), /Agent is using the browser.*Take control/);
    pane.guestInput(shield.webContents, 'takeover');
    assert.equal(shield.getVisible(), false);
    await assert.rejects(run({ operation: 'press', tab_id: id, key: 'Enter' }), /user|control/i);
    pane.action({ id, action: 'resume' });
    await pane.agent({ operation: 'inspect', tab_id: id }, { ...context, retainControl: true });
    pane.endRun(context.sessionId);
    assert.equal(pane.list(context)[0].agentActive, false); assert.equal(shield.getVisible(), false);
    pane.present({ hidden: true });
    const slow = run({ operation: 'navigate', tab_id: id, url: url + 'slow' });
    const rejected = assert.rejects(slow, /cancelled|interrupted|ERR_ABORTED/i);
    await new Promise(resolve => setTimeout(resolve, 80)); pane.action({ id, action: 'takeover' }); await rejected;
    await assert.rejects(run({ operation: 'press', tab_id: id, key: 'Enter' }), /user|control/i);
    pane.action({ id, action: 'resume' }); await run({ operation: 'navigate', tab_id: id, url });
    const abort = new AbortController(); abort.abort(); await assert.rejects(pane.agent({ operation: 'inspect', tab_id: id }, { ...context, signal: abort.signal }));
    let valid = true;
    const pending = pane.agent({ operation: 'navigate', tab_id: id, url: url + 'slow' }, { ...context, validate: () => { if (!valid) throw new Error('permission revoked'); } });
    const revoked = assert.rejects(pending, /permission revoked/); await new Promise(resolve => setTimeout(resolve, 80)); valid = false; await revoked;
    await run({ operation: 'close', tab_id: id }); assert.equal(pane.list({ sessionId: 'chat-a' }).length, 0);
    console.log('PASS: hidden main-agent form interaction, chat isolation, preview routing hook, exact viewports/screenshots, scaled presentation, stale-state rejection, takeover, cancellation, revocation and cleanup');
  } finally { pane.dispose(); win.destroy(); server.closeAllConnections(); server.close(); }
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
