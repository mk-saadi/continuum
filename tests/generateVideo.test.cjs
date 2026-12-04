'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { generateVideo } = require('../src/main/tools/generateVideo');
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12)]);
const json = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

test('video generation lifecycle, credentials, cancellation and failures', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'video-tool-'));
  const original = Module._load;
  let provider = { id: 'video', name: 'Video fixture', apiType: 'openrouter', modelId: 'video-model', apiKey: 'secret' };
  Module._load = function(name, ...args) {
    if (name === '../cloudProviders') return { getActiveMediaModel: type => { assert.equal(type, 'video'); return provider; } };
    if (name === 'electron') return { app: { getPath: () => directory } };
    return original.call(this, name, ...args);
  };
  try {
    await t.test('submit, poll, download and save a Markdown video without using global fetch', async () => {
      const calls = [];
      const oldFetch = global.fetch;
      global.fetch = () => { throw new Error('must use dedicated transport'); };
      try {
        const result = await generateVideo({ prompt: 'A moving cloud', pollIntervalMs: 1, fetchImpl: async (url, options) => {
          const href = String(url); calls.push([href, options]);
          if (options.method === 'POST') return json({ id: 'job', status: 'pending', polling_url: 'https://openrouter.ai/api/v1/videos/job' });
          if (href.endsWith('/job')) return json({ status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/job/content?index=0'] });
          return new Response(mp4, { headers: { 'content-type': 'video/mp4' } });
        } });
        assert.match(result, /^!\[Generated video\]\(.*\.mp4\)$/);
        assert.deepEqual(JSON.parse(calls[0][1].body), { model: 'video-model', prompt: 'A moving cloud' });
        assert.equal(calls.length, 3);
        calls.forEach(([, options]) => { assert.equal(options.redirect, 'error'); assert.equal(options.headers.Authorization, 'Bearer secret'); });
        const files = await fs.readdir(path.join(directory, 'generated_media'));
        assert.deepEqual(await fs.readFile(path.join(directory, 'generated_media', files[0])), mp4);
      } finally { global.fetch = oldFetch; }
    });
    await t.test('unconfigured tool fails before network access', async () => {
      const previous = provider; provider = null;
      await assert.rejects(generateVideo({ prompt: 'cloud', fetchImpl: () => assert.fail('unexpected network') }), /Default Video Model/);
      provider = previous;
    });
    await t.test('provider changes invalidate remembered authorization', async () => {
      await assert.rejects(generateVideo({ prompt: 'cloud', expectedProviderKey: 'other', fetchImpl: () => assert.fail('unexpected network') }), /changed since authorization/);
    });
    await t.test('polling URL cannot exfiltrate provider credentials', async () => {
      let count = 0;
      await assert.rejects(generateVideo({ prompt: 'cloud', pollIntervalMs: 1, fetchImpl: async () => {
        count++; return json({ status: 'pending', polling_url: 'https://attacker.test/job' });
      } }), /invalid job URL/);
      assert.equal(count, 1);
    });
    const catalog = { id: 'video-model', supported_durations: [1, 3, 5], supported_resolutions: ['480p', '720p'],
      supported_aspect_ratios: ['16:9'], supported_sizes: ['854x480'], supported_frame_images: ['first_frame'], generate_audio: false, seed: false };
    const controls = { duration: 1, resolution: '480p', aspect_ratio: '16:9', generate_audio: false, seed: 42,
      frame_images: [{ type: 'image_url', image_url: { url: 'https://example.test/start.png' }, frame_type: 'first_frame' }],
      input_references: [{ type: 'image_url', image_url: { url: 'https://example.test/style.png' } }] };
    await t.test('OpenRouter validates controls before forwarding the exact values, including false audio', async () => {
      const calls = [];
      await generateVideo({ prompt: 'cloud', ...controls, fetchImpl: async (url, options) => {
        calls.push([String(url), options]);
        if (String(url).endsWith('/videos/models')) return json({ data: [catalog] });
        if (options.method === 'POST') return json({ status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/job/content'] });
        return new Response(mp4);
      } });
      assert.equal(calls[0][0], 'https://openrouter.ai/api/v1/videos/models');
      assert.deepEqual(JSON.parse(calls[1][1].body), { model: 'video-model', prompt: 'cloud', ...controls });
    });
    await t.test('unsupported OpenRouter controls never submit a paid generation', async () => {
      for (const invalid of [{ duration: 2 }, { resolution: '4K' }, { size: '640x360' },
        { aspect_ratio: '9:16' }, { size: '854x480', resolution: '480p' },
        { frame_images: [{ ...controls.frame_images[0], frame_type: 'last_frame' }] }]) {
        let submitted = false;
        await assert.rejects(generateVideo({ prompt: 'cloud', ...invalid, fetchImpl: async (_url, options) => {
          if (options.method === 'POST') submitted = true;
          return json({ data: [catalog] });
        } }), /Unsupported OpenRouter|use size or/);
        assert.equal(submitted, false);
      }
    });
    await t.test('incomplete OpenRouter catalog forwards every requested control unchanged', async () => {
      for (const modelId of ['heygen/heygen-video-1', 'x-ai/grok-imagine-video-1.5-lite']) {
        const previous = provider;
        provider = { ...provider, modelId };
        try {
          for (const missing of [null, [], undefined]) {
            const incomplete = { id: modelId, supported_durations: missing, supported_resolutions: missing,
              supported_aspect_ratios: missing, supported_sizes: missing, supported_frame_images: missing,
              output_modalities: [{ type: 'video', supported_parameters: {} }] };
            for (const requested of [controls, { size: '854x480', generate_audio: false }]) {
              let submitted = 0;
              await generateVideo({ prompt: 'cloud', ...requested, fetchImpl: async (url, options) => {
                if (String(url).endsWith('/videos/models')) return json({ data: [incomplete] });
                if (options.method === 'POST') {
                  submitted++;
                  assert.deepEqual(JSON.parse(options.body), { model: modelId, prompt: 'cloud', ...requested });
                  return json({ status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/job/content'] });
                }
                return new Response(mp4);
              } });
              assert.equal(submitted, 1);
            }
          }
        } finally { provider = previous; }
      }
    });
    await t.test('typed model limits still reject unsupported controls when legacy lists are empty', async () => {
      const { validateOpenRouterOptions } = require('../src/main/tools/videoGenerationOptions');
      const model = { supported_durations: [], supported_frame_images: [],
        output_modalities: [{ type: 'video', supported_parameters: { duration: { values: [1, 5] } } }],
        input_modalities: [{ type: 'image', supported_inputs: { role: { values: ['first_frame'] } } }] };
      assert.throws(() => validateOpenRouterOptions({ duration: 3 }, model), /Unsupported OpenRouter duration/);
      assert.throws(() => validateOpenRouterOptions({ frame_images: [{ frame_type: 'last_frame' }] }, model), /Unsupported OpenRouter frame_type/);
      assert.doesNotThrow(() => validateOpenRouterOptions({ duration: 1 }, model));
      assert.throws(() => validateOpenRouterOptions({ frame_images: [controls.frame_images[0], controls.frame_images[0]] }, {}), /Duplicate/);
    });
    await t.test('missing model or failed catalog lookup does not submit a generation', async () => {
      for (const response of [json({ data: [] }), new Response('', { status: 503 })]) {
        let count = 0;
        await assert.rejects(generateVideo({ prompt: 'cloud', duration: 1, fetchImpl: async (_url, options) => {
          count++; assert.notEqual(options.method, 'POST'); return response;
        } }), /not found|HTTP 503/);
        assert.equal(count, 1);
      }
    });
    await t.test('OpenRouter exact size can be used without resolution or aspect ratio', async () => {
      await generateVideo({ prompt: 'cloud', size: '854x480', fetchImpl: async (url, options) => {
        if (String(url).endsWith('/videos/models')) return json({ data: [catalog] });
        if (options.method === 'POST') {
          assert.deepEqual(JSON.parse(options.body), { model: 'video-model', prompt: 'cloud', size: '854x480' });
          return json({ status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/job/content'] });
        }
        return new Response(mp4);
      } });
    });
    await t.test('invalid argument types and local reference paths fail before network access', async () => {
      for (const invalid of [{ duration: '3' }, { generate_audio: 'false' }, { seed: 1.5 }, { frame_images: [{ ...controls.frame_images[0], image_url: { url: '/tmp/frame.png' } }] }]) {
        await assert.rejects(generateVideo({ prompt: 'cloud', ...invalid, fetchImpl: () => assert.fail('unexpected network') }), /TOOL_ARGUMENTS_INVALID|reference media/);
      }
    });
    await t.test('external video downloads do not receive the API key', async () => {
      provider = { ...provider, apiType: 'video-api', baseUrl: 'https://provider.test/v1' };
      await generateVideo({ prompt: 'cloud', fetchImpl: async (url, options) => {
        if (options.method === 'POST') return json({ status: 'completed', url: 'https://cdn.test/movie.mp4' });
        assert.equal(String(url), 'https://cdn.test/movie.mp4');
        assert.equal(options.headers.Authorization, undefined);
        return new Response(mp4);
      } });
    });
    await t.test('other providers receive agent-selected controls without an OpenRouter catalog request', async () => {
      const custom = { ...controls, duration: 7, resolution: '360p', aspect_ratio: '5:4', size: '500x400', seed: -1 };
      let count = 0;
      await generateVideo({ prompt: 'cloud', ...custom, fetchImpl: async (url, options) => {
        count++;
        assert.ok(!String(url).includes('openrouter.ai'));
        assert.ok(!String(url).endsWith('/models'));
        if (options.method === 'POST') {
          assert.deepEqual(JSON.parse(options.body), { model: 'video-model', prompt: 'cloud', ...custom });
          return json({ status: 'completed', url: 'https://cdn.test/movie.mp4' });
        }
        return new Response(mp4);
      } });
      assert.equal(count, 2);
    });
    await t.test('failed jobs stop polling', async () => {
      await assert.rejects(generateVideo({ prompt: 'cloud', fetchImpl: async () => json({ status: 'failed' }) }), /generation failed/);
    });
    await t.test('abort interrupts the polling wait', async () => {
      const controller = new AbortController();
      const promise = generateVideo({ prompt: 'cloud', signal: controller.signal, fetchImpl: async () => {
        setTimeout(() => controller.abort(), 10);
        return json({ status: 'pending', id: 'job' });
      } });
      await assert.rejects(promise, { name: 'AbortError' });
    });
    await t.test('deadline stops polling', async () => {
      await assert.rejects(generateVideo({ prompt: 'cloud', timeoutMs: 10, fetchImpl: async () => json({ status: 'pending', id: 'job' }) }), /timed out/);
    });
    await t.test('oversized downloads are rejected before reading', async () => {
      await assert.rejects(generateVideo({ prompt: 'cloud', fetchImpl: async (_url, options) => options.method === 'POST'
        ? json({ status: 'completed', url: 'https://cdn.test/movie.mp4' })
        : new Response(mp4, { headers: { 'content-length': String(201 * 1024 * 1024) } }) }), /200 MB/);
    });
    await t.test('HTML and empty output are rejected', async () => {
      for (const output of ['<html>Error</html>', '']) {
        await assert.rejects(generateVideo({ prompt: 'cloud', fetchImpl: async (_url, options) => options.method === 'POST'
          ? json({ status: 'completed', url: 'https://cdn.test/movie.mp4' }) : new Response(output) }), /unsupported video format/);
      }
    });
  } finally { Module._load = original; await fs.rm(directory, { recursive: true, force: true }); }
});
