'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/main/conversationCompaction');
const reply = text => ({ choices: [{ finish_reason: 'stop', message: { content: text } }] });
function fixture(limit = 2000) {
  const messages = [{ role: 'system', content: 'Current instructions' }];
  for (let i = 0; i < 12; i++) messages.push({ role: 'user', content: `Turn ${i} ${'x'.repeat(500)}` });
  const saved = [], requests = [];
  const payload = { model: 'model', messages, tools: [{ type: 'function', function: { name: 'read' } }], max_tokens: 200 };
  return { owner: {}, payload, force: true, saved, requests,
    measure: async p => ({ tokens: Math.ceil(JSON.stringify(p).length / 4), limit, reserve: p.max_tokens, method: 'test-estimate' }),
    generate: async p => { requests.push(p); return reply('Consolidated objective and next actions.'); },
    save: async value => { saved.push(value); } };
}
test('one tool-free Markdown generation, original history unchanged, instructions and recent corrections retained', async () => {
  const f = fixture(); const original = structuredClone(f.payload);
  f.payload.messages.at(-1).content = 'Correction: use the new API';
  original.messages.at(-1).content = f.payload.messages.at(-1).content;
  const result = await core.compact(f);
  assert.equal(result.compressed, true); assert.equal(f.requests.length, 1); assert.equal(f.saved.length, 1);
  assert.deepEqual(f.payload, original); assert.deepEqual(f.requests[0].tools, []);
  assert.equal(result.payload.messages[0].content, 'Current instructions');
  assert.equal(result.payload.messages.at(-1).content, 'Correction: use the new API');
});
test('staging has complete disjoint coverage and consolidates each previous summary', async () => {
  const f = fixture(1400); f.oldSummary = 'EARLIER';
  const result = await core.compact(f); assert.equal(result.compressed, true); assert.ok(f.requests.length > 1);
  const inputs = f.requests.map(r => JSON.parse(r.messages[1].content));
  assert.equal(inputs[0].previousSummary, 'EARLIER');
  assert.equal(inputs[1].previousSummary, 'Consolidated objective and next actions.');
  const covered = inputs.flatMap(i => i.conversation);
  assert.deepEqual([...covered, ...result.tail], f.payload.messages.slice(1));
});
test('short requests avoid inference', async () => {
  const f = fixture(100000); f.force = false;
  assert.equal((await core.compact(f)).reason, 'below-threshold'); assert.equal(f.requests.length, 0);
});
test('tool rounds are indivisible and pending results reject', () => {
  const round = [{ role: 'assistant', tool_calls: [{ id: 'a' }, { id: 'b' }] }, { role: 'tool', tool_call_id: 'b' }, { role: 'tool', tool_call_id: 'a' }];
  assert.deepEqual(core.units(round), [round]); assert.throws(() => core.units(round.slice(0, 2)), /unfinished-tool-round/);
});
test('empty, truncated, tool-calling and interrupted responses never commit', async () => {
  for (const r of [reply(''), { choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }, { choices: [{ finish_reason: 'stop', message: { content: 'x', tool_calls: [{}] } }] }, {}]) {
    const f = fixture(); f.generate = async () => r;
    await assert.rejects(core.compact(f), /incomplete-summary/); assert.equal(f.saved.length, 0);
  }
});
test('cancellation, changed sources, and persistence failures prevent success', async () => {
  const f = fixture(), c = new AbortController(); f.signal = c.signal;
  f.generate = async () => { c.abort(); return reply('x'); };
  await assert.rejects(core.compact(f), { name: 'AbortError' }); assert.equal(f.saved.length, 0);
  const changed = fixture(); changed.isCurrent = () => false;
  await assert.rejects(core.compact(changed), /source-changed/); assert.equal(changed.saved.length, 0);
  const failed = fixture(); failed.save = async () => { throw Object.assign(new Error('write failed'), { code: 'persistence-failed' }); };
  await assert.rejects(core.compact(failed), /write failed/);
});
test('rejected proactive summary is deferred once for an unchanged source and capacity', async () => {
  const f = fixture(2300); f.force = false; f.payload.max_tokens = 400;
  f.generate = async p => { f.requests.push(p); throw new Error('provider temporarily unavailable'); };
  await core.compact(f); await core.compact(f); assert.equal(f.requests.length, 1);
});
test('oversized single complete historical unit never silently disappears', async () => {
  const f = fixture(); f.payload.messages[1].content = 'X'.repeat(40000);
  const result = await core.compact(f);
  assert.equal(result.compressed, false); assert.equal(result.reason, 'historical-unit-exceeds-summary-capacity'); assert.equal(f.saved.length, 0);
});
test('legacy oversized prior summary is fully staged before newer history', async () => {
  const f = fixture(2000); f.oldSummary = 'LEGACY'.repeat(4000);
  const result = await core.compact(f); assert.equal(result.compressed, true); assert.ok(f.requests.length > 1);
  const conversation = f.requests.flatMap(p => JSON.parse(p.messages[1].content).conversation);
  const old = conversation.filter(m => m.content.startsWith('[Prior summary fragment')).map(m => m.content.replace(/^\[Prior summary fragment \d+\]\n/, '')).join('');
  assert.equal(old, f.oldSummary);
});
test('media stays in native parts rather than encoded JSON source text', () => {
  const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } };
  const content = core.summaryContent('', [{ role: 'user', content: [{ type: 'text', text: 'inspect this' }, image] }]);
  assert.equal(content[1], image); assert.ok(!content[0].text.includes('base64'));
});
test('forced recovery accepts a smaller fitting request even below ten percent savings', async () => {
  const f = fixture(10000); f.payload.max_tokens = 500;
  f.measure = async p => ({ tokens: p.tools.length === 0 && p.messages[0]?.content !== core.PROMPT ? 1000 : p.messages.some(m => m.content?.startsWith(core.MARKER)) ? 7600 : p.messages[0]?.content === core.PROMPT ? 1000 : 8000,
    limit: 10000, reserve: p.max_tokens, method: 'test-estimate' });
  const result = await core.compact(f); assert.equal(result.compressed, true); assert.equal(result.before.tokens - result.after.tokens, 400);
});
test('the existing completion parser exposes XML tool calls even with tools disabled', async () => {
  const parser = require('../src/main/subagents/providers/streamCompletion');
  const result = await parser.readCompletion(Response.json(reply('<tool_call>{"name":"read_project_file","arguments":{"relative_path":"x"}}</tool_call>')));
  assert.throws(() => core.summaryText(result), /incomplete-summary/);
});
test('runtime warnings can consolidate while current system instructions remain independent', async () => {
  const f = fixture(); f.payload.messages.splice(2,0,{role:'system',compactionHistory:true,content:'Old runtime warning'});
  const result = await core.compact(f); assert.equal(result.compressed,true);
  assert.match(JSON.stringify(f.requests),/Old runtime warning/);
  assert.ok(!result.payload.messages.some(m=>m.content==='Old runtime warning'));
  assert.equal(result.payload.messages[0].content,'Current instructions');
});

