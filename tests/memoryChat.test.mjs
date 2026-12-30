import { PNG_BASE64, JPEG_BASE64 } from './fixtures/visionImages.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runMemoryChat } from '../src/lib/memoryChat.mjs';
import reasoningControls from '../src/lib/reasoningControls.cjs';
import { TOOL_BATCH_GUIDANCE } from '../src/lib/toolBatchPolicy.cjs';

const localReasoningModel = {
  hasReasoning: true, supportsReasoningEffort: true, supportsReasoningBudget: true,
  supportsDisableReasoning: true, reasoningEfforts: ['low', 'high'],
};
function localResolution(intent, contextSize = null) {
  return reasoningControls.resolveReasoning({
    intent, capabilities: reasoningControls.resolveCapabilities({ target: { type: 'local' }, localModel: localReasoningModel }),
    contextSize,
  });
}

const memoryTools = ['save_memory', 'search_memory'].map((name) => ({
  name, description: name, input_schema: { type: 'object' },
}));
const base = { baseUrl: 'http://localhost', modelId: 'test', messages: [{ role: 'system', content: 'Rules' }], memoryTools };
const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
function stream(chunks) {
  const bytes = new TextEncoder().encode(chunks.map((value) => `data: ${JSON.stringify(value)}\r\n\r\n`).join('') + 'data: [DONE]\r\n\r\n');
  return new Response(new ReadableStream({ start(controller) {
    // Split event boundaries, JSON, and multibyte characters across reads.
    for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3));
    controller.close();
  } }));
}

test('fragmented save/search calls return matching tool results before the final reply', async () => {
  const requests = [], executed = [];
  let output = '';
  const text = await runMemoryChat({ ...base,
    onText: (delta) => { output += delta; },
    executeTool: async (call) => {
      executed.push(call);
      return call.name === 'save_memory' ? { success: true, message: 'Memory saved' } : [{ content: 'Use pnpm' }];
    },
    fetchImpl: async (_url, request) => {
      requests.push(JSON.parse(request.body));
      if (requests.length === 1) return stream([
        chunk({ tool_calls: [{ index: 0, id: 'save1', function: { name: 'save_memory', arguments: '{"category":"preference",' } }] }),
        chunk({ tool_calls: [{ index: 0, function: { arguments: '"content":"Use pnpm","always_inject":true}' } },
          { index: 1, id: 'search1', function: { name: 'search_memory', arguments: '{"query":"pnpm"}' } }] }),
        chunk({}, 'tool_calls'),
      ]);
      return stream([chunk({ content: 'Got it — pnpm. [TASK COMPLETE]' }), chunk({}, 'stop')]);
    },
  });
  assert.equal(text, 'Got it — pnpm. [TASK COMPLETE]');
  // Automatic/unknown reasoning sends no control fields at all.
  assert.ok(requests.every(request => !('reasoning_effort' in request) &&
    !('reasoning_budget_tokens' in request) && !('chat_template_kwargs' in request)));
  assert.equal(output, text);
  assert.equal(executed.length, 2);
  assert.equal(JSON.parse(executed[0].arguments).always_inject, true);
  assert.equal(requests[0].tools[0].function.name, 'save_memory');
  assert.equal(requests[1].messages[0].role, 'system');
  assert.equal(requests[1].messages[1].tool_calls.length, 2);
  assert.equal(requests[1].messages[2].tool_call_id, 'save1');
  assert.equal(JSON.parse(requests[1].messages[2].content).success, true);
  assert.equal(requests[1].messages[3].tool_call_id, 'search1');
});

test('truncated tool arguments never execute', async () => {
  let calls = 0;
  const incomplete = [];
  await runMemoryChat({ ...base,
    onTaskIncomplete: state => incomplete.push(state),
    executeTool: () => { calls++; },
    fetchImpl: async () => stream([
      chunk({ tool_calls: [{ index: 0, id: 'bad', function: { name: 'save_memory', arguments: '{' } }] }),
      chunk({}, 'length'),
    ]),
  });
  assert.deepEqual(incomplete, [{ reason: 'output-truncated', attempts: 1 }]);
  assert.equal(calls, 0);
});

test('unknown tools are returned as errors, never dispatched', async () => {
  let requests = 0;
  await runMemoryChat({ ...base,
    executeTool: () => { throw new Error('Must not execute'); },
    fetchImpl: async (_url, options) => {
      if (++requests === 1) return stream([
        chunk({ tool_calls: [{ index: 0, id: 'bad', function: { name: 'shell', arguments: '{}' } }] }),
        chunk({}, 'tool_calls'),
      ]);
      const sent = JSON.parse(options.body).messages;
      const toolReply = sent.find(message => message.role === 'tool' && message.tool_call_id === 'bad');
      assert.equal(JSON.parse(toolReply.content).success, false);
      return stream([chunk({ content: 'Hello' }, 'stop')]);
    },
  });
});

test('aborted requests do not execute tools or start network requests', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runMemoryChat({ ...base, signal: controller.signal,
    fetchImpl: () => { throw new Error('Must not fetch'); }, executeTool: () => {},
  }), { name: 'AbortError' });
});

test('tool round limit executes the boundary batch and yields without an error', async () => {
  let requests = 0, executions = 0, pauses = 0;
  await runMemoryChat({ ...base, maxToolRounds: 1, casualMode: true,
    onPaused: async () => { pauses++; assert.equal(executions, 1); return false; },
    executeTool: () => { executions++; return { success: true }; },
    fetchImpl: async () => {
      requests++;
      return stream([chunk({ tool_calls: [{ index: 0, id: String(requests), function: { name: 'search_memory', arguments: '{"query":"test"}' } }] }), chunk({}, 'tool_calls')]);
    },
  });
  assert.equal(executions, 1);
  assert.equal(requests, 1);
  assert.equal(pauses, 1);
});

test('casual tool budget pauses before the sixth call and grants five at a time', async () => {
  const executed = [], pauses = [];
  let requests = 0;
  const text = await runMemoryChat({ ...base, casualMode: true,
    onToolLimit: async detail => {
      pauses.push({ ...detail, executed: executed.length });
      return true;
    },
    executeTool: async call => { executed.push(call.name); return { success: true }; },
    fetchImpl: async () => {
      if (++requests === 1) return Response.json({ choices: [{ finish_reason: 'tool_calls', message: {
        content: null, tool_calls: Array.from({ length: 11 }, (_, index) => ({
          id: `call${index}`, type: 'function', function: { name: 'search_memory', arguments: '{}' },
        })),
      } }] });
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Done [TASK COMPLETE]' } }] });
    },
  });
  assert.equal(text, 'Done [TASK COMPLETE]');
  assert.equal(executed.length, 11);
  assert.deepEqual(pauses, [
    { currentCount: 5, nextTool: 'search_memory', executed: 5 },
    { currentCount: 10, nextTool: 'search_memory', executed: 10 },
  ]);
});

