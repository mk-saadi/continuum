// ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron --test tests/attachmentDelivery.test.cjs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const sharp = require('sharp');
const { spawnSync } = require('node:child_process');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'attachment-delivery-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => path.join(directory, 'profile') } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db');
database.initDatabase();
const sessions = require('../src/main/sessionManager');
const uploads = require('../src/main/fileUploads');
const reader = require('../src/main/attachmentReader');
const { prepareChatMessages } = require('../src/main/promptBuilder');
const { createMediaGuardedFetch } = require('../src/main/modelCapabilities');
const clouds = require('../src/main/cloudProviders');
const { inspectImage, prepareImageMessages } = require('../src/main/imageAttachments');
let fixtures;
test.before(async () => { fixtures = await require('./fixtures/attachmentImages.cjs').attachmentImages(); });
test.after(() => { database.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });
const response = () => Response.json({ choices: [{ message: { content: 'Fixture transport complete.' }, finish_reason: 'stop' }] });
function imageBytes(part) { return Buffer.from(part.image_url.url.split(',')[1], 'base64'); }
async function chat(messages, fetchImpl, cloud = false) {
  if (messages[0]?.role !== 'system') messages = [{role:'system',content:'Fixture system'}, ...messages];
  return (await import('../src/lib/memoryChat.mjs')).runMemoryChat({ baseUrl: 'http://127.0.0.1:8999', modelId: 'fixture', messages, fetchImpl, cloud });
}

test('original storage, reopening, ownership, legacy JPEG and local outgoing image dimensions', async () => {
  for (const fixture of fixtures) {
    const file = path.join(directory, fixture.name); fs.writeFileSync(file, fixture.bytes);
    // Exercise both direct source paths and pathless clipboard byte envelopes.
    for (const input of [file, { name: fixture.name, dataUrl: `data:${fixture.mime};base64,${fixture.bytes.toString('base64')}` }]) {
      const attachments = await uploads.processUploads([input]);
      assert.deepEqual(fs.readFileSync(attachments[0].file_path), fixture.bytes);
      const stored = await sharp(attachments[0].file_path).metadata();
      assert.deepEqual([stored.width, stored.height], [fixture.width, fixture.height]);
      const sessionId = 'image-' + path.basename(attachments[0].file_path);
      const messages = prepareChatMessages({ sessionId, modelId: 'fixture', userText: 'Inspect fixture', attachments });
      let outgoing;
      const local = createMediaGuardedFetch(async (url, options) => {
        if (url.endsWith('/props')) return Response.json({ modalities: { vision: true } });
        outgoing = JSON.parse(options.body); return response();
      });
      await chat(messages, local);
      const part = outgoing.messages.findLast(message => message.role === 'user' && Array.isArray(message.content)).content.find(part => part.type === 'image_url');
      const sent = await sharp(imageBytes(part)).metadata();
      assert.deepEqual([sent.width, sent.height], [fixture.displayWidth || fixture.width, fixture.displayHeight || fixture.height]);
      if (fixture.name === 'oriented.jpg' || fixture.mime === 'image/webp') {
        assert.match(part.image_url.url, /^data:image\/png;/);
        assert.match(JSON.stringify(outgoing.messages), /Image delivery:.*original retained/);
      } else assert.deepEqual(imageBytes(part), fixture.bytes);
      if (fixture.name === 'transparent.png' || fixture.mime === 'image/webp') {
        assert.equal(sent.hasAlpha, true);
        const pixels = await sharp(imageBytes(part)).raw().toBuffer();
        assert.equal(pixels[3], 64);
      }
      const row = sessions.loadSession(sessionId).messages[0].attachments[0];
      const ref = reader.reference(row);
      sessions.getOrCreateSession('other', 'fixture');
      assert.throws(() => reader.resolve(ref, 'other'), /not attached to this conversation/);
      database.closeDatabase(); database.initDatabase();
      assert.equal(sessions.loadSession(sessionId).messages[0].attachments[0].file_path, row.file_path);
      assert.equal(reader.resolve(ref, sessionId).file_path, row.file_path);
      assert.deepEqual(fs.readFileSync(row.file_path), fixture.bytes);
    }
  }
});

