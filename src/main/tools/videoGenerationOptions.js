'use strict';

const urlValue = { type: 'string', minLength: 1, maxLength: 2000000, description: 'Public HTTP(S) URL or supported media data URL. Local filesystem paths are not sent as media.' };
const reference = (kind, frame = false) => ({
  type: 'object',
  properties: {
    type: { type: 'string', const: `${kind}_url` },
    [`${kind}_url`]: { type: 'object', properties: { url: urlValue }, required: ['url'], additionalProperties: false },
    ...(frame ? { frame_type: { type: 'string', enum: ['first_frame', 'last_frame'] } } : {}),
  },
  required: ['type', `${kind}_url`, ...(frame ? ['frame_type'] : [])],
  additionalProperties: false,
});

const properties = {
  duration: { type: 'integer', minimum: 1, description: 'Optional output duration in seconds. For OpenRouter, must match advertised model limits when present; missing catalog values are unknown. For other providers, choose according to their API.' },
  resolution: { type: 'string', minLength: 1, maxLength: 40, description: 'Optional output resolution, e.g. 480p or 720p. Use supported model values; lower resolution usually costs less.' },
  aspect_ratio: { type: 'string', minLength: 1, maxLength: 40, description: 'Optional frame proportions, e.g. 16:9 or 9:16.' },
  size: { type: 'string', minLength: 1, maxLength: 40, description: 'Optional exact WIDTHxHEIGHT dimensions. For OpenRouter use instead of resolution/aspect_ratio.' },
  generate_audio: { type: 'boolean', description: 'Optional generated sound toggle. false is sent explicitly; omission uses the provider default.' },
  seed: { type: 'integer', minimum: -Number.MAX_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER, description: 'Optional reproducibility seed, where supported.' },
  frame_images: { type: 'array', minItems: 1, items: reference('image', true), description: 'Optional image-to-video first/last frames. OpenRouter validates advertised frame support.' },
  input_references: { type: 'array', minItems: 1, items: { anyOf: ['image', 'video', 'audio'].map(kind => reference(kind)) }, description: 'Optional reference media supported by the selected model/provider.' },
};

function optionsFrom(input) {
  const result = Object.fromEntries(Object.keys(properties).filter(key => input[key] !== undefined).map(key => [key, input[key]]));
  require('../toolSchemaValidation').validate({ type: 'object', properties, additionalProperties: false }, result);
  for (const item of [...(result.frame_images || []), ...(result.input_references || [])]) {
    let url;
    try { url = new URL(item[item.type].url); } catch { throw new Error('Video reference media must use a valid HTTP(S) or media data URL.'); }
    if (url.username || url.password || (!['http:', 'https:'].includes(url.protocol) &&
        !(url.protocol === 'data:' && /^data:(?:image|video|audio)\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/.test(url.href))))
      throw new Error('Video reference media must use a valid HTTP(S) or media data URL.');
  }
  return result;
}

function validateOpenRouterOptions(options, model) {
  if (options.size !== undefined && (options.resolution !== undefined || options.aspect_ratio !== undefined))
    throw new Error('For OpenRouter, use size or resolution/aspect_ratio, not both.');
  const advertised = (...lists) => lists.find(list => Array.isArray(list) && list.length);
  const typed = model.output_modalities?.find(value => value.type === 'video')?.supported_parameters;
  for (const [field, catalog] of Object.entries({ duration: 'supported_durations', resolution: 'supported_resolutions', aspect_ratio: 'supported_aspect_ratios', size: 'supported_sizes' })) {
    if (options[field] === undefined) continue;
    // Null, omitted and empty catalog values are incomplete metadata, not a
    // prohibition. Preserve explicit controls and let the provider validate.
    const allowed = advertised(model[catalog], typed?.[field]?.values);
    if (allowed && !allowed.includes(options[field]))
      throw new Error(`Unsupported OpenRouter ${field}. Allowed values: ${allowed.join(', ')}.`);
  }
  if (options.frame_images) {
    const roles = advertised(model.supported_frame_images, model.input_modalities?.find(value => value.type === 'image')?.supported_inputs?.role?.values);
    const seen = new Set();
    for (const frame of options.frame_images) {
      if (roles && !roles.includes(frame.frame_type)) throw new Error(`Unsupported OpenRouter frame_type. Allowed values: ${roles.join(', ')}.`);
      if (seen.has(frame.frame_type)) throw new Error(`Duplicate OpenRouter ${frame.frame_type} image.`);
      seen.add(frame.frame_type);
    }
  }
  // False audio/seed catalog flags describe defaults and are not proof that a
  // request cannot use these options. Do not turn them into prohibitions.
}

module.exports = { properties, optionsFrom, validateOpenRouterOptions };
