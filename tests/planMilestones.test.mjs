import test from 'node:test';
import assert from 'node:assert/strict';
import { runMemoryChat } from '../src/lib/memoryChat.mjs';
import { createPlanMilestones, preservesPlanScope } from '../src/lib/planMilestones.mjs';
import manifests from '../src/main/advertisedTools.js';
const tool = name => ({ type: 'function', function: { name, parameters: { type: 'object' } } });
const call = (id, name, args = {}) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const answer = (content = '', calls = [], finish = calls.length ? 'tool_calls' : 'stop') =>
  new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { content, tool_calls: calls } }] }),
    { headers: { 'content-type': 'application/json' } });
const create = call('create', 'update_plan', { action: 'create' });
const write = id => call(id, 'write_project_file', { relative_path: `${id}.js`, content: 'code' });
const update = (id, statuses) => call(id, 'update_plan', { action: 'update', steps: statuses.map((status, i) => ({ id: i + 1, status })) });
const verify = call('verify', 'execute_command', { command: 'npm run dev -- --port 5174 --strictPort' });
const tools = ['update_plan', 'write_project_file', 'edit_project_files', 'execute_command', 'browser_navigate', 'inspect'].map(tool);
async function run(responses, options = {}) {
  let plan = null;
  const identity = name => ({ serverName: 'native', toolName: name });
  const manifest = manifests.createManifestStore({ sessionId: 's', runId: 'r', epoch: () => 1, resolve: identity });
  const failures = [];
  const requests = [], executed = [];
  let stateReads = 0;
  const text = await runMemoryChat({ baseUrl: 'http://fixture.invalid', modelId: 'fixture', projectId: 'workspace',
    messages: [{ role: 'system', content: 'Implement this task.' }, { role: 'user', content: 'Build and verify it.' }],
    chatTools: tools,
    onAdvertisedTools: schemas => manifest.record(schemas, tools),
    getTaskState: async () => { stateReads++; return { plan, canContinue: true, ...(options.taskState?.(stateReads) ?? {}) }; },
    executeTool: async (entry, request) => {
      const args = JSON.parse(entry.arguments);
      if (options.manifest) {
        try {
          const schema = tools.find(tool => tool.function.name === entry.name).function.parameters;
          const accepted = manifest.accept(request.advertisedManifest, entry.name, schema, identity(entry.name));
          manifest.validateArguments(accepted, entry.name, args);
        } catch (error) { failures.push(error.message); return { success: false, isError: true, error: error.message }; }
      }
      executed.push({ name: entry.name, args });
      if (options.fail?.(entry)) return { success: false, error: 'fixture failure' };
      if (entry.name === 'update_plan') {
        if (args.action === 'create') plan = { revision: 1, steps: ['in_progress', 'pending', 'pending'].map((status, i) => ({ id: i + 1, description: ['Scaffold project', 'Create files', 'Verify in browser'][i], status })) };
        if (args.action === 'update') { plan.revision++; for (const step of args.steps ?? []) Object.assign(plan.steps.find(s => s.id === step.id), step); }
        return { success: true, action: args.action, plan };
      }
      return { success: true };
    },
    fetchImpl: async (_url, request) => {
      const payload = JSON.parse(request.body); requests.push(payload);
      if (requests.length > 30) throw Error('unbounded checkpoint');
      return responses[requests.length - 1] ?? answer('Finished.');
    },
    ...(options.hooks ?? {}),
  });
  return { requests, executed, plan, text, failures };
}
test('real manifest accepts milestone projection and recovers from wrong step ID on next call', async () => {
  const result = await run([
    answer('', [create]), answer('', [write('source')]),
    answer('', [call('wrong-id', 'update_plan', { action: 'update', steps: [{ id: 99, status: 'completed' }] })]),
    answer('', [update('corrected', ['completed', 'in_progress', 'pending'])]),
    answer('', [update('done', ['completed', 'completed', 'completed'])]), answer('Finished.'),
  ], { manifest: true });
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0], /allowedValues.*1,2,3/);
  assert.ok(!result.failures.some(error => error.includes('TOOL_SCHEMA_CHANGED')));
  assert.equal(result.plan.revision, 3);
  assert.ok(result.plan.steps.every(step => step.status === 'completed'));
  assert.equal(result.executed.filter(entry => entry.name === 'write_project_file').length, 1);
});
const notice = request => request.messages.find(message => typeof message.content === 'string' && message.content.includes('[Plan milestone:'))?.content ?? '';
const forced = result => result.requests.filter(request => request.tool_choice?.function?.name === 'update_plan');
const complete = ['completed', 'completed', 'completed'];
test('observed writes and verification force two bounded updates during work, not only at finish', async () => {
  const result = await run([
    answer('', [create]), answer('', [write('source')]),
    answer('', [update('implementation', ['completed', 'in_progress', 'pending'])]),
    answer('', [write('more-source')]), answer('', [verify]),
    answer('', [update('verification', ['completed', 'completed', 'in_progress'])]),
    answer('', [call('browser', 'browser_navigate', { url: 'http://localhost:5174/' })]),
    answer('', [call('polish', 'edit_project_files', {})]), answer('', [update('done', complete)]), answer('Verified.'),
  ]);
  assert.equal(forced(result).length, 2);
  for (const request of forced(result)) {
    assert.deepEqual(request.tools.map(t => t.function.name), ['update_plan']);
    assert.deepEqual(request.tools[0].function.parameters.properties.action.enum, ['update']);
    assert.deepEqual(request.tools[0].function.parameters.properties.steps.items.properties.id.enum, [1, 2, 3]);
    assert.deepEqual(request.tools[0].function.parameters.required, ['action', 'steps']);
    assert.match(notice(request), /Plan milestone/);
    assert.match(notice(request), /not proof/);
  }
  assert.match(notice(forced(result)[0]), /file work/);
  assert.match(notice(forced(result)[1]), /verification/);
  assert.equal(result.executed.filter(e => e.name === 'write_project_file').length, 2);
  assert.equal(result.executed.filter(e => e.name === 'execute_command').length, 1);
  assert.equal(result.requests.length, 10);
  assert.ok(result.plan.steps.every(s => s.status === 'completed'));
  assert.ok(result.requests[3].tools.some(t => t.function.name === 'execute_command'), 'normal tools restored after checkpoint');
});
test('an agent updating its plan in the same batch needs no extra checkpoint', async () => {
  const result = await run([answer('', [create]), answer('', [write('source'), update('progress', complete)]), answer('Done.')]);
  assert.equal(forced(result).length, 0);
  assert.equal(result.requests.length, 3);
});
test('write plus verification in a single batch coalesces into one milestone', async () => {
  const result = await run([answer('', [create]), answer('', [write('source'), verify]), answer('', [update('done', complete)]), answer('Done.')]);
  assert.equal(forced(result).length, 1);
  assert.match(notice(forced(result)[0]), /verification/);
});
test('failed writes never create a milestone or silently complete a plan', async () => {
  const result = await run([answer('', [create]), answer('', [write('source')]), answer('Cannot write the file.')], { fail: entry => entry.name === 'write_project_file' });
  assert.equal(forced(result).length, 0);
  assert.deepEqual(result.plan.steps.map(s => s.status), ['in_progress', 'pending', 'pending']);
});
test('ignored or failing plan updates release normal tools after two attempts', async () => {
  const result = await run([answer('', [create]), answer('', [write('source')]),
    answer('', [call('get1', 'update_plan', { action: 'get' })]), answer('', [call('get2', 'update_plan', { action: 'get' })]),
    answer('', [write('more')]), answer('Blocked waiting for input.')]);
  assert.equal(forced(result).length, 2);
  assert.equal(result.executed.filter(e => e.name === 'write_project_file').length, 2);
  assert.ok(result.requests[4].tools.some(t => t.function.name === 'write_project_file'));
  assert.deepEqual(result.plan.steps.map(s => s.status), ['in_progress', 'pending', 'pending']);
});
test('a provider ignoring required tool_choice cannot end the task at a bookkeeping checkpoint', async () => {
  const result = await run([answer('', [create]), answer('', [write('source')]), answer('Okay.'), answer('', [write('more'), update('done', complete)]), answer('Done.')]);
  assert.equal(forced(result).length, 1);
  assert.equal(result.executed.filter(e => e.name === 'write_project_file').length, 2);
});
test('speed steering keeps the active task and its verification milestone', async () => {
  let reads = 0;
  const result = await run([answer('', [create]), answer('', [write('source'), update('progress', ['completed', 'in_progress', 'pending'])]), answer('', [verify]), answer('', [update('done', complete)]), answer('Done.')], {
    hooks: { takeSteeringInstructions: async () => ++reads === 3 ? [{ id: 'speed', content: 'can you wrap this up fast?' }] : [] },
  });
  assert.equal(forced(result).length, 1);
  assert.match(notice(forced(result)[0]), /verification/);
});
test('stop steering cancels a pending checkpoint', async () => {
  let reads = 0;
  const result = await run([answer('', [create]), answer('', [write('source')]), answer('Stopped.')], {
    hooks: { takeSteeringInstructions: async () => ++reads === 3 ? [{ id: 'stop', content: 'Stop now.' }] : [] },
  });
  assert.equal(forced(result).length, 0);
});
test('permission change cancels a pending checkpoint before requesting the model', async () => {
  let reads = 0;
  const result = await run([answer('', [create]), answer('', [write('source')]), answer('Cannot continue.')], { taskState: () => ({ canContinue: ++reads < 2 }) });
  assert.equal(forced(result).length, 0);
});
test('native verification is recognized on a resumed task without new writes', () => {
  const tracker = createPlanMilestones();
  tracker.observe({ name: 'run_tests', status: 'complete' });
  assert.equal(tracker.finishBatch().milestone, 'verification');
});
test('ordinary reads, installs, external browsing and polling do not trigger a milestone', () => {
  const tracker = createPlanMilestones();
  for (const [name, args] of [['read_project_file', {}], ['execute_command', { command: 'npm install' }], ['execute_command', { command: 'rg vitest package.json' }], ['browser_navigate', { url: 'https://example.com' }], ['get_command_status', {}]]) {
    tracker.observe({ name, args, status: 'complete' });
    assert.equal(tracker.finishBatch().milestone, null);
  }
});
test('only narrow speed requests retain task-scope assumptions', () => {
  for (const content of ['can you wrap this up fast?', 'Please finish the task quickly.', 'hurry up']) assert.ok(preservesPlanScope(content));
  for (const content of ['stop now', 'wrap this up and delete the repository', 'new task: summarize the project', 'do not edit anything']) assert.equal(preservesPlanScope(content), false);
});