test('production builder, sanitizer and cloud adapter deliver original images and structured mixed audio/video', async () => {
  const wav = path.join(directory, 'tone.wav'), video = path.join(directory, 'clip.mp4');
  for (const args of [
    ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.1', wav],
    ['-f', 'lavfi', '-i', 'color=c=blue:s=32x24:d=0.1', '-c:v', 'mpeg4', video],
  ]) {
    const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-threads', '1', ...args], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
  }
  const dense = fixtures[0];
  const images = await uploads.processUploads([{ name: dense.name, dataUrl: `data:${dense.mime};base64,${dense.bytes.toString('base64')}` }]);
  const media = await uploads.processUploads([wav, video]);
  clouds.saveCloudProvider({ id: 'fixture-router', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'fixture-key' });
  const target = { type: 'cloud', provider: 'fixture-router', model: 'fixture-media' };
  let capabilities = { image: true, audio: true, video: true }, sent = 0, body;
  const adapter = clouds.createCloudFetch(target, { getMetadata: async () => [{ providerId: target.provider, modelId: target.model, providerName: 'OpenRouter', capabilities }],
    fetchImpl: async (_url, options) => { sent++; body = JSON.parse(options.body); return response(); } });
  for (const attachments of [[images[0]], [media[0]], [media[1]], [...images, ...media]]) {
    const messages = prepareChatMessages({ sessionId: 'mixed-' + sent, modelId: 'fixture', userText: 'Inspect fixtures', attachments });
    await chat(messages, adapter, true);
    const content = body.messages.findLast(message => Array.isArray(message.content)).content;
    assert.ok(Array.isArray(content));
    assert.ok(content.filter(part => part.type === 'text').every(part => !/base64,/.test(part.text)));
    for (const attachment of attachments) {
      const expected = fs.readFileSync(attachment.file_path);
      if (attachment.mime_type.startsWith('image/')) assert.deepEqual(imageBytes(content.find(part => part.type === 'image_url')), expected);
      if (attachment.mime_type.startsWith('audio/')) assert.deepEqual(Buffer.from(content.find(part => part.type === 'input_audio').input_audio.data, 'base64'), expected);
      if (attachment.mime_type.startsWith('video/')) {
        const part = content.find(part => part.type === 'video_url');
        assert.match(part.video_url.url, /^data:video\/mp4;base64,/);
        assert.deepEqual(Buffer.from(part.video_url.url.split(',')[1], 'base64'), expected);
      }
    }
    // Local uses input_video, not the cloud video_url envelope.
    let localBody;
    await chat(messages, createMediaGuardedFetch(async (url, options) => {
      if (url.endsWith('/props')) return Response.json({ modalities: { vision: true, audio: true, video: true } });
      localBody = JSON.parse(options.body); return response();
    }));
    const localContent = localBody.messages.findLast(message => Array.isArray(message.content)).content;
    assert.ok(Array.isArray(localContent));
    if (attachments.includes(media[1])) assert.deepEqual(Buffer.from(localContent.find(part => part.type === 'input_video').input_video.data, 'base64'), fs.readFileSync(video));
  }
  // Rebuild from SQLite on consecutive user turns, then compare the actual
  // local request after media conversion, including every old audio/video byte.
  const store = require('../src/main/attachmentStore');
  const builder = require('../src/main/promptBuilder');
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const sessionId = 'successive-media', modelId = 'fixture';
  const text = path.join(directory, 'notes.txt');
  fs.writeFileSync(text, 'First notes');
  const photo = path.join(directory, dense.name);
  fs.writeFileSync(photo, dense.bytes);
  const wire = [];
  for (const paths of [[photo, wav], [text, video], [photo, video, text], []]) {
    const attachments = await store.stage(paths.map(nativePath => ({ nativePath })), { sessionId });
    await store.withSnapshots(sessionId, attachments, async () => {
      prepareChatMessages({ sessionId, modelId, userText: 'inspect ' + wire.length, attachments });
      const messages = builder.rebuildChatMessages({ sessionId, modelId, localHistory: true });
      const answer = await runMemoryChat({ messages, modelId, baseUrl: 'http://localhost:8999',
        getTemporalContext: () => ({ role: 'system', temporalContext: true, content: 'fixed' }),
        promptContinuity: require('../src/main/promptContinuity').continuity(sessionId, 'local', modelId),
        fetchImpl: createMediaGuardedFetch(async (url, options) => {
          if (url.endsWith('/props')) return Response.json({ modalities: { vision: true, audio: true, video: true } });
          const sent = JSON.parse(options.body).messages;
          const previous = wire.at(-1);
          if (previous) assert.deepEqual(sent.slice(0, previous.length), previous);
          wire.push(sent);
          return response();
        }),
      });
      sessions.saveMessage(sessionId, 'assistant', answer, [], null, null, null, null, { modelId });
    });
  }
  const parts = wire.at(-1).flatMap(m => Array.isArray(m.content) ? m.content : []);
  assert.equal(parts.filter(p => p.type === 'input_video').length, 2);
  assert.equal(parts.filter(p => p.type === 'input_audio').length, 1);
  assert.equal(parts.filter(p => p.text?.includes('First notes')).length, 2);
  assert.equal(parts.filter(p => p.text?.includes('Historical image pixels')).length, 2);
  const messages = prepareChatMessages({ sessionId: 'unsupported', modelId: 'fixture', userText: 'Inspect', attachments: [...images, ...media] });
  const before = sent;
  capabilities = { image: true, audio: false, video: true };
  await assert.rejects(chat(messages, adapter, true), /does not support audio/);
  assert.equal(sent, before);
  await assert.rejects(chat(messages, createMediaGuardedFetch(async url => {
    assert.ok(url.endsWith('/props'), 'unsupported media must never POST');
    return Response.json({ modalities: { vision: true, audio: true, video: false } });
  })), /does not support video/);
  const rejected = clouds.createCloudFetch(target, { getMetadata: async () => [{ providerId: target.provider, modelId: target.model, providerName: 'OpenRouter', capabilities: { image: true, audio: true, video: true } }],
    fetchImpl: async () => new Response('fixture backend rejects mixed media', { status: 422 }) });
  await assert.rejects(chat(messages, rejected, true), /provider rejected the structured attachment request.*mixed-media support/);
});

