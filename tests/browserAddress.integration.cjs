const {app,BrowserWindow,WebContentsView,session,nativeImage} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'browser-address-'));
app.setPath('userData',dir);
setTimeout(()=>app.exit(2),15000).unref();
app.whenReady().then(async () => {
  const win = new BrowserWindow({show:false});
  let wc;
  class View extends WebContentsView { constructor(opts){super(opts); wc=this.webContents;} }
  const pane = require('../src/main/browserPane').createBrowserPane({session,window:win,WebContentsView:View});
  const id = 'fixture', sessionId = 'chat';
  pane.create({id,sessionId,url:'https://example.org',deferLoad:true});
  const file = path.join(dir,'Screenshot from 2026-12-26 08-29-32 #1%.png');
  fs.writeFileSync(file,nativeImage.createFromBitmap(Buffer.alloc(24,255),{width:3,height:2}).toPNG());
  const current = () => pane.list({sessionId})[0];
  async function navigate(url,action='navigate') {
    pane.action({id,action,url});
    for(let i=0;i<100;i++){
      await new Promise(resolve=>setTimeout(resolve,30));
      if(!current().loading) return;
    }
    throw Error('Load timed out');
  }
  await navigate(file);
  assert.equal(current().error,'');
  assert.equal(current().title,path.basename(file));
  assert.equal(wc.getURL(),require('node:url').pathToFileURL(file).href);
  assert.equal(await wc.executeJavaScript('document.images[0].naturalWidth'),3);
  await navigate(null,'reload');
  assert.equal(current().error,'');
  assert.deepEqual((await pane.agent({operation:'tabs'},{sessionId})).tabs,[]);
  await assert.rejects(pane.agent({operation:'inspect',tab_id:id},{sessionId}),/only to the user/);
  await assert.rejects(pane.agent({operation:'open',url:file},{sessionId}),/address bar/);
  // A visible toolbar alone does not prove the PDF stream reached the renderer.
  await win.loadURL('data:text/html,<h1>PDF preview fixture</h1>');
  const pdf = path.join(dir,'Document 🏆 with spaces.pdf');
  fs.writeFileSync(pdf,await win.webContents.printToPDF({}));
  await navigate(pdf);
  const pdfURL = require('node:url').pathToFileURL(pdf).href;
  const rendered = () => wc.mainFrame.frames.some(viewer =>
    viewer.url.startsWith('chrome-extension://') && viewer.frames.some(frame => frame.url === pdfURL));
  for (let i=0; i<100 && !rendered(); i++) await new Promise(resolve=>setTimeout(resolve,30));
  assert.ok(rendered(), 'PDF viewer must load the actual document in its nested frame');
  assert.equal(current().error,'');
  const viewerURL = wc.mainFrame.frames.find(frame=>frame.url.startsWith('chrome-extension://')).url;
  for (const event of [
    {url:viewerURL,isMainFrame:false,initiator:{url:'https://example.org/'}},
    {url:viewerURL,isMainFrame:true,initiator:{url:viewerURL}},
    {url:'chrome-extension://other/resource',isMainFrame:false,initiator:{url:viewerURL}},
  ]) {
    let blocked = false;
    wc.emit('will-frame-navigate',{...event,preventDefault(){blocked=true;}});
    assert.ok(blocked, 'other extension navigations remain blocked');
  }
  const html = path.join(dir,'page.html');
  fs.writeFileSync(html,'<h1>Preview</h1><script>window.ran=true</script>');
  await navigate(html);
  assert.equal(await wc.executeJavaScript('document.querySelector("h1").textContent'), 'Preview');
  assert.equal(await wc.executeJavaScript('!!window.ran'),true);
  assert.equal(await wc.executeJavaScript('document.compatMode'), 'CSS1Compat');
  assert.equal(await wc.executeJavaScript('window.origin'), 'null');
  assert.equal(await wc.executeJavaScript('typeof require'), 'undefined');
  const svg = path.join(dir,'image.svg');
  fs.writeFileSync(svg,'<svg><script>window.ran=true</script></svg>');
  await navigate(svg);
  assert.equal(await wc.executeJavaScript('!!window.ran'),false);
  await navigate(file+' missing');
  assert.match(current().error,/ENOENT|not found/);
  assert.equal(pane.history({sessionId}).length,0);
  pane.dispose();
  win.destroy();
  console.log('PASS: pasted local image, reload, PDF stream, interactive HTML, static SVG, missing file and agent isolation');
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
