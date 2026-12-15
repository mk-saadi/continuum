'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const SITE_WARNING_BYTES = 500 * 1024 * 1024;
const PROFILE_WARNING_BYTES = 1024 * 1024 * 1024;
const SITE_DATA = ['backgroundFetch','cookies','fileSystems','indexedDB','localStorage','serviceWorkers','webSQL'];
const STORES = ['cookies','filesystem','indexdb','localstorage','serviceworkers','cachestorage'];

function originOf(value) {
  try { const url = new URL(value); return ['https:','http:'].includes(url.protocol) && !url.username && !url.password ? url.origin : null; } catch { return null; }
}
async function diskUsage(root) {
  if (!root) return {bytes:null,partial:false};
  let bytes=0, count=0, partial=false; const directories=[root];
  const deadline=Date.now()+10000;
  while (directories.length) {
    if (Date.now()>deadline || count>200000) {partial=true;break;}
    const folder=directories.pop();
    try {
      for (const entry of await fs.readdir(folder,{withFileTypes:true})) {
        if (++count>200000 || Date.now()>deadline) {partial=true;return {bytes,partial};}
        const file=path.join(folder,entry.name);
        if (entry.isDirectory()) directories.push(file);
        else if (entry.isFile()) {try {bytes+=(await fs.stat(file)).size;} catch {partial=true;}}
      }
    } catch(error) {if(error.code!=='ENOENT') partial=true;}
  }
  return {bytes,partial};
}
// Read Chromium's quota catalog, never mutate its internal databases. This finds
// offline databases belonging to sites whose tabs/history have already closed.
function quotaOrigins(storagePath) {
  if (!storagePath) return [];
  let db;
  try {
    const candidate = ['WebStorage/QuotaManager','QuotaManager'].map(file=>path.join(storagePath,file)).find(file=>require('node:fs').existsSync(file));
    if(!candidate) return [];
    db = new (require('better-sqlite3'))(candidate,{readonly:true,fileMustExist:true,timeout:100});
    const columns=db.prepare('PRAGMA table_info(buckets)').all().map(row=>row.name);
    const field=columns.includes('storage_key')?'storage_key':columns.includes('origin')?'origin':null;
    if (!field) return [];
    return db.prepare(`SELECT DISTINCT ${field} AS value FROM buckets`).all().map(row=>originOf(String(row.value).split('^')[0])).filter(Boolean);
  } catch {return [];}
  finally {db?.close();}
}
function createBrowserStorage({profile, WebContentsView, knownSites=()=>[], contents=()=>[], maintenance=()=>{}, readLocal=null}) {
  let running=null;
  const exclusive = operation => {
    if(running) throw new Error('Browser storage is busy. Please wait.');
    running=Promise.resolve().then(operation).finally(()=>{running=null;}); return running;
  };
  async function inspect() {
    const known=new Map();
    for(const item of knownSites()) {
      const origin=originOf(item.url); if(!origin) continue;
      const previous=known.get(origin);
      known.set(origin,{origin,lastVisited:Math.max(item.lastVisited||0,previous?.lastVisited||0)});
    }
    for(const origin of quotaOrigins(profile.storagePath)) if(!known.has(origin)) known.set(origin,{origin,lastVisited:0});
    const cookies=await profile.cookies.get({});
    for(const cookie of cookies) {
      const origin=originOf(`${cookie.secure?'https':'http'}://${cookie.domain.replace(/^\./,'')}`);
      if(origin&&!known.has(origin)) known.set(origin,{origin,lastVisited:0});
    }
    const [disk,cacheBytes]=await Promise.all([diskUsage(profile.storagePath),profile.getCacheSize().catch(()=>null)]);
    const view=new WebContentsView({webPreferences:{session:profile,sandbox:true,contextIsolation:true,nodeIntegration:false}});
    const wc=view.webContents;
    const bounded = async operation => { let timer; try {return await Promise.race([operation,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Browser storage measurement timed out.')),5000);})]);} finally {clearTimeout(timer);} };
    const command=(name,input)=>bounded(wc.debugger.sendCommand(name,input));
    const sites=[];
    try {
      await bounded(wc.loadURL('about:blank'));
      wc.debugger.attach('1.3');
      await command('DOMStorage.enable');
      for(const site of known.values()) {
        let quotaBytes=null, localBytes=null;
        try {const usage=await command('Storage.getUsageAndQuota',{origin:site.origin}); quotaBytes=usage.usage;} catch {}
        const target=contents().find(item=>!item.isDestroyed() && item.mainFrame.framesInSubtree.some(frame=>originOf(frame.url)===site.origin));
        if(target && readLocal) {
          try { const entries=await bounded(readLocal(target,site.origin)); localBytes=entries.reduce((sum,[key,value])=>sum+Buffer.byteLength(key,'utf16le')+Buffer.byteLength(value,'utf16le'),0); } catch {}
        } else if(target) {
          let attached=false;
          try {
            // Reading DOM storage requires a frame for that origin. Reuse a live
            // frame without navigating to a website or borrowing agent state.
            if(!target.debugger.isAttached()) {target.debugger.attach('1.3');attached=true;}
            const {entries}=await bounded(target.debugger.sendCommand('DOMStorage.getDOMStorageItems',{storageId:{securityOrigin:site.origin,isLocalStorage:true}}));
            localBytes=entries.reduce((sum,[key,value])=>sum+Buffer.byteLength(key,'utf16le')+Buffer.byteLength(value,'utf16le'),0);
          } catch {} finally {if(attached&&!target.isDestroyed()&&target.debugger.isAttached()) target.debugger.detach();}
        }
        const host=new URL(site.origin).hostname;
        const cookieCount=cookies.filter(cookie=>host===cookie.domain.replace(/^\./,'')||host.endsWith('.'+cookie.domain.replace(/^\./,''))).length;
        const usageBytes=quotaBytes===null&&localBytes===null?null:(quotaBytes||0)+(localBytes||0);
        sites.push({...site,usageBytes,cookieCount,warning:usageBytes>=SITE_WARNING_BYTES,estimateIncomplete:quotaBytes===null||localBytes===null});
      }
    } finally {if(!wc.isDestroyed()) wc.close({waitForBeforeUnload:false});}
    sites.sort((a,b)=>(b.usageBytes||0)-(a.usageBytes||0)||a.origin.localeCompare(b.origin));
    return {sites,profileBytes:disk.bytes,profilePartial:disk.partial,cacheBytes,siteWarningBytes:SITE_WARNING_BYTES,profileWarningBytes:PROFILE_WARNING_BYTES};
  }
  async function clear(input={}) {
    if(input.confirmed!==true) throw new Error('Confirm browser data cleanup first.');
    if(!Array.isArray(input.categories)||!input.categories.length||input.categories.some(kind=>!['cache','siteData'].includes(kind))) throw new Error('Choose cache or website data.');
    const origin=input.origin===undefined?undefined:originOf(input.origin);
    if(input.origin!==undefined&&(!origin||origin!==input.origin)) throw new Error('Choose a valid website origin.');
    // Only the dedicated browser partition is reachable here. File paths and
    // arbitrary session/partition arguments are deliberately not accepted.
    maintenance(true);
    try {
      if(input.categories.includes('cache')) await profile.clearData({dataTypes:['cache'],...(origin?{origins:[origin]}:{})});
      if(input.categories.includes('siteData')) {
        await profile.clearData({dataTypes:SITE_DATA,...(origin?{origins:[origin]}:{})});
        await profile.clearStorageData({...(origin?{origin}:{}),storages:STORES});
      }
      let reloaded=0;
      // Cookie removal can affect sibling domains. Reload all browser tabs for
      // cookie cleanup; cache-only operations only reload the requested origin.
      for(const wc of contents()) {
        if(wc.isDestroyed()||!originOf(wc.getURL())) continue;
        if(!origin||input.categories.includes('siteData')||originOf(wc.getURL())===origin) {wc.reload();reloaded++;}
      }
      return {reloaded};
    } finally {maintenance(false);}
  }
  return {inspect:()=>exclusive(inspect),clear:input=>exclusive(()=>clear(input))};
}
module.exports={createBrowserStorage,originOf,diskUsage,quotaOrigins,SITE_WARNING_BYTES,PROFILE_WARNING_BYTES};