test('denying a casual tool call skips the pending batch and requests a tool-free final answer', async () => {
  const executed = [], requests = [], steps = [];
  const text = await runMemoryChat({ ...base, casualMode: true,
    onToolLimit: async () => false,
    onExecutionSteps: value => { steps.splice(0, steps.length, ...value); },
    executeTool: async call => { executed.push(call.name); return { success: true }; },
    fetchImpl: async (_url, options) => {
      const payload = JSON.parse(options.body);
      requests.push(payload);
      if (requests.length === 1) return Response.json({ choices: [{ finish_reason: 'tool_calls', message: {
        content: null, tool_calls: Array.from({ length: 7 }, (_, index) => ({
          id: `call${index}`, type: 'function', function: { name: 'search_memory', arguments: '{}' },
        })),
      } }] });
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Summary [TASK COMPLETE]' } }] });
    },
  });
  assert.equal(text, 'Summary [TASK COMPLETE]');
  assert.equal(executed.length, 5);
  assert.equal(steps[5].status, 'error');
  assert.equal(steps[6].status, 'error');
  assert.equal(requests[1].tool_choice, 'none');
  assert.deepEqual(requests[1].tools, []);
  assert.match(requests[1].messages.at(-1).content, /denied by user/);
  assert.equal(requests[1].messages.filter(message => message.role === 'tool').length, 7);
});

test('project chats bypass the casual tool budget', async () => {
  let executed = 0;
  await runMemoryChat({ ...base, casualMode: false,
    onToolLimit: () => assert.fail('Project chats must not pause'),
    executeTool: async () => { executed++; return {}; },
    fetchImpl: async () => Response.json({ choices: [{ finish_reason: executed < 7 ? 'tool_calls' : 'stop', message:
      executed < 7 ? { content: null, tool_calls: [{ id: `call${executed}`, type: 'function', function: { name: 'search_memory', arguments: '{}' } }] }
        : { content: 'Done [TASK COMPLETE]' } }] }),
  });
  assert.equal(executed, 7);
});

test('usage-only final chunk supplies message stats and requests usage', async () => {
  let stats;
  const times = [1000, 1500, 2000, 3000];
  await runMemoryChat({ ...base, now: () => times.shift(), onStats: (value) => { stats = value; },
    fetchImpl: async (_url, options) => {
      assert.equal(JSON.parse(options.body).stream_options.include_usage, true);
      return stream([chunk({ content: 'Hello' }, 'stop'), { choices: [], usage: { prompt_tokens: 10, completion_tokens: 20 } }]);
    },
  });
  assert.deepEqual({ ...stats, raw: undefined }, { usageCoverage: 'measured',
    toolOutcomes: { failed_calls: 0, not_executed: 0, tool_calls: 0, validation_refusals: 0 }, startTime: 1000, endTime: 3000, time: 2, timeToFirstToken: 1, engineTimeToFirstToken: 0.5, promptTokens: 10, completionTokens: 20, totalTokens: 30, tokensPerSecond: 10, lastPromptTokens: 10, peakPromptTokens: 10, peakRequestIndex: 1, promptRequests: 1, promptCoverage: 'complete', cachedTokens: null, cacheCreationTokens: null, lastCachedTokens: null, lastCacheCreationTokens: null, reasoningTokens: null, visibleCompletionTokens: null, reasoningCoverage: 'unreported', scope: 'all', raw: undefined,
    grossInputTokens: 10, uncachedInputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: 20,
    inputSource: 'provider', outputSource: 'provider', cacheReadSource: 'unavailable', cacheWriteSource: 'unavailable',
    inputCoverage: 'measured', outputCoverage: 'measured', totalCoverage: 'measured',
    uncachedInputCoverage: 'unavailable', cacheReadCoverage: 'unavailable', cacheWriteCoverage: 'unavailable',
    // Provider-reported charge (Phase 2.0C-3): absent here, so it stays null
    // rather than a fabricated zero. Coverage says no request reported one.
    providerCost: null, providerCostCoverage: 'unavailable', lastProviderCost: null,
    usageSemantics: 'per-request' });
  assert.deepEqual(stats.raw, [{ usage: { prompt_tokens: 10, completion_tokens: 20 }, timings: null, finishReason: 'stop', maxTokens: -1, dispatchedMaxTokens: null }]);
});

test('provider reasoning tokens are a measured subset of output, not a second total', async () => {
  let stats;
  await runMemoryChat({ ...base, onStats: (value) => { stats = value; },
    fetchImpl: async () => stream([
      chunk({ content: 'Answer' }, 'stop'),
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 50,
        completion_tokens_details: { reasoning_tokens: 32 } } },
    ]),
  });
  assert.equal(stats.completionTokens, 50);
  assert.equal(stats.reasoningTokens, 32);
  assert.equal(stats.visibleCompletionTokens, 18);
  assert.equal(stats.totalTokens, 60);
  assert.equal(stats.reasoningCoverage, 'measured');
});

test('missing usage and zero elapsed time never produce fabricated counts or Infinity', async () => {
  let stats;
  await runMemoryChat({ ...base, now: () => 1000, onStats: (value) => { stats = value; },
    fetchImpl: async () => stream([chunk({ content: 'Hello' }, 'stop')]),
  });
  assert.equal(stats.time, 0);
  assert.equal(stats.totalTokens, null);
  assert.equal(stats.tokensPerSecond, null);
});

test('usage from a stream ending without DONE is captured', async () => {
  let stats;
  await runMemoryChat({ ...base, onStats: (value) => { stats = value; },
    fetchImpl: async () => new Response(`data: ${JSON.stringify(chunk({ content: 'Hi' }, 'stop'))}\n\ndata: ${JSON.stringify({ usage: { prompt_tokens: 4, completion_tokens: 2 }, choices: [] })}`),
  });
  assert.equal(stats.totalTokens, 6);
});

test('stats include all memory tool rounds', async () => {
  let stats, requests = 0;
  await runMemoryChat({ ...base, onStats: (value) => { stats = value; }, executeTool: async () => ({}),
    fetchImpl: async () => stream([
      ++requests === 1
        ? chunk({ tool_calls: [{ index: 0, id: 'search', function: { name: 'search_memory', arguments: '{}' } }] }, 'tool_calls')
        : chunk({ content: 'Answer [TASK COMPLETE]' }, 'stop'),
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } },
    ]),
  });
  assert.equal(stats.completionTokens, 10);
  assert.equal(stats.totalTokens, 30);
});

