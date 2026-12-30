import React, {useState} from 'react';
import {LuGlobe} from 'react-icons/lu';
import {TextField, CheckboxField} from '../FormControls.jsx';
import {useActiveEffect} from '../../context/ViewActivity.jsx';
import {SettingsCard, SettingsButton, SettingsMessage} from './SettingsSection.jsx';
export function formatBrowserBytes(bytes) {
  if(!Number.isFinite(bytes)) return 'Unavailable';
  const unit=bytes>0?Math.min(3,Math.floor(Math.log(bytes)/Math.log(1024))):0;
  return `${(bytes/1024**unit).toFixed(unit?1:0)} ${['B','KB','MB','GB'][unit]}`;
}
export default function BrowserStorageSettings() {
  const [report,setReport]=useState(null), [busy,setBusy]=useState(false), [error,setError]=useState(''), [notice,setNotice]=useState('');
  const [query,setQuery]=useState(''), [confirmation,setConfirmation]=useState(null);
  const [categories,setCategories]=useState({cache:true,siteData:false});
  const refresh=async()=>{
    setBusy(true);setError('');
    try {if(!window.continuumBrowser?.storageInspect) throw new Error('Restart Continuum to manage browser storage.');setReport(await window.continuumBrowser.storageInspect());}
    catch(cause){setError(cause.message);} finally{setBusy(false);}
  };
  useActiveEffect(()=>{refresh();},[]);
  const clear=async()=>{
    if(!confirmation||busy)return;
    const request=confirmation;setBusy(true);setError('');setNotice('');
    try {
      const result=await window.continuumBrowser.storageClear({...request,confirmed:true});
      setConfirmation(null);
      setNotice(`Browser data cleared. ${result.reloaded} open page${result.reloaded===1?' was':'s were'} reloaded. Pages may store data again.`);
      setReport(await window.continuumBrowser.storageInspect());
    } catch(cause){setError(cause.message);} finally{setBusy(false);}
  };
  const resetChoice=async({top,frame})=>{
    setBusy(true);setError('');
    try {
      const cookieChoices=await window.continuumBrowser.resetCookieChoice({top,frame});
      setReport(previous=>({...previous,cookieChoices}));
      setNotice('Choice reset. Reload the website to apply the change.');
    } catch(cause){setError(cause.message);} finally{setBusy(false);}
  };
  const sites=(report?.sites||[]).filter(site=>site.origin.toLowerCase().includes(query.toLowerCase()));
  const warnings=report?.sites.filter(site=>site.warning)||[];
  return <SettingsCard icon={LuGlobe} title="Website data" description="Storage used by Continuum’s built-in browser. This profile is shared across all chats. Downloads, chat attachments and Work panel tabs are kept." action={<SettingsButton disabled={busy} onClick={refresh}>{busy?'Measuring…':'Refresh'}</SettingsButton>}>
    <div className="grid grid-cols-2 gap-3 text-xs mb-3" aria-live="polite">
      <div><span className="text-[var(--text-muted)]">Browser profile on disk</span><strong className="block mt-1">{formatBrowserBytes(report?.profileBytes)}{report?.profilePartial?' (partial)':''}</strong></div>
      <div><span className="text-[var(--text-muted)]">HTTP cache</span><strong className="block mt-1">{formatBrowserBytes(report?.cacheBytes)}</strong></div>
    </div>
    {!!warnings.length&&<p role="status" className="mb-3 text-xs text-[var(--warning,#e9ad42)]">⚠ {warnings.length} website{warnings.length===1?' is':'s are'} using at least {formatBrowserBytes(report.siteWarningBytes)} each. Review the highlighted sites below.</p>}
    {report?.profileBytes>=report?.profileWarningBytes&&<p role="status" className="mb-3 text-xs text-[var(--warning,#e9ad42)]">⚠ The browser profile is using over {formatBrowserBytes(report.profileWarningBytes)}. Review website data and cached files to recover space.</p>}
    <p className="text-[11px] text-[var(--text-muted)] mb-3">Site sizes are estimates for databases, offline storage and local storage. Cookies are counted separately; shared HTTP cache and browser overhead cannot be assigned precisely to sites. On-disk totals can take time to shrink.</p>
    {!!report?.cookieChoices?.length && <section className="my-4 text-xs">
      <h4 className="font-semibold">Embedded cookie permissions</h4>
      <p className="my-2 text-[var(--text-muted)]">Reset a choice to ask again. Clearing cookies keeps these preferences.</p>
      <div className="max-h-52 overflow-auto divide-y divide-[var(--border)]">
        {report.cookieChoices.map(({top,frame,allowed})=><div key={JSON.stringify([top,frame])} className="flex items-center gap-3 py-2">
          <span className="flex-1 break-all">{frame} on {top}</span>
          <strong>{allowed?'Allowed':'Denied'}</strong>
          <SettingsButton disabled={busy} onClick={()=>resetChoice({top,frame})}>Reset</SettingsButton>
        </div>)}
      </div>
    </section>}
    <TextField aria-label="Search website data" placeholder="Search websites" value={query} onChange={event=>setQuery(event.target.value)} disabled={busy}/>
    <div className="max-h-72 overflow-auto my-3 divide-y divide-[var(--border)]" aria-label="Website storage list">
      {sites.map(site=><div key={site.origin} className="py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1"><div className="text-xs break-all font-medium">{site.origin}</div>
          <div className="text-[11px] text-[var(--text-muted)]">{formatBrowserBytes(site.usageBytes)} estimated · {site.cookieCount} cookies{site.lastVisited?` · Last visited ${new Date(site.lastVisited).toLocaleDateString()}`:''}{site.estimateIncomplete?' · Some storage could not be measured':''}</div>
          {site.warning&&<span className="text-[11px] text-[var(--warning,#e9ad42)]">⚠ High storage usage</span>}
        </div>
        <SettingsButton disabled={busy} onClick={()=>setConfirmation({origin:site.origin,categories:['cache']})}>Clear cache</SettingsButton>
        <SettingsButton disabled={busy} onClick={()=>setConfirmation({origin:site.origin,categories:['siteData']})}>Clear website data</SettingsButton>
      </div>)}
      {report&&!sites.length&&<p className="text-xs py-3 text-[var(--text-muted)]">{query?'No matching websites.':'No saved websites found.'}</p>}
    </div>
    <div className="border-t border-[var(--border)] pt-3">
      <p className="text-xs font-semibold mb-2">Clear browser data for all websites</p>
      <div className="flex flex-wrap gap-4 mb-3">
        <CheckboxField label="Cached files" checked={categories.cache} disabled={busy} onChange={event=>setCategories(current=>({...current,cache:event.target.checked}))}/>
        <CheckboxField label="Cookies and website data" checked={categories.siteData} disabled={busy} onChange={event=>setCategories(current=>({...current,siteData:event.target.checked}))}/>
      </div>
      <SettingsButton disabled={busy||!Object.values(categories).some(Boolean)} onClick={()=>setConfirmation({categories:Object.keys(categories).filter(key=>categories[key])})}>Clear selected browser data…</SettingsButton>
    </div>
    {confirmation&&<div role="alertdialog" aria-labelledby="browser-clear-title" aria-describedby="browser-clear-description" className="mt-4 p-3 border border-[var(--border)] ui-radius-surface bg-[var(--bg-secondary)]">
      <h4 id="browser-clear-title" className="text-xs font-semibold">Clear {confirmation.categories.includes('siteData')?'website data':'cached files'}{confirmation.origin?` for ${confirmation.origin}`:' for all websites'}?</h4>
      <p id="browser-clear-description" className="text-xs my-2 text-[var(--text-secondary)]">{confirmation.categories.includes('siteData')?'This can sign you out and delete offline work, including cookies shared with related subdomains. Browser tabs across all chats will reload.':'Logins and saved website data are kept. Affected pages across all chats will reload.'} Your downloaded files and chat history are kept.</p>
      <div className="flex gap-2"><SettingsButton disabled={busy} onClick={clear}>{busy?'Clearing…':'Confirm clear'}</SettingsButton><SettingsButton disabled={busy} onClick={()=>setConfirmation(null)}>Cancel</SettingsButton></div>
    </div>}
    <SettingsMessage tone="success">{notice}</SettingsMessage><SettingsMessage>{error}</SettingsMessage>
  </SettingsCard>;
}
