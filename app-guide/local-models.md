# Local models and engine

## Set up local chat

1. Set **Settings → Storage & Data → Model Directory → Change Directory** to the folder where you want to keep your models.
2. Download a compatible GGUF model for llama.cpp or a version 2 `.basalt` pack for Basalt from the **Models** page, or place existing files in that folder. Model weights and the installed engine are separate requirements.
3. Use the app's model list/picker to select a discovered local model and open its loading controls.
4. Review loading settings, load it, and wait for engine readiness before sending.

The server must be available through the configured launch setup or PATH. Hardware capacity and model architecture affect compatibility. Do not promise that any GGUF will run on any machine.

## Discover and download models

Open **Models** using the cube icon beside Tasks and Engine in the top navigation, or open the header model picker and choose **Discover models**. The page keeps its search and selected model when you switch to another page during the current app session.

1. Search by model name or author. Choose **Most downloaded**, **Most liked**, or **Recently updated** to sort results, and use **Previous** / **Next** for more results. Results are filtered to repositories containing GGUF or Basalt model files; projector-only repositories are excluded.
2. Select a result to view its model card, license when available, capability badges, and download options.
3. Choose **Model file**. Each option identifies GGUF or Basalt, its filename, size, and the number of parts for split GGUFs. All parts of a selected split GGUF are downloaded together. An incomplete split set cannot be selected for downloading.
4. For GGUF models with separate vision/audio projectors, choose the matching file under **Vision / audio projector** if needed. It is optional and is not selected automatically. Basalt packs use their own embedded components and engine settings.
5. Check the destination shown beneath **Models**, then choose **Download**. Files are saved directly into the **Model Directory** configured in Settings; there is no separate Hugging Face model cache to select. Each download keeps the destination it started with, even if the setting changes later. Existing files with the same names are not overwritten.

The app downloads public ungated models without a Hugging Face login or token. Gated models can appear in results but show **Gated · Download unavailable**; terminal login does not enable their download in Continuum. A successful download does not establish that the installed engine supports that model's architecture.

### Manage downloads

Click **Downloads** at the top right of the Models page. This opens a download activity popover; it also opens when a download starts. Each entry shows its status, downloaded/total size, and transfer speed while available. Downloads run in a queue and continue when you switch to chat or another page while Continuum remains open.

- **Pause** (pause icon) stops a queued or active transfer without discarding its partial files.
- **Resume** (play icon) continues a paused or failed transfer. After an app restart, unfinished jobs are paused and can be resumed here. If the server cannot resume a partial file, that file starts over.
- **Cancel** (× on an unfinished entry) stops the download, deletes its partial files, and removes the entry.
- **Dismiss** (× on a finished entry) or **Clear finished** removes finished activity entries without deleting downloaded models.

Files remain unfinished until all selected files have downloaded. The app checks sizes and verifies SHA-256 checksums when provided by Hugging Face before publishing the files to the library. Completed downloads trigger a model-library refresh; open the model picker to load the model. Downloading does not automatically load it.

### Capability badges and memory warnings

**Vision**, **Tool calling**, and **Thinking** appear beneath the selected model's title, with compact icons in search results. Highlighted badges indicate advertised support. **Unsupported** requires an explicit negative metadata value; **Unknown** means there is insufficient evidence, not that the capability is absent. Search icons use the metadata available in search results; selecting a model can reveal additional evidence.

Hover a badge or icon for its evidence and source. Detection uses Hugging Face tags, model configuration, and chat-template metadata. When a repository declares one base model, missing capability information can be inherited from that model, with the source named in the tooltip. These are metadata-based indications, not runtime tests: the installed engine, load settings, template, and any required projector still determine what works.

The **Likely exceeds GPU VRAM** warning compares selected download sizes with detected GPU memory. It is a rough guide, not a complete loading estimate. Context, runtime buffers, and other GPU use require additional memory; absence of a warning does not guarantee the model fits. Memory readings may be unavailable on unsupported hardware.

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

### Basalt loading options

Basalt packs use a separate load settings form. **CPU workers** can be left empty for automatic sizing. **KV cache precision → Automatic** uses the model default; known model formats are shown when available. **Speculative window (tokens)** counts the accepted token and drafts: 0 or 1 disables speculation, while an empty field uses the pack default.

Expand **Advanced Basalt settings** for prompt chunks and CPU share, resident expert RAM budgets, relative GPU shares and peer reserves, expert profiles and adaptation, KV streaming, conversation RAM/disk caches, drafting, RoPE/YaRN context scaling, and elastic expert GPU memory. Empty advanced fields use engine defaults. Profile and cache paths must be absolute. GPU shares require one positive value per selected GPU; disabling the shared KV pool requires at least two concurrent predictions. Model-specific settings still require support from the pack and installed Basalt engine. Elastic memory enables Basalt’s runtime VRAM API; it does not automatically rebalance other applications.

## Engine and local API