test('structured reasoning accumulates across tool rounds separately from answer text', async () => {
  let requests = 0, thinking;
  let time = 0;
  const text = await runMemoryChat({ ...base, now: () => (time += 100), onThinking: value => { thinking = value; }, executeTool: async () => ({}),
    fetchImpl: async (_url, options) => {
      if (++requests === 1) return stream([
        chunk({ reasoning_content: 'Check memory.' }),
        chunk({ tool_calls: [{ index: 0, id: 'search', function: { name: 'search_memory', arguments: '{}' } }] }, 'tool_calls'),
      ]);
      assert.equal(JSON.parse(options.body).messages[1].content, null);
      return stream([chunk({ reasoning: 'Use the result.' }), chunk({ content: 'Answer [TASK COMPLETE]' }, 'stop')]);
    },
  });
  assert.equal(text, 'Answer [TASK COMPLETE]');
  assert.equal(thinking.text, 'Check memory.\n\nUse the result.');
  assert.ok(thinking.duration > 0);
});

test('fragmented think tags and JSON completions preserve thinking without leaking it into the answer', async () => {
  let thinking;
  let result = await runMemoryChat({ ...base, onThinking: value => { thinking = value; },
    fetchImpl: async () => stream([chunk({ content: '<thi' }), chunk({ content: 'nk>Reason' }), chunk({ content: 'ing</th' }), chunk({ content: 'ink>Answer [TASK COMPLETE]' }, 'stop')]),
  });
  assert.equal(result, 'Answer [TASK COMPLETE]');
  assert.equal(thinking.text, 'Reasoning');
  result = await runMemoryChat({ ...base, onThinking: value => { thinking = value; }, fetchImpl: async () => Response.json({ choices: [{ message: { reasoning_content: 'JSON reasoning', content: 'JSON answer' }, finish_reason: 'stop' }] }) });
  assert.equal(result, 'JSON answer');
  assert.equal(thinking.text, 'JSON reasoning');
});

test('interrupted reasoning publishes partial text and duration for persistence', async () => {
  const controller = new AbortController();
  let thinking;
  await assert.rejects(runMemoryChat({ ...base, signal: controller.signal,
    onThinking: value => { thinking = value; controller.abort(); },
    fetchImpl: async () => stream([chunk({ content: '<think>Partial thought' })]),
  }), { name: 'AbortError' });
  assert.equal(thinking.text, 'Partial thought');
  assert.ok(thinking.duration >= 0);
});

test('timings on a stop chunk provide counts and generation speed without usage', async () => {
  let stats;
  await runMemoryChat({ ...base, onStats: value => { stats = value; }, fetchImpl: async () => stream([
    { ...chunk({ content: 'Answer [TASK COMPLETE]' }, 'stop'), timings: { prompt_n: 8, cache_n: 2, predicted_n: 20, predicted_ms: 500, predicted_per_second: 40 } },
  ]) });
  assert.equal(stats.promptTokens, 10);
  assert.equal(stats.completionTokens, 20);
  assert.equal(stats.totalTokens, 30);
  assert.equal(stats.tokensPerSecond, 40);
  assert.equal(stats.generationTime, 0.5);
});

test('partial usage trailers merge without erasing counters or double-counting snapshots', async () => {
  let stats;
  await runMemoryChat({ ...base, onStats: value => { stats = value; }, fetchImpl: async () => stream([
    { ...chunk({ content: 'Answer [TASK COMPLETE]' }, 'stop'), usage: { prompt_tokens: 12 } },
    { choices: [], usage: { prompt_tokens: null, completion_tokens: 5 } },
    { choices: [], usage: { completion_tokens: 5, total_tokens: 17 }, timings: { predicted_ms: 100 } },
    { choices: [], usage: {}, timings: { predicted_ms: null } },
  ]) });
  assert.equal(stats.totalTokens, 17);
  assert.equal(stats.promptTokens, 12);
  assert.equal(stats.completionTokens, 5);
  assert.equal(stats.tokensPerSecond, 50);
});

test('final answer stats survive a tool phase with no reported usage', async () => {
  let requests = 0, stats;
  await runMemoryChat({ ...base, onStats: value => { stats = value; }, executeTool: async () => ({}), fetchImpl: async () => {
    if (++requests === 1) return stream([chunk({ tool_calls: [{ index: 0, id: 'tool', function: { name: 'search_memory', arguments: '{}' } }] }, 'tool_calls')]);
    return stream([chunk({ content: 'Final [TASK COMPLETE]' }, 'stop'), { choices: [], usage: { prompt_tokens: 15, completion_tokens: 5 }, timings: { predicted_ms: 250 } }]);
  } });
  assert.equal(stats.scope, 'all');
  assert.equal(stats.usageCoverage, 'partially_measured');
  assert.equal(stats.totalTokens, 20);
  assert.equal(stats.tokensPerSecond, 20);
});

test('complete phase metrics sum counts and weight speed by generation duration', async () => {
  let requests = 0, stats;
  await runMemoryChat({ ...base, onStats: value => { stats = value; }, executeTool: async () => ({}), fetchImpl: async () => {
    if (++requests === 1) return stream([
      chunk({ tool_calls: [{ index: 0, id: 'tool', function: { name: 'search_memory', arguments: '{}' } }] }, 'tool_calls'),
      { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 }, timings: { predicted_ms: 500 } },
    ]);
    return stream([chunk({ content: 'Final [TASK COMPLETE]' }, 'stop'), { choices: [], usage: { prompt_tokens: 20, completion_tokens: 15 }, timings: { predicted_ms: 500 } }]);
  } });
  assert.equal(stats.totalTokens, 50);
  assert.equal(stats.completionTokens, 20);
  assert.equal(stats.generationTime, 1);
  assert.equal(stats.tokensPerSecond, 20);
});

test('sequential turns reset counters and JSON timings are captured', async () => {
  const stats = [];
  for (const usage of [{ prompt_tokens: 10, completion_tokens: 5 }, { prompt_tokens: 2, completion_tokens: 1 }, null]) {
    await runMemoryChat({ ...base, onStats: value => stats.push(value), fetchImpl: async () => stream([chunk({ content: 'Reply' }, 'stop'), { choices: [], usage }]) });
  }
  assert.deepEqual(stats.map(value => value.totalTokens), [15, 3, null]);
  await runMemoryChat({ ...base, onStats: value => stats.push(value), fetchImpl: async () => Response.json({
    choices: [{ message: { content: 'JSON' }, finish_reason: 'stop' }], timings: { prompt_n: 3, predicted_n: 2, predicted_ms: 100 },
  }) });
  assert.equal(stats.at(-1).totalTokens, 5);
  assert.equal(stats.at(-1).tokensPerSecond, 20);
});

