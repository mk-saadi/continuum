import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import CloudModelPersonalization from '../../src/components/settings/CloudModelPersonalization';
import { SettingsMaterialContext } from '../../src/components/settings/SettingsSection';
window.catalog = ['current-model', 'another-model'];
window.calls = [];
window.api = {
  getEffectiveSettings: async () => ({ effective: { systemPrompt: '', temperature: 0.7, topP: 0.9, topK: 40, repeatPenalty: 1.1, maxTokens: -1 } }),
  saveProfileSettings: async (modelPath, patch) => { window.savedProfile = { modelPath, patch }; },
  getCloudProviders: async () => [{ id: 'basalt', name: 'Basalt', configured: true }, { id: 'images', name: 'Images', category: 'image', configured: true }],
  fetchCloudModels: async ({ id }) => { window.calls.push(id); if (window.failRefresh) throw new Error('Provider offline'); return { models: window.catalog }; },
};
localStorage.setItem('cloud-model-favorites', JSON.stringify({ basalt: ['old-model', 'current-model'], other: ['keep-me'] }));
window.changed = 0;
window.addEventListener('cloud-model-favorites-changed', () => window.changed++);
function Fixture() {
  const [settings, setSettings] = useState({ showAvatars: true, modelAvatars: {}, perModelNames: {} });
  window.avatarSettings = settings;
  return <SettingsMaterialContext.Provider value={true}><CloudModelPersonalization avatars={{ settings, update: async patch => setSettings(previous => ({ ...previous, ...(typeof patch === 'function' ? patch(previous) : patch) })) }} /></SettingsMaterialContext.Provider>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