Open **Local engine** to inspect all tracked local model processes. **Performance view** switches the instruments between **All models** and one model. Individual model cards show status, input/output speeds and tokens, active requests, API endpoint, GPU choices, and uptime. Both llama.cpp and Basalt support live prompt-processing and generation speed monitoring, including speedometers and recent speed charts, when the installed engine supplies the required data. Continuum reads llama.cpp’s live speeds from progress logs and polls Basalt’s metrics endpoint for its live speeds. **Layers on GPU** currently reports layer counts only for llama.cpp, using its startup diagnostics; Basalt shows **Not reported**. This describes Continuum’s reporting support, not whether Basalt uses the GPU. Context usage is not shown here because each chat tab has its own context. Each model has its own speedometer needle and readings. The area charts show recent prefill/generation timing samples, with a model-colored fill fading to transparent. Collected history survives switching pages for the same model process; collection pauses while this page is hidden. Hover shows a dot and the sampled speed in the readout above the chart, without a popover or vertical guide. Leaving the chart restores the live or last speed. They do not plot context usage. Device memory meters remain device-wide when a single model is selected. **Load model** opens the model selector. Use **Unload model** on an individual card or **Unload all models** in the page header; active replies finish before a deferred unload.

Engine logs offer an **All logs** button followed by a grouped button for each model. Each row shows its timestamp, model, and severity. A model filter includes its retained output even after that model unloads; the bounded log history is shared, and **Clear logs** clears all models.

Under **Local API server**, choose **Model API** to configure the selected running model's port and copy its actual OpenAI Base URL. Each model needs its own port. The form blocks another running model's port; backend checks also reject conflicting model reservations and ports occupied by another service. Blank means automatic port allocation.

**Save port** stores a per-model preference for the next reload. The currently running endpoint does not move immediately, and **Copy URL** continues to copy that actual endpoint. With no engines running, the selector offers **Default for future loads**. Models without explicit preferences use a predictable sequence starting from the default port: `8080`, `9090`, `10100`, `11110`, and so on (increments of 1010). Ports held or reserved by another running model are skipped; occupied secondary ports are skipped too. A saved per-model port is reused when available. If another running model now owns or reserves it, loading assigns the next available port in the sequence and updates that model’s saved preference. Manual port saves still reject conflicts. A custom port occupied by an unrelated service reports an error. Choosing a blank port explicitly still requests an OS-assigned automatic port. Existing running endpoints stay unchanged until the models are reloaded.

These local endpoints are separate from external cloud provider connections. Engine idle timeout controls how long models remain in memory when idle. Engine controls live on this page, not an Engine & API tab in the main Settings modal.

### Reading engine memory figures

The engine dashboard distinguishes host model buffers, file mappings resident in RAM, nonresident mappings and engine swap. **Engine RAM** includes resident mappings and runtime overhead. Adding those figures together can double-count memory. Nonresident file pages may still be in the operating system cache. **Cache reuse** describes previously processed prompt tokens, which is separate from disk storage for [retained command output](tools-and-permissions.md#retained-command-output).

## Won't load, slow, or out of memory?

Read the engine error/log first. Check the server executable, architecture support, model file, available RAM/VRAM, context size, and projector compatibility. Reduce memory-heavy loading choices when the error indicates memory pressure. Slow generation, slow loading, and a frozen interface are separate symptoms. Cloud chat can use a selected cloud endpoint independently of local-engine inference.

Sources: src/components/ModelsPage.jsx; src/main/modelDownloads.js; src/main/hubCapabilities.js; src/main/modelScanner.js; src/main/engineTelemetry.js; src/main/basaltEngine.js; src/main/engineManager.js; src/main/basaltTelemetry.js; src/main/engineTimingHistory.js; src/components/ModelSettingsModal.jsx; src/components/ModelGpuPlacement.jsx; src/components/main-app/ModelSelectorModal.jsx; src/components/EngineDashboard.jsx; src/components/EngineIdleSettings.jsx; src/components/LocalApiSettings.jsx; src/main/engineDevices.js; src/main/modelApiPorts.js; main.js.

## Basalt and engine installation paths

Continuum chooses the engine from the file extension: `.gguf` uses llama.cpp and `.basalt` uses Basalt. Both can be installed in separate locations and loaded models keep independent API ports and unload controls.

In **Settings → General**, set each engine's installation folder, its `bin` folder, or its executable path under **Inference engines**. Empty fields use PATH and common executable locations; Continuum does not assume a particular model or installation directory. `CONTINUUM_BASALT` and `CONTINUUM_LLAMA_SERVER` are optional executable overrides when no path is saved. Basalt must be a complete working installation with its serving dependencies, not just a copied engine binary.

Rescan the model directory to find Basalt packs. Their load settings use Basalt's context limit, concurrency, system GPU numbers, KV format, expert memory mode, worker count, drafting, vision, and memory reserves. Basalt validates model-specific combinations. A model's embedded GGUF metadata declaring MTP does not mean its pack contains the required draft components.

Defaults use an 8K context, one request, memory-mapped experts, vision off, and drafting off. These reduce initial memory pressure; they do not guarantee that a model fits. Basalt's runtime health must report loaded weights before Continuum marks it ready. Basalt provides live performance data on the **Local engine** page. While the page is visible, Continuum polls the model’s metrics endpoint for prompt-processing and generation speeds; these update its speedometers and recent speed charts during a request. Completed-request log timings supply processed input/output token totals and final timing samples, without counting live speed samples as additional tokens. If live metrics are unavailable or stale, the dashboard clears the live reading and retains the last available speed. Both engines have live performance monitoring. Continuum’s **Layers on GPU** count and partial-offload warnings currently use llama.cpp startup diagnostics; Basalt’s integration does not populate that layer count. Live speed monitoring and layer-placement reporting are separate measurements.
