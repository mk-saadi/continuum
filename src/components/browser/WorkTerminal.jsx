import React,{useEffect,useRef,useState} from 'react';
import {Terminal} from '@xterm/xterm';
import { openBrowser } from '../../lib/browserRequests.mjs';
import {FitAddon} from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';

export default function WorkTerminal({tab,active,onError}) {
  const container=useRef(null), fitRef=useRef(null), terminalRef=useRef(null);
  const [earlier,setEarlier]=useState(false), [ready,setReady]=useState(false);
  const callbacks=useRef({onError});callbacks.current={onError};
  useEffect(()=>{
    const api=window.workTerminal;
    if(!container.current||!api)return;
    let disposed=false,initialized=false,seq=0;const queued=[];
    const style=getComputedStyle(document.documentElement);
    const term=new Terminal({cursorBlink:true,scrollback:10000,disableStdin:tab.status!=='running',fontSize:13,fontFamily:'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',theme:{background:style.getPropertyValue('--terminal').trim()||'#111820',foreground:style.getPropertyValue('--terminal-text').trim()||'#e1e6ed'},allowProposedApi:false});
    const activateLink=(event,url)=>{event.preventDefault();if(/^https?:\/\//i.test(url))openBrowser({url,sessionId:tab.sessionId});};
    term.options.linkHandler={activate:activateLink};
    term.registerLinkProvider({provideLinks(line,callback){
      const text=term.buffer.active.getLine(line-1)?.translateToString(true)||'';
      const links=[...text.matchAll(/https?:\/\/[^\s<>"']+/g)].map(match=>({text:match[0],range:{start:{x:match.index+1,y:line},end:{x:match.index+match[0].length,y:line}},activate:activateLink}));
      callback(links);
    }});
    const fit=new FitAddon();term.loadAddon(fit);term.open(container.current);terminalRef.current=term;fitRef.current=fit;
    const showError=error=>{if(!disposed)callbacks.current.onError?.(error.message||String(error));};
    const output=event=>{if(event.seq>seq){seq=event.seq;term.write(event.data);}};
    const off=api.subscribe(event=>{
      if(event.id!==tab.id||event.sessionId!==tab.sessionId)return;
      if(event.type==='data'){if(initialized)output(event);else queued.push(event);}
      if(event.type==='error')showError(event.message);
    });
    api.read({id:tab.id,sessionId:tab.sessionId}).then(record=>{
      if(disposed)return;
      term.resize(record.cols,record.rows);
      setEarlier(record.earlier);for(const chunk of record.chunks)output(chunk);
      initialized=true;for(const event of queued)output(event);queued.length=0;
      setReady(true);requestAnimationFrame(()=>{if(!disposed){fit.fit();term.focus();}});
    }).catch(showError);
    const input=term.onData(data=>{if(initialized)api.write({id:tab.id,sessionId:tab.sessionId,data}).catch(showError);});
    const dimensions=term.onResize(({cols,rows})=>{if(initialized&&cols>=2&&rows>=2)api.resize({id:tab.id,sessionId:tab.sessionId,cols,rows}).catch(showError);});
    // Shell editing shortcuts stay in the terminal, never the app's chat tabs.
    term.attachCustomKeyEventHandler(event=>{
      if(event.type!=='keydown')return true;
      if(event.ctrlKey&&event.shiftKey&&event.code==='KeyC'&&term.hasSelection()){navigator.clipboard.writeText(term.getSelection()).catch(showError);return false;}
      if(event.ctrlKey&&event.shiftKey&&event.code==='KeyV'){navigator.clipboard.readText().then(value=>{if(!disposed)term.paste(value);}).catch(showError);return false;}
      return true;
    });
    const resize=new ResizeObserver(()=>{if(container.current?.clientWidth>0&&container.current?.clientHeight>0)try{fit.fit();}catch{}});resize.observe(container.current);
    const themeObserver=new MutationObserver(()=>{const colors=getComputedStyle(document.documentElement);term.options.theme={background:colors.getPropertyValue('--terminal').trim()||'#111820',foreground:colors.getPropertyValue('--terminal-text').trim()||'#e1e6ed'};});themeObserver.observe(document.documentElement,{attributes:true});
    return()=>{disposed=true;off();resize.disconnect();themeObserver.disconnect();input.dispose();dimensions.dispose();term.dispose();terminalRef.current=null;fitRef.current=null;};
  },[tab.id,tab.sessionId]);
  useEffect(()=>{if(active&&ready){requestAnimationFrame(()=>{try{fitRef.current?.fit();terminalRef.current?.focus();}catch{}});}},[active,ready]);
  useEffect(()=>{if(terminalRef.current)terminalRef.current.options.disableStdin=tab.status!=='running';},[tab.status]);
  const start=()=>window.workTerminal.start({id:tab.id,sessionId:tab.sessionId}).then(()=>{terminalRef.current?.write('\r\n');terminalRef.current?.focus();}).catch(onError);
  return <div className="work-terminal" data-work-terminal onKeyDown={event=>event.stopPropagation()}>
    <div className="work-terminal-toolbar">
      <span title={tab.cwd}>{tab.cwd}</span>
      <button onClick={()=>window.workTerminal.export({id:tab.id,sessionId:tab.sessionId}).catch(onError)}>Save output</button>
    </div>
    {tab.status!=='running'&&<div className="work-terminal-status" role="status">{tab.status==='restored'?'Shell is ready to start.':'Shell exited'+(tab.exitCode!==null?` (${tab.exitCode})`:'')+'.'} <button onClick={start}>Start shell</button></div>}
    {earlier&&<p className="work-terminal-history">Showing recent output. The complete session log is available through Save output.</p>}
    <div className="work-terminal-emulator" ref={container}/>
  </div>;
}