test('request sanitization normalizes native history and pairs missing IDs without collisions', async () => {
  const messages = [...base.messages,
    { role: 'user', content: { text: 'Hello' }, metadata: 'omit' },
    { role: 'assistant', toolCalls: [
      { name: 'save_memory', args: { content: 'Remember' } },
      { id: 'call_0', function: { name: 'search_memory', arguments: '{"query":"hello"}' } },
    ] },
    { role: 'tool', tool_call_id: 'call_0', content: { results: [] } },
    { role: 'tool' },
    { role: 'assistant', content: { text: 'Saved' } },
    { role: 'user' },
  ];
  const original = structuredClone(messages);
  await runMemoryChat({ ...base, messages, fetchImpl: async (_url, options) => {
    const sent = JSON.parse(options.body).messages;
    assert.deepEqual(sent[1], { role: 'user', content: '{"text":"Hello"}' });
    assert.deepEqual(sent[2], { role: 'assistant', content: null, tool_calls: [
      { id: 'call_1', type: 'function', function: { name: 'save_memory', arguments: '{"content":"Remember"}' } },
      { id: 'call_0', type: 'function', function: { name: 'search_memory', arguments: '{"query":"hello"}' } },
    ] });
    assert.deepEqual(sent[3], { role: 'tool', tool_call_id: 'call_0', content: '{"results":[]}' });
    assert.deepEqual(sent[4], { role: 'tool', tool_call_id: 'call_1', content: '""' });
    assert.equal(sent[5].content, '{"text":"Saved"}');
    assert.equal(sent[6].content, null);
    return stream([chunk({ content: 'Done [TASK COMPLETE]' }, 'stop')]);
  } });
  assert.deepEqual(messages, original);
});

test('undefined tool output is serialized on the next tool round', async () => {
  let requests = 0;
  await runMemoryChat({ ...base, executeTool: async () => undefined, fetchImpl: async (_url, options) => {
    if (++requests === 1) return stream([
      chunk({ tool_calls: [{ index: 0, id: 'search', function: { name: 'search_memory', arguments: '{}' } }] }, 'tool_calls'),
    ]);
    assert.deepEqual(JSON.parse(options.body).messages.at(-1), { role: 'tool', tool_call_id: 'search', content: '""' });
    return stream([chunk({ content: 'Done [TASK COMPLETE]' }, 'stop')]);
  } });
});

test('unmatched tool results are rejected before fetching', async () => {
  await assert.rejects(runMemoryChat({ ...base,
    messages: [...base.messages, { role: 'tool', tool_call_id: 'unknown', content: 'result' }],
    fetchImpl: () => assert.fail('Must not fetch invalid history'),
  }), /no matching assistant tool call/);
});

test('HTTP failures log the complete response body and exact formatted request payload', async (t) => {
  const logs = [];
  t.mock.method(console, 'error', (...args) => logs.push(args));
  let payload;
  const body = '{"error":{"message":"Invalid tool schema"}}';
  await assert.rejects(runMemoryChat({ ...base, fetchImpl: async (_url, options) => {
    payload = JSON.parse(options.body);
    return new Response(body, { status: 400 });
  } }), /HTTP 400/);
  assert.deepEqual(logs, [
    ['Model request failed: HTTP 400', body],
    ['Model request payload:', JSON.stringify(payload, null, 2)],
  ]);
});

