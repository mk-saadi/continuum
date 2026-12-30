import React from 'react';
import {createRoot} from 'react-dom/client';
import ComposerModelSelect from '../../components/ComposerModelSelect.jsx';

export function createPicker(node, action) {
  const root = createRoot(node);
  const commands = {
    onSelectModel:id => action('model',id),
    onLoadModel:id => action('load',id),
    onUnloadModel:id => action('unload',id),
    onOpenModelSelector:() => action('allModels')
  };
  return {
    dispose:()=>root.unmount(),
    update:s=>root.render(<ComposerModelSelect {...commands} modelId={s.model} models={s.models}
      cloudFavorites={s.cloudFavorites} cloudProviders={s.cloudProviders} engines={s.engines}
      engineRunning={s.engineRunning} contextStatus={s.contextStatus} loadProgress={s.loadProgress}
      loadWarning={s.loadWarning} serverError={s.serverError} disabled={!!(s.streaming || s.busy)}/>)
  };
}
