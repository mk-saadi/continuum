const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStartupHandler } = require('../src/main/engineManager');
const { BASE_SYSTEM_PROMPT_WITH_TOOLS, prependBaseSystemPrompt } = require('../src/main/baseSystemPrompt');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('engine environment clears inherited authentication and opens CORS', () => {
  const { buildLlamaServerEnv } = require('../src/main/engineManager');
  const source = { PATH: '/bin', LLAMA_API_KEY: 'secret', LLAMA_ARG_API_KEY_FILE: '/tmp/keys',
    LLAMA_ARG_API_KEY: 'legacy', LLAMA_API_KEY_FILE: '/tmp/legacy', LLAMA_ARG_CORS_ORIGINS: 'localhost' };
  const env = buildLlamaServerEnv(source);
  assert.equal(env.PATH, '/bin');
  for (const key of Object.keys(source).filter(key => key.includes('API_KEY'))) assert.equal(env[key], undefined);
  assert.equal(env.LLAMA_ARG_CORS_ORIGINS, '*');
  assert.equal(env.LLAMA_ARG_CORS_HEADERS, '*');
  assert.match(env.LLAMA_ARG_CORS_METHODS, /OPTIONS/);
  assert.equal(source.LLAMA_API_KEY, 'secret');
});

test('split startup logs report ready once without tool collection or a completion request', () => {
  const statuses = [];
  let requests = 0, toolReads = 0;
  const handler = createStartupHandler({
    getTools: async () => { toolReads++; return []; },
    fetchImpl: async () => { requests++; throw new Error('Startup must not prefill'); },
    onStatus: value => statuses.push(value),
  });
  handler.onOutput('model loa', 'stderr');
  handler.onOutput('ded\n', 'stderr');
  assert.deepEqual(statuses, []);
  handler.onOutput('server is lis', 'stdout');
  assert.deepEqual(statuses, []);
  handler.onOutput('tening on 127.0.0.1:9090', 'stdout');
  handler.onOutput('model loaded and listening', 'stderr');
  assert.deepEqual(statuses, ['ready']);
  assert.equal(requests, 0);
  assert.equal(toolReads, 0);
});

test('listening alone is not ready, and cancellation prevents late readiness', () => {
  const statuses = [];
  const handler = createStartupHandler({ onStatus: value => statuses.push(value) });
  handler.onOutput('server is listening\n');
  assert.deepEqual(statuses, []);
  handler.cancel();
  handler.onOutput('model loaded\n');
  assert.deepEqual(statuses, []);
});

test('prefix alignment preserves dynamic context without duplicating the base', () => {
  const messages = [{ role: 'system', content: 'Session memory' }, { role: 'user', content: 'Hello' }];
  const aligned = prependBaseSystemPrompt(messages);
  assert.ok(!aligned[0].content.includes('[TEMPORAL CONTEXT]'));
  assert.ok(aligned.at(-1).temporalContext);
  assert.ok(aligned[0].content.endsWith(BASE_SYSTEM_PROMPT_WITH_TOOLS));
  assert.deepEqual(aligned.slice(1, -1), messages);
  assert.deepEqual(prependBaseSystemPrompt(aligned), aligned);
});

test('tensor progress accumulates split dot output, ignores log ellipses and completes on load', async () => {
  const values = [];
  const handler = createStartupHandler({ getTools: async () => [], onStatus: () => {},
    onProgress: value => values.push(value),
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: {} }] }) }) });
  handler.onOutput('load_tensors: loading...\n', 'stderr');
  handler.onOutput('...', 'stderr');
  handler.onOutput('..', 'stderr');
  handler.onOutput('\n', 'stderr');
  assert.deepEqual(values, [3, 5]);
  handler.onOutput('.'.repeat(95) + '\n', 'stderr');
  assert.equal(values.at(-1), 99);
  handler.onOutput('model loaded\nserver is listening\n', 'stdout');
  await tick();
  assert.equal(values.at(-1), 100);
  handler.cancel();
  handler.onOutput('....\n', 'stderr');
  assert.equal(values.at(-1), 100);
});