test('optimized image content parts remain multimodal in the request', async () => {
  const content = [{ type: 'text', text: 'Describe' }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${JPEG_BASE64}` } }];
  await runMemoryChat({ ...base, messages: [...base.messages, { role: 'user', content }],
    fetchImpl: async (_url, options) => {
      assert.deepEqual(JSON.parse(options.body).messages.at(-1).content, content);
      return stream([chunk({ content: 'An image' }, 'stop')]);
    },
  });
});

test('retrieved document context is injected once without mutating input history', async () => {
  const messages = [...base.messages, { role: 'user', content: 'What is alpha?' }];
  let retrievals = 0;
  await runMemoryChat({ ...base, messages,
    retrieveDocuments: async question => {
      retrievals++; assert.equal(question, 'What is alpha?');
      return [{ file_name: 'guide.pdf', chunk_index: 2, chunk_text: 'alpha is first' }];
    },
    fetchImpl: async (_url, options) => {
      const sent = JSON.parse(options.body).messages;
      assert.ok(sent[0].content.startsWith('Rules\n\n'));
      assert.equal(sent.filter(message => message.role === 'system').length, 1);
      const documentContext = sent.find(message => String(message.content).includes('Context from attached documents:'));
      assert.ok(documentContext, 'document context should stay in the request');
      assert.ok(sent.indexOf(documentContext) > sent.findIndex(message => message.role === 'user' && message.content === 'What is alpha?'));
      assert.match(documentContext.content, /Context from attached documents:/);
      assert.match(documentContext.content, /Chunk 1: guide.pdf, segment 3/);
      assert.match(documentContext.content, /alpha is first/);
      assert.match(documentContext.content, /User Question: What is alpha/);
      return stream([chunk({ content: 'First.' }, 'stop')]);
    },
  });
  assert.equal(retrievals, 1);
  assert.equal(messages[0].content, 'Rules');
});

test('sampling defaults and live session overrides reach every tool round', async () => {
  let reads = 0, requests = 0;
  await runMemoryChat({ ...base,
    getSamplingParams: () => (++reads === 1 ? { temperature: 0, top_p: 0, top_k: 1, repeat_penalty: 1.5, min_p: 0.12, presence_penalty: 1.2, frequency_penalty: -0.5, max_tokens: 100 } : { temperature: 1.2 }),
    executeTool: async () => ({}),
    fetchImpl: async (_url, options) => {
      const payload = JSON.parse(options.body);
      if (++requests === 1) {
        assert.equal(payload.temperature, 0); assert.equal(payload.top_p, 0);
        assert.equal(payload.min_p, 0.12); assert.equal(payload.presence_penalty, 1.2); assert.equal(payload.frequency_penalty, -0.5);
        assert.equal(payload.top_k, 1); assert.equal(payload.repeat_penalty, 1.5); assert.equal(payload.max_tokens, 100);
        return stream([chunk({ tool_calls: [{ index: 0, id: 'sampling-call', function: { name: 'search_memory', arguments: '{}' } }] }, 'tool_calls')]);
      }
      assert.equal(payload.temperature, 1.2); assert.equal(payload.top_p, 0.9);
      assert.equal(payload.min_p, 0); assert.equal(payload.presence_penalty, 0); assert.equal(payload.frequency_penalty, 0);
      assert.equal(payload.top_k, 40); assert.equal(payload.repeat_penalty, 1.1); assert.equal(payload.max_tokens, -1);
      return stream([chunk({ content: 'Done [TASK COMPLETE]' }, 'stop')]);
    },
  });
  assert.equal(reads, 2);
});

test('execution timeline interleaves thought/tool cycles with parsed arguments and independent snapshots', async () => {
  const snapshots = [];
  let round = 0, clock = 0;
  const result = await runMemoryChat({ ...base, now: () => clock += 10,
    onExecutionSteps: steps => snapshots.push(steps),
    resolveTool: name => ({ toolName: name, serverName: 'mcp/test' }),
    executeTool: async () => { clock += 7000; return { processed: 0 }; },
    fetchImpl: async () => {
      round++;
      if (round <= 2) return stream([
        chunk({ content: '<thi' }), chunk({ content: `nk>Reason ${round}` }), chunk({ content: '</think>' }),
        chunk({ tool_calls: [{ index: 0, id: `call-${round}`, function: { name: 'search_memory', arguments: '{"query":"test"}' } }] }, 'tool_calls'),
      ]);
      return stream([chunk({ reasoning_content: 'Done thinking' }), chunk({ content: 'Final answer [TASK COMPLETE]' }, 'stop')]);
    },
  });
  assert.equal(result, 'Final answer [TASK COMPLETE]');
  const steps = snapshots.at(-1);
  assert.deepEqual(steps.map(step => step.type), ['thought', 'tool_call', 'thought', 'tool_call', 'thought']);
  assert.deepEqual(steps.filter(step => step.type === 'thought').map(step => step.content), ['Reason 1', 'Reason 2', 'Done thinking']);
  assert.ok(steps.filter(step => step.type === 'thought').every(step => step.durationMs < 7000 && step.endedAt >= step.startedAt));
  assert.equal(steps[1].serverName, 'mcp/test');
  assert.deepEqual(steps[1].args, { query: 'test' });
  assert.deepEqual(steps[1].result, { processed: 0 });
  assert.equal(steps[1].status, 'complete');
  assert.equal(snapshots.find(value => value[1]?.status === 'running')[1].result, undefined);
  assert.equal(snapshots[0].length, 1);
});

test('multiple thought blocks in one round remain separate', async () => {
  let steps;
  await runMemoryChat({ ...base, onExecutionSteps: value => steps = value,
    fetchImpl: async () => stream([chunk({ content: '<think>First</think>Text<think>Second</think>End' }, 'stop')]),
  });
  assert.deepEqual(steps.map(step => step.type), ['thought', 'text', 'thought']);
  assert.deepEqual(steps.map(step => step.content), ['First', 'Text', 'Second']);
});

test('tool failures, malformed arguments, and cancellation finalize the matching step', async () => {
  for (const mode of ['throws', 'malformed', 'cancelled']) {
    const controller = new AbortController();
    let steps, round = 0, executions = 0;
    const run = runMemoryChat({ ...base, signal: controller.signal, onExecutionSteps: value => steps = value,
      executeTool: async () => { executions++; if (mode === 'cancelled') controller.abort(); else throw new Error('Tool failed'); },
      fetchImpl: async () => ++round === 1
        ? stream([chunk({ tool_calls: [{ index: 0, id: 'failed', function: { name: 'search_memory', arguments: mode === 'malformed' ? '{' : '{}' } }] }, 'tool_calls')])
        : stream([chunk({ content: 'Recovered' }, 'stop')]),
    });
    if (mode === 'cancelled') await assert.rejects(run, { name: 'AbortError' }); else await run;
    assert.equal(steps[0].id, 'failed');
    assert.equal(steps[0].status, 'error');
    assert.equal(steps[0].result.isError, true);
    assert.equal(executions, mode === 'malformed' ? 0 : 1);
  }
});

test('every tool round sends one leading system message and keeps later notices chronological', async () => {
  const messages = [
    { role: 'system', content: 'Base instructions' }, { role: 'user', content: 'Question' },
    { role: 'system', content: 'Memory' }, { role: 'system', content: 'Summary' },
  ];
  let round = 0;
  await runMemoryChat({ ...base, messages, executeTool: async () => 'OK',
    fetchImpl: async (_url, options) => {
      const sent = JSON.parse(options.body).messages;
      assert.deepEqual(sent[0], { role: 'system', content: 'Base instructions\n\n' + TOOL_BATCH_GUIDANCE });
      assert.equal(sent.filter(message => message.role === 'system').length, 1);
      assert.deepEqual(sent[1], messages[1]);
      assert.deepEqual(sent[2], { role: 'user', content: 'Memory' });
      assert.deepEqual(sent[3], { role: 'user', content: 'Summary' });
      if (++round === 1) return stream([chunk({ tool_calls: [{ index: 0, id: 'call', function: { name: 'search_memory', arguments: '{}' } }] }, 'tool_calls')]);
      assert.ok(sent.some(message => message.role === 'assistant' && message.tool_calls?.[0]?.id === 'call'));
      assert.ok(sent.some(message => message.role === 'tool' && message.tool_call_id === 'call'));
      return stream([chunk({ content: 'Done [TASK COMPLETE]' }, 'stop')]);
    },
  });
  assert.equal(round, 2);
  assert.equal(messages.length, 4);
  assert.equal(messages[0].content, 'Base instructions');
});

test('resolved reasoning drives local fields; Automatic sends no control', async () => {
  const bodies = [];
  for (const intent of [
    { mode: 'auto' }, { mode: 'effort', effort: 'low' }, { mode: 'effort', effort: 'high' },
    { mode: 'off' }, { mode: 'budget', budget: 2500 },
  ]) {
    await runMemoryChat({ ...base, reasoning: localResolution(intent), fetchImpl: async (_url, request) => {
      bodies.push(JSON.parse(request.body));
      return stream([chunk({ content: 'Answer [TASK COMPLETE]' }), chunk({}, 'stop')]);
    } });
  }
  assert.deepEqual(bodies.map(body => ({
    effort: body.reasoning_effort, budget: body.reasoning_budget_tokens,
  })), [
    { effort: undefined, budget: undefined },
    { effort: 'low', budget: undefined },
    { effort: 'high', budget: undefined },
    // Off is a real disable signal, not a zero-token budget request.
    { effort: 'none', budget: 0 },
    { effort: undefined, budget: 2500 },
  ]);
  assert.ok(bodies.every(body => !('thinking_budget' in body) && !('reasoning_budget' in body) &&
    !('max_thinking_tokens' in body) && !('chat_template_kwargs' in body)));
});

test('numeric budgets clamp to the loaded context and reject when unsupported', async () => {
  for (const [budget, context, expected] of [[2500, 8192, 2500], [4096, 8192, 4096], [32768, 8192, 6144], [4096, 4353, 2304]]) {
    let payload;
    await runMemoryChat({ ...base, loadedContextSize: context,
      reasoning: localResolution({ mode: 'budget', budget }, context),
      fetchImpl: async (_url, request) => {
        payload = JSON.parse(request.body);
        return stream([chunk({ content: 'OK' }), chunk({}, 'stop')]);
      },
    });
    assert.equal(payload.reasoning_budget_tokens, expected);
  }
  // An unsupported target receives no numeric budget field at all.
  const unsupported = reasoningControls.resolveReasoning({
    intent: { mode: 'budget', budget: 2500 },
    capabilities: reasoningControls.resolveCapabilities({ target: { type: 'local' }, localModel: { hasReasoning: false } }),
  });
  assert.equal(unsupported.unsupported, true);
  let payload;
  await runMemoryChat({ ...base, reasoning: unsupported, fetchImpl: async (_url, request) => {
    payload = JSON.parse(request.body);
    return stream([chunk({ content: 'OK' }), chunk({}, 'stop')]);
  } });
  assert.equal(Object.hasOwn(payload, 'reasoning_budget_tokens'), false);
});

test('screenshot tools in user compatibility mode send image content after all tool replies', async () => {
  const requests = [];
  const image = { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG_BASE64}` } };
  await runMemoryChat({ ...base, toolImageMode: 'user',
    chatTools: [{ type: 'function', function: { name: 'take_screenshot', parameters: { type: 'object' } } }],
    executeTool: async () => image,
    fetchImpl: async (_url, request) => {
      requests.push(JSON.parse(request.body));
      return requests.length === 1 ? stream([
        chunk({ tool_calls: [{ index: 0, id: 'screen1', function: { name: 'take_screenshot', arguments: '{}' } }] }),
        chunk({}, 'tool_calls'),
      ]) : stream([chunk({ content: 'I see the screen. [TASK COMPLETE]' }), chunk({}, 'stop')]);
    },
  });
  const messages = requests[1].messages;
  assert.equal(messages.at(-2).role, 'tool');
  assert.ok(!messages.at(-2).content.includes('base64'));
  assert.equal(messages.at(-1).role, 'user');
  assert.deepEqual(messages.at(-1).content[1], image);
});

