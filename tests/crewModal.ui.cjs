// env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron --no-sandbox tests/crewModal.ui.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const assert = require('node:assert/strict');
app.disableHardwareAcceleration();
app.on('window-all-closed', event => event.preventDefault());
app.whenReady().then(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'crew-modal-'));
  const window = new BrowserWindow({ show: true, width: 1100, height: 850, webPreferences: { contextIsolation: false } });
  try {
    await require('esbuild').build({ stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
      import React from 'react'; import { createRoot } from 'react-dom/client';
      import CrewModal from './src/components/chat/CrewModal';
      import ToolEventCard from './src/components/chat/ToolEventCard';
      const data = { found:true, active:true, run:{status:'running',tool_calls:3,max_tool_calls:10}, objective:'Inspect then review', messages:[{id:1,sender:'reader',recipient:'lead',body:'Independent evidence',status:'delivered'}], member_sessions:[{name:'reader',child_session_id:'child',status:'running'}], members:[{name:'reader',profile:'research'}],
        tasks:[{id:'one',plan_step_id:12,plan_step_position:2,plan_step_description:'Fix parser',member_status:'finished',member_note:'Focused tests passed.',description:'Inspect source',status:'running',owner:'reader',dependencies:[],child_session_id:'child',worker_status:'running'},
          {id:'two',description:'Review findings',status:'pending',dependencies:['one'],ready:false}], activity:[{id:'error',tool:'spawn_sub_agent',status:'error',error:'Earlier dispatch rejected'}] };
      window.calls=0; window.sleepMember=()=>{data.member_sessions[0].waiting_for_message=true;data.tasks[0].completion_blocker='waiting_for_message';}; window.wakeMember=()=>{data.member_sessions[0].waiting_for_message=false;delete data.tasks[0].completion_blocker;}; window.updateCrew=()=>{data.tasks[0].status='completed'; data.tasks[1].ready=true;};
      window.api={messageCrew:async(id,recipient,message)=>{window.sent={recipient,message};data.messages.push({id:2,sender:'lead',recipient,body:message,status:'queued'});return {success:true}},cancelCrew:async(id,taskId)=>{window.stopped=taskId??'all'; if(taskId){data.tasks.find(t=>t.id===taskId).status='blocked';}else{data.run.status='cancelled';data.tasks.forEach(t=>{if(t.status!=='completed')t.status='blocked'})}},getCrewSnapshot:async()=>{window.calls++;return structuredClone(data)},getChildTranscript:async()=>({found:false})};
      const root=createRoot(document.getElementById('root')); window.closeCrew=()=>root.unmount();
      window.renderCrewCard=()=>{data.run.status='running';return createRoot(document.getElementById('root')).render(<ToolEventCard defaultExpanded step={{id:'crew-card',type:'tool_call',toolName:'manage_crew',serverName:'native',status:'complete',args:{operation:'dispatch',name:'reader',task_id:'one'},result:{crew_id:'crew',success:true}}}/>);};
      root.render(<CrewModal crewId="crew" onClose={()=>root.unmount()}/>);
    ` }, bundle: true, outfile: path.join(directory, 'test.js'), define: { 'process.env.NODE_ENV': '"test"' }, loader: { '.svg':'dataurl', '.png':'dataurl', '.woff2':'dataurl' } });
    const { pathToFileURL } = require('node:url');
    let styles = '';
    try { for (const file of await fs.readdir('dist/assets')) if (file.endsWith('.css')) styles += `<link rel="stylesheet" href="${pathToFileURL(path.resolve('dist/assets', file)).href}">`; } catch { /* UI behavior can also run without a production build. */ }
    await fs.writeFile(path.join(directory, 'test.html'), `${styles}<div id="root"></div><script src="test.js"></script>`);
    await window.loadFile(path.join(directory, 'test.html'));
    const wait = async predicate => { for (let i=0; i<60; i++) { if (await window.webContents.executeJavaScript(predicate)) return; await new Promise(resolve=>setTimeout(resolve,100)); } throw Error('UI condition timed out: '+predicate); };
    await wait('document.body.textContent.includes("Waiting for prerequisites")');
    assert.ok(await window.webContents.executeJavaScript("document.body.textContent.includes('Main plan · step 2: Fix parser')"));
    assert.ok(await window.webContents.executeJavaScript("document.body.textContent.includes('Finished · awaiting lead verification')"));
    const fixedBounds = await window.webContents.executeJavaScript('(()=>{const r=document.querySelector(".crew-modal").getBoundingClientRect();return {height:r.height,top:r.top}})()');
    for (const tab of ['Members','Messages','Activity','Tasks']) {
      await window.webContents.executeJavaScript(`[...document.querySelectorAll('.crew-tabs button')].find(b=>b.textContent.startsWith(${JSON.stringify(tab)})).click()`);
      const bounds=await window.webContents.executeJavaScript('(()=>{const r=document.querySelector(".crew-modal").getBoundingClientRect();return {height:r.height,top:r.top}})()');
      assert.deepEqual(bounds,fixedBounds,'tab switching keeps the same dialog bounds');
    }
    await window.webContents.executeJavaScript('document.querySelector(".crew-task-details").open=true');
    assert.equal(await window.webContents.executeJavaScript('document.querySelector(".crew-modal").getBoundingClientRect().height'),fixedBounds.height,'expanding task details keeps fixed height');
    await window.webContents.executeJavaScript('document.querySelector(".crew-task-details").open=false');

    assert.ok(await window.webContents.executeJavaScript('document.querySelector("dialog").open'));
    await window.webContents.executeJavaScript('[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent.startsWith("Activity")).click()');
    assert.ok(await window.webContents.executeJavaScript('document.body.textContent.includes("Earlier dispatch rejected")'));
    await window.webContents.executeJavaScript('[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent.startsWith("Messages")).click()');
    assert.ok(await window.webContents.executeJavaScript('document.body.textContent.includes("Independent evidence")'));
    await window.webContents.executeJavaScript(`(()=>{const input=document.querySelector('input[aria-label="Crew message"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Check the edge case');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await wait('!document.querySelector("form button[type=submit]").disabled');
    await window.webContents.executeJavaScript('document.querySelector("form").requestSubmit()');
    await wait('window.sent?.message === "Check the edge case"');
    assert.ok(await window.webContents.executeJavaScript('document.querySelector("form button[aria-haspopup]") !== null'));
    await window.webContents.executeJavaScript('[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent.startsWith("Tasks")).click()');
    await window.webContents.executeJavaScript('window.sleepMember()');
    await wait('document.body.textContent.includes("Waiting for message") && document.body.textContent.includes("assignment unfinished")');
    await window.webContents.executeJavaScript('window.wakeMember()');
    for (const style of ['flat','neumorphism','skeu']) {
      await window.webContents.executeJavaScript(`document.documentElement.dataset.appearance=${JSON.stringify(style)}; document.documentElement.dataset.themeMode='dark'; document.documentElement.dataset.theme='ayu-dark'`);
      await new Promise(resolve=>setTimeout(resolve,150));
      const geometry = await window.webContents.executeJavaScript('(()=>{const r=document.querySelector("dialog").getBoundingClientRect();return {width:r.width,height:r.height,top:r.top,left:r.left}})()');
      assert.ok(geometry.width > 500 && geometry.width <= 1100 && geometry.height <= 850 && geometry.top >= 0 && geometry.left >= 0, style+' modal fits viewport '+JSON.stringify(geometry));
    }
    await wait('document.body.textContent.includes("Waiting for prerequisites")');
    await new Promise(resolve=>setTimeout(resolve,200));
    await fs.writeFile('/tmp/continuum-crew-modal.png', (await window.webContents.capturePage()).toPNG());
    assert.ok(await window.webContents.executeJavaScript('document.body.textContent.includes("Shared tool budget: 3 / 10")'));
    await window.webContents.executeJavaScript('[...document.querySelectorAll("button")].find(b=>b.textContent==="Stop worker").click()');
    await wait('window.stopped === "one" && document.body.textContent.includes("Blocked")');
    await window.webContents.executeJavaScript('window.updateCrew()');
    await wait('document.body.textContent.includes("1 of 2 tasks completed") && document.body.textContent.includes("Ready")');
    await window.webContents.executeJavaScript('[...document.querySelectorAll("button")].find(b=>b.textContent==="View worker").click()');
    await wait('document.querySelectorAll("dialog[open]").length===2');
    await wait('document.body.textContent.includes("No live or saved transcript")');
    assert.ok(await window.webContents.executeJavaScript('document.body.textContent.includes("Crew member · reader")'));
    assert.ok(await window.webContents.executeJavaScript('!document.body.textContent.includes("Execution interrupted")'));
    await window.webContents.executeJavaScript('[...document.querySelectorAll("dialog[open]")].at(-1).querySelector("button").click()');
    await wait('document.querySelectorAll("dialog[open]").length===1');
    await window.webContents.executeJavaScript('[...document.querySelectorAll("button")].find(b=>b.textContent==="Stop Crew").click()');
    await wait('window.stopped === "all" && document.body.textContent.includes("Stopped")');
    await window.webContents.executeJavaScript('window.closeCrew()');
    const calls = await window.webContents.executeJavaScript('window.calls');
    await new Promise(resolve=>setTimeout(resolve,1200));
    assert.equal(await window.webContents.executeJavaScript('window.calls'), calls, 'polling stops on unmount');
    await window.webContents.executeJavaScript('window.renderCrewCard()');
    await wait('document.body.textContent.includes("Manage Crew") && document.body.textContent.includes("Dispatch worker · reader")');
    assert.ok(await window.webContents.executeJavaScript(`document.querySelector('[aria-label="Recorded Crew progress"]') !== null`));
    assert.equal(await window.webContents.executeJavaScript(`document.querySelectorAll('.tool-detail-actions button[aria-label="Show Crew activity"]').length`),1);
    await window.webContents.executeJavaScript(`document.querySelector('.tool-detail-actions button[aria-label="Show Crew activity"]').click()`);
    await wait('document.querySelector("dialog[open]") !== null');
    await window.setSize(560,780);
    await window.webContents.executeJavaScript('[...document.querySelectorAll(".crew-tabs button")].find(b=>b.textContent.startsWith("Messages")).click()');
    await new Promise(resolve=>setTimeout(resolve,200));
    await fs.writeFile('/tmp/continuum-crew-messages.png',(await window.webContents.capturePage()).toPNG());
    assert.ok(await window.webContents.executeJavaScript('document.querySelector(".crew-modal").getBoundingClientRect().width <= innerWidth'));
    console.log('Crew modal: live state, dependency readiness, errors, worker details and cleanup passed.');
  } catch (error) { console.error(error); process.exitCode=1; }
  finally { window.destroy(); await fs.rm(directory,{recursive:true,force:true}); app.exit(process.exitCode||0); }
});
