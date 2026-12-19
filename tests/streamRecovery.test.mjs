import test from 'node:test';
import assert from 'node:assert/strict';
import { runMemoryChat, readCompletion } from '../src/lib/memoryChat.mjs';
import retry from '../src/lib/providerRetry.cjs';

const frame = (delta, finish_reason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
const stream = text => new Response(text, { headers: { 'content-type': 'text/event-stream' } });
const complete = text => stream(frame({ content: text }, 'stop') + 'data: [DONE]\n\n');
const base = { cloud: true, baseUrl: 'http://fixture', modelId: 'fixture', messages: [{ role: 'system', content: 'Follow the user request.' }, { role: 'user', content: 'Do the task' }],
  retryOptions: { sleep: async () => {}, random: () => 0.5 }, chatTools: [], samplingParams: { max_tokens: 512 } };

test('disconnect after a completed tool retries inference without executing that tool twice', async () => {
  const bodies = [], recovery = []; let executed = 0; const output = [];
  const result = await runMemoryChat({ ...base,
    chatTools: [{ type: 'function', function: { name: 'execute_command', parameters: { type: 'object' } } }],
    executeTool: async () => { executed++; return { stdout: 'VERIFIED_RESULT' }; },
    onText: delta => output.push(delta), onRecovery: event => recovery.push(event),
    fetchImpl: async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      if (bodies.length === 1) return stream(frame({ tool_calls: [{ index: 0, id: 'done', type: 'function', function: { name: 'execute_command', arguments: '{"command":"fixture"}' } }] }, 'tool_calls') + 'data: [DONE]\n\n');
      if (bodies.length === 2) return stream(frame({ content: 'Partial answer' }));
      return complete('Recovered answer [TASK COMPLETE]');
    },
  });
  assert.equal(executed, 1); assert.equal(bodies.length, 3);
  assert.deepEqual(bodies[1].messages, bodies[2].messages);
  assert.match(JSON.stringify(bodies[2].messages), /VERIFIED_RESULT/);
  assert.match(result, /Partial answer/); assert.match(result, /Connection interrupted/);
  assert.match(result, /Recovered answer/); assert.equal(result, output.join(''));
  assert.equal(recovery[0].attempt, 1);
});

test('truncated tool arguments never enter dispatch or the retry request', async () => {
  let requests = 0, calls = 0;
  await runMemoryChat({ ...base, executeTool: async () => { calls++; }, fetchImpl: async (_url, options) => {
    if (++requests === 1) return stream(frame({ tool_calls: [{ index: 0, id: 'partial', type: 'function', function: { name: 'execute_command', arguments: '{"command":"unfinished' } }] }));
    assert.doesNotMatch(options.body, /unfinished/);
    return complete('Recovered [TASK COMPLETE]');
  } });
  assert.equal(requests, 2); assert.equal(calls, 0);
});

test('Stop during stream recovery cancels without a second request', async () => {
  const controller = new AbortController(); let requests = 0;
  await assert.rejects(runMemoryChat({ ...base, signal: controller.signal,
    onRecovery: event => { if (event.state === 'waiting') controller.abort(new Error('Stopped')); },
    fetchImpl: async () => { requests++; return stream(frame({ content: 'partial' })); },
  }), /Stopped/);
  assert.equal(requests, 1);
});

test('idle streams and dropped sockets recover; policy and malformed frames do not retry', async () => {
  for (const type of ['idle', 'socket']) {
    let requests = 0;
    await runMemoryChat({ ...base, streamInactivityMs: 5, fetchImpl: async () => {
      if (++requests > 1) return complete('Recovered [TASK COMPLETE]');
      let sent = false;
      return new Response(new ReadableStream({ pull(controller) {
        if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode(frame({ content: 'partial' }))); }
        else if (type === 'socket') controller.error(Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
      } }), { headers: { 'content-type': 'text/event-stream' } });
    } });
    assert.equal(requests, 2);
  }
  for (const text of ['data: {invalid}\n\n', 'data: {"error":{"message":"policy blocked"}}\n\n']) {
    let requests = 0;
    await assert.rejects(runMemoryChat({ ...base, fetchImpl: async () => { requests++; return stream(text); } }));
    assert.equal(requests, 1);
  }
});