test('stream accumulator defaults missing indexes, initializes sparse calls, and filters malformed entries', async () => {
  const { readCompletion } = await import('../src/lib/memoryChat.mjs');
  const result = await readCompletion(stream([
    chunk({ tool_calls: [null, { function: { name: 'save_', arguments: '{"content":' } },
      { index: 5, function: { name: 'search_memory', arguments: '{}' } }] }),
    chunk({ tool_calls: [{ index: null, id: 'late_id', function: { name: 'memory', arguments: '"ok"}' } },
      { index: 2 }, { index: 3, function: { name: ' ', arguments: '{}' } },
      { index: 4, function: { name: {}, arguments: '{' } },
      { index: 6, function: { arguments: '[]' } }] }),
    chunk({}, 'tool_calls'),
  ]), () => {}, undefined, () => 1, () => {});
  assert.equal(result.toolCalls.length, 2);
  assert.deepEqual(result.toolCalls[0], { id: 'late_id', type: 'function',
    function: { name: 'save_memory', arguments: '{"content":"ok"}' } });
  assert.match(result.toolCalls[1].id, /^call_\d+_5$/);
  assert.equal(result.toolCalls[1].function.name, 'search_memory');
});

test('stream accumulator still rejects explicitly invalid indexes', async () => {
  const { readCompletion } = await import('../src/lib/memoryChat.mjs');
  for (const index of [-1, 0.5, '0', Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(readCompletion(stream([
      chunk({ tool_calls: [{ index, function: { name: 'save_memory', arguments: '{}' } }] }),
      chunk({}, 'tool_calls'),
    ]), () => {}, undefined, () => 1, () => {}), /Invalid tool-call index/);
  }
});

for (const finishReason of ['tool_calls', 'stop']) {
  test(`tool deltas preserve cached metadata and recover trailing delimiters (${finishReason})`, async () => {
    const { readCompletion } = await import('../src/lib/memoryChat.mjs');
    const args = JSON.stringify({ content: 'Unicode বাংলা, braces } ], quote " and slash \\', nested: { values: [1, 2] } });
    const result = await readCompletion(stream([
      chunk({ tool_calls: [{ index: 0, id: 'cached', function: { name: 'save_memory', arguments: args.slice(0, 20) } }] }),
      chunk({ tool_calls: [{ index: 0, id: 'cached', function: { name: 'save_memory', arguments: args.slice(20) } }] }),
      chunk({ tool_calls: [{ index: 0, id: null, function: { name: null, arguments: null } }] }),
      chunk({ tool_calls: [{ index: 0, function: { arguments: '}\n```' } }] }),
      chunk({}, finishReason),
    ]), () => {}, undefined, () => 1, () => {});
    assert.deepEqual(result.toolCalls, [{ id: 'cached', type: 'function', function: { name: 'save_memory', arguments: args } }]);
  });
}

test('stop tool responses reject incomplete JSON and never salvage partial nested objects', async () => {
  const { readCompletion } = await import('../src/lib/memoryChat.mjs');
  for (const args of ['{"nested":{}', '{"value":"unfinished}', '{}{"other":1}', '{broken}}', '']) {
    await assert.rejects(readCompletion(stream([
      chunk({ tool_calls: [{ index: 0, function: { name: 'save_memory', arguments: args } }] }),
      chunk({}, 'stop'),
    ]), () => {}, undefined, () => 1, () => {}), /Incomplete tool-call/);
  }
});

test('complete arguments with a truncated finish reason still never execute', async () => {
  const { readCompletion } = await import('../src/lib/memoryChat.mjs');
  for (const reason of ['length', 'content_filter', null]) {
    await assert.rejects(readCompletion(stream([
      chunk({ tool_calls: [{ index: 0, function: { name: 'save_memory', arguments: '{}' } }] }),
      chunk({}, reason),
    ]), () => {}, undefined, () => 1, () => {}), /Incomplete tool-call/);
  }
});

test('casual turns inject file-ops guardrails once on first relevant tool call', async () => {
  const { CASUAL_FILE_OPS_REMINDER } = await import('../src/lib/systemMessages.cjs');
  const requests = [];
  let rounds = 0;
  await runMemoryChat({ ...base, executeTool: async () => ({ success: true }),
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      if (++rounds === 1) return stream([
        chunk({ tool_calls: [{ index: 0, id: 'cmd1', function: { name: 'execute_command', arguments: '{"command":"ls"}' } }] }, 'tool_calls'),
      ]);
      if (rounds === 2) return stream([
        chunk({ tool_calls: [{ index: 0, id: 'cmd2', function: { name: 'execute_command', arguments: '{"command":"pwd"}' } }] }, 'tool_calls'),
      ]);
      return stream([chunk({ content: 'Done [TASK COMPLETE]' }, 'stop')]);
    },
  });
  assert.equal(rounds, 3);
  const reminders = requests[1].messages.filter(m => m.role === 'user' && String(m.content).includes(CASUAL_FILE_OPS_REMINDER));
  assert.equal(reminders.length, 1);
  assert.equal(requests[2].messages.filter(m => m.role === 'user' && String(m.content).includes(CASUAL_FILE_OPS_REMINDER)).length, 1);
});