test('mixed counting methods cannot certify shrink when the replacement is larger', async () => {
  const f = fixture(10000);
  f.generate = async () => reply('L'.repeat(16000));
  f.measure = async p => ({ tokens: p === f.payload ? 9000 : 100, limit: 10000,
    reserve: p.max_tokens, method: p === f.payload ? 'approximate-full-request' : 'server-template-tokenizer' });
  const result = await core.compact(f);
  assert.equal(result.compressed, false);
  assert.equal(result.reason, 'replacement-does-not-fit-or-shrink');
  assert.equal(f.saved.length, 0);
});

test('mixed counting methods allow a genuinely smaller fitting replacement', async () => {
  const f = fixture(10000);
  f.measure = async p => ({ tokens: p === f.payload ? 9000 : 100, limit: 10000,
    reserve: p.max_tokens, method: p === f.payload ? 'approximate-full-request' : 'server-template-tokenizer' });
  assert.equal((await core.compact(f)).compressed, true);
  assert.equal(f.saved.length, 1);
});

test('large model windows still leave fewer than 5000 conversational tokens, excluding system and tools', async () => {
  const f = fixture(70000);
  f.payload.messages[0].content = 'System context '.repeat(4000);
  for (let i = 1; i < f.payload.messages.length; i++) f.payload.messages[i].content += ' history'.repeat(500);
  const result = await core.compact(f);
  assert.equal(result.compressed, true);
  assert.ok(f.saved[0].conversationTokens < 5000);
  assert.ok(result.after.tokens > 5000, 'protected system context is excluded from the conversation ceiling');
  assert.ok(result.tail.length > 0);
});
test('an oversized most-recent unit never commits a result above the conversation ceiling', async () => {
  const f = fixture(70000);
  f.payload.messages.at(-1).content = 'pending input '.repeat(3000);
  const result = await core.compact(f);
  assert.equal(result.compressed, false);
  assert.equal(result.reason, 'recent-unit-exceeds-conversation-budget');
  assert.equal(f.saved.length, 0);
});