test('HTTP and stream interruptions consume one combined ten-retry budget', async () => {
  const state = { retries: 9 }; let waits = 0;
  await retry.recoverStream({ code: 'STREAM_INTERRUPTED' }, { state, sleep: async () => waits++ });
  assert.equal(state.retries, 10); assert.equal(waits, 1);
  await assert.rejects(retry.retryRequest(async () => { throw Object.assign(new Error('reset'), { code: 'ECONNRESET' }); },
    { state, sleep: async () => waits++ }), /reset/);
  assert.equal(waits, 1);
});

test('reader preserves partial provider usage on unexpected EOF', async () => {
  const response = stream(`data: ${JSON.stringify({ choices: [{ delta: { content: 'partial' } }], usage: { prompt_tokens: 50 } })}\n\n`);
  await assert.rejects(readCompletion(response, () => {}, null, Date.now, () => {}), error =>
    error.code === 'STREAM_INTERRUPTED' && error.partialCompletion.usage.prompt_tokens === 50);
});

test('repeated stream interruptions stop after ten retries', async () => {
  let requests = 0;
  await assert.rejects(runMemoryChat({ ...base, fetchImpl: async () => {
    requests++; return stream(frame({ content: 'partial' }));
  } }), /stream ended unexpectedly/);
  assert.equal(requests, 11);
});

test('Stop cancels an outstanding read without waiting for inactivity expiry', async () => {
  const controller = new AbortController(); let cancelled = false;
  const timer = setTimeout(() => controller.abort(new Error('Stopped during read')), 5);
  try {
    await assert.rejects(runMemoryChat({ ...base, signal: controller.signal,
      fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }),
        { headers: { 'content-type': 'text/event-stream' } }),
    }), /Stopped during read/);
    assert.equal(cancelled, true);
  } finally { clearTimeout(timer); }
});

test('a lost usage trailer after a terminal finish does not regenerate the answer', async () => {
  let requests = 0, sent = false;
  const result = await runMemoryChat({ ...base, fetchImpl: async () => {
    requests++;
    return new Response(new ReadableStream({ pull(controller) {
      if (!sent) { sent = true; controller.enqueue(new TextEncoder().encode(frame({ content: 'Complete [TASK COMPLETE]' }, 'stop'))); }
      else controller.error(Object.assign(new Error('reset'), { code: 'ECONNRESET' }));
    } }), { headers: { 'content-type': 'text/event-stream' } });
  } });
  assert.equal(requests, 1); assert.equal(result, 'Complete [TASK COMPLETE]');
});

test('exhausted streaming retries pause and Keep trying renews the budget', async () => {
  let requests = 0;
  const decisions = [];
  const result = await runMemoryChat({ ...base,
    onRecoveryDecision: async decision => { decisions.push(decision); return true; },
    fetchImpl: async () => ++requests <= 11 ? stream(frame({ content: 'partial' })) : complete('Recovered'),
  });
  assert.equal(requests, 12);
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].canRetry, true);
  assert.match(result, /Recovered/);
});

test('permanent provider rejection pauses immediately without another request', async () => {
  let requests = 0;
  const decisions = [];
  await assert.rejects(runMemoryChat({ ...base,
    onRecoveryDecision: async decision => { decisions.push(decision); return false; },
    fetchImpl: async () => {
      requests++;
      throw Object.assign(new Error('Invalid credentials'), { status: 401 });
    },
  }), /Invalid credentials/);
  assert.equal(requests, 1);
  assert.equal(decisions[0].canRetry, false);
  assert.equal(decisions[0].status, 401);
});

