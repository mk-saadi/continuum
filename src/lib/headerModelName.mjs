// Compact header label only; identifiers and the model picker keep their details.
export function headerModelName(value, fallback = '') {
  const raw = String(value || fallback).trim();
  if (!raw) return 'Select Model';
  const cloud = /^cloud:[^:]+:(.+)$/.exec(raw);
  let name = (cloud?.[1] || raw).split(/[\\/]/).pop().trim();
  name = name.replace(/\.(?:gguf|basalt|bin|safetensors)$/i, '')
    .replace(/-\d{5}-of-\d{5}$/i, '');
  // Keep the model family/version/size, dropping packaging and quantization.
  name = name.replace(/[-_](?:GSQ|RCO|GGUF|[IQ]Q?\d[^ ]*|FP\d+|BF\d+|UD|MTP)(?:[-_].*)?$/i, '');
  return name.replace(/[-_]+/g, ' ').replace(/([a-z])(?=\d)/gi, '$1 ')
    .replace(/\b\w/g, char => char.toUpperCase());
}
