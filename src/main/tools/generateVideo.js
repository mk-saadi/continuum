'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { nodeHttpFetch } = require('../nodeHttpFetch');
const { optionsFrom, validateOpenRouterOptions } = require('./videoGenerationOptions');

const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const TIMEOUT_MS = 20 * 60 * 1000;

function videoExtension(bytes) {
  if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') return '.mp4';
  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return '.webm';
  throw new Error('Video provider returned an unsupported video format.');
}

async function generateVideo({ prompt, signal, expectedProviderKey, fetchImpl = nodeHttpFetch,
  pollIntervalMs = 5000, timeoutMs = TIMEOUT_MS, ...input } = {}) {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 10000 || prompt.includes('\0'))
    throw new Error('Video prompt must be between 1 and 10,000 characters.');
  const provider = require('../cloudProviders').getActiveMediaModel('video');
  if (!provider) throw new Error('Choose and save a Default Video Model for Tools in Settings → Cloud Providers → Media Models.');
  if (expectedProviderKey && require('../rememberedToolRules').providerKey(provider) !== expectedProviderKey)
    throw new Error('Execution blocked: Video provider changed since authorization.');
  if (!['openrouter', 'video-api', 'openai-images'].includes(provider.apiType))
    throw new Error('The selected video provider API type is unsupported. Choose OpenRouter Videos or Compatible Video API (JSON).');

  const options = optionsFrom(input);
  const base = provider.apiType === 'openrouter' ? 'https://openrouter.ai/api/v1' : provider.baseUrl.replace(/\/+$/, '');
  const endpoint = new URL(`${base}/videos`);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password)
    throw new Error('Invalid video provider URL.');
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const headers = { 'Content-Type': 'application/json', ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}) };
  const apiUrl = value => {
    const url = new URL(value, `${endpoint.href}/`);
    if (url.origin !== endpoint.origin || !url.pathname.startsWith(`${endpoint.pathname}/`) || url.username || url.password)
      throw new Error('Video provider returned an invalid job URL.');
    return url;
  };
  async function request(url, options = {}) {
    requestSignal.throwIfAborted();
    const response = await fetchImpl(url, { method: 'GET', redirect: 'error', signal: requestSignal, ...options });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`${provider.name} video generation failed (HTTP ${response.status}).`);
    }
    return response;
  }
  try {
    if (provider.apiType === 'openrouter' && Object.keys(options).length) {
      const catalog = await (await request(`${base}/videos/models`, { headers })).json();
      const model = catalog.data?.find(item => item.id === provider.modelId);
      if (!model) throw new Error('Selected video model was not found in the OpenRouter video catalog. No generation was submitted.');
      validateOpenRouterOptions(options, model);
    }
    let job = await (await request(endpoint, { method: 'POST', headers, body: JSON.stringify({ model: provider.modelId, prompt, ...options }) })).json();
    let pollingUrl;
    while (job.status !== 'completed') {
      if (['failed', 'cancelled', 'expired'].includes(job.status))
        throw new Error(`Video generation ${job.status}.`);
      if (!['pending', 'queued', 'in_progress', 'processing'].includes(job.status))
        throw new Error('Video provider returned an invalid job status.');
      if (!pollingUrl) {
        if (typeof job.polling_url === 'string') pollingUrl = apiUrl(job.polling_url);
        else if (typeof job.id === 'string' && job.id) pollingUrl = apiUrl(`${endpoint.href}/${encodeURIComponent(job.id)}`);
        else throw new Error('Video provider returned no job reference.');
      }
      await delay(pollIntervalMs, undefined, { signal: requestSignal });
      job = await (await request(pollingUrl, { headers })).json();
    }
    // OpenRouter's unsigned content URL needs authentication. Other compatible
    // providers may return a CDN URL; never send the provider key to that host.
    const output = job.unsigned_urls?.[0] ?? job.url ?? job.data?.[0]?.url;
    const downloadUrl = output ? new URL(output, `${endpoint.href}/`) :
      provider.apiType !== 'openrouter' && job.id ? apiUrl(`${endpoint.href}/${encodeURIComponent(job.id)}/content`) : null;
    if (!downloadUrl || !['http:', 'https:'].includes(downloadUrl.protocol) || downloadUrl.username || downloadUrl.password)
      throw new Error('Video provider returned no valid video URL.');
    const authenticated = downloadUrl.origin === endpoint.origin && downloadUrl.pathname.startsWith(`${endpoint.pathname}/`);
    const response = await request(downloadUrl, { headers: authenticated ? headers : {} });
    const limit = Number(response.headers.get('content-length'));
    if (Number.isFinite(limit) && limit > MAX_VIDEO_BYTES) {
      await response.body?.cancel();
      throw new Error('Generated video exceeds the 200 MB file limit.');
    }
    const chunks = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      while (true) {
        requestSignal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_VIDEO_BYTES) throw new Error('Generated video exceeds the 200 MB file limit.');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
    const bytes = Buffer.concat(chunks);
    const extension = videoExtension(bytes);
    requestSignal.throwIfAborted();
    const directory = path.join(require('electron').app.getPath('userData'), 'generated_media');
    await fs.mkdir(directory, { recursive: true });
    const filePath = path.join(directory, `${randomUUID()}${extension}`);
    await fs.writeFile(filePath, bytes, { flag: 'wx' });
    const markdownPath = filePath.split(path.sep).map(encodeURIComponent).join('/');
    return `![Generated video](${markdownPath})`;
  } catch (error) {
    if (timeout.aborted && !signal?.aborted)
      throw new Error('Video generation timed out after 20 minutes. The provider job may still be running; check its status before retrying.');
    throw error;
  }
}

module.exports = { generateVideo, videoExtension };
