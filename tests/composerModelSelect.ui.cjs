const { chromium } = require('playwright');
const esbuild = require('esbuild');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
(async () => {
 const dir = await fs.mkdtemp('/tmp/continuum-composer-model-');
 const browser = await chromium.launch({headless:true, executablePath:'/usr/bin/google-chrome'});
 try {
  await esbuild.build({stdin:{contents:`
   import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
   import ComposerModelSelect from './src/components/ComposerModelSelect.jsx';
   import Header from './src/components/main-app/Header.jsx';
   import {UIStateProvider,useModalState} from './src/context/UIStateContext.jsx';
   import {applyTheme} from './src/lib/themes.mjs';
   localStorage.setItem('cloud-model-favorites',JSON.stringify({p:['vendor/favorite-model']}));
   window.calls=[];function Observer(){window.modalState=useModalState();return null;}
   function Fixture(){const [id,setId]=useState('/models/Cyber-Frost-35B-NVFP4-Small.gguf');const [loadedPath,setLoaded]=useState(null);
    window.setId=setId;
    return <UIStateProvider><Observer/><Header palace={{totalTokens:0}}/><div className="modern-composer" style={{position:'absolute',bottom:20,left:20,width:300}}><div className="modern-composer-toolbar">
    <ComposerModelSelect modelId={id} models={[{id:'/models/Cyber-Frost-35B-NVFP4-Small.gguf',name:'Cyber Frost 35B NVFP4 Small'},{id:'/models/Second-model.gguf',name:'Second model'}]}
    cloudProviders={[{id:'p',name:'Provider',configured:true},{id:'off',configured:false}]} engines={loadedPath?[{modelPath:loadedPath,isLoaded:true}]:[]} engineRunning={id===loadedPath} contextStatus={id===loadedPath?'ready':'idle'}
    onSelectModel={value=>{window.calls.push(['select',value]);setId(value)}}
    onLoadModel={async value=>{window.calls.push(['load',value]);setLoaded(value)}}
    onUnloadModel={async value=>{window.calls.push(['unload',value]);setLoaded(null)}}/>
    </div></div></UIStateProvider>;
   }
   applyTheme(document.documentElement,'dark');Object.assign(document.documentElement.dataset,{appearance:'skeu',style:'skeu'});
   createRoot(document.getElementById('root')).render(<Fixture/>);
  `,resolveDir:process.cwd(),loader:'jsx'},bundle:true,jsx:'automatic',loader:{'.png':'dataurl'},outfile:path.join(dir,'fixture.js')});
  const assets=path.resolve('dist/assets');const css=(await fs.readdir(assets)).filter(n=>/^(index|App)-.*\.css$/.test(n));
  await fs.writeFile(path.join(dir,'index.html'),`<html><head>${css.map(n=>`<link rel="stylesheet" href="${pathToFileURL(path.join(assets,n)).href}">`).join('')}</head><body style="background:#10151b"><div id="root"></div><script src="fixture.js"></script></body></html>`);
  const page=await browser.newPage({viewport:{width:800,height:600}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(path.join(dir,'index.html')).href);
  const trigger=page.getByRole('button',{name:'Select model',exact:true});
  await trigger.waitFor();assert.equal(await trigger.innerText(),'Cyber Frost 35B');
  assert.equal(await page.locator('.chat-header [aria-label="Select or load model"]').count(),0);
  assert.equal(await trigger.locator('svg').count(),0);
  await trigger.click();assert.equal(await page.getByRole('option').count(),3);
  await page.getByText('Local models',{exact:true}).waitFor();await page.getByText('Cloud favorites',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Load model',exact:true}).click();
  await page.getByRole('button',{name:'Unload model',exact:true}).waitFor();
  await page.getByRole('button',{name:'Unload model',exact:true}).click();
  await page.getByRole('button',{name:'Load model',exact:true}).waitFor();
  await page.getByRole('option',{name:'Second model',exact:true}).click();
  await page.waitForFunction(()=>window.calls.some(call=>call[0]==='load'&&call[1]==='/models/Second-model.gguf'));
  await trigger.click();await page.getByRole('option',{name:'Second model',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.calls.filter(call=>call[0]==='load').length),2,'Already loaded selections must not reload');
  await trigger.click();await page.getByRole('option',{name:/Favorite Model/}).click();
  assert.equal(await trigger.innerText(),'Favorite Model');await trigger.click();
  assert.equal(await page.getByRole('button',{name:'Load model',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Unload model',exact:true}).count(),0);
  await page.keyboard.press('Escape');await trigger.focus();await page.keyboard.press('Enter');
  await page.getByRole('option').first().waitFor();await page.keyboard.press('End');await page.keyboard.press('Enter');
  await page.evaluate(()=>{localStorage.setItem('cloud-model-favorites',JSON.stringify({p:['vendor/new-favorite'],off:['hidden']}));window.dispatchEvent(new Event('cloud-model-favorites-changed'));});
  await trigger.click();assert.equal(await page.getByRole('option',{name:/New Favorite/}).count(),1);assert.equal(await page.getByRole('option',{name:/Hidden/}).count(),0);
  await page.screenshot({path:path.join(dir,'dropdown.png')});
  await page.getByRole('button',{name:'All models…',exact:true}).click();
  assert.equal(await page.getByRole('listbox').count(),0);
  await page.waitForFunction(()=>window.modalState?.modelSelectorOpen===true);
  const calls=await page.evaluate(()=>window.calls);assert.equal(calls[0][0],'load');assert.equal(calls[1][0],'unload');assert.equal(calls[2][0],'select');assert.equal(calls.filter(call=>call[0]==='load').length,2);
  assert.deepEqual(errors,[]);console.log('PASS: compact labels, local and favorite cloud selection, local load/unload, cloud action hiding, live favorites, keyboard, footer. Screenshot: '+dir);
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
