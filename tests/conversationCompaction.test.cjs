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
  assert.equal(result.compressed, true);
  const fragments = f.requests.flatMap(p => JSON.parse(p.messages[1].content).conversation).filter(m => m.transcriptFragment);
  assert.ok(fragments.length > 1);
  assert.deepEqual(JSON.parse(fragments.map(m => m.content).join('')), [f.payload.messages[1]]);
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

test('large windows preserve a longer tail within the adaptive budget excluding system and tools', async () => {
  const f = fixture(70000);
  f.payload.messages[0].content = 'System context '.repeat(4000);
  for (let i = 1; i < f.payload.messages.length; i++) f.payload.messages[i].content += ' history'.repeat(500);
  const result = await core.compact(f);
  assert.equal(result.compressed, true);
  assert.ok(f.saved[0].conversationTokens <= require('../src/main/compactionPolicy').conversationLimit(core.available(result.before, f.payload)));
  assert.ok(f.saved[0].conversationTokens > 5000);
  assert.ok(result.after.tokens > f.saved[0].conversationTokens, 'protected system context is excluded from the conversation ceiling');
  assert.ok(result.tail.length > 0);
});
test('an oversized most-recent unit never commits a result above the conversation ceiling', async () => {
  const f = fixture(70000);
  f.payload.messages.at(-1).content = 'pending input '.repeat(4000);
  const result = await core.compact(f);
  assert.equal(result.compressed, false);
  assert.equal(result.reason, 'recent-unit-exceeds-conversation-budget');
  assert.equal(f.saved.length, 0);
});

