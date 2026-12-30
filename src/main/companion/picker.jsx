import React from 'react';
import {createRoot} from 'react-dom/client';
import ComposerModelSelect from '../../components/ComposerModelSelect.jsx';

import {flushSync} from 'react-dom';
import {FiPaperclip} from 'react-icons/fi';
import {LuArrowUp} from 'react-icons/lu';
import {FaStop} from 'react-icons/fa';
import Tooltip from '../../components/Tooltip.jsx';

function Tool({label,children,...props}) {
  return <Tooltip content={label}><span className="tool">
    <button type="button" aria-label={label} {...props}>{children}</button>
  </span></Tooltip>;
}

export function createToolbar(node, action, attach, send) {
  const root = createRoot(node);
  const commands = {
    onSelectModel:id => action('model',id),
    onLoadModel:id => action('load',id),
    onUnloadModel:id => action('unload',id),
    onOpenModelSelector:() => action('allModels')
  };
  return {
    dispose:()=>root.unmount(),
    // Enter and programmatic clicks can follow an input event in the same tick.
    update:(s,privacy,disabled)=>flushSync(()=>root.render(<>
      {!privacy && <Tool id="attach" label="Attach files" className="sk-button" disabled={!!(s.streaming || s.busy)} onClick={attach}><FiPaperclip/></Tool>}
      <div id="models">{s.models && <ComposerModelSelect {...commands} modelId={s.model} models={s.models}
      cloudFavorites={s.cloudFavorites} cloudProviders={s.cloudProviders} engines={s.engines}
      engineRunning={s.engineRunning} contextStatus={s.contextStatus} loadProgress={s.loadProgress}
      loadWarning={s.loadWarning} serverError={s.serverError} disabled={!!(s.streaming || s.busy)}/>}</div>
      <span className="spacer"/>
      {!privacy && <Tool id="send" className="material-primary sk-button sk-primary" label={s.streaming ? 'Steer running agent' : 'Send'} disabled={disabled} onClick={send}><LuArrowUp/></Tool>}
      {s.streaming && <Tool id="stop" className="ui-secondary-button material-control sk-button" label="Stop" onClick={()=>action('stop',null,{run:s.run})}><FaStop/></Tool>}
    </>))
  };
}