test('a settled oversized recent tool round is summarized completely instead of retained above the ceiling', async () => {
  const f = fixture(70000);
  f.payload.messages.push({ role: 'assistant', tool_calls: [{ id: 'huge', type: 'function', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'huge', content: 'Z'.repeat(24000) });
  const result = await core.compact(f);
  assert.equal(result.compressed, true);
  assert.ok(f.saved[0].conversationTokens < 5000);
  assert.ok(f.requests.some(p => p.messages.some(m => m.tool_call_id === 'huge') || p.messages[0].content === core.PROMPT && JSON.parse(p.messages[1].content).conversation.some(m => m.tool_call_id === 'huge')));
});

test('inline usage counts summary input without the system prompt and provider output across stages', async () => {
  const f = fixture(2000);
  f.generate = async p => { f.requests.push(p); return { ...reply('Current objective and next steps.'), usage: { completion_tokens: 17 } }; };
  const statuses = []; f.onStatus = (status, details) => statuses.push({ status, details });
  const result = await core.compact(f);
  assert.equal(result.compressed, true);
  const input = await Promise.all(f.requests.map(p => f.measure({ ...p, messages: p.messages.filter(m => m.role !== 'system') })));
  assert.equal(f.saved[0].compactionUsage.inputTokens, input.reduce((sum, m) => sum + m.tokens, 0));
  assert.equal(f.saved[0].compactionUsage.outputTokens, f.requests.length * 17);
  assert.equal(f.saved[0].compactionUsage.outputMethod, 'provider-usage');
  assert.equal(statuses.at(-1).details.compactionSummary, 'Current objective and next steps.');
});

test('truncated summary retries once with measured headroom and accounts for both attempts', async () => {
  const f = fixture(10000);
  let attempts = 0;
  f.generate = async p => {
    f.requests.push(p);
    return ++attempts === 1
      ? { choices: [{ finish_reason: 'length', message: { content: 'partial' } }], usage: { completion_tokens: 1000 } }
      : { ...reply('Complete summary.'), usage: { completion_tokens: 20 } };
  };
  const result = await core.compact(f);
  assert.equal(result.compressed, true);
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1].max_tokens, f.requests[0].max_tokens * 2);
  assert.deepEqual(f.requests[1].messages, f.requests[0].messages);
  assert.equal(f.saved[0].compactionUsage.outputTokens, 1020);
  assert.equal(f.saved[0].summary, 'Complete summary.');
});

test('repeated truncation is bounded and never commits', async () => {
  const f = fixture(10000);
  let attempts = 0;
  f.generate = async () => { attempts++; return { choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }; };
  await assert.rejects(core.compact(f), /incomplete-summary/);
  assert.equal(attempts, 2);
  assert.equal(f.saved.length, 0);
});

test('truncation retry is skipped when the larger output reserve would overflow', async () => {
  const f = fixture(10000), measure = f.measure;
  f.measure = async p => p.max_tokens === 5000
    ? { tokens: 9000, limit: 10000, reserve: 5000, method: 'server-template-tokenizer' }
    : measure(p);
  let attempts = 0;
  f.generate = async () => { attempts++; return { choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }; };
  await assert.rejects(core.compact(f), /incomplete-summary/);
  assert.equal(attempts, 1);
  assert.equal(f.saved.length, 0);
});

