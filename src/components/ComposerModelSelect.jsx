import React, { memo, useEffect, useRef, useState } from "react";
import { SelectField } from "./FormControls.jsx";
import { useModalActions } from "../context/UIStateContext.jsx";
import { headerModelName } from "../lib/headerModelName.mjs";
import ModelLoadProgress from "./ModelLoadProgress.jsx";

export function readFavorites() {
  try {
    const value = JSON.parse(localStorage.getItem("cloud-model-favorites") || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export default memo(function ComposerModelSelect({ recovery, cloudFavorites, modelId, models = [], cloudProviders = [], engines = [], engineRunning,
  contextStatus, loadProgress = 0, loadWarning, serverError, onSelectModel, onLoadModel, onUnloadModel, onOpenModelSelector, disabled }) {
  const modals = useModalActions();
  const [storedFavorites, setFavorites] = useState(readFavorites);
  const favorites = cloudFavorites ?? storedFavorites;
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = () => setFavorites(readFavorites());
    window.addEventListener("cloud-model-favorites-changed", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("cloud-model-favorites-changed", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  const isLoaded = id => engines.some(engine => engine.modelPath === id && engine.isLoaded)
    || (id === modelId && engineRunning);
  const items = models.filter(model => !model.id?.startsWith("cloud:")).map(model => ({
    value: model.id, label: model.name || headerModelName(model.id), group: "Local models",
    icon: isLoaded(model.id) ? <span aria-hidden="true" title="Model loaded"
      className="block size-2 rounded-full bg-[var(--accent)]" /> : undefined,
  }));
  for (const provider of cloudProviders) {
    if (!provider.configured) continue;
    const ids = Array.isArray(favorites[provider.id]) ? favorites[provider.id] : [];
    for (const id of ids) {
      if (typeof id !== "string" || !id.trim()) continue;
      const value = `cloud:${provider.id}:${id}`;
      if (!items.some(item => item.value === value)) items.push({ value, label: headerModelName(value), group: "Cloud favorites", description: provider.name || provider.id });
    }
  }
  const name = modelId ? headerModelName(modelId) : "Select model";
  const cloud = modelId?.startsWith("cloud:");
  const loading = !cloud && ["loading", "warming"].includes(contextStatus);
  const status = loading ? contextStatus === "warming" ? "Warming up model…" : "Loading model…"
    : !cloud && modelId ? engineRunning ? contextStatus === "warmup-failed" ? "Warmup failed" : "Ready" : "Not loaded" : "";
  const action = engineRunning ? onUnloadModel : onLoadModel;
  const toggleEngine = async () => {
    if (!modelId || cloud || pending.current || loading || disabled || !action) return;
    pending.current = true; setBusy(true); setError("");
    try { await action(modelId); }
    catch (cause) { setError(cause?.message || "Model action failed."); }
    finally { pending.current = false; setBusy(false); }
  };
  const selectModel = async (id) => {
    if (disabled || loading || pending.current) return;
    setError("");
    if (recovery) return recovery.select(id);
    onSelectModel?.(id);
    const loaded = isLoaded(id);
    if (id.startsWith("cloud:") || loaded || !onLoadModel) return;
    pending.current = true; setBusy(true);
    try { await onLoadModel(id); }
    catch (cause) { setError(cause?.message || "Could not load this model."); }
    finally { pending.current = false; setBusy(false); }
  };
  return <div className="composer-model-select relative min-w-0">
    <SelectField aria-label="Select model" value={modelId || ""} menuHandle={recovery?.menu}
      items={recovery ? items.filter(item => item.value !== modelId) : items}
      triggerLabel={name.split(/\s+/).slice(0, 3).join(" ")} tooltip={[name, status, loadWarning].filter(Boolean).join(" · ")}
      placeholder="Select model" hideChevron openTop menuMinWidth={300} disabled={disabled || busy || loading}
      onChange={event => { void selectModel(event.target.value); }}
      dropdownFooter={({ close }) => <div className="composer-model-footer">
        {(status || loadWarning) && <div role="status" className="px-2 py-1 text-[11px] text-[var(--text-muted)]">{loadWarning || status}</div>}
        {(error || serverError) && <div role="alert" className="px-2 py-1 text-[11px] text-[var(--error)]">{error || serverError}</div>}
        <div className="flex items-center gap-2 p-1">
          <button type="button" className="ui-secondary-button material-control sk-button flex-1 px-2 py-1 text-xs cursor-pointer"
            onClick={() => { close(); if(recovery) recovery.setAllModels(true);else if(onOpenModelSelector)onOpenModelSelector();else modals?.openModelSelector(); }}>All models…</button>
          {!recovery && !cloud && modelId && action && <button type="button" aria-label={engineRunning ? "Unload model" : "Load model"}
            disabled={disabled || busy || loading} aria-busy={busy || loading}
            className="ui-secondary-button material-control sk-button px-2 py-1 text-xs cursor-pointer disabled:opacity-40"
            onClick={toggleEngine}>{busy || loading ? "Please wait…" : engineRunning ? "Unload" : "Load"}</button>}
        </div>
      </div>} />
    {loading && <ModelLoadProgress progress={loadProgress} label={status} className="absolute bottom-0 inset-x-0" />}
  </div>;
});
