// Read engine readiness directly, since the chat may still have a cloud model
// selected and its rendered engine list can lag behind startup.
export async function prepareRecoveryModel(modelId, { api, load, signal }) {
  if (!api?.status || !api?.onStatus) throw new Error('Engine status is unavailable.');
  signal?.throwIfAborted();
  let latest;
  let resolveReady, rejectReady;
  let observed = false;
  let finished = false;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  // A load failure can arrive while the launch call is pending.
  ready.catch(() => {});
  const inspect = status => {
    latest = status;
    const engine = status?.engines?.find(item => item.modelPath === modelId);
    if (engine) observed = true;
    if (engine?.isLoaded && engine.contextStatus === 'ready') {
      finished = true;
      resolveReady();
    } else if (engine?.contextStatus === 'warmup-failed' || engine?.contextStatus === 'error' ||
      (observed && (!engine || engine.contextStatus === 'stopped'))) {
      finished = true;
      rejectReady(new Error(engine?.warmupError || engine?.error || 'The selected model stopped before it became ready.'));
    }
  };
  const abort = () => { finished = true; rejectReady(signal.reason || new Error('Model preparation cancelled.')); };
  const unsubscribe = api.onStatus(inspect);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const snapshot = await api.status();
    signal?.throwIfAborted();
    if (!latest) inspect(snapshot);
    const engine = latest?.engines?.find(item => item.modelPath === modelId);
    if (!finished && !['loading', 'warming'].includes(engine?.contextStatus)) {
      if (!load) throw new Error('Local model loading is unavailable.');
      await load(modelId);
      inspect(await api.status());
    }
    await ready;
    signal?.throwIfAborted();
  } finally {
    unsubscribe?.();
    signal?.removeEventListener('abort', abort);
  }
}