test('casual sub-agent calls receive the pattern reminder; workspace never does', async () => {
  const { CASUAL_SUBAGENT_PATTERN_REMINDER } = await import('../src/lib/systemMessages.cjs');
  const run = (extra) => {
    const requests = [];
    let rounds = 0;
    return runMemoryChat({ ...base, ...extra, executeTool: async () => ({}),
      fetchImpl: async (_url, options) => {
        requests.push(JSON.parse(options.body));
        if (++rounds === 1) return stream([
          chunk({ tool_calls: [{ index: 0, id: 'sub1', function: { name: 'spawn_sub_agent', arguments: '{"task":"read X"}' } }] }, 'tool_calls'),
        ]);
        return stream([chunk({ content: 'Done [TASK COMPLETE]' }, 'stop')]);
      },
    }).then(() => requests);
  };
  const casual = await run({});
  assert.equal(casual[1].messages.filter(m => m.role === 'user' && String(m.content).includes(CASUAL_SUBAGENT_PATTERN_REMINDER)).length, 1);
  const workspace = await run({ projectId: 'proj-1' });
  assert.ok(workspace[1].messages.every(m => !(m.role === 'user' && String(m.content).includes(CASUAL_SUBAGENT_PATTERN_REMINDER))));
});

test('tool-free casual turns inject no reminders', async () => {
  const { CASUAL_FILE_OPS_REMINDER, CASUAL_SUBAGENT_PATTERN_REMINDER } = await import('../src/lib/systemMessages.cjs');
  const requests = [];
  await runMemoryChat({ ...base,
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return stream([chunk({ content: 'Just chatting [TASK COMPLETE]' }, 'stop')]);
    },
  });
  assert.equal(requests.length, 1);
  assert.ok(requests[0].messages.every(m => !(String(m.content).includes(CASUAL_FILE_OPS_REMINDER) || String(m.content).includes(CASUAL_SUBAGENT_PATTERN_REMINDER))));
});


test('streamed tool-call sparse indexes above 15 retain separate calls and fragment pairing', async () => {
  const { readCompletion } = await import('../src/lib/memoryChat.mjs');
  const result = await readCompletion(stream([
    chunk({ tool_calls: [{ index: 1024, id: 'second', function: { name: 'search_memory', arguments: '{"query":' } },
      { index: 16, id: 'first', function: { name: 'save_memory', arguments: '{}' } }] }),
    chunk({ tool_calls: [{ index: 1024, function: { arguments: '"test"}' } }] }),
    chunk({}, 'tool_calls'),
  ]), () => {}, undefined, () => 1, () => {});
  assert.deepEqual(result.toolCalls.map(call => call.id), ['first', 'second']);
  assert.equal(result.toolCalls[1].function.arguments, '{"query":"test"}');
});

test('sparse indexes retain oversized batches for shared execution policy', async () => {
  const { readCompletion } = await import('../src/lib/memoryChat.mjs');
  const calls = Array.from({ length: 50 }, (_, i) => ({ index: i * 100, id: `call-${i}`,
    function: { name: 'search_memory', arguments: '{}' } }));
  const accepted = await readCompletion(stream([chunk({ tool_calls: calls }), chunk({}, 'tool_calls')]),
    () => {}, undefined, () => 1, () => {});
  assert.equal(accepted.toolCalls.length, 50);
  assert.deepEqual(accepted.toolCalls.map(call => call.id), calls.map(call => call.id));
});

test('stopping during a tool persists completed phase usage and elapsed run time', async () => {
  const controller = new AbortController();
  let stats, time = 0;
  await assert.rejects(runMemoryChat({ ...base, signal: controller.signal, now: () => time += 100,
    onStats: value => stats = value,
    fetchImpl: async () => Response.json({ choices: [{message: {content: '', tool_calls: [{id:'stop-tool',type:'function',function:{name:'search_memory',arguments:'{}'}}]},finish_reason:'tool_calls'}], usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120} }),
    executeTool: async () => { controller.abort(); controller.signal.throwIfAborted(); }
  }), /abort/i);
  assert.equal(stats.totalTokens,120);
  assert.ok(stats.time > 0);
  assert.equal(stats.raw.length,1);
});
test('stopping mid-stream preserves reported usage without inventing missing tokens', async () => {
  const controller = new AbortController();
  let stats, time = 0;
  await assert.rejects(runMemoryChat({ ...base, signal: controller.signal, now: () => time += 100,
    onStats: value => stats = value, onText: () => controller.abort(),
    fetchImpl: async () => stream([{choices:[],usage:{prompt_tokens:42}},chunk({content:'Partial answer'})])
  }), /abort/i);
  assert.equal(stats.promptTokens,42);
  assert.equal(stats.completionTokens,null);
  assert.equal(stats.totalTokens,null);
  assert.ok(stats.time > 0);
});

test('incomplete tool generation retries with more output space without replaying tools', async () => {
  const requests = [], executed = [];
  await runMemoryChat({ ...base, samplingParams: { max_tokens: 1024 },
    executeTool: async call => { executed.push(call.name); return { success: true }; },
    fetchImpl: async (_url, options) => {
      const request = JSON.parse(options.body);
      requests.push(request);
      if (requests.length === 1) return stream([
        chunk({ tool_calls: [{ index: 0, id: 'first', function: { name: 'search_memory', arguments: '{}' } }] }),
        chunk({}, 'tool_calls'),
      ]);
      if (requests.length === 2) return stream([
        chunk({ tool_calls: [{ index: 0, id: 'partial', function: { name: 'save_memory', arguments: '{' } }] }),
        chunk({}, 'length'),
      ]);
      if (requests.length === 3) return Response.json({ choices: [{ finish_reason: 'stop', message: {
        tool_calls: [{ id: 'complete', type: 'function', function: { name: 'save_memory', arguments: '{}' } }],
      } }] });
      return stream([chunk({ content: 'Done [TASK COMPLETE]' }, 'stop')]);
    },
  });
  assert.deepEqual(executed, ['search_memory', 'save_memory']);
  assert.equal(requests[2].max_tokens, 2048);
  assert.equal(requests[2].messages.filter(message => message.role === 'tool').length, 1);
  assert.ok(!requests[2].messages.some(message => message.tool_calls?.some(call => call.id === 'partial')));
});

test('incomplete tool retries are bounded and content filtering is not retried', async () => {
  for (const reason of ['length', 'content_filter']) {
    let requests = 0;
    const completion = runMemoryChat({ ...base,
      executeTool: () => assert.fail('Incomplete calls must never execute'),
      fetchImpl: async () => {
        requests++;
        return stream([
          chunk({ tool_calls: [{ index: 0, function: { name: 'save_memory', arguments: '{' } }] }),
          chunk({}, reason),
        ]);
      },
    });
    if (reason === 'length') assert.match(await completion, /output-truncated/);
    else await assert.rejects(completion, /Incomplete tool-call/);
    assert.equal(requests, reason === 'length' ? 2 : 1);
  }
});