test('unrelated plans do not acquire milestone checkpoints from new file activity', async () => {
  const result = await run([answer('', [create]), answer('', [write('source')]), answer('Done.')], { taskState: () => ({ plan: null }) });
  assert.equal(forced(result).length, 0);
});
test('dynamic tool refresh retains only plan tools until the checkpoint completes', async () => {
  const result = await run([answer('', [create]), answer('', [write('source')]), answer('', [update('done', complete)]), answer('Done.')], {
    hooks: { getChatTools: async () => tools },
  });
  assert.equal(forced(result).length, 1);
  assert.deepEqual(forced(result)[0].tools.map(t => t.function.name), ['update_plan']);
  assert.ok(result.requests.at(-1).tools.some(t => t.function.name === 'write_project_file'));
});

test('local milestone appends its release and retains the restricted validation manifest', async () => {
  const { continuity } = await import('../src/main/promptContinuity.js');
  const result = await run([
    answer('', [create]), answer('', [write('source')]),
    answer('', [call('wrong-id', 'update_plan', { action: 'update', steps: [{ id: 99, status: 'completed' }] })]),
    answer('', [update('done', complete)]), answer('Finished.'),
  ], { manifest: true, hooks: { getChatTools: () => tools,
    promptContinuity: continuity('milestone', 'local', 'fixture') } });
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0], /allowedValues.*1,2,3/);
  for (const [i, request] of result.requests.entries()) {
    assert.deepEqual(request.tools, tools);
    if (i) {
      const earlier = result.requests[i-1].messages;
      assert.deepEqual(request.messages.slice(0, earlier.length), earlier);
    }
  }
  assert.match(result.requests.at(-1).messages.at(-1).content, /milestone ended/);
});
