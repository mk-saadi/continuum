import React, { useEffect, useRef, useState } from "react";
import { LuChevronRight, LuCpu, LuHardDrive, LuLayers, LuPlay, LuSlidersHorizontal, LuSparkles, LuTriangleAlert, LuX } from "react-icons/lu";
import { CheckboxField, NumberField, SelectField } from "./FormControls";
import Tooltip from "./Tooltip";
import ModelGpuPlacement from "./ModelGpuPlacement";
import BasaltModelSettingsModal from './BasaltModelSettingsModal';
import defaultLoadConfig from "../lib/defaultModelLoadConfig.json";
import { estimateMemoryUsage } from "../lib/memoryEstimate.mjs";

// Compact MiB/GiB readout for the live memory estimate. `null` means a required
// size could not be read from metadata, so it is shown as unknown rather than 0.
function formatMemory(mib) {
  if (mib === null || mib === undefined || !Number.isFinite(mib)) return "unknown";
  if (mib < 1) return "~0 MiB";
  if (mib >= 1024) return `~${(mib / 1024).toFixed(1)} GiB`;
  return `~${Math.round(mib)} MiB`;
}
const integerFields = [["contextLength", "Context length", "Total context tokens shared across concurrent predictions."], ["threads", "CPU threads", "CPU thread pool size."], ["evalBatch", "Evaluation batch size", "Maximum logical batch size."], ["physicalBatch", "Physical batch size", "Must not exceed the evaluation batch size."], ["parallel", "Concurrent predictions", "Maximum simultaneous predictions. The total context is shared across these slots; each request may have a smaller runtime limit."]];
const cardClass = "model-settings-section sk-surface-panel material-fill sk-fill min-w-0 p-3";
const secondaryButton = "ui-secondary-button material-control sk-button inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium";
function SectionHeading({
  Icon,
  title,
  description
}) {
  return <div className="mb-3">
            <h3 className="flex items-center gap-2 text-xs font-semibold">
                <Icon size={16} className="shrink-0 text-[var(--accent)]" aria-hidden="true" />
                {title}
            </h3>
            {description && <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">{description}</p>}
        </div>;
}
export default function ModelSettingsModal(props) {
  return /\.basalt$/i.test(props.model.modelPath || props.model.id) ? <BasaltModelSettingsModal {...props} /> : <LlamaModelSettingsModal {...props} />;
}
function LlamaModelSettingsModal({
  model,
  onClose,
  onLoaded
}) {
  const dialog = useRef(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [config, setConfig] = useState(null);
  const [projectorPath, setProjectorPath] = useState(model.mmprojPath || "");
  const [confirmTextOnly, setConfirmTextOnly] = useState(false);
  const [projectorNotice, setProjectorNotice] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [vramWarning, setVramWarning] = useState(null);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    let active = true;
    setConfig(null);
    setAdvancedOpen(false);
    setConfirmTextOnly(false);
    setProjectorNotice("");
    setProjectorPath(model.mmprojPath || "");
    setError("");
    setVramWarning(null);
    window.api.getModelLoadConfig(model.id).then(({
      config: savedConfig,
      remembered,
      projectorPath: savedProjector
    }) => {
      if (active) {
        setConfig({
          ...defaultLoadConfig,
          ...savedConfig,
          reasoningFormat: remembered ? savedConfig.reasoningFormat ?? "auto" : model.reasoningFormat ?? "auto"
        });
        setRemember(remembered);
        if (savedProjector !== undefined) {
          const available = savedProjector === null || savedProjector === model.mmprojPath || model.projectorCandidates?.some(candidate => candidate.path === savedProjector);
          setProjectorPath(available ? savedProjector || "" : "");
          if (!available) setProjectorNotice("The last-used projector is no longer in the scanned files. Choose a projector or rescan.");
        }
      }
    }).catch(loadError => {
      if (active) setError(loadError.message);
    });
    return () => {
      active = false;
      if (element.open) element.close();
    };
  }, [model.id]);
  const update = (key, value) => {
    // Any edit invalidates a prior VRAM preflight warning.
    setVramWarning(null);
    setConfig(previous => ({
      ...previous,
      [key]: value
    }));
  };
  const resetDefaults = () => {
    setConfig({
      ...defaultLoadConfig,
      reasoningFormat: model.reasoningFormat ?? "auto"
    });
    setProjectorPath(model.mmprojPath || "");
    setConfirmTextOnly(false);
    setProjectorNotice("");
    setVramWarning(null);
    setError("");
  };

  // The mlock checkbox mirrors the Load Mode selection so the two controls can
  // never ask the server for contradictory loading behavior.
  const changeLoadMode = value => setConfig(previous => ({
    ...previous,
    loadMode: value,
    mlock: value === "auto" ? previous.mlock : ["mlock", "mmap+mlock"].includes(value)
  }));
  const mlockControlled = !!config && config.loadMode !== "auto";
  const expertHint = !model.architecture ? "Model architecture is unknown, so an explicit expert count cannot be forwarded to the server." : model.isMoe && model.expertCount ? `Total experts for MoE models only; this model reports ${model.expertCount}. Leave empty to keep the GGUF value.` : "Total experts for MoE models only — not active experts per layer. Leave empty (auto) for dense models.";

  // Live VRAM/RAM split. Rough by design: it follows the selected projector and
  // the device placement of KV cache and projector as the user changes them.
  const projectorBytes = projectorPath ? model.projectorCandidates?.find(candidate => candidate.path === projectorPath)?.fileIdentity?.size ?? null : null;
  const memory = config ? estimateMemoryUsage({
    model: {
      ...model,
      mmprojPath: projectorPath || null
    },
    config,
    projectorBytes
  }) : null;
  const memoryTitle = memory ? `GPU VRAM — weights ${formatMemory(memory.components.weightsVramMiB)}, KV cache ${formatMemory(memory.components.kvVramMiB)}, ` + `compute ${formatMemory(memory.components.computeMiB)}, projector ${formatMemory(memory.components.projectorVramMiB)}. ` + `System RAM — weights ${formatMemory(memory.components.weightsRamMiB)}, KV cache ${formatMemory(memory.components.kvRamMiB)}, ` + `projector ${formatMemory(memory.components.projectorRamMiB)}.` : undefined;
  const runLaunch = async allowPartialOffload => {
    if (busy || !config) return;
    setBusy(true);
    setError("");
    setVramWarning(null);
    try {
      const result = await window.api.launchEngine(model.id, {
        ...config,
        mmprojPath: projectorPath || null,
        rememberSettings: remember,
        allowPartialOffload
      });
      // The engine declined to load until the user acknowledges a likely
      // partial offload. Surface the advisory and let them decide.
      if (result?.requiresConfirmation) {
        setVramWarning(result.assessment);
        return;
      }
      if (!result?.success) throw new Error(result?.error || "Could not start the engine.");
      onLoaded(result);
      onClose();
    } catch (launchError) {
      setError(launchError.message);
    } finally {
      setBusy(false);
    }
  };
  const submit = async event => {
    event.preventDefault();
    if (busy || !config) return;
    if (!projectorPath && model.projectorCandidates?.length && !confirmTextOnly) {
      setConfirmTextOnly(true);
      return;
    }
    await runLaunch(false);
  };
  return <dialog ref={dialog} aria-labelledby="load-settings-title" onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }} className="model-settings-modal sk-surface-floating material-dialog sk-window sk-dialog fixed inset-0 m-auto h-[85dvh] max-h-[85dvh] w-[calc(100%-24px)] max-w-[1000px] overflow-clip p-0">
			<form onSubmit={submit} onInvalidCapture={event => {
      if (event.target.closest("#advanced-load-settings")) setAdvancedOpen(true);
    }} className="flex h-full min-h-0 flex-col">
				<header className="material-header sk-window-header sk-texture-grain flex shrink-0 items-center justify-between gap-3 px-4 py-4">
					<div className="flex min-w-0 items-center gap-3">
                        <span className="material-fill sk-fill grid size-9 shrink-0 place-items-center text-[var(--accent)]">
                            <LuSlidersHorizontal size={18} aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
						<h2 id="load-settings-title" className="text-sm font-semibold">
							Model load settings · llama.cpp
						</h2>
						<Tooltip content={model.name || model.id}>
							<p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
								{model.generalName || model.name || model.id}
							</p>
						</Tooltip>
                        </div>
					</div>
					<button type="button" aria-label="Close settings" onClick={onClose} disabled={busy} className="model-modal-icon ui-secondary-button material-control sk-button flex items-center justify-center size-7 cursor-pointer shrink-0">
						<LuX size={17} aria-hidden="true" />
					</button>
				</header>

				<div className="model-settings-body min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-4">
{!!model.projectorCandidates?.length && <section className={`${cardClass} space-y-3`}>{!!model.projectorCandidates?.length && <SelectField label="Multimodal projector" value={projectorPath} disabled={busy} onChange={event => {
            setProjectorPath(event.target.value);
            setConfirmTextOnly(false);
            setProjectorNotice("");
          }} hint="The last-used projector is remembered automatically for this model. Choose its matching projector; the engine validates it during loading.">
								<option value="">None (text only)</option>
								{model.projectorCandidates.map(candidate => <option key={candidate.path} value={candidate.path}>
										{candidate.name}
										{candidate.error ? " (metadata unreadable)" : ""}
									</option>)}
							</SelectField>}
					</section>}

					{error && <p role="alert" className="whitespace-pre-line break-words ui-radius-surface border border-[var(--error)] bg-[var(--surface)] p-3 text-[11px] leading-relaxed text-[var(--error)]">
							{error}
						</p>}
					{vramWarning && <div role="alert" className="ui-radius-surface border border-[var(--accent)] bg-[var(--active-chat)] p-3 text-[11px] leading-relaxed text-[var(--text-primary)]">
							<p className="flex items-start gap-2">
								<LuTriangleAlert size={15} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
								<span>{vramWarning.message}</span>
							</p>
							<div className="mt-2 flex items-center gap-2 pl-[23px]">
								<button type="button" disabled={busy} onClick={() => runLaunch(true)} className={secondaryButton}>
									Continue anyway
								</button>
								<button type="button" disabled={busy} onClick={() => {
              setVramWarning(null);
              onClose();
            }} className={secondaryButton}>
									Cancel load
								</button>
							</div>
						</div>}
					{!config && !error && <p role="status" className="text-sm text-[var(--text-secondary)]">
							Loading saved settings…
						</p>}

					{config && <fieldset disabled={busy} className="grid min-w-0 items-start gap-3 sm:grid-cols-2 disabled:opacity-40">
<div className={`${cardClass} sm:col-span-2`}>
<SectionHeading Icon={LuCpu} title="Context & GPU" description="Choose conversation capacity and where the model runs." />
<div className="grid gap-3 sm:grid-cols-2">
<ModelGpuPlacement config={config} onChange={next => { setConfig(next); setVramWarning(null); }} />
<NumberField label="Context length" hint="Maximum tokens available for the conversation and response." min={1} max={2147483647} step={1} required value={config.contextLength} onChange={event => update("contextLength", event.target.value === "" ? "" : Number(event.target.value))} />
<SelectField label="GPU placement" value={typeof config.gpuOffload === "number" || config.gpuOffload === "" ? "custom" : config.gpuOffload} onChange={event => update("gpuOffload", event.target.value === "custom" ? 0 : event.target.value)} hint="Auto fits the model to available memory. All keeps the trunk on GPU; experts can be placed separately.">
<option value="auto">Automatic</option><option value="all">All GPU layers</option><option value="custom">Custom layer count (Advanced)</option>
</SelectField>
</div></div>
<div className={`${cardClass} sm:col-span-2`}>
<SectionHeading Icon={LuCpu} title="Processing" description="Control batching, simultaneous predictions, and CPU usage." />
<div className="grid gap-3 sm:grid-cols-2">{integerFields.filter(([key]) => key !== "contextLength").map(([key, label, hint]) => <NumberField key={key} label={label} hint={hint} min={1} max={2147483647} step={1} required value={config[key]} onChange={event => update(key, event.target.value === "" ? "" : Number(event.target.value))} />)}
</div></div>
<div className={cardClass}>
<SectionHeading Icon={LuLayers} title="KV cache" description="Choose cache precision and where conversation memory is stored." />
<div className="grid gap-3">
									{[["cacheTypeK", "K-Cache Precision", "Key cache precision. f16 is FP16 KV cache."], ["cacheTypeV", "V-Cache Precision", "Value cache precision. Explicit K/V precision selections always take precedence."]].map(([key, label, hint]) => <SelectField key={key} label={label} hint={hint} value={config[key]} onChange={event => update(key, event.target.value)}>
											<option value="f16">f16</option>
											<option value="q8_0">q8_0</option>
											<option value="q4_0">q4_0</option>
										</SelectField>)}
									<SelectField label="KV Cache Offload" hint="Where the KV cache lives: GPU (default) or CPU. This is not cache precision — precision sets the data type, offload sets the device." value={config.kvCacheOffload} onChange={event => update("kvCacheOffload", event.target.value)}>
										<option value="gpu">GPU (default)</option>
										<option value="cpu">CPU</option>
									</SelectField>
</div></div>
<div className={cardClass}>
<SectionHeading Icon={LuSparkles} title="Generation" description="Use the model's built-in draft head when available." />
									<CheckboxField label="Multi-token prediction (MTP)" hint={model.mtpLayers > 0 ? "Use the model’s built-in draft head to speed up generation. Uses some additional memory; tune draft depth in Advanced settings." : "This GGUF has no MTP/nextn layers, so the setting has no effect."} checked={!!config.mtp} disabled={!model.mtpLayers} onChange={event => update("mtp", event.target.checked)} />

</div>
<div className={`${cardClass} sm:col-span-2`}>
<SectionHeading Icon={LuHardDrive} title="Expert memory" description="For MoE models, cache frequently used experts on GPU." />
<div className="grid gap-3 sm:grid-cols-2">
									<SelectField label="MoE expert placement" value={config.moePlacement} onChange={event => {
                update("moePlacement", event.target.value);
                if (event.target.value === "partial" && !config.moeCpuLayers) update("moeCpuLayers", 1);
              }} hint="Store expert weights in system memory and optionally cache frequently used experts on GPU. For MoE models only.">
										<option value="default">Follow GPU layer placement</option><option value="cpu">All experts in system memory</option><option value="partial">First layers' experts in system memory</option>
									</SelectField>

<NumberField label="GPU expert cache (GiB)" min={0} max={2097151} step="any" required value={config.moeCacheMiB === "" ? "" : config.moeCacheMiB / 1024} hint="0 disables caching. Larger caches keep more host experts on GPU. Leave room for context and runtime memory." onChange={event => update("moeCacheMiB", event.target.value === "" ? "" : Math.round(Number(event.target.value) * 1024))} />
</div></div>
<details className="sm:col-span-2" open={advancedOpen} onToggle={event => setAdvancedOpen(event.currentTarget.open)}>
<summary className={`${secondaryButton} list-none [&::-webkit-details-marker]:hidden`}>
<LuChevronRight size={14} className={advancedOpen ? "rotate-90" : ""} aria-hidden="true" />
Advanced settings
</summary>
<div id="advanced-load-settings" className="mt-3 grid gap-3 sm:grid-cols-2">
					<section className={`${cardClass} space-y-3 sm:col-span-2`}>
						<SectionHeading Icon={LuCpu} title="Model information" />
						<dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4 text-[11px]">
							{[["Architecture", model.architecture], ["Declared context", model.contextLength], ["Layers", model.layerCount], ["Experts", model.expertCount]].map(([label, value]) => <div key={label} className="min-w-0">
									<dt className="text-[11px] leading-relaxed text-[var(--text-muted)]">{label}</dt>
									<dd className="truncate tabular-nums">{value ?? "—"}</dd>
								</div>)}
						</dl>
						<details className="group text-[11px] text-[var(--text-muted)]">
							<summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 transition-colors hover:text-[var(--text-primary)] [&::-webkit-details-marker]:hidden">
								More model metadata
								<LuChevronRight size={12} aria-hidden="true" className="transition-transform duration-200 group-open:rotate-90" />
							</summary>
							<dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
								{[["Active experts per token", model.activeExpertCount], ["Embedding size", model.embeddingLength], ["Attention heads", model.attentionHeads], ["KV heads", model.kvHeads], ["MTP layers", model.mtpLayers ?? 0], ["Expert layer indices", model.expertLayers?.join(", ")]].map(([label, value]) => <div key={label}>
										<dt>{label}</dt>
										<dd className="break-words text-[var(--text-primary)]">
											{value ?? "Unknown"}
										</dd>
									</div>)}
							</dl>
						</details>
						<p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
							Image: {model.declaredCapabilities?.image ? "inferred" : "unknown"} · Audio:{" "}
							{model.declaredCapabilities?.audio ? "inferred" : "unknown"} · Video: unknown.
							Media support is verified after loading. Declared context is not the runtime
							context.
						</p>
						{model.metadataError && <p className="text-xs text-[var(--text-muted)]">
								Metadata could not be fully read: {model.metadataError}
							</p>}
						</section>
<div className={`${cardClass} sm:col-span-2`}>
<SectionHeading Icon={LuCpu} title="GPU layers" />
<NumberField label="Manual layer count" hint="Used when GPU placement is set to a custom layer count. 0 runs on CPU." min={0} max={2147483647} step={1} required disabled={["auto", "all"].includes(config.gpuOffload)} value={["auto", "all"].includes(config.gpuOffload) ? "" : config.gpuOffload} onChange={event => update("gpuOffload", event.target.value === "" ? "" : Number(event.target.value))} />
</div>

							<div className={cardClass}>
								<SectionHeading Icon={LuLayers} title="Prompt cache & attention" description="Host prompt snapshots, context checkpoints, and attention behavior." />
								<div className="grid gap-3">

									<NumberField label="Host prompt cache (MiB)" hint="System RAM budget for prompt snapshots. Default: 2048 MiB. 0 disables snapshots; positive values allow stored prompts to be reused across requests. Active KV reuse and context checkpoint settings are unchanged. Retained snapshots are excluded from the RAM estimate." min={0} max={2147483647} step={1} required value={config.promptCacheMiB} onChange={event => update("promptCacheMiB", event.target.value === "" ? "" : Number(event.target.value))} />
									<NumberField label="Context checkpoints" hint="Maximum checkpoints per slot (0–32). Default: 32. 0 disables checkpoints. Each checkpoint uses system RAM; this is separate from the host prompt cache. Reload the model to apply." min={0} max={32} step={1} required value={config.contextCheckpoints} onChange={event => update("contextCheckpoints", event.target.value === "" ? "" : Number(event.target.value))} />
									<SelectField label="Flash attention" value={config.flashAttention} onChange={event => update("flashAttention", event.target.value)} className="z-9999">
										<option value="auto">Auto</option>
										<option value="on">On</option>
										<option value="off">Off</option>
									</SelectField>
								</div>
							</div>

							<div className={cardClass}>
								<SectionHeading Icon={LuHardDrive} title="Model loading & memory" description="How model weights are read into memory for this model." />
								<div className="grid gap-3">
									<SelectField label="Load Mode" hint="Auto keeps llama-server's default memory mapping. 'none' disables mmap-style model loading (recommended when tensors are pinned to CPU); mlock variants keep weights resident in RAM." value={config.loadMode} onChange={event => changeLoadMode(event.target.value)}>
										<option value="auto">Auto</option>
										<option value="mmap">mmap</option>
										<option value="none">none</option>
										<option value="mlock">mlock</option>
										<option value="mmap+mlock">mmap + mlock</option>
										<option value="dio">Direct I/O</option>
									</SelectField>
									<SelectField label="Lazy loading" value={config.lazyMode} onChange={event => update("lazyMode", event.target.value)} hint="Read large embedding tables, such as the engram, from disk on demand. On requires memory mapping support.">
										<option value="auto">Auto</option><option value="on">On</option><option value="off">Off</option>
									</SelectField>
									<CheckboxField label="Automatic memory fitting" checked={config.autoFit} onChange={event => update("autoFit", event.target.checked)} hint="Allow the engine to fit unset settings to available GPU memory. Turn off for an explicit expert-cache configuration." />
									<CheckboxField label="Lock in System RAM (mlock)" hint={mlockControlled ? "Controlled by the Load Mode selection above." : "Keep model weights resident in RAM."} checked={config.mlock} disabled={mlockControlled} onChange={event => update("mlock", event.target.checked)} />
									{(!!model.projectorCandidates?.length || !!projectorPath) && <CheckboxField label="Offload vision projector to GPU" hint="Uncheck to keep the multimodal projector on the CPU (llama-server --no-mmproj-offload). This frees the projector's VRAM at the cost of slower image encoding; text generation is unaffected." checked={config.mmprojOffload} onChange={event => update("mmprojOffload", event.target.checked)} />}
									{config.moePlacement === "partial" && <NumberField label="CPU expert layers" min={1} max={2147483647} step={1} required value={config.moeCpuLayers} onChange={event => update("moeCpuLayers", event.target.value === "" ? "" : Number(event.target.value))} />}
									<NumberField label="GPU expert cache (MiB)" min={0} max={2147483647} step={1} required value={config.moeCacheMiB} hint="0 disables caching. Reserve GPU memory for frequently used host experts; leave space for context and runtime buffers." onChange={event => update("moeCacheMiB", event.target.value === "" ? "" : Number(event.target.value))} />
									<NumberField label="Expert cache CPU share" min={0} max={1} step={0.05} required value={config.moeCacheCpuShare} disabled={!config.moeCacheMiB} hint="Fraction of cache misses computed on CPU once the cache fills. 0 uploads all misses to GPU; 1 computes all misses on CPU." onChange={event => update("moeCacheCpuShare", event.target.value === "" ? "" : Number(event.target.value))} />
									<NumberField label="MoE Expert Count" hint={expertHint} min={1} max={2147483647} step={1} placeholder="Auto" disabled={!model.architecture} value={config.moeExpertCount ?? ""} onChange={event => update("moeExpertCount", event.target.value === "" ? null : Number(event.target.value))} />
									<NumberField label="MTP draft depth" min={1} max={2147483647} step={1} placeholder="Auto (engine default)" value={config.mtpDraftMax ?? ""} disabled={!config.mtp || !model.mtpLayers} hint="Maximum tokens drafted per step. Larger values help only when enough drafts are accepted." onChange={event => update("mtpDraftMax", event.target.value === "" ? null : Number(event.target.value))} />
								</div>
							</div>

							<div className={`${cardClass} sm:col-span-2`}>
								<SectionHeading Icon={LuSlidersHorizontal} title="Template & sampling" description="Per-model defaults for templating and generation." />
								<div className="grid items-start gap-3 sm:grid-cols-2">
									<SelectField label="Chat Template" value={config.chatTemplate} onChange={event => update("chatTemplate", event.target.value)}>
										<option value="auto">Default (GGUF Embedded)</option>
										<option value="llama3">Llama 3</option>
										<option value="chatml">ChatML</option>
										<option value="deepseek">DeepSeek / R1</option>
										<option value="gemma">Gemma</option>
									</SelectField>
									<SelectField label="Reasoning Format" value={config.reasoningFormat} onChange={event => update("reasoningFormat", event.target.value)}>
										<option value="auto">Auto</option>
										<option value="deepseek">DeepSeek</option>
										<option value="none">None</option>
									</SelectField>
									<NumberField label="Seed" hint="Optional. Leave empty to use the server default." min={-1} max={4294967295} step={1} placeholder="Server default" value={config.seed ?? ""} onChange={event => update("seed", event.target.value === "" ? null : Number(event.target.value))} />
								</div>
							</div>
</div>
</details>
						</fieldset>}
				</div>

				{(confirmTextOnly || projectorNotice) && <div role="alert" className="shrink-0 border-t border-[var(--border)] bg-[var(--active-chat)] px-4 py-3 text-[11px] leading-relaxed text-[var(--text-primary)]">
						{projectorNotice && <p>{projectorNotice}</p>}
						{confirmTextOnly && <p>
								A multimodal projector is available, but none is selected. Multimodal input
								will be unavailable. Choose a projector above, or click{" "}
								<strong>Load text only</strong> to continue.
							</p>}
					</div>}

				{config && memory && <Tooltip content={memoryTitle}>
						<div className="material-footer sk-window-footer flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1 px-4 py-3 text-[11px]">
							<span className="inline-flex items-center gap-1.5">
								<LuCpu size={13} className="text-[var(--accent)]" aria-hidden="true" />
								<span className="text-[var(--text-muted)]">GPU VRAM</span>
								<strong className="tabular-nums">{formatMemory(memory.vramMiB)}</strong>
							</span>
							<span className="inline-flex items-center gap-1.5">
								<LuHardDrive size={13} className="text-[var(--accent)]" aria-hidden="true" />
								<span className="text-[var(--text-muted)]">System RAM</span>
								<strong className="tabular-nums">{formatMemory(memory.ramMiB)}</strong>
							</span>
							<span className="text-[11px] leading-relaxed text-[var(--text-muted)]">
									{memory?.notes.includes("expert-placement-unknown") ? "Expert-cache placement estimate unavailable; check engine memory after loading." : "rough estimate · excludes host prompt snapshots and runtime/OS/driver overhead"}
								{memory.confidence !== "high" || memory.ramIncomplete ? " · some sizes unknown" : ""}
							</span>
						</div>
					</Tooltip>}

				<footer className="material-footer sk-window-footer flex shrink-0 flex-wrap items-center justify-end gap-2 px-4 py-3">
					<div className="mr-auto">
						<CheckboxField label="Remember settings for this model" disabled={busy || !config} checked={remember} onChange={event => setRemember(event.target.checked)} />
					</div>
					<button type="button" style={{
          height: 40,
          minHeight: 40,
          boxSizing: "border-box"
        }} disabled={busy || !config} onClick={resetDefaults} className={`${secondaryButton} h-10 py-0`}>
						Reset to defaults
					</button>
					<button type="button" style={{
          height: 40,
          minHeight: 40,
          boxSizing: "border-box"
        }} disabled={busy} onClick={onClose} className={`${secondaryButton} h-10 py-0`}>
						Cancel
					</button>
					<button type="submit" style={{
          height: 40,
          minHeight: 40,
          boxSizing: "border-box"
        }} disabled={busy || !config} className="material-primary sk-button sk-primary inline-flex h-10 cursor-pointer items-center justify-center gap-2 px-3 py-0 text-xs font-semibold">
						{busy ? <LuSparkles size={16} aria-hidden="true" /> : <LuPlay size={16} aria-hidden="true" />}
						{busy ? "Starting…" : confirmTextOnly ? "Load text only" : "Load model"}
					</button>
				</footer>
			</form>
		</dialog>;
}
