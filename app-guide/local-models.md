# Local models and engine

## Set up local chat

1. Obtain a compatible GGUF model and a compatible llama.cpp `llama-server`. Model weights and the server are separate requirements.
2. Set **Settings → Storage & Data → Model Directory → Change Directory** to the folder containing your models.
3. Use the app's model list/picker to select a discovered local model and open its loading controls.
4. Review loading settings, load it, and wait for engine readiness before sending.

The server must be available through the configured launch setup or PATH. Hardware capacity and model architecture affect compatibility. Do not promise that any GGUF will run on any machine.

## Keep multiple models loaded

Load an additional model from the header's model picker while another model is already loaded. The app starts a separate engine process and API endpoint for each model; available RAM/VRAM must cover all loaded models. Heavy model loads run one at a time, and an active agent turn can defer loading or reloading.

A loaded model shows **Loaded** in the picker. Choose **Use** to select it for the current chat without loading it again or unloading the other models. The selected row shows **Active**. Chats can select different loaded models and route to their respective endpoints. Use a loaded model's unload control to stop only that engine; idle timeout can also unload idle engines.

## Choose GPUs

In **Model load settings → Context & GPU → GPU devices**, use **Refresh GPUs** to query the installed engine's supported devices. Device IDs such as `CUDA0` are engine identifiers; they should not be assumed to match system GPU numbering.

- Leave **Automatic device selection** enabled to let the engine choose devices.
- Select one device to place this model on that GPU. Other models can select different GPUs.
- Select two or more devices to split this model's layers and GPU-resident KV cache across them. Leave **Automatic split proportions** enabled, or disable it and enter a positive relative weight for each selected device. For example, `2 : 1` requests twice the weight allocation on the first selected device; it is not a promise of an exact VRAM split.
- Changing the selected devices resets custom proportions to automatic. **Remember settings for this model** saves the device choices and proportions. Reload the model to apply changes; unavailable saved device IDs must be changed before loading.

GPU offload layer count, KV cache offload, and expert placement remain separate controls. CPU-resident components stay on CPU. Multi-GPU support depends on the installed engine and its backend; selecting more GPUs does not guarantee faster generation or that a model fits. Device memory readings describe total device use, including other applications. Current live memory meters use NVIDIA telemetry and may be unavailable for other backends.

## Loading options

- **Compute & context:** context size and CPU/GPU allocation affect memory use and speed. Larger context generally needs more memory. Automatic GPU allocation avoids choosing a manual layer count.
- **Cache & attention:** KV cache/offload and Flash attention depend on server/model support. Host prompt cache is specified in MiB; Context checkpoints concerns reusable engine state, not user-visible file recovery.
- **Model loading & memory:** Load Mode, mlock, vision-projector offload, MoE expert count, and MTP are compatibility-dependent advanced settings. Leave defaults unless a specific model/server requirement or measured problem justifies a change.
- **Template & sampling:** Chat Template, Reasoning Format, and Seed affect request formatting or generation. A wrong template/reasoning format can cause poor or malformed output.
- **Multimodal projector:** some vision models need matching projector weights. A text model does not gain vision support merely by attaching an image.
- **Remember settings for this model** stores loading choices. Reset restores the load form's defaults; loading applies them.

## Engine and local API

Open **Local engine** to inspect all tracked local model processes. **Performance view** switches the instruments between **All models** and one model. Individual model cards show status, input/output speeds and tokens, active requests, API endpoint, GPU choices, reported GPU layer offload, and uptime. Context usage is not shown here because each chat tab has its own context. Each model has its own speedometer needle and readings. The area charts show recent prefill/generation timing samples, with a model-colored fill fading to transparent. Collected history survives switching pages for the same model process; collection pauses while this page is hidden. Hover shows a dot and the sampled speed in the readout above the chart, without a popover or vertical guide. Leaving the chart restores the live or last speed. They do not plot context usage. Device memory meters remain device-wide when a single model is selected. **Load model** opens the model selector. Use **Unload model** on an individual card or **Unload all models** in the page header; active replies finish before a deferred unload.

Engine logs offer an **All logs** button followed by a grouped button for each model. Each row shows its timestamp, model, and severity. A model filter includes its retained output even after that model unloads; the bounded log history is shared, and **Clear logs** clears all models.

Under **Local API server**, choose **Model API** to configure the selected running model's port and copy its actual OpenAI Base URL. Each model needs its own port. The form blocks another running model's port; backend checks also reject conflicting model reservations and ports occupied by another service. Blank means automatic port allocation.

**Save port** stores a per-model preference for the next reload. The currently running endpoint does not move immediately, and **Copy URL** continues to copy that actual endpoint. With no engines running, the selector offers **Default for future loads**. Models without explicit preferences use a predictable sequence starting from the default port: `8080`, `9090`, `10100`, `11110`, and so on (increments of 1010). Ports held or reserved by another running model are skipped; occupied secondary ports are skipped too. A saved per-model port is reused when available. If another running model now owns or reserves it, loading assigns the next available port in the sequence and updates that model’s saved preference. Manual port saves still reject conflicts. A custom port occupied by an unrelated service reports an error. Choosing a blank port explicitly still requests an OS-assigned automatic port. Existing running endpoints stay unchanged until the models are reloaded.

These local endpoints are separate from external cloud provider connections. Engine idle timeout controls how long models remain in memory when idle. Engine controls live on this page, not an Engine & API tab in the main Settings modal.

## Won't load, slow, or out of memory?

Read the engine error/log first. Check the server executable, architecture support, model file, available RAM/VRAM, context size, and projector compatibility. Reduce memory-heavy loading choices when the error indicates memory pressure. Slow generation, slow loading, and a frozen interface are separate symptoms. Cloud chat can use a selected cloud endpoint independently of local-engine inference.

Sources: src/components/ModelSettingsModal.jsx; src/components/ModelGpuPlacement.jsx; src/components/main-app/ModelSelectorModal.jsx; src/components/EngineDashboard.jsx; src/components/EngineIdleSettings.jsx; src/components/LocalApiSettings.jsx; src/main/engineDevices.js; src/main/modelApiPorts.js; main.js.