test('summary draft is published during generation before save and completion', async () => {
  const f = fixture(10000), events = [];
  f.onStatus = (status, details) => events.push({ status, ...details });
  f.generate = async (_request, controls) => {
    controls.onProgress({ type: 'responding', text: 'Live draft' });
    assert.equal(f.saved.length, 0);
    assert.ok(events.some(e => e.status === 'generating' && e.summaryDraft === 'Live draft'));
    controls.onProgress({ type: 'thinking', text: 'private reasoning' });
    return reply('Validated summary');
  };
  await core.compact(f);
  assert.equal(events.at(-1).status, 'completed');
  assert.equal(f.saved[0].summary, 'Validated summary');
  assert.ok(!JSON.stringify(events).includes('private reasoning'));
});

test('75K replay starts with fitted generation room and preserves the native cache prefix', async () => {
  const f = fixture(75321), original = f.payload;
  for (let i = 1; i < original.messages.length - 1; i++) original.messages[i].content = `evidence-${i} ` + 'x'.repeat(25000);
  original.messages.at(-1).content = 'Read-only audit; continue with the report.';
  original.reasoning_budget_tokens = 256; // normal response tuning is independent
  f.force = false;
  f.measure = async p => ({ tokens: Math.ceil(JSON.stringify(p).length / 4), limit: 75321,
    reserve: p.max_tokens + 128, method: 'server-template-tokenizer' });
  const events = []; f.onStatus = (status, details) => events.push({ status, ...structuredClone(details) });
  f.generate = async (p, controls) => {
    f.requests.push(p);
    assert.deepEqual(p.messages.slice(0, -1), original.messages);
    assert.deepEqual(p.tools, original.tools);
    assert.equal(p.tool_choice, 'none');
    assert.equal(p.reasoning_budget_tokens, undefined);
    assert.ok(p.max_tokens > 0 && p.max_tokens <= 4096);
    const count = await f.measure(p); assert.ok(count.tokens + count.reserve <= count.limit);
    controls.onProgress({ type: 'thinking', text: 'private reasoning, never persist this text' });
    controls.onProgress({ type: 'responding', text: 'Summary draft' });
    return { ...reply('Objective: read-only audit. Evidence inspected. Next: write report.'),
      usage: { completion_tokens: 3306, prompt_tokens_details: { cached_tokens: 59000 } } };
  };
  const result = await core.compact(f);
  assert.equal(result.compressed, true); assert.equal(f.requests.length, 1);
  const usage = f.saved[0].compactionUsage;
  assert.equal(usage.requestCount, 1); assert.equal(usage.outputTokens, 3306);
  assert.equal(usage.requests[0].cachedInputTokens, 59000);
  assert.ok(usage.requests[0].firstActivityMs != null && usage.requests[0].firstTextMs != null);
  assert.ok(events.some(e => e.phase === 'thinking'));
  assert.ok(!JSON.stringify(events).includes('private reasoning'));
  assert.ok(f.saved[0].conversationTokens < 5000);
});

test('known model output capability bounds compaction independently of ordinary response settings', async () => {
  const f = fixture(75321); f.modelOutputLimit = 6000;
  f.payload.max_tokens = 256;
  await core.compact(f);
  assert.equal(f.requests[0].max_tokens, 4096);
  assert.equal(f.payload.max_tokens, 256);
});

test('oversized complete summary gets one short-input correction without rereading tool history', async () => {
  const f = fixture(70000), events = [];
  f.onStatus = (status, details) => events.push({ status, ...structuredClone(details) });
  f.generate = async p => {
    f.requests.push(p);
    return { ...reply(f.requests.length === 1 ? 'L'.repeat(24000) : 'Concise complete summary.'), usage: { completion_tokens: 25 } };
  };
  assert.equal((await core.compact(f)).compressed, true);
  assert.equal(f.requests.length, 2);
  assert.match(f.requests[1].messages[1].content, /Shorten this completed summary/);
  assert.ok(!JSON.stringify(f.requests[1]).includes('Turn 0'));
  assert.ok(events.some(e => e.retryReason === 'summary-too-long'));
  assert.equal(f.saved[0].compactionUsage.requestCount, 2);
  assert.equal(f.saved[0].compactionUsage.outputTokens, 50);
  assert.ok(f.saved[0].conversationTokens < 5000);
});