test('a settled oversized recent tool round is summarized completely instead of retained above the ceiling', async () => {
  const f = fixture(70000);
  f.payload.messages.push({ role: 'assistant', tool_calls: [{ id: 'huge', type: 'function', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'huge', content: 'Z'.repeat(44000) });
  const result = await core.compact(f);
  assert.equal(result.compressed, true);
  assert.ok(f.saved[0].conversationTokens <= require('../src/main/compactionPolicy').conversationLimit(core.available(result.before, f.payload)));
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
  original.reasoning_budget_tokens = 256;
  original.tool_choice = 'auto';
  f.force = false;
  f.measure = async p => ({ tokens: Math.ceil(JSON.stringify(p).length / 4), limit: 75321,
    reserve: p.max_tokens + 128, method: 'server-template-tokenizer' });
  const events = []; f.onStatus = (status, details) => events.push({ status, ...structuredClone(details) });
  f.generate = async (p, controls) => {
    f.requests.push(p);
    assert.deepEqual(p.messages.slice(0, -1), original.messages);
    assert.deepEqual(p.tools, original.tools);
    assert.equal(p.tool_choice, original.tool_choice);
    assert.equal(p.reasoning_budget_tokens, original.reasoning_budget_tokens);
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
  assert.ok(f.saved[0].conversationTokens <= require('../src/main/compactionPolicy').conversationLimit(core.available(result.before, f.payload)));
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
    return { ...reply(f.requests.length === 1 ? 'L'.repeat(44000) : 'Concise complete summary.'), usage: { completion_tokens: 25 } };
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
test('large-context summary retry stays bounded and preserves the chat template', async () => {
  const f = fixture(75321);
  f.payload.reasoning_budget_tokens = 384;
  f.summaryRequestFields = { reasoning_effort: 'none', reasoning_budget_tokens: 0 };
  f.generate = async request => {
    f.requests.push(request);
    return { choices: [{ finish_reason: 'length', message: { content: '' } }], usage: { completion_tokens: request.max_tokens } };
  };
  await assert.rejects(core.compact(f), /incomplete-summary/);
  assert.deepEqual(f.requests.map(r => r.max_tokens), [4096, 8192]);
  assert.ok(f.requests.every(r => r.reasoning_budget_tokens === 384));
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

test('a small tool increment across runs waits for meaningful growth, forced recovery still runs', async () => {
  const f = fixture(2300);
  f.force = false;
  f.payload.max_tokens = 400;
  f.retryState = {};
  f.generate = async p => { f.requests.push(p); throw Error('transient'); };
  await core.compact(f);
  f.owner = {};
  f.payload.messages.push({ role: 'assistant', content: 'checking' });
  assert.equal((await core.compact(f)).reason, 'retry-cooldown');
  assert.equal(f.requests.length, 1);
  f.force = true;
  await assert.rejects(core.compact(f), /transient/);
  assert.equal(f.requests.length, 2);
});

test('only validated stages with identical covered history are resumed', async () => {
  for (const changed of [false, true]) {
    const f = fixture(1400);
    const run = f.generate;
    f.generate = async p => {
      if (f.requests.length === 1) throw Error('offline');
      return run(p);
    };
    await assert.rejects(core.compact(f), /offline/);
    assert.equal(f.saved.length, 0);
    if (changed) f.payload.messages[1].content += ' edit';
    f.generate = run;
    assert.ok((await core.compact(f)).compressed);
    const next = JSON.parse(f.requests[1].messages[1].content);
    assert.equal(Boolean(next.previousSummary), !changed);
    assert.equal(Boolean(f.saved[0].compactionUsage.resumedUnits), !changed);
  }
});

test('summary failures report a specific safe code and never archive partial responses', async () => {
  for (const [code, response] of [
    ['output-truncated',{choices:[{finish_reason:'length',message:{content:'partial'}}]}],
    ['summary-tool-call',{choices:[{finish_reason:'tool_calls',message:{tool_calls:[{}]}}]}],
    ['empty-response',reply('')], ['provider-error',null]
  ]) {
    const f = fixture();
    let reason;
    f.onStatus = (status, detail) => { if (status === 'failed') reason = detail.reason; };
    f.generate = async () => { if (!response) throw Error('internal'); return response; };
    await assert.rejects(core.compact(f));
    assert.equal(reason, code);
    assert.equal(f.saved.length, 0);
  }
});

test('fragmented tool history resumes without losing a character or exposing partial calls', async () => {
  const f = fixture(2400);
  const round = [{ role:'assistant', tool_calls:[{id:'a',function:{name:'read',arguments:'{}'}}] },
    {role:'tool',tool_call_id:'a',content:'🪐 abc'.repeat(25000)}];
  f.payload.messages.push(...round);
  const generate = f.generate;
  let seen = 0;
  f.generate = async p => {
    if (JSON.parse(p.messages[1].content).conversation[0].transcriptFragment && ++seen === 2) throw Error('offline');
    return generate(p);
  };
  await assert.rejects(core.compact(f),/offline/);
  f.generate = generate;
  const result = await core.compact(f);
  assert.equal(result.compressed,true);
  assert.doesNotThrow(()=>core.units(result.payload.messages));
  assert.equal(result.tail.some(m=>m.role==='tool'),false);
  const parts = f.requests.flatMap(p=>JSON.parse(p.messages[1].content).conversation).filter(m=>m.transcriptFragment);
  assert.deepEqual(JSON.parse(parts.map(m=>m.content).join('')),round);
});

test('million-token windows cap the recent transcript independently of pinned instructions', async () => {
  const f = fixture(1000000);
  for (const msg of f.payload.messages.slice(1)) msg.content += 'X'.repeat(24000);
  const result = await core.compact(f);
  assert.ok(result.compressed);
  const recent = result.tail.filter(m => !m.compactionContinuation);
  const count = await f.measure({...f.payload,messages:recent,tools:[],tool_choice:'none'});
  assert.ok(count.tokens / .95 <= 15000);
  assert.deepEqual(recent,f.payload.messages.slice(-2));
});

test('large settled results retain a complete bounded call/result pair after summary', async () => {
  const f = fixture(64000);
  f.protection = () => [{role:'user', compactionTask:true,content:'Only report the current total.'}];
  const call = {role:'assistant', tool_calls:[{id:'report',type:'function',function:{name:'read_report',arguments:'{}'}}]};
  const observation = {role:'tool',tool_call_id:'report',content:'total=6\n'+'archived data '.repeat(20000)+'\nend=6'};
  f.payload.messages.push(call, observation);
  const result = await core.compact(f);
  assert.ok(result.compressed);
  const last = core.units(result.payload.messages).at(-1);
  assert.deepEqual(last[0],call);
  assert.equal(last[1].tool_call_id,'report');
  assert.match(last[1].content,/total=6[\s\S]*omitted[\s\S]*end=6/);
  assert.ok(last[1].content.length > 12000);
  assert.ok(last[1].content.length < 24000);
  assert.ok(observation.content.length > 200000);
});

for (const method of ['server-template-tokenizer','provider-serialized-full-request-estimate']) {
  test('partial history shares measured space, preserves boundaries and keeps originals intact: '+method, async () => {
    const f = fixture(307200);
    f.protection = () => [{role:'user',compactionTask:true,content:'task'}];
    const originalMeasure = f.measure;
    f.measure = async p => {
      assert.notEqual(p.messages[0]?.role === 'assistant' && p.messages.length === 1 && p.max_tokens!==1,true);
      return {...await originalMeasure(p),method};
    };
    const make = role => ({role,content:role+' BEGIN '+'🌳'.repeat(61000)+'HIDDEN_MIDDLE'+'x'.repeat(110000)+' END '+role});
    const originals=[make('assistant'),make('user')];
    f.payload.messages.push(...originals);
    const snapshot = structuredClone(f.payload);
    const result = await core.compact(f);
    assert.ok(result.compressed);
    const partial=result.tail.filter(m=>m.compactionExcerpt);
    assert.deepEqual(partial.map(m=>m.role),['assistant','user']);
    for(const m of partial) {
      assert.ok(m.content.includes(m.role+' BEGIN '));
      assert.ok(m.content.endsWith(' END '+m.role));
      assert.ok(m.content.isWellFormed());
      assert.doesNotMatch(m.content,/HIDDEN_MIDDLE/);
      assert.ok(m.content.length>12000);
    }
    const cost = await originalMeasure({...f.payload,messages:partial,tools:[],tool_choice:'none'});
    assert.ok(cost.tokens <= 15000 && cost.tokens > 13600, String(cost.tokens));
    assert.deepEqual(snapshot,f.payload);
  });
}

test('a complete recent turn follows a partial multi-tool round with all IDs intact', async () => {
  const f=fixture(100000);
  f.protection=()=>[];
  const calls=['foo','bar'].map(id=>({id,type:'function',function:{name:'read',arguments:'{}'}}));
  const short={role:'tool',tool_call_id:'bar',content:'small result'};
  const latest={role:'user',content:'Next task'};
  f.payload.messages.push({role:'assistant',content:null,tool_calls:calls},short,
    {role:'tool',tool_call_id:'foo',content:'prefix'+'a'.repeat(220000)+'suffix'},latest);
  const result=await core.compact(f);
  assert.ok(result.compressed);
  const [round,next]=core.units(result.tail).slice(-2);
  assert.deepEqual(round[0].tool_calls,calls);
  assert.deepEqual(round[1],short);
  assert.equal(round[2].tool_call_id,'foo');
  assert.match(round[2].content,/prefix[\s\S]*omitted[\s\S]*suffix/);
  assert.deepEqual(next,[latest]);
});

test('large pinned instructions leave less room for optional excerpts', async () => {
  const f = fixture(64000);
  f.protection = () => [];
  f.payload.messages[0].content = 's'.repeat(230000);
  f.payload.messages.push({role:'assistant',content:'a'.repeat(230000)});
  const result = await core.compact(f);
  assert.ok(result.compressed);
  assert.equal(result.payload.messages[0].content.length,230000);
  assert.ok(result.after.tokens < 60500);
});

test('a summary cannot execute a proposed call and only retries with tools disabled', async () => {
  const f = fixture(65536);
  f.payload.tool_choice = 'auto';
  f.generate = async request => {
    f.requests.push(request);
    if (f.requests.length === 1) return { usage: { completion_tokens: 25 }, choices: [{ finish_reason: 'tool_calls', message: {
      tool_calls: [{ id: 'never', type: 'function', function: { name: 'read', arguments: '{}' } }] } }] };
    return reply('Safe checkpoint');
  };
  const result = await core.compact(f);
  assert.ok(result.compressed);
  assert.deepEqual(f.requests.map(r => r.tool_choice), ['auto', 'none']);
  assert.deepEqual(f.requests[1].tools, []);
  assert.equal(f.saved[0].summary, 'Safe checkpoint');
  assert.equal(f.saved[0].compactionUsage.outputTokens, 25 + Math.ceil('Safe checkpoint'.length / 4));
  assert.ok(!JSON.stringify(result.payload).includes('never'));
});

test('warm summary preserves the exact prefix before a pending steering batch', async () => {
  const f = fixture(65536);
  const prefix = [...f.payload.messages, { role: 'user', content: 'User steering instruction received during this run: historical' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'r', type: 'function', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'r', content: 'completed read' }];
  const batch = ['new direction', 'second correction'].map(content =>
    ({ role: 'user', content, [Symbol.for('continuum.pendingSteering')]: true }));
  f.payload.messages = [...prefix, ...batch];
  const result = await core.compact(f);
  assert.equal(result.compressed, true, result.reason);
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.requests[0].messages.slice(0, -1), prefix);
  assert.deepEqual(f.requests[0].tools, f.payload.tools);
  assert.deepEqual(result.payload.messages.slice(-2), batch);
});

test('an oversized pending instruction is never replaced by an excerpt or summarized', async () => {
  const f = fixture(8192);
  f.protection = () => [];
  f.payload.messages.push({ role: 'user', content: 'x'.repeat(40000), [Symbol.for('continuum.pendingSteering')]: true });
  const result = await core.compact(f);
  assert.equal(result.compressed, false);
  assert.equal(f.requests.length, 0);
  assert.equal(f.saved.length, 0);
});
