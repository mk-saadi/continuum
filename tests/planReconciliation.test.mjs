import test from 'node:test';
import assert from 'node:assert/strict';
import { runMemoryChat } from '../src/lib/memoryChat.mjs';
const tool = name => ({ type: 'function', function: { name, parameters: { type: 'object' } } });
const call = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const answer = (content, calls = [], finish = calls.length ? 'tool_calls' : 'stop') =>
  new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { content, tool_calls: calls } }] }),
    { headers: { 'content-type': 'application/json' } });
async function run(responses, overrides = {}) {
  const requests = [], executed = [];
  const text = await runMemoryChat({ baseUrl: 'http://fixture.invalid', modelId: 'fixture', projectId: 'workspace',
    messages: [{ role: 'system', content: 'Work on this task.' }, { role: 'user', content: 'Implement the change.' }],
    chatTools: [tool('inspect'), tool('update_plan')],
    getTaskState: async () => ({ plan: { revision: 1, steps: [{ id: 4, status: 'in_progress' }] }, canContinue: true }),
    executeTool: async entry => { executed.push(entry); return { success: true }; },
    fetchImpl: async (_url, request) => { requests.push(JSON.parse(request.body)); return responses[requests.length - 1] ?? answer('Finished.'); },
    ...overrides,
  });
  return { requests, executed, text };
}
test('no checkpoint during work; final checkpoint only advertises plan tool and preserves results', async () => {
  const result = await run([
    answer('', [call('read', 'inspect')]), answer('Implemented and verified.'),
    answer('', [call('plan', 'update_plan', { action: 'update', steps: [{ id: 4, status: 'completed' }] })]),
    answer('Implemented and verified.'),
  ]);
  assert.equal(result.requests.length, 4);
  assert.deepEqual(result.requests[1].tools.map(t => t.function.name), ['inspect', 'update_plan']);
  assert.deepEqual(result.requests[2].tools.map(t => t.function.name), ['update_plan']);
  assert.match(result.requests[2].messages.at(-1).content, /Plan reconciliation/);
  assert.equal(result.executed.filter(c => c.name === 'inspect').length, 1);
  assert.equal(result.executed.filter(c => c.name === 'update_plan').length, 1);
});
test('get then update is bounded even when the model keeps requesting plan calls', async () => {
  const result = await run([answer('Finished.'), answer('', [call('get', 'update_plan', { action: 'get' })]),
    answer('', [call('update', 'update_plan', { action: 'update' })]),
    answer('', [call('extra', 'update_plan', { action: 'get' })])]);
  assert.equal(result.requests.length, 4);
  assert.equal(result.executed.length, 2);
  assert.deepEqual(result.requests[3].tools, []);
  assert.equal(result.requests[3].tool_choice, 'none');
});
test('remaining steps do not cause repeated reconciliation or task execution', async () => {
  const result = await run([answer('Finished.'), answer('Some work remains unverified.')]);
  assert.equal(result.requests.length, 2);
  assert.equal(result.executed.length, 0);
});
for (const [name, state] of Object.entries({
  unrelated: { plan: null }, completed: { plan: { steps: [{ status: 'completed' }] } },
  blocked: { plan: { steps: [{ status: 'blocked' }] } }, revoked: { plan: { steps: [{ status: 'pending' }] }, canContinue: false },
  stopped: { plan: { steps: [{ status: 'pending' }] }, userText: 'Stop now.' },
})) test(`no checkpoint for ${name}`, async () => {
  const result = await run([answer('Finished.')], { getTaskState: async () => state });
  assert.equal(result.requests.length, 1);
});
for (const content of ['Which option should I use?', 'Blocked waiting for credentials.']) test(`no checkpoint for user handoff: ${content}`, async () => {
  assert.equal((await run([answer(content)])).requests.length, 1);
});
test('safety stop does not trigger reconciliation', async () => {
  assert.equal((await run([answer('Refused.', [], 'content_filter')])).requests.length, 1);
});
test('dynamic tool refresh cannot restore execution tools during reconciliation', async () => {
  const result = await run([answer('Finished.'), answer('Finished.')], {
    getChatTools: async () => [tool('inspect'), tool('update_plan')],
    compactContext: async ({ force }) => ({ compressed: false }),
  });
  assert.deepEqual(result.requests[1].tools.map(t => t.function.name), ['update_plan']);
});

test('a provider cannot execute task tools during the bookkeeping checkpoint', async () => {
  const result = await run([answer('Finished.'), answer('', [call('bad', 'inspect')]), answer('Finished.')]);
  assert.equal(result.executed.length, 0);
  assert.equal(result.requests.length, 3);
});
test('cancellation before the final checkpoint aborts without another request', async () => {
  const controller = new AbortController();
  await assert.rejects(run([answer('Finished.')], { signal: controller.signal,
    getTaskState: async () => { controller.abort(); return { plan: { steps: [{ status: 'pending' }] } }; },
  }), { name: 'AbortError' });
});

test('local plan checkpoint preserves serialized tools while rejecting work outside the plan', async () => {
  const { continuity } = await import('../src/main/promptContinuity.js');
  const allowed = [];
  const result = await run([answer('Finished.'), answer('', [call('bad', 'inspect')]),
    answer('', [call('ok', 'update_plan', { action: 'get' })]), answer('Done.')], {
    promptContinuity: continuity('bounded', 'basalt', 'test'),
    getChatTools: () => [tool('inspect'), tool('update_plan')],
    onAdvertisedTools: schemas => allowed.push(schemas.map(t => t.function.name)),
  });
  for (const request of result.requests) assert.deepEqual(request.tools, result.requests[0].tools);
  assert.deepEqual(allowed, [['inspect','update_plan'], ['update_plan'], ['update_plan'], []]);
  assert.deepEqual(result.executed.map(c => c.name), ['update_plan']);
  assert.equal(result.requests.at(-1).tool_choice, 'none');
});