test('an output-limit retry is visible and both attempts survive in cumulative diagnostics', async () => {
  const f = fixture(10000), events = [];
  f.onStatus = (status, details) => events.push({ status, ...structuredClone(details) });
  f.generate = async p => {
    f.requests.push(p);
    return { choices: [{ finish_reason: f.requests.length === 1 ? 'length' : 'stop', message: { content: 'Summary' } }],
      usage: { completion_tokens: 30 } };
  };
  await core.compact(f);
  assert.ok(events.some(e => e.retryReason === 'output-limit' && e.requestCount === 2));
  assert.deepEqual(f.saved[0].compactionUsage.requests.map(r => r.finishReason), ['length', 'stop']);
});

test('saved summary count excludes template overhead, reasoning and intermediate generations', async () => {
  const f = fixture(1400);
  const originalMeasure = f.measure;
  f.measure = async p => p.messages.length === 1 && p.messages[0].role === 'assistant'
    ? { tokens: 20 + (p.messages[0].content ? 547 : 0), limit: 1400, reserve: 1, method: 'server-template-tokenizer' }
    : originalMeasure(p);
  f.generate = async p => { f.requests.push(p); return { ...reply('Saved summary.'), usage: { completion_tokens: 4256 } }; };
  const statuses = []; f.onStatus = (status, details) => statuses.push({ status, details });
  assert.equal((await core.compact(f)).compressed, true);
  const usage = f.saved[0].compactionUsage;
  assert.ok(f.requests.length > 1);
  assert.equal(usage.outputTokens, f.requests.length * 4256);
  assert.equal(usage.summaryOutputTokens, 547);
  assert.equal(usage.summaryOutputMethod, 'server-template-tokenizer');
  assert.ok(statuses.at(-1).details.durationMs >= 0);
});

test('compaction uses independent reasoning controls for staged requests, without changing normal chat controls', async () => {
  const f = fixture(1400);
  f.payload.reasoning_budget_tokens = 32000;
  f.payload.reasoning_effort = 'high';
  f.payload.chat_template_kwargs = { enable_thinking: true, custom_template_option: true };
  f.summaryRequestFields = { reasoning_effort: 'none', reasoning_budget_tokens: 0 };
  const result = await core.compact(f);
  assert.equal(result.compressed, true);
  assert.ok(f.requests.length > 1);
  for (const request of f.requests) {
    assert.equal(request.reasoning_effort, 'none');
    assert.equal(request.reasoning_budget_tokens, 0);
    assert.notEqual(request.chat_template_kwargs?.enable_thinking, true);
  }
  assert.equal(result.payload.reasoning_budget_tokens, 32000);
  assert.equal(result.payload.chat_template_kwargs.enable_thinking, true);
});
test('large-context summary retry stays bounded and retains its own thinking controls', async () => {
  const f = fixture(75321);
  f.summaryRequestFields = { reasoning_effort: 'none', reasoning_budget_tokens: 0 };
  f.generate = async request => {
    f.requests.push(request);
    return { choices: [{ finish_reason: 'length', message: { content: '' } }], usage: { completion_tokens: request.max_tokens } };
  };
  await assert.rejects(core.compact(f), /incomplete-summary/);
  assert.deepEqual(f.requests.map(r => r.max_tokens), [4096, 8192]);
  assert.ok(f.requests.every(r => r.reasoning_budget_tokens === 0));
  assert.equal(f.saved.length, 0);
});

test('a mixed reasoning/content stream chunk publishes summary text immediately, never private reasoning', async () => {
  const { readCompletion } = require('../src/main/subagents/providers/streamCompletion');
  const events = [];
  const data = [
    { choices: [{ delta: { reasoning_content: 'PRIVATE_REASONING' } }] },
    { choices: [{ delta: { reasoning_content: 'MORE_PRIVATE', content: 'Visible summary' } }] },
    { choices: [{ delta: { content: ' continues.' }, finish_reason: 'stop' }], usage: { completion_tokens: 42 } },
  ];
  const response = new Response(data.map(item => `data: ${JSON.stringify(item)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  const result = await readCompletion(response, event => events.push(event));
  assert.equal(events[1].type, 'responding');
  assert.equal(events[1].text, 'Visible summary');
  assert.equal(result.choices[0].message.content, 'Visible summary continues.');
  assert.ok(events.filter(event => event.type === 'responding').every(event => !event.text.includes('PRIVATE')));
  assert.equal(result.usage.completion_tokens, 42);
});
