import React from 'react';
import { FiChevronRight } from 'react-icons/fi';
import AvatarSettings from '../AvatarSettings';
import ModelProfileSettings from '../ModelProfileSettings';
import PersonaLibrary from './PersonaLibrary';
import CloudModelPersonalization from './CloudModelPersonalization';
import { SettingsHint } from './SettingsSection';

export default function PersonalizationSettings({ avatars, models = [] }) {
  return <div className="space-y-3">
    <SettingsHint>Default assistant uses model overrides when configured, then global defaults. A persona or custom chat prompt takes precedence for that conversation.</SettingsHint>
    <AvatarSettings avatars={avatars} models={models} section="global" />
    <ModelProfileSettings section="personalization" initiallyOpen samplingControl="knob" />
    <PersonaLibrary models={models} />
    <details className="group/model-overrides space-y-3"><summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-semibold [&::-webkit-details-marker]:hidden"><FiChevronRight aria-hidden="true" className="shrink-0 transition-transform group-open/model-overrides:rotate-90" />Model overrides</summary>
      <h3 className="text-sm font-semibold">Local models</h3>
      <AvatarSettings avatars={avatars} models={models.filter(model => !String(model.id).startsWith('cloud:'))} section="models" renderModelSettings={model => <ModelProfileSettings
        modelPath={model.modelPath || model.path || model.id} section="personalization" nested samplingControl="knob" />} />
      <h3 className="text-sm font-semibold">Cloud models</h3>
      <CloudModelPersonalization avatars={avatars} />
    </details>
  </div>;
}
