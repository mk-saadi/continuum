import React, { useEffect, useState } from 'react';
import { SearchableSelect, SelectField } from '../FormControls';

// Keep the task's pinned model separate from the currently loaded chat model.
export default function TaskModelSelect({ models, value, onChange, optional = false, hint }) {
 const cloud = value.startsWith('cloud:');
 const [, provider = '', ...parts] = cloud ? value.split(':') : [];
 const source = cloud && provider ? provider : optional && !value ? '' : 'local';
 const selectedModel = cloud ? parts.join(':') : value;
 const [providers, setProviders] = useState([]);
 const [providerError, setProviderError] = useState('');
 const [catalog, setCatalog] = useState({ provider: '', models: [], loading: false, error: '' });
 useEffect(() => {
  let active = true;
  if (window.api?.getCloudProviders) {
   window.api.getCloudProviders().then(rows => {
    if (active) setProviders(rows.filter(row => (row.category ?? 'text') === 'text' && row.configured));
   }).catch(error => { if (active) setProviderError(error.message || 'Could not load providers.'); });
  }
  return () => { active = false; };
 }, []);
 useEffect(() => {
  if (!provider) return;
  let active = true;
  setCatalog({ provider, models: [], loading: true, error: '' });
  Promise.resolve().then(() => {
   if (!window.api?.fetchCloudModels) throw new Error('Cloud model list is unavailable.');
   return window.api.fetchCloudModels({ id: provider });
  }).then(result => {
   if (result?.error) throw new Error(result.error);
   if (active) setCatalog({ provider, models: result?.models || [], loading: false, error: '' });
  }).catch(error => {
   if (active) setCatalog({ provider, models: [], loading: false, error: error.message || 'Could not load models.' });
  });
  return () => { active = false; };
 }, [provider]);
 const sources = [
  ...(optional ? [{ value: '', label: 'No fallback' }] : []),
  { value: 'local', label: 'Local models' },
  ...providers.map(row => ({ value: row.id, label: row.name || row.id })),
 ];
 if (provider && !providers.some(row => row.id === provider)) sources.push({ value: provider, label: `${provider} (unavailable)` });
 const options = provider
  ? (catalog.provider === provider ? catalog.models : []).map(id => ({ value: id, label: id }))
  : models.filter(model => model?.id && !model.id.startsWith('cloud:')).map(model => ({ value: model.id, label: model.name || model.id }));
 const modelValue = value === 'cloud::' ? '' : selectedModel;
 if (modelValue && !options.some(option => option.value === modelValue)) options.unshift({ value: modelValue, label: `${modelValue} (currently saved)` });
 const ModelField = provider ? SearchableSelect : SelectField;
 const loading = provider && (catalog.provider !== provider || catalog.loading);
 return <>
  <SelectField label={optional ? 'Fallback provider (optional)' : 'Model provider'} value={source} items={sources}
   onChange={event => {
    const next = event.target.value;
    // An incomplete selection remains invalid, including an optional fallback.
    onChange(next === '' ? '' : next === 'local' ? 'cloud::' : `cloud:${next}:`);
   }} />
  {source && <ModelField searchPlaceholder="Search models…" label={optional ? 'Fallback model (optional)' : 'Model'} value={modelValue}
   disabled={!!loading} items={[{ value: '', label: loading ? 'Loading models…' : 'Choose a model' }, ...options]}
   onChange={event => onChange(provider ? `cloud:${provider}:${event.target.value}` : event.target.value || 'cloud::')}
   hint={hint} />}
  {!source && hint && <p className="tasks-hint">{hint}</p>}
  {providerError && <p className="tasks-hint-error" role="alert">{providerError}</p>}
  {provider && catalog.provider === provider && catalog.error && <p className="tasks-hint-error" role="alert">{catalog.error}</p>}
 </>;
}
