const test = require('node:test');
const assert = require('node:assert/strict');
const { createContextGuardedFetch, isContextOverflow } = require('../src/main/contextBudget');
const { backend, overflow } = require('./fixtures/contextBackend.cjs');
const payload = { model: 'loaded', messages: [{ role: 'system', content: 'instructions and skills' }, { role: 'user', content: 'expanded attachment' }], tools: [{ type: 'function', function: { name: 'read', description: 'tool schema', parameters: { type: 'object' } } }] };
const send = (b, body = payload, extra = {}) => b.fetch('http://localhost/v1/chat/completions', { method: 'POST', body: JSON.stringify(body), contextWindowLimit: 8192, ...extra });

test('assembled system, schemas and attachments enter template counting and output reserve', async () => {
  const b = backend({ tokens: text => { assert.match(text, /instructions and skills/); assert.match(text, /expanded attachment/); assert.match(text, /tool schema/); return 7500; } });
  await assert.rejects(send(b), /cannot fit/);
  assert.equal(b.calls.length, 0); // 7500 input fits raw context but not its reserved output.
});
test('fallback counts the complete request and fails safely when mandatory content is too large', async () => {
  const b = backend({ available: false });
  await assert.rejects(send(b, { ...payload, messages: [{ role: 'system', content: 'x'.repeat(40000) }] }), /Required instructions/);
  assert.equal(b.calls.length, 0);
});
test('backend overflow applies one rebuilt retry, including current schemas', async () => {
  let recoveries = 0;
  const b = backend({ infer: (_payload, attempt) => attempt === 1 ? overflow() : Response.json({ ok: true }) });
  const response = await send(b, payload, { contextRecovery: async () => { recoveries++; return { ...payload, messages: [{ role: 'system', content: 'summary and current instructions' }], tools: [] }; } });
  assert.equal(response.status, 200); assert.equal(recoveries, 1); assert.equal(b.calls.length, 2);
  assert.equal(b.calls[1].messages[0].content, 'summary and current instructions');
});
test('second overflow does not trigger a third request or another compaction', async () => {
  let recoveries = 0; const b = backend({ infer: overflow });
  await assert.rejects(send(b, payload, { contextRecovery: async () => { recoveries++; return { ...payload, messages: [{ role: 'user', content: 'reduced' }] }; } }), /single recovery retry/);
  assert.equal(b.calls.length, 2); assert.equal(recoveries, 1);
});
test('unchanged recovery is never resubmitted', async () => {
  const b = backend({ infer: overflow });
  await assert.rejects(send(b, payload, { contextRecovery: async () => payload }), /did not reduce/);
  assert.equal(b.calls.length, 1);
});
test('ordinary 400, transport failures and cancellation never cause compaction', async () => {
  let recoveries = 0;
  const recovery = async () => { recoveries++; return payload; };
  const b = backend({ infer: () => new Response('{"error":{"message":"invalid sampling parameter"}}', { status: 400 }) });
  assert.equal((await send(b, payload, { contextRecovery: recovery })).status, 400);
  const network = backend({ infer: () => { throw new Error('network'); } });
  await assert.rejects(send(network, payload, { contextRecovery: recovery }), /network/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(send(b, payload, { signal: controller.signal, contextRecovery: recovery }), { name: 'AbortError' });
  assert.equal(recoveries, 0); assert.equal(isContextOverflow({ status: 400, responseBody: 'invalid' }), false);
});
test('safe cached counts are reused but tools/template changes invalidate them', async () => {
  const b = backend(); await send(b); await send(b);
  assert.equal(b.probes.filter(p => p === '/tokenize').length, 1);
  await send(b, { ...payload, tools: [] });
  assert.equal(b.probes.filter(p => p === '/tokenize').length, 2);
  b.setTemplate('changed template'); await send(b);
  assert.equal(b.probes.filter(p => p === '/tokenize').length, 3);
});
test('rebuilt request is rechecked and a scheduled acknowledgement is not completion', async () => {
  const b = backend({ tokens: text => text.includes('expanded attachment') ? 8000 : 100 });
  await assert.rejects(send(b, payload, { contextRecovery: async () => ({ scheduled: true }) }), /cannot fit/);
  assert.equal(b.calls.length, 0);
});
test('normalization merges system instructions before counting and dispatch', async () => {
  const b = backend(); await send(b, { ...payload, messages: [{ role: 'system', content: 'base' }, { role: 'system', content: 'skill' }, { role: 'user', content: 'request' }] });
  assert.equal(b.calls[0].messages[0].content, 'base\n\nskill');
  assert.equal(b.calls[0].messages.filter(m => m.role === 'system').length, 1);
});

test('server slot limit wins over a larger configured limit', async () => {
  const b = backend({ context: 4096, tokens: 3500 });
  await assert.rejects(send(b), /budget 3031/);
  assert.equal(b.calls.length, 0);
});
test('a message-only template cannot pretend to count tool schemas', async () => {
  const b = backend({ omitTools: true });
  await assert.rejects(send(b, { ...payload, tools: [{ type: 'function', function: { name: 'read', description: 'x'.repeat(40000), parameters: {} } }] }), /approximate-full-request/);
  assert.equal(b.calls.length, 0); assert.ok(!b.probes.includes('/tokenize'));
});

test('failed summary preserves the actionable context error and never retries inference', async () => {
  const b = backend({ infer: overflow });
  await assert.rejects(send(b, payload, { contextRecovery: async () => { throw new Error('summary unavailable'); } }), /summary unavailable.*Required instructions/);
  assert.equal(b.calls.length, 1);
});

test('multimodal requests retain images and use the documented approximate allowance', async () => {
  const b = backend();
  const image = { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,unchanged' } };
  await send(b, { ...payload, messages: [{ role: 'user', content: [{ type: 'text', text: 'describe' }, image] }] });
  assert.ok(!b.probes.includes('/tokenize'));
  assert.deepEqual(b.calls[0].messages[0].content[1], image);
});

test('audio/video bytes stay structured and never enter text tokenization or byte-based text estimates', async () => {
  const { approximateTokens } = require('../src/main/contextBudget');
  for (const type of ['input_audio', 'input_video']) {
    const body = size => ({ ...payload, messages: [{ role: 'user', content: [{ type,
      [type]: { data: 'A'.repeat(size), format: type === 'input_audio' ? 'wav' : 'video/mp4' } }] }] });
    assert.equal(approximateTokens(body(400)), approximateTokens(body(4000000)));
    const b = backend();
    await send(b, body(4000000));
    assert.ok(!b.probes.includes('/tokenize'));
    assert.ok(!b.probes.includes('/apply-template'));
    assert.equal(b.calls[0].messages[0].content[0][type].data.length, 4000000);
  }
});

test('a template that omits parameter schemas cannot claim exact measurement after MCP growth', async () => {
  let sends = 0;
  const guarded = createContextGuardedFetch(async (url, options) => {
    const route = new URL(url).pathname;
    if (route === '/props') return Response.json({ default_generation_settings: { n_ctx: 8192 } });
    if (route === '/apply-template') return Response.json({ prompt: 'read tool schema' });
    if (route === '/tokenize') return Response.json({ tokens: [1] });
    sends++; return Response.json({});
  });
  const hugeSchema = { type: 'object', properties: { activated_server_options: { type: 'string', enum: ['MCP_SCHEMA_DATA'.repeat(3000)] } } };
  await assert.rejects(guarded('http://localhost/v1/chat/completions', { method: 'POST', contextWindowLimit: 8192,
    body: JSON.stringify({ ...payload, tools: [{ type: 'function', function: { name: 'read', description: 'tool schema', parameters: hugeSchema } }] }) }), /approximate-full-request/);
  assert.equal(sends, 0);
});

test('a loaded 75k engine keeps its capacity when counting endpoints are unavailable', async () => {
  const context = require('../src/main/contextBudget');
  context.setContextRuntimeProvider(() => ({ port: 4321, runtimeIdentity: 'loaded-75k', contextStatus: 'ready', activeModelConfig: { contextLength: 75000 } }));
  const sent = [];
  const wire = async (url, options) => {
    if (new URL(url).pathname !== '/v1/chat/completions') return new Response('', { status: 404 });
    sent.push(JSON.parse(options.body)); return Response.json({ ok: true });
  };
  try {
    const request = { ...payload, max_tokens: 1024, messages: [{ role: 'system', content: 's'.repeat(40000) }, { role: 'user', content: 'Continue' }] };
    const measured = await context.createPromptMeasurer(wire)('http://localhost:4321/v1/chat/completions', request, { contextWindowLimit: 75000 });
    assert.equal(measured.limit, 75000);
    assert.equal(measured.method, 'approximate-full-request');
    assert.equal(measured.budgetContract.capacityMethod, 'loaded-engine-configuration');
    let recoveries = 0;
    const guarded = context.createContextGuardedFetch(wire);
    await guarded('http://localhost:4321/v1/chat/completions', { method: 'POST', body: JSON.stringify(request), contextWindowLimit: 75000,
      contextRecovery: async () => { recoveries++; throw new Error('must not compact a fitting request'); } });
    assert.equal(recoveries, 0); assert.equal(sent.length, 1);
  } finally { context.setContextRuntimeProvider(() => null); }
});
test('loaded runtime fallback still honors a smaller user ceiling and server slot capacity', async () => {
  const context = require('../src/main/contextBudget');
  context.setContextRuntimeProvider(() => ({ port: 4321, runtimeIdentity: 'loaded', activeModelConfig: { contextLength: 75000 } }));
  try {
    const unavailable = context.createPromptMeasurer(async () => new Response('', { status: 404 }));
    assert.equal((await unavailable('http://localhost:4321/v1/chat/completions', payload, { contextWindowLimit: 12000 })).limit, 12000);
    assert.equal((await unavailable('http://localhost:4321/v1/chat/completions', payload, { contextWindowLimit: 75000 }, 6000)).limit, 6000, 'confirmed overflow ceiling survives counting outage');
    const reporting = context.createPromptMeasurer(async url => new URL(url).pathname === '/props'
      ? Response.json({ default_generation_settings: { n_ctx: 6000 } }) : new Response('', { status: 404 }));
    assert.equal((await reporting('http://localhost:4321/v1/chat/completions', payload, { contextWindowLimit: 75000 })).limit, 6000);
  } finally { context.setContextRuntimeProvider(() => null); }
});

test('a real source change is preserved instead of mislabeled as context overflow', async () => {
  const b = backend({ infer: overflow });
  const changed = Object.assign(new Error('Compaction source changed; original history preserved'), { code: 'source-changed' });
  await assert.rejects(send(b, payload, { contextRecovery: async () => { throw changed; } }), error => error === changed);
  assert.equal(b.calls.length, 1);
});

test('32K thinking ceiling does not reserve 32K of a 75K context', async () => {
  const { createRuntimeBudget } = require('../src/main/contextBudget');
  const budget = createRuntimeBudget({ runtimeContextTokens: 75321, payload: { max_tokens: -1, reasoning_budget_tokens: 32000 }, measurementMethod: 'server-template-tokenizer' });
  assert.equal(budget.reservedOutputTokens, 1024);
  assert.equal(budget.usableInputTokens, 74169);
  assert.equal(budget.autoCompactionTriggerTokens, 66752);
  const b = backend({ context: 75321, tokens: 72000 });
  const request = { ...payload, max_tokens: -1, reasoning_budget_tokens: 32000 };
  await send(b, request, { contextWindowLimit: 75321 });
  assert.equal(b.calls[0].max_tokens, 3193);
  assert.equal(b.calls[0].reasoning_budget_tokens, 2169);
  assert.equal(request.reasoning_budget_tokens, 32000, 'saved ceiling unchanged');
  assert.equal(request.max_tokens, -1);
});
test('generation fitting keeps the requested thinking ceiling when space permits and never exceeds output cap', () => {
  const { fitGenerationToContext } = require('../src/main/contextBudget');
  const measured = { limit: 75321, tokens: 1000, method: 'server-template-tokenizer' };
  assert.equal(fitGenerationToContext({ max_tokens: -1, reasoning_budget_tokens: 32000 }, measured).reasoning_budget_tokens, 32000);
  const capped = fitGenerationToContext({ max_tokens: 4096, reasoning_budget_tokens: 32000 }, measured);
  assert.equal(capped.max_tokens, 4096);
  assert.equal(capped.reasoning_budget_tokens, 3072);
  assert.equal(fitGenerationToContext({ reasoning_budget_tokens: 0 }, measured).reasoning_budget_tokens, 0);
});

test('media output allowance is dynamic and preserves images and explicit thinking ceilings', async () => {
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,unchanged' } };
  const b = backend({ context: 131072 });
  const request = { ...payload, max_tokens: -1, reasoning_budget_tokens: 32000,
    messages: [{ role: 'user', content: [image, image] }] };
  await send(b, request, { contextWindowLimit: 131072 });
  assert.equal(b.calls[0].max_tokens, 40192);
  assert.equal(b.calls[0].reasoning_budget_tokens, 32000);
  assert.deepEqual(b.calls[0].messages, request.messages);
  const plain = backend({ context: 131072 });
  await send(plain, { ...request, reasoning_budget_tokens: undefined }, { contextWindowLimit: 131072 });
  assert.equal(plain.calls[0].max_tokens, 8192);
});

test('Basalt expanded image count fits one retry without compaction or changing attachments', async () => {
  let compactions = 0;
  const measurements = [];
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,unchanged' } };
  const b = backend({ context: 131072, infer: (_, attempt) => attempt === 1
    ? Response.json({ error: { message: 'request exceeds the context window: prompt (126000 tokens) + max tokens (8192) exceeds the context (131072); requests are never truncated.' } }, { status: 400 })
    : Response.json({ ok: true }) });
  const response = await send(b, { ...payload, messages: [{ role: 'user', content: [image, image] }] }, {
    contextWindowLimit: 131072, onRequestMeasurement: value => measurements.push(value),
    contextRecovery: async () => { compactions++; throw new Error('must not compact'); } });
  assert.equal(response.status, 200);
  assert.equal(b.calls.length, 2);
  assert.equal(compactions, 0);
  assert.equal(b.calls[1].max_tokens, 1236);
  assert.deepEqual(b.calls[1].messages, b.calls[0].messages);
  assert.equal(measurements[1].tokens, 126000);
  assert.equal(measurements[1].method, 'backend-reported-input');
});

test('Basalt overflow retry is bounded and model/user output ceilings are honored', async () => {
  const { fitGenerationToContext } = require('../src/main/contextBudget');
  assert.equal(fitGenerationToContext({ max_tokens: 2000 }, { limit: 131072, tokens: 26799, imageCount: 2, modelOutputLimit: 1000 }).max_tokens, 1000);
  const b = backend({ context: 131072, infer: () => Response.json({ error: { message:
    'request exceeds the context window: prompt (26799 tokens) + max tokens (117710) exceeds the context (131072)' } }, { status: 400 }) });
  await assert.rejects(send(b, payload, { contextWindowLimit: 131072 }), /single recovery retry/);
  assert.equal(b.calls.length, 2);
  assert.equal(b.calls[1].max_tokens, 104145);
});

test('llama.cpp reserves answer room and requests a wrap-up while Basalt uses its native allowance', async () => {
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,unchanged' } };
  const request = { ...payload, max_tokens: -1, messages: [{ role: 'user', content: [image] }] };
  for (const engine of ['llama.cpp', 'basalt']) {
    const b = backend({ context: 131072 });
    await send(b, request, { contextWindowLimit: 131072,
      localEngine: { engine, modelMetadata: { supportsReasoningBudget: true } } });
    assert.equal(b.calls[0].max_tokens, 8192);
    if (engine === 'llama.cpp') {
      assert.equal(b.calls[0].reasoning_budget_tokens, 6112);
      assert.match(b.calls[0].reasoning_budget_message, /provide the answer/);
    } else {
      assert.equal(b.calls[0].reasoning_budget_message, undefined);
    }
  }
});

test('fitting generation to the remaining 262K window does not redefine occupancy or the compaction trigger', async () => {
  const b = backend({ context: 262000, tokens: 27809 });
  let measured;
  await send(b, { ...payload, max_tokens: -1 }, { contextWindowLimit: 262000, onRequestMeasurement: m => { measured = m; } });
  assert.equal(measured.dispatchedMaxTokens, 234063);
  assert.equal(b.calls[0].max_tokens, 234063);
  assert.equal(measured.budgetContract.capacityTokens, 262000);
  assert.equal(measured.budgetContract.usableInputTokens, 260848);
  assert.equal(measured.budgetContract.autoCompactionTriggerTokens, 234763);
});
