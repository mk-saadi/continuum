// Build first; checks the real tab provider and full production CSS.
const { chromium } = require('playwright');
const esbuild = require('esbuild');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
(async () => {
 const dir = await fs.mkdtemp('/tmp/continuum-tabbar-');
 const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome' });
 try {
  await esbuild.build({ stdin: { contents: `
   import React from 'react'; import {createRoot} from 'react-dom/client';
   import TabBar from './src/components/TabBar.jsx';
   import {setTabHibernated} from './src/lib/tabHibernationState.mjs';
   window.hibernateTab=setTabHibernated;
   import {Titlebar} from './src/components/main-app/Titlebar.jsx';
   import Header from './src/components/main-app/Header.jsx';
   import {UIStateProvider} from './src/context/UIStateContext.jsx';
   import {TabProvider,useTabs} from './src/context/TabContext.jsx';
   import {applyTheme} from './src/lib/themes.mjs';
   const tabs=Array.from({length:12},(_,i)=>({id:'t'+i,sessionId:'s'+i,title:i===0?'A project with a longer title':'Conversation '+i,modelId:'',projectId:i===0?'p':null,view:i===0?'project':'chat',saved:false,status:'idle'}));
   localStorage.setItem('continuum_open_tabs',JSON.stringify({tabs,activeTabId:'t0'}));
   window.memoryPalace={getAllSessions:async()=>[{sessions:tabs.map(t=>({id:t.sessionId}))}]};
   window.windowActions=[]; window.windowAPI={minimize:()=>window.windowActions.push('minimize'),maximize:()=>window.windowActions.push('maximize'),close:()=>window.windowActions.push('close')};
   window.chatAPI={onStreamStatus:fn=>{window.emitStatus=fn;return()=>{}}};
   window.scope=(theme,style)=>{applyTheme(document.documentElement,theme);Object.assign(document.documentElement.dataset,{appearance:style,style});};
   function Fixture(){window.tabs=useTabs();return <div className="sk-app sk-app-window flex flex-col h-full w-full overflow-hidden"><Titlebar><TabBar projects={[{id:'p',name:'A project with a longer title',root_path:'/home/user/continuum'}]}/></Titlebar><Header modelName="Example model" palace={{totalTokens:0}} /></div>;}
   createRoot(document.getElementById('root')).render(<TabProvider><UIStateProvider><Fixture/></UIStateProvider></TabProvider>);
  `, resolveDir:process.cwd(), loader:'jsx' }, bundle:true, jsx:'automatic', loader:{'.png':'dataurl'}, outfile:path.join(dir,'fixture.js') });
  const assets=path.resolve('dist/assets');
  const css=(await fs.readdir(assets)).filter(n=>/^(index|App)-.*\.css$/.test(n));
  await fs.writeFile(path.join(dir,'index.html'),`<html><head>${css.map(n=>`<link rel="stylesheet" href="${pathToFileURL(path.join(assets,n)).href}">`).join('')}</head><body style="margin:0;background:var(--chat-canvas)"><div id="root"></div><script src="fixture.js"></script></body></html>`);
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  for(const width of [450,800,1280])for(const theme of ['light','dark'])for(const style of ['flat','skeu']){
   await page.setViewportSize({width,height:200});await page.goto(pathToFileURL(path.join(dir,'index.html')).href);
   await page.waitForSelector('.app-page-tab');await page.evaluate(({theme,style})=>window.scope(theme,style),{theme,style});
   await page.waitForTimeout(160);
   await page.evaluate(()=>window.emitStatus({sessionId:'s1',status:'idle',completed:true}));
   await page.waitForSelector('[data-tab-id="t1"] [aria-label="Unread response"]');
   await page.evaluate(()=>window.tabs.activateTab('t1'));
   await page.waitForFunction(()=>!document.querySelector('[data-tab-id="t1"] [aria-label="Unread response"]'));
   await page.evaluate(()=>window.tabs.activateTab('t0'));
   const iconBefore=await page.locator('[data-tab-id="t1"] .material-tab-label svg').evaluate(e=>e.outerHTML);
   await page.evaluate(()=>window.hibernateTab('t1',true));
   await page.waitForSelector('[data-tab-id="t1"][data-hibernated="true"]');
   assert.match(await page.locator('[data-tab-id="t1"] .material-tab-label').getAttribute('aria-label'),/Hibernating/);
   assert.equal(await page.locator('[data-tab-id="t1"] .material-tab-label svg').evaluate(e=>e.outerHTML),iconBefore,'hibernation keeps the existing icon');
   assert.equal(await page.locator('[data-tab-id="t1"] .material-tab-label').evaluate(e=>{const probe=document.createElement('span');probe.style.color='var(--text-muted)';document.body.append(probe);const expected=getComputedStyle(probe).color;probe.remove();return getComputedStyle(e).color===expected;}),true,'hibernated label uses the theme muted color');
   await page.locator('[data-tab-id="t1"] .material-tab-label').hover();
   await page.waitForFunction(()=>document.querySelector('[role="tooltip"]')?.textContent.includes('Hibernating'));
   if(width===1280&&theme==='dark'&&style==='flat')await page.screenshot({path:'/tmp/continuum-hibernating-tabs.png'});
   await page.locator('[data-tab-id="t1"] .material-tab-label').click();
   await page.waitForSelector('[data-tab-id="t1"][data-hibernated="false"]');
   await page.evaluate(()=>{window.hibernateTab('t1',false);window.tabs.activateTab('t0');});


   await page.locator('[data-tab-id="t0"] .material-tab-label').hover();
   await page.waitForSelector('[role="tooltip"] .tab-hover-card');
   assert.match(await page.locator('[role="tooltip"]').innerText(), /A project with a longer title/);
   assert.match(await page.locator('[role="tooltip"]').innerText(), /Workspace overview/);
   assert.match(await page.locator('[role="tooltip"]').innerText(), /\/home\/user\/continuum/);
   await page.mouse.move(0,190);
   await page.waitForSelector('[role="tooltip"]', {state:'detached'});
   const state=await page.evaluate(()=>{
    const tab=document.querySelector('.app-page-tab[data-active=true]'), bar=document.querySelector('.app-tabbar');
    const css=getComputedStyle(tab),bounds=bar.getBoundingClientRect();
    const barCss=getComputedStyle(bar);
    const newButton=document.querySelector('.app-new-tab'), newBounds=newButton.getBoundingClientRect();
    const underline=getComputedStyle(tab,'::after');
    return {newSize:[newBounds.width,newBounds.height],newRadius:getComputedStyle(newButton).borderRadius,underlineHeight:underline.height,underlineOpacity:underline.opacity,dividerExposed:document.querySelector(".app-tab-strip").getBoundingClientRect().bottom<=bounds.bottom,headerBelow:document.querySelector(".chat-header").getBoundingClientRect().top>=bounds.bottom,borderWidth:barCss.borderBottomWidth,borderStyle:barCss.borderBottomStyle,borderColor:barCss.borderBottomColor,image:css.backgroundImage,shadow:css.boxShadow,height:bounds.height,overflow:document.querySelector('nav').scrollWidth>document.querySelector('nav').clientWidth,controls:[...bar.querySelectorAll('button')].every(e=>{const r=e.getBoundingClientRect();return r.top>=bounds.top&&r.bottom<=bounds.bottom;})};
   });
   assert.deepEqual(state.newSize,[28,28]);assert.equal(state.newRadius,"9999px");assert.equal(state.underlineHeight,"1px");assert.equal(state.underlineOpacity,"0.7");
   assert(state.dividerExposed,"tab strip covers the full-width divider");assert(state.headerBelow,"header overlaps divider");
   assert.equal(state.borderWidth,"0px");
   const chrome=await page.evaluate(()=>{
    const title=document.querySelector('.app-titlebar'), controls=document.querySelector('.app-window-controls'), drag=document.querySelector('.app-titlebar-drag-space');
    return {border:getComputedStyle(title).borderBottomWidth,titleWidth:title.getBoundingClientRect().width,height:title.getBoundingClientRect().height,right:controls.getBoundingClientRect().right,width:innerWidth,dragWidth:drag.getBoundingClientRect().width,drag:getComputedStyle(drag).webkitAppRegion,tabs:getComputedStyle(document.querySelector('.app-tab-strip')).webkitAppRegion,text:title.textContent};
   });
   assert.equal(chrome.border,"1px");assert.equal(chrome.titleWidth,chrome.width);assert.equal(chrome.height,36);assert.equal(chrome.right,chrome.width);assert(chrome.dragWidth>=24);assert.equal(chrome.drag,'drag');assert.equal(chrome.tabs,'no-drag');assert(!chrome.text.includes('Continuum'));
   for(const name of ['Minimize','Maximize / Restore','Close'])await page.getByRole('button',{name,exact:true}).click();
   assert.deepEqual(await page.evaluate(()=>window.windowActions),['minimize','maximize','close']);
   assert.equal(state.height,35);assert(state.controls,'controls clipped vertically');assert(state.overflow);
   assert.equal(state.image==='none',style==='flat');assert.equal(state.shadow==='none',style==='flat');
   await page.screenshot({path:path.join(dir,`${width}-${theme}-${style}.png`)});
   await page.locator('[data-tab-id="t1"] .material-tab-label').click();assert.equal(await page.evaluate(()=>window.tabs.activeTabId),'t1');
   await page.getByRole('button',{name:/^App pages:/}).click();
   assert.equal(await page.getByRole('option').count(),3);
   await page.screenshot({path:path.join(dir,`${width}-${theme}-${style}-pages.png`)});
   for(const name of ['Tasks','Engine','Models'])assert.equal(await page.getByRole('option',{name,exact:true}).locator('svg').count(),1);
   await page.getByRole('option',{name:'Engine',exact:true}).click();assert.equal(await page.evaluate(()=>window.tabs.utilityPage),'engine');
   assert.equal(await page.locator('.app-page-tab[data-active=true]').count(),0);
   await page.locator('[data-tab-id="t1"] .material-tab-label').click();
   await page.locator('[data-tab-id="t1"] .material-tab-close').click();assert.equal(await page.locator('[data-tab-id="t1"]').count(),0);
   await page.getByRole('button',{name:'New chat tab',exact:true}).click();assert.equal(await page.locator('.app-page-tab').count(),12);
   await page.keyboard.press('Control+Tab');
   const active=await page.evaluate(()=>window.tabs.activeTabId);assert(active);
   const nav=page.locator('nav');await nav.hover();await page.mouse.wheel(0,-4000);await page.waitForTimeout(100);
   assert.equal(await nav.evaluate(e=>e.scrollLeft),0);
   const data=await page.evaluateHandle(()=>new DataTransfer());
   await page.locator('[data-tab-id="t0"]').dispatchEvent('dragstart',{dataTransfer:data});
   await page.locator('[data-tab-id="t2"]').dispatchEvent('dragover',{dataTransfer:data,clientX:500});
   await page.locator('[data-tab-id="t2"]').dispatchEvent('drop',{dataTransfer:data,clientX:500});
   assert.notEqual(await page.evaluate(()=>window.tabs.tabs[0].id),'t0');
  }
  assert.deepEqual(errors,[]);console.log('PASS: Flat/Skeu light/dark at 450/800/1280; materials, geometry, switching, close/new, utility, shortcut, scroll and reorder. Screenshots: '+dir);
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
