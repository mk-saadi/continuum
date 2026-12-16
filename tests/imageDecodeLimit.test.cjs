'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { LOCAL_MAX_IMAGE_PIXELS, fitImageDimensions, prepareImageMessages } = require('../src/main/imageAttachments');
const { createMediaGuardedFetch } = require('../src/main/modelCapabilities');

const input = bytes => [{ role: 'user', content: [
  { type: 'text', text: 'Inspect this image' },
  { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${bytes.toString('base64')}`, detail: 'high' } },
] }];
const deliveredBytes = messages => Buffer.from(messages[0].content.find(p => p.type === 'image_url').image_url.url.split(',')[1], 'base64');

test('local pixel fitting preserves in-budget dimensions and handles aspect ratios', () => {
  for (const [width, height] of [[8192,8192], [6267,8039], [6953,6029]]) {
    assert.deepEqual(fitImageDimensions(width, height), { width, height });
  }
  for (const [width, height] of [[8840,8039], [8039,8840], [20000,4000], [1,1000000000]]) {
    const fitted = fitImageDimensions(width, height);
    assert.ok(fitted.width * fitted.height <= LOCAL_MAX_IMAGE_PIXELS);
    assert.ok(fitted.width > 0 && fitted.height > 0);
    assert.ok(fitted.width <= width && fitted.height <= height);
  }
});

test('production local delivery downsizes the failing resolution, preserves originals and cloud delivery', async () => {
  // Same dimensions as the reported failing JPEG, without personal image data.
  const original = await sharp({ create: { width: 8840, height: 8039, channels: 3, background: '#359' } }).jpeg().toBuffer();
  const originalCopy = Buffer.from(original);
  const messages = input(original);
  const before = JSON.stringify(messages);
  let outgoing;
  const transport = createMediaGuardedFetch(async (url, options) => {
    if (url.endsWith('/props')) return Response.json({ modalities: { vision: true } });
    outgoing = JSON.parse(options.body);
    return Response.json({ ok: true });
  });
  await transport('http://127.0.0.1:8080/v1/chat/completions', { method: 'POST', body: JSON.stringify({ messages }) });
  const resized = await sharp(deliveredBytes(outgoing.messages)).metadata();
  assert.deepEqual([resized.width, resized.height], Object.values(fitImageDimensions(8840, 8039)));
  assert.ok(resized.width * resized.height <= LOCAL_MAX_IMAGE_PIXELS);
  assert.ok(Math.abs(resized.width / resized.height - 8840 / 8039) < 0.001);
  assert.match(JSON.stringify(outgoing.messages), /resized from 8840 × 8039.*original retained/);
  assert.equal(JSON.stringify(messages), before);
  assert.deepEqual(original, originalCopy);
  assert.deepEqual(deliveredBytes(await prepareImageMessages(messages)), original);
  // A retry of already-prepared input must not resize or add another note.
  assert.deepEqual(await prepareImageMessages(outgoing.messages, { local: true }), outgoing.messages);
});

test('in-budget local JPEG stays byte-identical', async () => {
  const bytes = await sharp({ create: { width: 100, height: 60, channels: 3, background: '#abc' } }).jpeg().toBuffer();
  const messages = input(bytes);
  assert.deepEqual(await prepareImageMessages(messages, { local: true }), messages);
});
