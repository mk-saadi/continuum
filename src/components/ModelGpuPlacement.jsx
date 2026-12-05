import React, { useEffect, useState } from 'react';
import { CheckboxField, NumberField } from './FormControls';
export default function ModelGpuPlacement({ config, onChange }) {
  const [inventory, setInventory] = useState(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let alive = true;
    setInventory(null);
    Promise.resolve().then(() => window.api?.getEngineDevices?.()).then(value => {
      if (alive) setInventory(value ?? { available: false, devices: [] });
    }).catch(() => { if (alive) setInventory({ available: false, devices: [] }); });
    return () => { alive = false; };
  }, [refresh]);
  const selected = config.gpuDevices ?? [];
  function toggle(id, enabled) {
    onChange({ ...config, gpuDevices: enabled ? [...selected, id] : selected.filter(value => value !== id), tensorSplit: [] });
  }
  return <div className="col-span-full space-y-2 border-t border-[var(--border)] pt-3" aria-label="Model GPU devices">
    <div className="flex items-center justify-between gap-2"><h4 className="text-xs font-semibold">GPU devices</h4>
      <button type="button" className="ui-secondary-button material-control sk-button px-2 py-1 text-[11px]" onClick={() => setRefresh(value => value + 1)}>Refresh GPUs</button></div>
    <CheckboxField label="Automatic device selection" checked={!selected.length} onChange={() => onChange({ ...config, gpuDevices: [], tensorSplit: [] })} />
    {!inventory ? <p className="text-[11px] text-[var(--text-muted)]">Detecting engine devices…</p> : inventory.available ?
      inventory.devices.length ? inventory.devices.map(device => <CheckboxField key={device.id}
        label={`${device.id} · ${device.name}`} hint={`${(device.freeMiB / 1024).toFixed(1)} GiB free / ${(device.totalMiB / 1024).toFixed(1)} GiB total`}
        checked={selected.includes(device.id)} onChange={event => toggle(device.id, event.target.checked)} />) :
        <p className="text-[11px] text-[var(--text-muted)]">No GPU devices reported by the installed engine.</p> :
        <p className="text-[11px] text-[var(--text-muted)]">GPU detection unavailable. Automatic selection remains available.</p>}
    {selected.filter(id => !inventory?.devices?.some(device => device.id === id)).map(id =>
      <CheckboxField key={id} label={`${id} · unavailable or not yet detected`} checked onChange={() => toggle(id, false)} />)}
    <p className="text-[11px] text-[var(--text-muted)]">{selected.length > 1 ? 'The model’s layers and KV cache are split across the selected GPUs. Leave proportions automatic or set relative weights below.' : selected.length ? 'This model uses the selected GPU. Other models can use different GPUs.' : 'The engine chooses available devices and memory placement.'}</p>
    {selected.length > 1 && <>
      <CheckboxField label="Automatic split proportions" checked={!config.tensorSplit?.length} onChange={event => onChange({ ...config, tensorSplit: event.target.checked ? [] : selected.map(() => 1) })} />
      {!!config.tensorSplit?.length && <div className="grid gap-2 sm:grid-cols-2">{selected.map((id, index) => <NumberField key={id} label={`${id} proportion`} min={0.001} max={1000000} step="any" required value={config.tensorSplit[index]} onChange={event => onChange({ ...config, tensorSplit: config.tensorSplit.map((value, i) => i === index ? Number(event.target.value) : value) })} />)}</div>}
    </>}
  </div>;
}
