# Local models and engine

## Set up local chat

1. Obtain a compatible GGUF model and a compatible llama.cpp `llama-server`. Model weights and the server are separate requirements.
2. Set **Settings → Storage & Data → Model Directory → Change Directory** to the folder containing your models.
3. Use the app's model list/picker to select a discovered local model and open its loading controls.
4. Review loading settings, load it, and wait for engine readiness before sending.

The server must be available through the configured launch setup or PATH. Hardware capacity and model architecture affect compatibility. Do not promise that any GGUF will run on any machine.

## Loading options

- **Compute & context:** context size and CPU/GPU allocation affect memory use and speed. Larger context generally needs more memory. Automatic GPU allocation avoids choosing a manual layer count.
- **Cache & attention:** KV cache/offload and Flash attention depend on server/model support. Host prompt cache is specified in MiB; Context checkpoints concerns reusable engine state, not user-visible file recovery.
- **Model loading & memory:** Load Mode, mlock, vision-projector offload, MoE expert count, and MTP are compatibility-dependent advanced settings. Leave defaults unless a specific model/server requirement or measured problem justifies a change.
- **Template & sampling:** Chat Template, Reasoning Format, and Seed affect request formatting or generation. A wrong template/reasoning format can cause poor or malformed output.
- **Multimodal projector:** some vision models need matching projector weights. A text model does not gain vision support merely by attaching an image.
- **Remember settings for this model** stores loading choices. Reset restores the load form's defaults; loading applies them.

## Engine and local API

The engine page contains engine status/diagnostics and local API controls. The local API server has a port setting; this is separate from adding an external cloud provider. Engine idle timeout controls how long the model stays in memory when idle. Do not direct users to an Engine & API tab in the main Settings modal: that tab is absent from the current layout.

## Won't load, slow, or out of memory?

Read the engine error/log first. Check the server executable, architecture support, model file, available RAM/VRAM, context size, and projector compatibility. Reduce memory-heavy loading choices when the error indicates memory pressure. Slow generation, slow loading, and a frozen interface are separate symptoms. Cloud chat can use a selected cloud endpoint independently of local-engine inference.

Sources: src/components/ModelSettingsModal.jsx; src/components/EngineIdleSettings.jsx; src/components/LocalApiSettings.jsx; README.md.
