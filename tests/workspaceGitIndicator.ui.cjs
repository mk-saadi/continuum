const { app, BrowserWindow } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const dir = await fs.mkdtemp('/tmp/composer-git-ui-');
  const win = new BrowserWindow({ width: 1000, height: 650, show: true, webPreferences: { sandbox: true } });
  try {
    await require('esbuild').build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
      import React, {useState} from 'react'; import {createRoot} from 'react-dom/client';
      import ChatInputBar from './src/components/ChatInputBar';
      import {themes, applyTheme} from './src/lib/themes.mjs';
      window.themes=themes; window.reads=[];
      window.api={getWorkspaceGitSummary:async id=>{window.reads.push(id);return id==='none'?{available:false}:{available:true,root:'/projects/demo',branch:id==='long'?'feature/a-very-long-branch-name-that-must-truncate':id,changed:3,staged:1,unstaged:1,untracked:1,conflicts:0,ahead:2,behind:0}}};
      window.setTheme=(theme,style)=>{applyTheme(document.documentElement,theme);Object.assign(document.documentElement.dataset,{style,appearance:style});};
      function Fixture(){const [project,setProject]=useState('main');const [active,setActive]=useState(true);window.setProject=setProject;window.setActive=setActive;
        return <div className="modern-composer material-chat-composer sk-composer" style={{position:'absolute',bottom:30,left:20,right:20,padding:14}}><ChatInputBar modernComposer modelId="fixture-model" sessionId="fixture" gitProjectId={project} gitActive={active} canSubmit={false}/></div>}
      createRoot(document.getElementById('root')).render(<Fixture/>);
    `}, bundle: true, loader: { '.png': 'dataurl' }, outfile: path.join(dir, 'fixture.js'), define: { 'process.env.NODE_ENV': '"test"' } });
    const assets = path.resolve('dist/assets');
    const styles = (await fs.readdir(assets)).filter(s => s.endsWith('.css'));
    await fs.writeFile(path.join(dir,'index.html'),`<html><head>${styles.map(s=>`<link rel="stylesheet" href="${pathToFileURL(path.join(assets,s)).href}">`).join('')}<link rel="stylesheet" href="fixture.css"></head><body style="background:var(--surface);margin:0"><div id="root"></div><script src="fixture.js"></script></body></html>`);
    await win.loadFile(path.join(dir,'index.html'));
    console.log(await win.webContents.executeJavaScript(`(async()=>{
      const tick=()=>new Promise(r=>setTimeout(r,50));const check=(v,m)=>{if(!v)throw Error(m)};
      for(let i=0;i<100&&!document.querySelector('.composer-git-trigger');i++)await tick();
      for(const theme of window.themes)for(const style of ['flat','skeu']){
        window.setTheme(theme.id,style);await tick();
        const trigger=document.querySelector('.composer-git-trigger');check(trigger.textContent.includes('3 changed'),'changed count');
        trigger.click();await tick();const panel=document.querySelector('.composer-git-popover');
        check(panel.matches(':popover-open'),'popover opens '+theme.id+'/'+style);
        check(panel.textContent.includes('/projects/demo')&&panel.textContent.includes('Ahead'),'details');
        const b=panel.getBoundingClientRect();check(b.left>=0&&b.top>=0&&b.right<=innerWidth&&b.bottom<=innerHeight,'popover bounds '+theme.id+'/'+style);
        check(getComputedStyle(panel).color!==getComputedStyle(panel).backgroundColor,'readable theme tokens');
        check(!trigger.hasAttribute('title'),'no native Git tooltip');
        const settingsButton=document.querySelector('.composer-settings-trigger');settingsButton.click();await tick();
        const settings=document.querySelector('[aria-label="Run Settings"]');check(settings,'settings popover present');
        const gitStyle=getComputedStyle(panel),settingsStyle=getComputedStyle(settings);
        for(const property of ['backgroundImage','backgroundColor','borderRadius','borderTopColor','boxShadow','backdropFilter'])check(gitStyle[property]===settingsStyle[property],'matching '+property+' '+theme.id+'/'+style);
        settingsButton.click();await tick();
        panel.hidePopover();await tick();check(trigger.getAttribute('aria-expanded')==='false','expanded state');
      }
      window.setActive(false);await tick();const before=window.reads.length;dispatchEvent(new Event('focus'));await tick();check(window.reads.length===before,'inactive chat pauses reads');
      window.setActive(true);window.setProject('none');await tick();await tick();check(!document.querySelector('.composer-git-trigger'),'non repo hidden');
      window.setProject(null);await tick();check(!document.querySelector('.composer-git-trigger'),'casual hidden');
      window.setProject('long');await tick();await tick();check(document.querySelector('.composer-git-trigger').textContent.includes('feature/'),'new workspace scoped');
      return 'PASS: all '+window.themes.length+' themes in Flat/Skeu, popover bounds, details, inactive pause, no-repo/casual hiding, workspace switching';
    })()`));
    win.setSize(360,650);
    await new Promise(r=>setTimeout(r,150));
    console.log(await win.webContents.executeJavaScript(`(()=>{const button=document.querySelector('.composer-git-trigger');const send=document.querySelector('[aria-label="Send"]');const a=button.getBoundingClientRect(),b=send.getBoundingClientRect();if(a.right>b.left||a.width<30)throw Error('Narrow composer overlap');button.click();return 'PASS: narrow composer keeps branch and Send visible';})()`));
    await win.webContents.executeJavaScript(`window.setTheme('dark','skeu');`);
    await fs.writeFile('/tmp/workspace-git-skeu-dark.png',(await win.webContents.capturePage()).toPNG());
    win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    await new Promise(r=>setTimeout(r,50));
    if(await win.webContents.executeJavaScript(`!!document.querySelector(':popover-open')`))throw Error('Escape did not dismiss');
    console.log('PASS: Escape dismisses details');
    win.setSize(1000,650);
    for (const theme of ['light','dark']) for (const style of ['flat','skeu']) {
      await win.webContents.executeJavaScript(`window.setTheme('${theme}','${style}');window.setProject('main');`);
      await new Promise(r=>setTimeout(r,150));
      await win.webContents.executeJavaScript(`const p=document.querySelector('.composer-git-popover');if(!p.matches(':popover-open'))document.querySelector('.composer-git-trigger').click();`);
      await new Promise(r=>setTimeout(r,250));
      await fs.writeFile(`/tmp/workspace-git-${style}-${theme}.png`,(await win.webContents.capturePage()).toPNG());
    }

  } finally { win.destroy(); await fs.rm(dir,{recursive:true,force:true}); }
}).then(()=>app.quit()).catch(error=>{console.error(error);app.exit(1)});
