'use strict';
// Build first, then run with Electron under a display. Uses a controlled local
// API fixture; recurrence previews use the production schedule calculator.
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs/promises'), path=require('node:path'), os=require('node:os');
const esbuild=require('esbuild'), calc=require('../src/lib/scheduleCalc.cjs');
app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'task-features-ui-'));
 const window=new BrowserWindow({width:1440,height:1000,show:true,webPreferences:{preload:path.join(directory,'preload.cjs'),sandbox:false}});
 ipcMain.handle('fixture:schedule-preview',(_event,input)=>{
  const schedule=calc.normalizeSchedule(input.schedule,{timezone:input.timezone});
  let cursor=Date.now(); const occurrences=[];
  for(let i=0;i<3;i++){const next=calc.computeNextOccurrence(schedule,input.timezone,cursor);if(next==null)break;occurrences.push(next);cursor=next;}
  return {schedule,occurrences};
 });
 try {
  // BrowserWindow reads preload on navigation; the file is ready before load.
  await fs.writeFile(path.join(directory,'preload.cjs'),"const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('fixturePreview',input=>ipcRenderer.invoke('fixture:schedule-preview',input));");
  await esbuild.build({stdin:{resolveDir:process.cwd(),loader:'jsx',contents:`
   import React from 'react'; import {createRoot} from 'react-dom/client';
   import {ToastProvider} from 'react-toast-master';
   import TasksView from './src/components/scheduled-tasks/TasksView.jsx';
   const task={id:'a',name:'Local briefing',prompt:'Read the local notes.',timezone:'Asia/Shanghai',schedule:{type:'daily',atTime:'09:00',startAt:Date.now()-86400000},model:{kind:'local',modelPath:'/models/a.gguf'},fallback:[],missedPolicy:{policy:'until_next',graceHours:24,maxOverdueDays:7},permissionMode:'read_only',budget:null,enabled:true,revision:1,nextRunAt:Date.now()+3600000};
   let tasks=[task]; const listeners=new Set(); const calls={archive:0,restore:0,create:[],next:[]};window.calls=calls;
   const emit=task=>{for(const fn of listeners)fn({type:'task-updated',task:{...task}})};
   window.api={getCloudProviders:async()=>[{id:'openrouter',name:'OpenRouter',configured:true,category:'text'}],fetchCloudModels:async()=>({models:['anthropic/claude-test','vendor/model:variant']}),scheduledTasks:{
    list:async()=>structuredClone(tasks),history:async()=>({runs:[],total:0}),preview:input=>window.fixturePreview(input),
    onEvent:fn=>{listeners.add(fn);return()=>listeners.delete(fn)},
    archive:async id=>{calls.archive++;Object.assign(task,{archivedAt:Date.now(),enabled:false,nextRunAt:null});emit(task);return task},
    restore:async id=>{calls.restore++;Object.assign(task,{archivedAt:null,enabled:false,nextRunAt:null});emit(task);return task},
    pause:async()=>{task.enabled=false;emit(task)},resume:async()=>{task.enabled=true;task.nextRunAt=Date.now()+3600000;emit(task)},
    changeNext:async(id,input)=>{calls.next.push(input);task.nextRunAt+=3600000;emit(task)},
    create:async input=>{calls.create.push(input);const saved={...input,id:'created',revision:1,nextRunAt:Date.now()+3600000};tasks.push(saved);for(const fn of listeners)fn({type:'task-created',task:saved});return saved;},
    update:async(id,patch)=>{Object.assign(task,patch);emit(task)},delete:async()=>{},runNow:async()=>{},cancel:async()=>{},
   }};
   createRoot(document.getElementById('root')).render(<ToastProvider><TasksView models={[{id:'/models/a.gguf',name:'Local model'}]} projects={[]} /></ToastProvider>);
  `},bundle:true,outfile:path.join(directory,'fixture.js'),loader:{'.css':'css','.png':'dataurl'},define:{'process.env.NODE_ENV':'"test"'}});
  const assets=await fs.readdir(path.join(process.cwd(),'dist/assets'));
  await fs.copyFile(path.join(process.cwd(),'dist/assets',assets.find(name=>/^index-.*\.css$/.test(name))),path.join(directory,'app.css'));
  await fs.writeFile(path.join(directory,'index.html'),'<html data-theme="ayu-dark" data-theme-mode="dark" data-appearance="skeu"><head><link rel="stylesheet" href="app.css"><link rel="stylesheet" href="fixture.css"><style>html,body,#root{height:100%;margin:0}body{background:var(--surface);color:var(--text-primary)}</style></head><body><div id="root"></div><script src="fixture.js"></script></body></html>');
  await window.loadFile(path.join(directory,'index.html'));
  await window.webContents.executeJavaScript(`(async()=>{
   const wait=(ms=100)=>new Promise(resolve=>setTimeout(resolve,ms));
   const check=(value,label)=>{if(!value)throw new Error(label)};
   const button=label=>[...(document.querySelector('dialog[open]')??document).querySelectorAll('button')].find(node=>node.textContent.trim()===label);
   const field=label=>{const node=[...document.querySelectorAll('label')].find(node=>node.textContent.replace('*','').trim()===label);return node&&document.getElementById(node.htmlFor)};
   const set=(node,value)=>{Object.getOwnPropertyDescriptor(node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}))};
   const select=value=>{const node=[...document.querySelectorAll('dialog select')].find(node=>[...node.options].some(option=>option.value===value));check(node,'select '+value);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(node,value);node.dispatchEvent(new Event('change',{bubbles:true}))};
   const action=async label=>{document.querySelector('button[aria-label="Actions for Local briefing"]').click();await wait();const option=[...document.querySelectorAll('[role="option"]')].find(node=>node.textContent.trim()===label);check(option,'action '+label);option.click();await wait(200)};
   for(let i=0;i<50&&!document.querySelector('button[aria-label="Actions for Local briefing"]');i++)await wait();
   await action('Archive');check(window.calls.archive===1,'archive reaches API');check(!document.querySelector('button[aria-label="Actions for Local briefing"]'),'archived task hidden');
   document.querySelector('.tasks-filter[aria-label^="Archived"]').click();await wait();
   await action('Restore');check(window.calls.restore===1,'restore reaches API');
   document.querySelector('.tasks-filter[aria-label^="Paused"]').click();await wait();check(document.body.textContent.includes('Local briefing'),'restored task is paused');
   await action('Resume');document.querySelector('.tasks-filter[aria-label^="All"]').click();await wait();
   await action('Skip next run');check(window.calls.next[0].action==='skip','skip reaches API');
   await action('Snooze next run…');check(!!field('Delay (minutes)'),'snooze has its own dialog');set(field('Delay (minutes)'),'120');await wait();button('Snooze').click();await wait(250);check(window.calls.next[1].minutes===120,'custom snooze duration');
   await action('View details');await wait(400);check(document.querySelectorAll('.tasks-schedule-preview li').length===3,'details show next three runs');check(document.body.textContent.includes('Asia/Shanghai'),'details timezone');button('Close').click();await wait();
   button('Create task').click();await wait();check([...document.querySelectorAll('dialog select option')].some(option=>option.value==='Asia/Dhaka'&&option.textContent.includes('UTC+0600')),'timezone dropdown shows UTC offset');set(field('Task name'),'Monthly cleanup');set(field('Instructions'),'Summarize local changes.');check(field('Chat for each run').textContent.includes('new chat'),'default starts a new chat');select('same');await wait();check(document.querySelector('dialog').textContent.includes('previous conversation'),'same-chat explanation');select('/models/a.gguf');select('monthly');await wait();select('last_day');await wait();
   field('Time of day').scrollIntoView({block:'center'});await wait(400);check(document.querySelector('.tasks-schedule-preview').textContent.includes('Last day'),'monthly preview');
   const options=[...document.querySelectorAll('dialog summary')].find(node=>node.textContent.includes('More schedule options'));options.click();await wait();set(field('Multiple times per day (optional)'),'09:00, 18:00');set(field('Stop after occurrences (optional)'),'6');await wait(450);
   button('Create task').click();await wait(300);check(window.calls.create[0].schedule.monthMode==='last_day','monthly pattern saved');check(window.calls.create[0].schedule.times.length===2,'multiple times saved');check(window.calls.create[0].schedule.count===6,'end count saved');check(window.calls.create[0].chatMode==='same','same-chat choice saved');
   button('Create task').click();await wait();
   const choose=(label,value)=>{const trigger=field(label);const node=trigger.parentElement.querySelector('select');check(node,'native select '+label);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(node,value);node.dispatchEvent(new Event('change',{bubbles:true}))};
   set(field('Task name'),'Cloud briefing');set(field('Instructions'),'Summarize the news.');
   choose('Model provider','openrouter');await wait(200);
   const searchModel=async(label,query,expected)=>{field(label).scrollIntoView({block:'center'});field(label).click();await wait();const input=document.querySelector('input[placeholder="Search models…"]');check(input,'cloud model search input '+label);set(input,query);await wait();const results=[...document.querySelectorAll('[role="option"]')];check(results.length===1&&results[0].textContent.includes(expected),'cloud models filtered '+label);results[0].click();await wait()};
   await searchModel('Model','claude-test','anthropic/claude-test');
   choose('Fallback provider (optional)','openrouter');await wait(200);
   button('Create task').click();await wait();check(window.calls.create.length===1,'incomplete fallback blocks save');
   await searchModel('Fallback model (optional)','variant','vendor/model:variant');await wait();button('Create task').click();await wait(250);
   check(window.calls.create[1].model.kind==='cloud'&&window.calls.create[1].model.provider==='openrouter'&&window.calls.create[1].model.modelId==='anthropic/claude-test','primary cloud provider and model saved');
   check(window.calls.create[1].fallback[0].modelId==='vendor/model:variant','fallback cloud model saved with colon');
   button('Create task').click();await wait();select('weekly');await wait();check(!!field('Repeat every (weeks)'),'weekly fields');select('interval');await wait();check(!!field('Repeat every (minutes)'),'interval fields');select('after_completion');await wait(350);check(document.querySelector('.tasks-schedule-preview').textContent.includes('previous run finishes'),'completion-relative interval explained');select('file_change');await wait();check(!!field('File or folder (relative to workspace)'),'local file trigger path');check(!!field('Workspace to monitor'),'local file trigger workspace');select('interval');await wait();select('fixed');await wait();
   field('Repeat every (minutes)').scrollIntoView({block:'center'});await wait(450);check(document.querySelectorAll('.tasks-schedule-preview li').length===3,'interval preview resolves');
  })()`);
  await fs.writeFile('/tmp/task-features-editor.png',(await window.webContents.capturePage()).toPNG());
  await window.webContents.executeJavaScript(`document.querySelector('dialog[open] button[aria-label="Close editor"]').click()`);
  await new Promise(resolve=>setTimeout(resolve,120));
  await window.webContents.executeJavaScript(`document.querySelector('button[aria-label="Actions for Local briefing"]').click()`);
  await new Promise(resolve=>setTimeout(resolve,120));
  await fs.writeFile('/tmp/task-features-menu.png',(await window.webContents.capturePage()).toPNG());
  await window.webContents.executeJavaScript(`document.documentElement.dataset.appearance='flat';document.querySelector('button[aria-label="Actions for Local briefing"]').click()`);
  window.setSize(760,900);
  await new Promise(resolve=>setTimeout(resolve,150));
  await window.webContents.executeJavaScript(`(() => { const page=document.querySelector('.tasks-page');if(page.scrollWidth>page.clientWidth+1)throw new Error('Narrow tasks page overflows'); })()`);
  await fs.writeFile('/tmp/task-features-flat-narrow.png',(await window.webContents.capturePage()).toPNG());
  console.log('Task features UI passed: archive/restore, skip/snooze, details preview, monthly multi-time/count save, weekly and interval fields.');
 } catch(error) {
  await fs.writeFile('/tmp/task-features-failure.png',(await window.webContents.capturePage()).toPNG());
  throw error;
 } finally {window.destroy();ipcMain.removeHandler('fixture:schedule-preview');await fs.rm(directory,{recursive:true,force:true});}
}).then(()=>app.quit()).catch(error=>{console.error(error);app.exit(1)});