test('progress prose keeps its position between thoughts and tools without duplicating the final answer', async () => {
  const { splitStages, progressTextOffset } = await import('../src/lib/executionEvents.mjs');
  const { normalizeExecutionSteps } = await import('../src/main/executionSteps.js');
  let steps = [], request = 0;
  const content = await runMemoryChat({ ...base,
    onExecutionSteps: value => { steps = value; },
    executeTool: async () => [],
    fetchImpl: async () => ++request === 1 ? stream([
      chunk({ reasoning_content: 'Need to look.' }),
      chunk({ content: 'I will search first.\n\n' }),
      chunk({ tool_calls: [{ index: 0, id: 'lookup', function: { name: 'search_memory', arguments: '{"query":"test"}' } }] }),
      chunk({}, 'tool_calls'),
    ]) : stream([
      chunk({ reasoning_content: 'Now verified.' }),
      chunk({ content: 'Here is the answer. [TASK COMPLETE]' }), chunk({}, 'stop'),
    ]),
  });
  assert.deepEqual(steps.map(step => step.type), ['thought', 'text', 'tool_call', 'thought']);
  assert.equal(steps[1].content, 'I will search first.\n\n');
  assert.equal(content.slice(progressTextOffset(steps)), 'Here is the answer. [TASK COMPLETE]');
  assert.deepEqual(normalizeExecutionSteps(JSON.parse(JSON.stringify(steps))), steps);
  assert.deepEqual(splitStages(steps).map(stage => stage.text ? 'text' : stage.events.length ? 'tools' : 'thought'), ['thought', 'text', 'tools', 'thought']);
  assert.equal(progressTextOffset([{ type: 'tool_call' }]), 0);
});

test('refreshes a single memory block at request boundaries after tool activity', async () => {
  const requests = [];
  await runMemoryChat({ ...base,
    messages: [{ role: 'system', memoryContext: true, content: 'initial memory block' }, { role: 'user', content: 'Finish the task' }],
    refreshMemoryContext: history => ({ role: 'system', memoryContext: true,
      content: history.some(m => m.tool_calls?.some(c => c.function.name === 'git_status'))
        ? 'Selected fact: Git author mk-saadi' : 'No relevant facts' }),
    chatTools: [{ type: 'function', function: { name: 'git_status', description: 'status', parameters: { type: 'object' } } }],
    executeTool: async () => 'clean',
    fetchImpl: async (_url, request) => {
      requests.push(JSON.parse(request.body));
      return requests.length === 1
        ? stream([chunk({ tool_calls: [{ index: 0, id: 'git1', function: { name: 'git_status', arguments: '{}' } }] }), chunk({}, 'tool_calls')])
        : stream([chunk({ content: 'Done. [TASK COMPLETE]' }), chunk({}, 'stop')]);
    },
  });
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests[0].messages), /mk-saadi/);
  assert.equal(JSON.stringify(requests[1].messages).split('Git author mk-saadi').length - 1, 1);
  assert.doesNotMatch(JSON.stringify(requests[1].messages), /No relevant facts|initial memory block/);
});

test('dynamic session notes and plan/environment blocks stay at the request tail without rewriting the stable prefix', async () => {
  const requests = [];
  let round = 0;
  const environment = () => ({ role: 'system', workspaceExecutionEnvironment: true, content: `ENV round ${round}` });
  const plan = () => ({ role: 'system', workspacePlanState: true, content: `PLAN round ${round}` });
  await runMemoryChat({ ...base,
    messages: [{ role: 'system', content: 'Stable base' }, { role: 'user', content: 'Question' }],
    getExecutionEnvironment: environment,
    getSessionPlanState: plan,
    refreshMemoryContext: () => `MEM round ${round}`,
    chatTools: [{ type: 'function', function: { name: 'git_status', description: 'status', parameters: { type: 'object' } } }],
    executeTool: async () => 'clean',
    fetchImpl: async (_url, request) => {
      round++;
      requests.push(JSON.parse(request.body));
      return requests.length === 1
        ? stream([chunk({ tool_calls: [{ index: 0, id: 'git-tail', function: { name: 'git_status', arguments: '{}' } }] }), chunk({}, 'tool_calls')])
        : stream([chunk({ content: 'Done. [TASK COMPLETE]' }), chunk({}, 'stop')]);
    },
  });
  assert.equal(requests.length, 2);
  const r1 = requests[0].messages, r2 = requests[1].messages;
  assert.deepEqual(r1[0], { role: 'system', content: 'Stable base\n\n' + TOOL_BATCH_GUIDANCE });
  assert.deepEqual(r2[0], r1[0]);
  assert.deepEqual(r2.slice(0, 2), r1.slice(0, 2));
  assert.equal(r1.filter(message => message.role === 'system').length, 1);
  assert.doesNotMatch(r1[0].content, /MEM round|PLAN round|ENV round/);
  assert.deepEqual(r1.slice(2).map(message => [message.role, message.content]), [
    ['user', 'PLAN round 0'], ['user', 'ENV round 0'], ['user', 'MEM round 0'],
  ]);
  assert.deepEqual(r2.slice(-3).map(message => [message.role, message.content]), [
    ['user', 'PLAN round 1'], ['user', 'ENV round 1'], ['user', 'MEM round 1'],
  ]);
  assert.doesNotMatch(JSON.stringify(r2), /PLAN round 0|ENV round 0|MEM round 0/);
});

test('cloud requests serialize transient-tail indexes for cache-aware adapters without leaking into local requests', async () => {
  const cloudRequests = [], localRequests = [];
  const messages = [{ role: 'system', content: 'Stable base' }, { role: 'user', content: 'Question' }];
  await runMemoryChat({ ...base, cloud: true, messages, refreshMemoryContext: () => 'MEM dynamic',
    fetchImpl: async (_url, request) => {
      cloudRequests.push(JSON.parse(request.body));
      return stream([chunk({ content: 'Done. [TASK COMPLETE]' }, 'stop')]);
    } });
  await runMemoryChat({ ...base, messages, refreshMemoryContext: () => 'MEM dynamic',
    fetchImpl: async (_url, request) => {
      localRequests.push(JSON.parse(request.body));
      return stream([chunk({ content: 'Done. [TASK COMPLETE]' }, 'stop')]);
    } });
  assert.deepEqual(cloudRequests[0]._continuumDynamicTailMessageIndexes, [2]);
  assert.equal(Object.hasOwn(localRequests[0], '_continuumDynamicTailMessageIndexes'), false);
});

test('scheduled execution limits stop tool calls and turns in workspace mode', async () => {
  for (const limits of [{maxToolCalls:1}, {maxTurns:1}]) {
    let executions=0, requests=0;
    await assert.rejects(runMemoryChat({...base,projectId:'workspace',executionLimits:limits,
      executeTool:async()=>{executions++;return {success:true};},
      fetchImpl:async()=>stream([chunk({tool_calls:[{index:0,id:`scheduled-${++requests}`,function:{name:'search_memory',arguments:'{"query":"test"}'}}]}),chunk({},'tool_calls')]),
    }),/Scheduled task reached its/);
    assert.equal(executions,1);
    assert.ok(requests<=2);
  }
});
