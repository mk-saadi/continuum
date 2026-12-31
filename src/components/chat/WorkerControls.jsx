import React, { useEffect, useState } from 'react';
import { FiPause, FiPlay, FiSend } from 'react-icons/fi';
import { TextField } from '../FormControls.jsx';

export function controlStatus(state) {
  if (state?.paused || state?.crewPaused) return state.atBoundary ? 'Paused' : 'Pausing at next safe boundary…';
  if (state?.waitingForRam) return 'Waiting for available RAM · Will resume automatically';
  return '';
}

export default function WorkerControls({ controls, parentSessionId, childSessionId, crewId, compact=false }) {
  const [draft,setDraft] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [current,setCurrent] = useState(controls);
  useEffect(()=>setCurrent(controls),[controls]);
  if (!controls || !parentSessionId || !window.api?.controlWorker) return null;
  const target = crewId ? 'Crew' : 'worker';
  const paused = current?.paused;
  const latest = current?.messages?.at(-1);
  const button = 'ui-secondary-button material-control sk-button ui-radius-control inline-flex items-center justify-center gap-1.5 min-h-9 px-3 text-xs disabled:opacity-50';
  const send = async action => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await window.api.controlWorker({parentSessionId,childSessionId,crewId,
        executionId:controls.executionId,action,text:action==='steer'?draft.trim():undefined});
      setCurrent(next);
      if (action==='steer') setDraft('');
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };
  return <div className={compact?'':'min-w-0 flex-1'}>
    <div className="flex flex-wrap items-center gap-2">
      {!compact && !controls.checkOnly && <>
        <TextField className="min-w-32 flex-1" aria-label={'Steer '+target} maxLength={4000}
          value={draft} placeholder={crewId?'Send instructions to the whole Crew…':'Send instructions to this worker…'}
          disabled={busy} onChange={e=>setDraft(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing && draft.trim()){e.preventDefault();send('steer');}}}/>
        <button className={button} type="button" disabled={busy||!draft.trim()} onClick={()=>send('steer')}>
          <FiSend aria-hidden="true"/> Steer
        </button>
      </>}
      <button className={button} type="button" disabled={busy || (!paused && current?.crewPaused)}
        onClick={()=>send(paused?'resume':'pause')}>
        {paused?<FiPlay aria-hidden="true"/>:<FiPause aria-hidden="true"/>}
        {current?.crewPaused && !paused?'Crew paused':(paused?'Resume ':'Pause ')+target}
      </button>
    </div>
    {!compact && <div role="status" className="text-xs text-[var(--text-muted)] mt-1 truncate">
      {error || (crewId && paused ? 'Crew paused · Active operations finish first' :
        current?.crewPaused ? 'Paused by Crew' : controlStatus(current)) ||
        (latest && <span title={latest.text}>{crewId?'Broadcast · ':''}{latest.status === 'Appended'?'Queued':latest.status} · {latest.text}</span>)}
    </div>}
  </div>;
}