test('MIME mismatches, unsupported images, corrupt pixels and animation fail without replacing originals', async () => {
  const png = fixtures[1];
  await assert.rejects(uploads.processUploads([{ name: 'wrong.jpg', dataUrl: `data:image/jpeg;base64,${png.bytes.toString('base64')}` }]), /does not match/);
  await assert.rejects(inspectImage(Buffer.from('not pixels'), 'image/png'), /could not be safely decoded/);
  await assert.rejects(inspectImage(png.bytes, 'image/gif'), /does not match/);
  const frame1 = path.join(directory, 'frame01.png'), frame2 = path.join(directory, 'frame02.png');
  fs.writeFileSync(frame1, png.bytes); fs.writeFileSync(frame2, await sharp(png.bytes).negate().png().toBuffer());
  const animation = path.join(directory, 'animated.png');
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-threads', '1', '-i', path.join(directory, 'frame%02d.png'), '-plays', '0', '-f', 'apng', animation], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const before = fs.readFileSync(animation);
  await assert.rejects(uploads.processUploads([animation]), /Animated images are unsupported/);
  assert.deepEqual(fs.readFileSync(animation), before);
  const parts = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${before.toString('base64')}` } }] }];
  await assert.rejects(prepareImageMessages(parts), /Animated images are unsupported/);
  const gif = path.join(directory, 'animated.gif');
  const gifRun = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-threads', '1', '-i', path.join(directory, 'frame%02d.png'), gif], { encoding: 'utf8' });
  assert.equal(gifRun.status, 0, gifRun.stderr);
  const gifBytes = fs.readFileSync(gif);
  const gifInput = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/gif;base64,${gifBytes.toString('base64')}` } }] }];
  const { prepareMediaMessages } = require('../src/main/imageAttachments');
  for (const local of [true, false]) {
    const delivered = await prepareMediaMessages(gifInput, { local });
    const images = delivered[0].content.filter(part => part.type === 'image_url');
    assert.equal(images.length, 2);
    const pixels = [];
    for (const image of images) {
      assert.match(image.image_url.url, /^data:image\/png;base64,/);
      pixels.push(await sharp(Buffer.from(image.image_url.url.split(',')[1], 'base64')).raw().toBuffer());
    }
    assert.notDeepEqual(pixels[0], pixels[1], 'animation must deliver distinct frames');
    assert.match(JSON.stringify(delivered), /GIF frame 2\/2/);
  }
  assert.deepEqual(fs.readFileSync(gif), gifBytes);
  const longGif = path.join(directory, 'long.gif');
  const loopRun = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-stream_loop', '9', '-i', gif, '-frames:v', '20', longGif], { encoding: 'utf8' });
  assert.equal(loopRun.status, 0, loopRun.stderr);
  const longBytes = fs.readFileSync(longGif);
  const sampled = await prepareMediaMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/gif;base64,${longBytes.toString('base64')}` } }] }]);
  assert.equal(sampled[0].content.filter(part => part.type === 'image_url').length, 12);
  assert.match(JSON.stringify(sampled), /GIF frame 20\/20/);
  assert.match(JSON.stringify(sampled), /intermediate frames omitted/);
  const still = await sharp(png.bytes).gif().toBuffer();
  const single = await prepareMediaMessages([{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/gif;base64,${still.toString('base64')}` } }] }]);
  assert.equal(single[0].content.filter(part => part.type === 'image_url').length, 1);

  const webp = await sharp(gif, { animated: true }).webp({ lossless: true }).toBuffer();
  assert.ok((await sharp(webp, { animated: true }).metadata()).pages > 1);
  await assert.rejects(inspectImage(webp, 'image/webp'), /Animated images are unsupported/);
});

