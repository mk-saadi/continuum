// A local selection may name an already-loaded engine. Preserve that explicit
// choice rather than replacing it with the last-loaded fallback.
export function providerModelSelection(provider, defaultLocalModel) {
  return provider.type === 'cloud'
    ? `cloud:${provider.provider}:${provider.model}`
    : provider.modelPath ?? defaultLocalModel;
}
