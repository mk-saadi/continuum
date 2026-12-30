// Isolated Electron guest with an intentionally mixed set of page controls.
const {app, BrowserWindow, WebContentsView, session} = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const browser = require('../src/main/browserPane');
const tool = require('../src/main/tools/browserTool');
app.setPath('userData',require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'browser-intelligence-')));
setTimeout(()=>app.exit(2),25000).unref();
app.whenReady().then(async()=>{
  const server = http.createServer((req,res)=>{
    res.setHeader('Content-Type','text/html');
    res.end(`<main><h1>Booking</h1><div>Total $129</div>
      <table><tr><th>Train</th><th>Time</th></tr><tr><td>Departure</td><td>11 AM</td></tr></table>
      <p>${'abc '.repeat(3000)}HiddenTail</p>
      <h2>Details</h2><div contenteditable="true" aria-label="Note">Old text</div>
      <div role="tab" onclick="this.setAttribute('aria-selected','true')">Custom tab</div>
      <div id="host"></div><script>host.attachShadow({mode:'open'}).innerHTML='<button>ShadowAction</button>';
      host.shadowRoot.querySelector('button').onclick=()=>document.querySelector('#result').textContent='Shadow success'</script>
      <iframe srcdoc="<button onclick='this.textContent=12345'>FrameAction</button>"></iframe>
      <input type="password" value="secretValue"><input aria-label="Guest">
      <select aria-label="Seat"><option>Standard</option><option>Premium</option></select>
      <h2>Other</h2><p id="result">Pending</p></main>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const window = new BrowserWindow({show:false});
  const pane = browser.createBrowserPane({window,WebContentsView,session});
  browser.getService=()=>pane;
  const context={sessionId:'review',permissionMode:'ask_approval'};
  const {tab_id}=await tool.execute({operation:'open',url:'http://127.0.0.1:'+server.address().port},context);
  const run=(operation,params={})=>tool.execute({operation,tab_id,...params},context);
  const inspect=params=>run('inspect',params);
  const wc=window.contentView.children[0].webContents;
  const fallback=await run('screenshot',{mode:'interactive'});
  assert.equal(fallback.image_available,false);
  assert.match(fallback.text,/Premium/);
  assert.doesNotMatch(fallback.text,/secretValue|Departure/);
  const read=await inspect({mode:'read'});
  assert.match(read.text,/Total \$129/);
  assert.ok(read.next_offset>0 && read.text.length<=8000);
  assert.match((await inspect({mode:'read',offset:read.next_offset})).text,/HiddenTail/);
  assert.match((await inspect({mode:'search',query:'HiddenTail'})).text,/HiddenTail/);
  assert.match((await inspect({mode:'table'})).text,/Departure \| 11 AM/);
  assert.match((await inspect({mode:'structure'})).text,/heading Booking/);
  const details=await inspect({section:'Details'});
  assert.match(details.text,/Custom tab/);
  assert.doesNotMatch(details.text,/Other|Pending/);
  async function act(query,operation='click',params={}) {
    const snap=await inspect({mode:'interactive',query});
    assert.match(snap.text,/^\[\d+\]/);
    return run(operation,{snapshot_id:snap.snapshot_id,ref:snap.text.match(/^\[(\d+)\]/)[1],...params});
  }
  await act('Note','type',{text:'Replaced'});
  assert.equal(await wc.executeJavaScript('document.querySelector("[contenteditable]").innerText'),'Replaced');
  await act('Custom tab');
  assert.match((await inspect({query:'Custom tab'})).text,/aria-selected=true/);
  await act('ShadowAction');
  assert.match((await inspect({query:'Shadow success'})).text,/Shadow success/);
  await act('FrameAction');
  assert.match((await inspect({query:'12345'})).text,/12345/);
  await wc.executeJavaScript("setTimeout(()=>document.querySelector('#result').textContent='Loaded later',350);true");
  assert.equal((await inspect({query:'Loaded later',wait_ms:2000})).timed_out,false);
  assert.equal((await inspect({query:'Missing',wait_ms:50})).timed_out,true);
  await wc.executeJavaScript("document.getElementById('host').scrollIntoView({block:'center'})");
  await inspect({});
  const edited=await run('scroll',{amount:-0.1});
  assert.equal(edited.observation_changed,true);
  const access=require('../src/main/attachmentAccess');
  const originalPolicy=access.getAttachmentPolicy;
  let shot;
  try {
    access.getAttachmentPolicy=async()=>({enabled:{image:true}});
    shot=await tool.execute({operation:'screenshot',tab_id,mode:'interactive'},
      {...context,engine:{modelId:'fixture-vision'}});
  } finally { access.getAttachmentPolicy=originalPolicy; }
  assert.match(shot.text,/Premium/);
  assert.ok(shot.image && shot.image_size.width && shot.snapshot_id);
  const {formatToolResult}=await import('../src/lib/toolResultFormatter.mjs');
  const formatted=formatToolResult(shot,'browser',{nativeTool:'browser'});
  assert.equal(formatted.content.filter(part=>part.type==='image_url').length,1);
  assert.ok(formatted.content[0].text.includes(shot.snapshot_id));
  assert.ok(formatted.content[0].text.includes('Premium'));
  assert.deepEqual(formatted.toolImages,[shot.screenshot_url]);
  assert.ok(shot.coordinate_clickable);
  await wc.executeJavaScript("document.getElementById('host').shadowRoot.querySelector('button').style.transform='translateX(35px)'");
  await assert.rejects(run('click',{x:10,y:10,screenshot_id:shot.screenshot_id}),/geometry/);
  pane.dispose();window.destroy();server.close();
  console.log('PASS browser text, AX, search, sections, actions, waits and vision');
  app.exit(0);
}).catch(error=>{ console.error(error); app.exit(1); });
