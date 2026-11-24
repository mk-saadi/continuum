import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runMemoryChat } from '../src/lib/memoryChat.mjs';
import { classifyStep, isFailedStep, summarizeStage } from '../src/lib/executionEvents.mjs';
import { compactStepsForDisplay } from '../src/lib/toolDisplay.mjs';
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { isIntentionalCommandStop } from '../src/lib/backgroundCommandLifecycle.mjs';

const require = createRequire(import.meta.url);
const { failedToolReason, createToolFailureCircuitBreaker } = require('../src/main/engineManager.js');
const stopped = { command_id: 'cmd_server', background: true, status: 'cancelled', reason: 'user_stopped', success: false, exitCode: 143, stdout: 'Vite ready' };

test('Vite serves the lifecycle helper as native ESM with matching main-process behavior', async () => {
  const { createServer } = await import('vite');
  const transport = createHttpServer();
  const server = await createServer({
    configFile: false, root: new URL('..', import.meta.url).pathname,
    server: { middlewareMode: true, hmr: { server: transport }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const served = await server.transformRequest('/src/lib/backgroundCommandLifecycle.mjs');
    assert.ok(served);
    const browser = await import(`data:text/javascript;base64,${Buffer.from(served.code).toString('base64')}`);
    const main = require('../src/lib/backgroundCommandLifecycle.cjs');
    for (const value of [stopped, null, {}, { ...stopped, reason: 'permission_revoked' }, { ...stopped, isError: true }, { ...stopped, status: 'nonzero_exit' }]) {
      assert.equal(browser.isIntentionalCommandStop(value), isIntentionalCommandStop(value));
      assert.equal(browser.isIntentionalCommandStop(value), main.isIntentionalCommandStop(value));
    }
    for (const file of ['memoryChat', 'executionEvents']) {
      const consumer = await server.transformRequest(`/src/lib/${file}.mjs`);
      assert.match(consumer.code, /backgroundCommandLifecycle\.mjs/);
      assert.doesNotMatch(consumer.code, /backgroundCommandLifecycle\.cjs/);
    }
  } finally {
    await server.close();
  }
});

test('shared command helpers produce valid unminified browser modules', async () => {
  const bundle = await build({
    stdin: { contents: "export * from './src/lib/memoryChat.mjs'; export * from './src/lib/executionEvents.mjs';", resolveDir: new URL('..', import.meta.url).pathname },
    bundle: true, write: false, platform: 'browser', format: 'esm', minify: false,
  });
  for (const output of bundle.outputFiles) {
    const parsed = spawnSync(process.execPath, ['--check', '--input-type=module'], { input: output.text, encoding: 'utf8' });
    assert.equal(parsed.status, 0, parsed.stderr);
  }
});

test('intentional stops are neutral in both new and previously persisted error cards', () => {
  for (const toolName of ['execute_command', 'stop_background_command', 'get_command_status']) {
    const step = { type: 'tool_call', toolName, status: 'error', error: 'A shell command failed.', result: stopped };
    assert.equal(classifyStep(step).label, 'Stopped');
    assert.equal(isFailedStep(step), false);
    assert.equal(failedToolReason(JSON.stringify(stopped), toolName), null);
    assert.equal(summarizeStage([step]).failed, 0);
  }
  const breaker = createToolFailureCircuitBreaker({ maxConsecutiveToolFailures: 1 });
  breaker.record(stopped, 'stop_background_command');
  assert.equal(breaker.abortReason, null);
  for (const result of [{ ...stopped, reason: 'permission_revoked' }, { ...stopped, status: 'nonzero_exit' }, { ...stopped, isError: true }, { ...stopped, error: 'Stop failed' }]) {
    assert.ok(failedToolReason(result, 'execute_command'));
    assert.notEqual(classifyStep({ type: 'tool_call', status: 'error', result }).label, 'Stopped');
  }
});

test('background lifecycle updates replace a cached completed startup preview', () => {
  const step = { id: 'start', type: 'tool_call', toolName: 'execute_command', status: 'complete', result: { ...stopped, status: 'running' } };
  const before = compactStepsForDisplay([step]);
  const after = compactStepsForDisplay([{ ...step, result: stopped }], before);
  assert.equal(classifyStep(after[0]).label, 'Stopped');
  assert.equal(after[0].result.status, 'cancelled');
});

test('model loop keeps stop action and refreshed launch out of failure state', async () => {
  let round = 0, events = [], observed;
  const breaker = createToolFailureCircuitBreaker({ maxConsecutiveToolFailures: 1 });
  await runMemoryChat({
    baseUrl: 'http://fixture', modelId: 'fixture',
    messages: [{ role: 'system', content: 'Fixture' }, { role: 'user', content: 'Start then stop server' }],
    chatTools: ['execute_command', 'stop_background_command'].map(name => ({ type: 'function', function: { name, parameters: { type: 'object', properties: {} } } })),
    toolFailureCircuitBreaker: breaker, failedToolReason,
    onExecutionSteps: steps => { observed = structuredClone(steps); },
    takeCommandCompletions: () => { const batch = events; events = []; return batch; },
    executeTool: async call => {
      if (call.name === 'execute_command') return { ...stopped, status: 'running', reason: undefined, success: undefined, exitCode: null };
      events = [{ id: stopped.command_id, result: stopped, content: 'Server stopped by request' }];
      return stopped;
    },
    fetchImpl: async () => {
      const name = ['execute_command', 'stop_background_command'][round++];
      return Response.json({ choices: [{ message: name ? { tool_calls: [{ id: name, type: 'function', function: { name, arguments: '{}' } }] } : { content: 'Stopped' }, finish_reason: name ? 'tool_calls' : 'stop' }] });
    },
  });
  const tools = observed.filter(step => step.type === 'tool_call');
  assert.equal(tools.length, 2);
  for (const step of tools) {
    assert.equal(step.status, 'complete');
    assert.equal(classifyStep(step).label, 'Stopped');
  }
  assert.equal(breaker.abortReason, null);
});
