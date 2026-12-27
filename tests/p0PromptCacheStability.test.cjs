'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'p0-cache-')), load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, BrowserWindow: { getAllWindows: () => [] } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db'); database.initDatabase(directory);
const builder = require('../src/main/promptBuilder'), activation = require('../src/main/nativeToolActivation');
const cloud = require('../src/main/cloudProviders'), cache = require('../src/lib/promptCaching.cjs');
const root = path.join(directory, 'workspace'); fs.mkdirSync(root);
const project = require('../src/main/projectManager').createProject({ name: 'Cache test', root_path: root });
const sessionId = 'p0-cache', modelId = 'cache-model';
require('../src/main/sessionManager').getOrCreateSession(sessionId, modelId, project.id);
activation.begin(sessionId, 'p0-run');
test.after(() => { activation.end(sessionId, 'p0-run'); database.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });
const context = () => builder.getToolContext([], true, sessionId, 'workspace_write', modelId);
test('Dynamic activation/reset change admission and schemas only between model requests', async () => {
  require('../src/main/toolProfiles').saveSelection(sessionId, 'dynamic');
  require('../src/main/toolProfiles').boundary(sessionId);
  const before = context(), prompt = builder.buildSessionSystemPrompt({ sessionId, modelId, stableOnly: true }).content;
  assert.ok(!before.wireTools.some(t => t.function.name === 'get_project_plans'));
  assert.ok(!before.tools.some(t => t.function.name === 'get_project_plans'));
  const permissions = require('../src/main/toolPermissions');
  const request = { name: 'get_project_plans', args: {}, sessionId, project, permissionMode: 'workspace_write' };
  await assert.rejects(permissions.guardTool(request), { code: 'NATIVE_TOOL_INACTIVE' });
  const bypass = await require('../src/main/tools/agentTools').executeAgentTool({ ...request, arguments: {}, permissionGranted: true });
  assert.equal(bypass.code, 'NATIVE_TOOL_INACTIVE');
  activation.manage({ action: 'activate', tool_names: ['get_project_plans', 'mcp_tools'] }, sessionId,
    builder.getToolContext([], true, sessionId, 'workspace_write', modelId, { fullCatalog: true }).tools, 'p0-run');
  assert.ok(context().wireTools.some(t => t.function.name === 'get_project_plans'));
  assert.equal(builder.buildSessionSystemPrompt({ sessionId, modelId, stableOnly: true }).content, prompt);
  await permissions.guardTool(request);
  activation.manage({ action: 'reset' }, sessionId, before.wireTools, 'p0-run');
  assert.deepEqual(context().wireTools, before.wireTools);
  await assert.rejects(permissions.guardTool(request), { code: 'NATIVE_TOOL_INACTIVE' });
  assert.equal(before.toolTokens, Math.ceil(JSON.stringify(before.wireTools).length / 4));
});
test('hour and repository guideline changes affect the tail, not the stable prefix', async () => {
  const base = require('../src/main/baseSystemPrompt'), { sanitizeChatMessages } = await import('../src/lib/memoryChat.mjs');
  const NativeDate = Date;
  const build = hour => {
    global.Date = class extends NativeDate { constructor(...args) { super(...(args.length ? args : [`2026-12-26T${hour}:00:00Z`])); } };
    try { return sanitizeChatMessages(base.prependBaseSystemPrompt([{ role: 'user', content: 'same question' }], false, false)); }
    finally { global.Date = NativeDate; }
  };
  const a = build('10'), b = build('11');
  assert.deepEqual(a.slice(0, -1), b.slice(0, -1)); assert.notEqual(a.at(-1).content, b.at(-1).content);
  assert.equal(a.at(-1).role, 'user'); assert.ok(require('../src/lib/systemMessages.cjs').isDynamicTailMessage(a.at(-1)));
  const stable = builder.buildSessionSystemPrompt({ sessionId, modelId, stableOnly: true }).content;
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'New local rule.');
  assert.equal(builder.buildSessionSystemPrompt({ sessionId, modelId, stableOnly: true }).content, stable);
  assert.match(builder.buildSessionDynamicNotes({ sessionId, modelId }), /New local rule/);
});
test('walking Anthropic seam survives a long append and resets on edits/model/retry', () => {
  const state = require('../src/main/promptCacheState');
  const body = { model: 'claude-sonnet-5', system: [{ type: 'text', text: 'rules '.repeat(1000) }], messages: [{ role: 'user', content: [{ type: 'text', text: 'question' }] }] };
  state.prepare('fixture', body).commit(true);
  const grown = structuredClone(body);
  for (let i = 0; i < 30; i++) grown.messages.push({ role: i % 2 ? 'user' : 'assistant', content: [{ type: 'text', text: `turn ${i}` }] });
  const planned = state.prepare('fixture', grown);
  assert.deepEqual(planned.seam, { messageIndex: 0, blockIndex: 0 });
  const cached = cache.applyAnthropicCaching(grown, { modelId: grown.model, historySeam: planned.seam });
  assert.ok(cached.messages[0].content[0].cache_control);
  assert.ok(cached.messages.at(-1).content[0].cache_control);
  assert.ok(JSON.stringify(cached).split('"cache_control"').length - 1 <= 4);
  const edited = structuredClone(grown); edited.messages[0].content[0].text = 'edited';
  assert.equal(state.prepare('fixture', edited).seam, null);
  assert.equal(state.prepare('fixture', { ...grown, model: 'different' }).seam, null);
  assert.equal(state.prepare('fixture', grown, true).seam, null);
  state.prepare('fixture', grown).commit(false);
  assert.equal(state.prepare('fixture', grown).seam, null);
});
test('OpenAI key is chat-owned through compaction and dynamic tails; custom endpoints stay portable', async () => {
  cloud.saveCloudProvider({ id: 'p0-openai', name: 'OpenAI', apiType: 'openai', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-5', apiKey: 'test' });
  const bodies = [];
  const fetch = cloud.createCloudFetch({ type: 'cloud', provider: 'p0-openai', model: 'gpt-5' }, { cacheIdentity: sessionId, stream: false,
    fetchImpl: async (_url, options) => { bodies.push(JSON.parse(options.body)); return Response.json({ choices: [{ message: { content: 'ok' } }] }); } });
  for (const content of ['first user message', 'replacement compacted summary']) await fetch('', { body: JSON.stringify({ messages: [{ role: 'system', content }, { role: 'user', content }] }) });
  assert.equal(bodies[0].prompt_cache_key, bodies[1].prompt_cache_key);
  assert.ok(!JSON.stringify(bodies).includes(sessionId));
});
test('schema slimming preserves all validation structure', () => {
  const { slim } = require('../src/main/slimToolSchemas');
  const strip = v => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).filter(([k, value]) => k !== 'description' || typeof value !== 'string').map(([k, value]) => [k, strip(value)])) : v;
  for (const tool of context().wireTools) {
    const raw = require('../src/main/tools/agentTools').agentTools.find(t => t.function.name === tool.function.name);
    if (raw) assert.deepEqual(strip(slim(raw)), strip(raw));
  }
});
test('local tool rounds move temporal context behind newly appended history', async () => {
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const bodies = [], tool = { type: 'function', function: { name: 'read', description: 'read', parameters: { type: 'object' } } };
  const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
  const stream = chunks => new Response(chunks.map(v => `data: ${JSON.stringify(v)}\n\n`).join('') + 'data: [DONE]\n\n');
  await runMemoryChat({ baseUrl: 'http://localhost', modelId: 'fixture', chatTools: [tool],
    messages: [{ role: 'system', content: 'Rules' }, { role: 'user', content: 'Question' }, { role: 'system', temporalContext: true, content: 'old hour' }],
    getTemporalContext: () => ({ role: 'system', temporalContext: true, content: `hour ${bodies.length}` }),
    executeTool: async () => 'result',
    fetchImpl: async (_url, options) => { bodies.push(JSON.parse(options.body)); return bodies.length === 1
      ? stream([chunk({ tool_calls: [{ index: 0, id: 'r1', type: 'function', function: { name: 'read', arguments: '{}' } }] }), chunk({}, 'tool_calls')])
      : stream([chunk({ content: 'Done' }), chunk({}, 'stop')]); },
  });
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].messages.slice(0, -1), bodies[1].messages.slice(0, 2));
  assert.equal(bodies[1].messages.at(-1).content, 'hour 1');
  assert.ok(bodies.every(body => body.cache_prompt === true));
});
test('OpenRouter Claude marks stable content before its changing tail within four slots', async () => {
  cloud.saveCloudProvider({ id: 'p0-router', name: 'Router', apiType: 'openai', baseUrl: 'https://openrouter.ai/api/v1', modelId: 'anthropic/claude-sonnet-5', apiKey: 'test' });
  const bodies = [];
  const send = cloud.createCloudFetch({ type: 'cloud', provider: 'p0-router', model: 'anthropic/claude-sonnet-5' }, { cacheIdentity: sessionId, stream: false,
    fetchImpl: async (_url, options) => { bodies.push(JSON.parse(options.body)); return Response.json({ choices: [{ message: { content: 'ok' } }] }); } });
  for (const tail of ['hour one', 'hour two']) await send('', { body: JSON.stringify({ messages: [
    { role: 'system', content: 'Stable instructions' }, { role: 'user', content: 'Question' }, { role: 'user', content: tail },
  ], _continuumDynamicTailMessageIndexes: [2] }) });
  assert.deepEqual(bodies[0].messages.slice(0, 2), bodies[1].messages.slice(0, 2));
  assert.ok(bodies[0].messages[0].content[0].cache_control);
  assert.ok(bodies[0].messages[1].content[0].cache_control);
  assert.equal(typeof bodies[0].messages[2].content, 'string');
  assert.equal(bodies[0].session_id, bodies[1].session_id);
  assert.ok(JSON.stringify(bodies[0]).split('"cache_control"').length - 1 <= 4);
});