test('Anthropic receives original base64 image blocks and rejects audio/video before sending', async () => {
  clouds.saveCloudProvider({ id: 'fixture-anthropic', name: 'Anthropic', apiType: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'fixture-key' });
  const target = { type: 'cloud', provider: 'fixture-anthropic', model: 'fixture-vision' };
  let body, calls = 0;
  const adapter = clouds.createCloudFetch(target, { getMetadata: async () => [{ providerId: target.provider, modelId: target.model, capabilities: { image: true, audio: true, video: true } }],
    fetchImpl: async (_url, options) => { calls++; body = JSON.parse(options.body); return Response.json({ content: [{ type: 'text', text: 'Fixture complete' }], stop_reason: 'end_turn' }); } });
  const fixture = fixtures[0];
  const attachments = await uploads.processUploads([{ name: fixture.name, dataUrl: `data:${fixture.mime};base64,${fixture.bytes.toString('base64')}` }]);
  const messages = prepareChatMessages({ sessionId: 'anthropic', modelId: 'fixture', userText: 'Inspect', attachments });
  await chat(messages, adapter, true);
  const block = body.messages.at(-1).content.find(part => part.type === 'image');
  assert.equal(block.source.media_type, fixture.mime);
  assert.deepEqual(Buffer.from(block.source.data, 'base64'), fixture.bytes);
  await assert.rejects(chat([{ role: 'user', content: [{ type: 'input_audio', input_audio: { data: 'AAAA', format: 'wav' } }] }], adapter, true), /does not support audio/);
  assert.equal(calls, 1);
});

