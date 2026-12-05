import React, { useState } from 'react';
import { useActiveEffect } from '../../context/ViewActivity.jsx';
import { modelDisplayName } from '../../lib/modelDisplay.mjs';
import AvatarSettings from '../AvatarSettings';
import ModelProfileSettings from '../ModelProfileSettings';
import { SearchableSelect } from '../FormControls';
import { SettingsButton, SettingsCard, SettingsEmpty, SettingsMessage } from './SettingsSection';

const FAVORITES_KEY = 'cloud-model-favorites';
function readFavorites() {
  try {
    const value = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export default function CloudModelPersonalization({ avatars }) {
  const [providers, setProviders] = useState([]);
  const [catalogs, setCatalogs] = useState({});
  const [favorites, setFavorites] = useState(readFavorites);
  const [error, setError] = useState('');

  function updateFavorites(providerId, transform) {
    // Read the shared store so changes from the model picker are preserved.
    const stored = readFavorites();
    const current = Array.isArray(stored[providerId]) ? stored[providerId] : [];
    const next = { ...stored, [providerId]: transform(current) };
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event('cloud-model-favorites-changed'));
    } catch { setError('Could not save cloud model favorites.'); }
    setFavorites(next);
  }

  async function refresh(provider, isActive = () => true) {
    setCatalogs(previous => ({ ...previous, [provider.id]: { loading: true, models: [], error: '' } }));
    try {
      const result = await window.api.fetchCloudModels({ id: provider.id });
      if (result?.error) throw new Error(result.error);
      if (!Array.isArray(result?.models)) throw new Error('The provider did not return a model list.');
      if (!isActive()) return;
      const models = result.models;
      setCatalogs(previous => ({ ...previous, [provider.id]: { loading: false, models, error: '' } }));
      updateFavorites(provider.id, current => current.filter(id => models.includes(id)));
    } catch (cause) {
      if (isActive()) setCatalogs(previous => ({ ...previous, [provider.id]: {
        loading: false, models: [], error: cause.message || 'Could not refresh models.',
      } }));
    }
  }

  useActiveEffect(() => {
    let active = true;
    setFavorites(readFavorites());
    window.api.getCloudProviders().then(rows => {
      if (!active) return;
      const available = rows.filter(row => (row.category ?? 'text') === 'text' && row.configured);
      setProviders(available);
      available.forEach(provider => refresh(provider, () => active));
    }).catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, []);

  return <div className="space-y-3">
    <SettingsMessage>{error}</SettingsMessage>
    {!providers.length && <SettingsEmpty>Add a cloud provider in Cloud Providers to customize its models.</SettingsEmpty>}
    {providers.map(provider => {
      const catalog = catalogs[provider.id];
      const ids = Array.isArray(favorites[provider.id]) ? favorites[provider.id] : [];
      const models = (catalog?.models || []).filter(id => ids.includes(id)).map(id => ({
        id: `cloud:${provider.id}:${id}`,
        name: `${modelDisplayName(id)} · ${provider.name}`,
      }));
      const toggle = id => updateFavorites(provider.id, current => current.includes(id)
        ? current.filter(value => value !== id) : [...current, id]);
      return <SettingsCard key={provider.id} title={provider.name} description="Favorite models to customize their name, avatar, and response preferences.">
        <div className="flex items-end gap-2">
          <SearchableSelect className="min-w-0 flex-1" label={`${provider.name} model`} value=""
            items={(catalog?.models || []).map(id => ({ value: id, label: modelDisplayName(id) }))}
            starred={ids} onToggleStar={toggle} onChange={event => { if (!ids.includes(event.target.value)) toggle(event.target.value); }}
            disabled={!catalog || catalog.loading || !!catalog.error}
            placeholder={catalog?.loading ? 'Refreshing models…' : 'Favorite a model…'} searchPlaceholder="Search models…" />
          <SettingsButton disabled={catalog?.loading} onClick={() => refresh(provider)}>Refresh models</SettingsButton>
        </div>
        <SettingsMessage>{catalog?.error}</SettingsMessage>
        {models.length > 0 && <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-2">{models.map(model => <SettingsButton key={model.id}
            onClick={() => toggle(model.id.slice(`cloud:${provider.id}:`.length))}
            aria-label={`Remove ${model.name} from favorites`}>★ {model.name} ×</SettingsButton>)}</div>
          <AvatarSettings avatars={avatars} models={models} section="models" renderModelSettings={model =>
            <ModelProfileSettings modelPath={model.id} section="personalization" nested samplingControl="knob" />} />
        </div>}
        {catalog && !catalog.loading && !catalog.error && !models.length && <p className="mt-3 text-xs text-[var(--text-muted)]">Choose a model or use its star to add it to favorites.</p>}
      </SettingsCard>;
    })}
  </div>;
}
