'use strict';

const { createHash } = require('node:crypto');
const inspections = new Map();
const MAX_INSPECTIONS = 128;
// A common local delivery ceiling: Basalt refuses larger decoded images.
// This limits only inference copies, never uploads or stored originals.
const LOCAL_MAX_IMAGE_PIXELS = 64 * 1024 * 1024;
function fitImageDimensions(width, height, maxPixels = LOCAL_MAX_IMAGE_PIXELS) {
  if (width * height <= maxPixels) return { width, height };
  const scale = Math.sqrt(maxPixels / (width * height));
  const fittedWidth = Math.min(maxPixels, Math.max(1, Math.floor(width * scale)));
  const fittedHeight = Math.min(Math.floor(maxPixels / fittedWidth), Math.max(1, Math.floor(height * scale)));
  return { width: fittedWidth, height: fittedHeight };
}
const sharp = (...args) => require('sharp')(...args);
const FORMATS = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp', 'image/gif': 'gif' };
const EXTENSIONS = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const failure = message => new Error(`Cannot prepare image attachment: ${message} Use a static PNG, JPEG, or WebP image, or select a compatible model. The original file is unchanged.`);

// libvips versions without APNG support expose only its first frame. Detect
// the animation-control chunk ourselves rather than silently dropping frames.
function animatedPng(bytes) {
  if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (bytes.toString('ascii', offset + 4, offset + 8) === 'acTL') return true;
    offset += length + 12;
  }
  return false;
}
async function inspectImage(bytes, mime) {
  // Cache by actual bytes and claimed MIME, never by path or caller metadata.
  // Concurrent staging/delivery shares validation; failures are never trusted.
  const key = `${mime}:${createHash('sha256').update(bytes).digest('hex')}`;
  if (inspections.has(key)) {
    const pending = inspections.get(key);
    inspections.delete(key); inspections.set(key, pending);
    return { ...await pending };
  }
  const pending = decodeImage(bytes, mime);
  inspections.set(key, pending);
  while (inspections.size > MAX_INSPECTIONS) inspections.delete(inspections.keys().next().value);
  try { return { ...await pending }; }
  catch (error) { if (inspections.get(key) === pending) inspections.delete(key); throw error; }
}
async function decodeImage(bytes, mime) {
  if (!FORMATS[mime]) throw failure('This image format is unsupported.');
  try {
    const metadata = await sharp(bytes, { animated: true }).metadata();
    if (metadata.format !== FORMATS[mime]) throw failure('The file extension/MIME does not match its encoded image format.');
    if ((mime !== 'image/gif' && (metadata.pages || 1) > 1) || animatedPng(bytes)) throw failure('Animated images are unsupported. Export the desired frame explicitly.');
    // Decode pixels as well as the header; never advertise a corrupt image as usable.
    await sharp(bytes).stats();
    return metadata;
  } catch (error) {
    if (error.message.startsWith('Cannot prepare image attachment:')) throw error;
    throw failure('The image could not be safely decoded (it may be corrupt or exceed decoder resource limits).');
  }
}
async function prepareImageMessages(messages, { local = false } = {}) {
  const result = [];
  for (const message of messages || []) {
    if (!Array.isArray(message.content)) { result.push(message); continue; }
    const content = [];
    for (const part of message.content) {
      if (part.type !== 'image_url') { content.push(part); continue; }
      const match = /^data:(image\/[^;]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(part.image_url?.url || '');
      if (!match) throw failure('Image input must contain valid encoded image bytes.');
      const bytes = Buffer.from(match[2], 'base64');
      if (bytes.toString('base64') !== match[2]) throw failure('Invalid image encoding.');
      const meta = await inspectImage(bytes, match[1]);
      if (match[1] === 'image/gif') {
        const pages = meta.pages || 1;
        const count = Math.min(pages, 12);
        const starts = [0];
        for (let i = 0; i < pages; i++) starts.push(starts[i] + (meta.delay?.[i] || 100));
        content.push({ type: 'text', text: `[GIF delivery: ${count} of ${pages} frames in chronological order; ${starts[pages]} ms per loop. ${pages > count ? 'Frames sampled across the animation; intermediate frames omitted.' : 'All frames included.'} Original retained.]` });
        for (let i = 0; i < count; i++) {
          const page = count === 1 ? 0 : Math.round(i * (pages - 1) / (count - 1));
          const width = meta.width, height = meta.pageHeight || meta.height;
          const fitted = local ? fitImageDimensions(width, height) : { width, height };
          let frame = sharp(bytes, { page, pages: 1 });
          if (fitted.width !== width || fitted.height !== height) {
            frame = frame.resize(fitted.width, fitted.height, { fit: 'fill' });
            content.push({ type: 'text', text: `[Image delivery: resized from ${width} × ${height} to ${fitted.width} × ${fitted.height} for local decoder limits; original retained.]` });
          }
          const data = await frame.png().toBuffer();
          content.push({ type: 'text', text: `[GIF frame ${page + 1}/${pages}, ${starts[page]} ms]` });
          content.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${data.toString('base64')}` } });
        }
        continue;
      }
      const orient = meta.orientation > 1;
      const swapped = meta.orientation >= 5 && meta.orientation <= 8;
      const width = swapped ? meta.height : meta.width;
      const height = swapped ? meta.width : meta.height;
      const fitted = local ? fitImageDimensions(width, height) : { width, height };
      const resize = fitted.width !== width || fitted.height !== height;
      // llama.cpp uses stb_image, which does not decode WebP. PNG retains alpha
      // and, unless over the local pixel ceiling, resolution. EXIF orientation is baked into pixels so decoders that
      // ignore EXIF see the same orientation as the browser preview.
      if (resize || orient || (local && match[1] === 'image/webp')) {
        let image = sharp(bytes).rotate();
        if (resize) image = image.resize(fitted.width, fitted.height, { fit: 'fill' });
        const { data, info } = await image.png().toBuffer({ resolveWithObject: true });
        const reasons = [resize && `resized from ${width} × ${height} to ${info.width} × ${info.height} for local decoder limits`, orient && 'EXIF orientation applied', local && match[1] === 'image/webp' && 'WebP converted for local decoder compatibility'].filter(Boolean).join('; ');
        content.push({ type: 'text', text: `[Image delivery: ${reasons}; PNG ${info.width} × ${info.height}; original retained.]` });
        content.push({ type: 'image_url', image_url: { ...part.image_url, url: `data:image/png;base64,${data.toString('base64')}` } });
      } else content.push(part); // No resizing, recompression, or alpha flattening.
    }
    result.push({ ...message, content });
  }
  return result;
}
async function prepareMediaMessages(messages, options) {
  const { sanitizeMediaContent } = await import('../lib/mediaContent.mjs');
  const validated = (messages || []).map(message => ({ ...message,
    content: sanitizeMediaContent(message.content, message.role) }));
  return prepareImageMessages(validated, options);
}
module.exports = { LOCAL_MAX_IMAGE_PIXELS, fitImageDimensions, inspectImage, prepareImageMessages, prepareMediaMessages, EXTENSIONS };