test('historical screenshots become references; current images and explicit rereads retain pixels', async () => {
  const { messagesForModel, rebuildChatMessages } = require('../src/main/promptBuilder');
  const file = path.join(directory, 'history.png');
  fs.writeFileSync(file, fixtures[0].bytes);
  const attachments = await uploads.processUploads([file]);
  const sessionId = 'history-on-demand';
  const first = prepareChatMessages({ sessionId, modelId: 'fixture', userText: 'Inspect', attachments });
  const count = messages => messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(p => p.type === 'image_url').length;
  assert.equal(count(first), 1);
  sessions.saveMessage(sessionId, 'assistant', 'Screenshot observations');
  // Rebuilding within the original turn (including regeneration) preserves pixels.
  assert.equal(count(rebuildChatMessages({ sessionId, modelId: 'fixture' })), 1);
  const next = prepareChatMessages({ sessionId, modelId: 'fixture', userText: 'Thanks' });
  assert.equal(count(next), 0);
  assert.match(JSON.stringify(next), /Historical image pixels are not included/);
  assert.match(JSON.stringify(next), /Screenshot observations/);
  const row = sessions.loadSession(sessionId).messages[0].attachments[0];
  const ref = reader.reference(row);
  assert.equal(reader.read({ attachment_id: ref }, sessionId).image.type, 'image_url');
  const newer = prepareChatMessages({ sessionId, modelId: 'fixture', userText: 'New screenshot', attachments });
  assert.equal(count(newer), 1);
  const rows = sessions.loadSession(sessionId).messages;
  assert.equal(count(messagesForModel(rows)), 1);
});

test('local rebuilds render images as references from the first request', async () => {
  const { messagesForModel } = require('../src/main/promptBuilder');
  const file = path.join(directory, 'local-history.png');
  fs.writeFileSync(file, fixtures[0].bytes);
  const attachments = await uploads.processUploads([file]);
  const count = messages => messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(p => p.type === 'image_url').length;
  const first = messagesForModel([{ role: 'user', content: 'Inspect', attachments }], { localHistory: true });
  assert.equal(count(first), 0);
  assert.match(JSON.stringify(first), /Historical image pixels are not included/);
  // A follow-up rebuild must keep the first message byte-identical, or
  // local checkpoint reuse collapses on the new user turn.
  const next = messagesForModel([
    { role: 'user', content: 'Inspect', attachments },
    { role: 'assistant', content: 'Observations' },
    { role: 'user', content: 'Thanks' },
  ], { localHistory: true });
  assert.deepEqual(next[0], first[0]);
  assert.equal(count(next), 0);
  // Non-local callers still inline the latest image-bearing message.
  assert.equal(count(messagesForModel([{ role: 'user', content: 'Inspect', attachments }])), 1);
});

test('image inspection shares decoding for identical bytes but rejects changed bytes and MIME', async () => {
  const originalStats = sharp.prototype.stats;
  let decodes = 0;
  sharp.prototype.stats = function(...args) { decodes++; return originalStats.apply(this, args); };
  try {
    const bytes = await sharp({ create: { width: 73, height: 19, channels: 3, background: '#123456' } }).png().toBuffer();
    const [a, b] = await Promise.all([inspectImage(bytes, 'image/png'), inspectImage(Buffer.from(bytes), 'image/png')]);
    assert.equal(decodes, 1);
    a.width = 0;
    assert.equal(b.width, 73);
    assert.equal((await inspectImage(bytes, 'image/png')).width, 73);
    assert.equal(decodes, 1);
    await assert.rejects(inspectImage(bytes, 'image/jpeg'), /does not match/);
    const corrupt = bytes.subarray(0, bytes.length - 30);
    await assert.rejects(inspectImage(corrupt, 'image/png'), /could not be safely decoded/);
    await assert.rejects(inspectImage(corrupt, 'image/png'), /could not be safely decoded/);
  } finally { sharp.prototype.stats = originalStats; }
});