test('model switch stays in the current loop and records a chronological divider', async () => {
  let requests = 0;
  let steps = [];
  const result = await runMemoryChat({ ...base,
    onExecutionSteps: value => { steps = structuredClone(value); },
    onRecoveryDecision: async () => ({ modelId: 'local-fixture', cloud: false, baseUrl: 'http://local', contextLength: 32768 }),
    fetchImpl: async (url, options) => {
      if (++requests === 1) throw Object.assign(new Error('bad key'), { status: 401 });
      assert.equal(url, 'http://local/v1/chat/completions');
      assert.equal(JSON.parse(options.body).model, 'local-fixture');
      return complete('Local answer');
    },
  });
  assert.equal(requests, 2);
  assert.equal(result, 'Local answer');
  assert.equal(steps.filter(step => step.type === 'model_switch').length, 1);
  const { normalizeExecutionSteps } = await import('../src/main/executionSteps.js');
  assert.doesNotThrow(() => normalizeExecutionSteps(steps));
  const { splitStages } = await import('../src/lib/executionEvents.mjs');
  assert.ok(splitStages(steps).some(stage => stage.modelSwitch?.toModel === 'local-fixture'));
});

test('in-run switching preserves completed tools and places later reasoning below the divider', async () => {
  let requests = 0, executed = 0, steps = [];
  await runMemoryChat({ ...base,
    chatTools: [{ type: 'function', function: { name: 'execute_command', parameters: { type: 'object' } } }],
    executeTool: async () => { executed++; return { stdout: 'KEEP_THIS_RESULT' }; },
    onExecutionSteps: value => { steps = structuredClone(value); },
    onRecoveryDecision: async () => ({ modelId: 'other-cloud', cloud: true, baseUrl: 'http://other' }),
    fetchImpl: async (_url, options) => {
      if (++requests === 1) return stream(frame({ tool_calls: [{ index: 0, id: 'already-done', type: 'function',
        function: { name: 'execute_command', arguments: '{}' } }] }, 'tool_calls') + 'data: [DONE]\n\n');
      if (requests === 2) throw Object.assign(new Error('unavailable model'), { status: 404 });
      assert.match(options.body, /KEEP_THIS_RESULT/);
      return stream(frame({ reasoning_content: 'New model reasoning' }) + frame({ content: 'Finished [TASK COMPLETE]' }, 'stop') + 'data: [DONE]\n\n');
    },
  });
  assert.equal(executed, 1);
  assert.equal(requests, 3);
  const divider = steps.findIndex(step => step.type === 'model_switch');
  assert.ok(divider > steps.findIndex(step => step.id === 'already-done'));
  assert.ok(steps.findIndex(step => step.type === 'thought' && step.content.includes('New model reasoning')) > divider);
});

test('restart initial state continues the same response without replaying saved tools', async () => {
  let steps, executed = 0;
  const previous = [{ id: 'saved-tool', type: 'tool_call', toolName: 'execute_command', args: {}, status: 'complete', result: 'SAVED' }];
  const result = await runMemoryChat({ ...base,
    initialState: { text: 'Saved progress.\n', executionSteps: previous },
    onExecutionSteps: value => { steps = value; },
    executeTool: async () => { executed++; },
    fetchImpl: async () => complete('Continued after restart.'),
  });
  assert.equal(result, 'Saved progress.\nContinued after restart.');
  assert.equal(executed, 0);
  assert.equal(steps[0].id, 'saved-tool');
});

test('resumed work cannot finish solely by promising a pending read', async () => {
  let requests = 0, reads = 0;
  await runMemoryChat({ ...base,
    initialState: { text: 'Saved progress. ', executionSteps: [] },
    chatTools: [{ type: 'function', function: { name: 'read_project_file', parameters: { type: 'object' } } }],
    executeTool: async () => { reads++; return 'Read evidence'; },
    fetchImpl: async () => {
      requests++;
      if (requests === 1) return complete('Let me read them all so I can give you a complete summary.');
      if (requests === 2) return stream(frame({ tool_calls: [{ index: 0, id: 'pending-read',
        function: { name: 'read_project_file', arguments: '{}' } }] }, 'tool_calls') + 'data: [DONE]\n\n');
      return complete('Summary based on the file evidence.');
    },
  });
  assert.equal(reads, 1);
  assert.equal(requests, 3);
});
