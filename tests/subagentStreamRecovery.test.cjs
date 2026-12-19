'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cloud = require('../src/main/cloudProviders');
const provider = require('../src/main/subagents/providers/cloudProvider');
const frame = (delta, finish_reason = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;
const response = text => new Response(text, { headers: { 'content-type': 'text/event-stream' } });

test('subagent and Crew cloud path discards interrupted tools and retries the same member model', async () => {
  const original = cloud.createCloudFetch;
  const requests = [], progress = []; let target;
  cloud.createCloudFetch = selected => {
    target = selected;
    return async (_url, options) => {
      requests.push(options);
      if (requests.length === 1) return response(frame({ tool_calls: [{ index: 0, id: 'partial', function: { name: 'execute_command', arguments: '{"command":"partial' } }] }));
      return response(frame({ content: 'Recovered member answer' }, 'stop') + 'data: [DONE]\n\n');
    };
  };
  try {
    const selected = { type: 'cloud', provider: 'member-provider', model: 'member-model' };
    const result = await provider.chatCompletion({ engine: { chatTarget: selected },
      payload: { messages: [{ role: 'user', content: 'Original assignment' }], tools: [] },
      onProgress: event => progress.push(event), retryOptions: { sleep: async () => {} } });
    assert.deepEqual(target, selected);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].body, requests[1].body);
    assert.equal(result.result.choices[0].message.content, 'Recovered member answer');
    assert.equal(result.result.choices[0].message.tool_calls, undefined);
    assert.ok(progress.some(e => e.type === 'recovery' && e.recovery.state === 'waiting'));
  } finally { cloud.createCloudFetch = original; }
});
