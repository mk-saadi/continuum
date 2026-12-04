const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const handlers = new Map();
const originalLoad = Module._load;
let memoryEnabled = true;
let fixtureDirectory;
test.after(() => { Module._load = originalLoad; });
Module._load = function(name, ...args) {
  if (name === './localEngineFetch') return { localEngineFetch: (...params) => {
    const endpoint = new URL(params[0]).pathname;
    if (endpoint === '/props') return Promise.resolve(Response.json({ default_generation_settings: { n_ctx: 262144 } }));
    if (endpoint === '/apply-template') return Promise.resolve(Response.json({ prompt: params[1].body }));
    if (endpoint === '/tokenize') return Promise.resolve(Response.json({ tokens: Array(100).fill(0) }));
    return global.fetch(...params);
  } };
  if (name === './promptBuilder') return { ...originalLoad.call(this, name, ...args), buildSessionSystemPrompt: () => ({ role: 'system', content: memoryEnabled ? '[BACKGROUND KNOWLEDGE & USER PREFERENCES]\nSaved fact' : '', memoryContext: true }) };
  if (name === './profileSettings') return { ...originalLoad.call(this, name, ...args), getSessionSettings: () => ({ effective: { memoryEnabled, thinkingBudget: -1, reasoningEffort: 'low' },
    params: { temperature: 0.7, top_p: 0.9, top_k: 40, repeat_penalty: 1.1, max_tokens: -1, thinking_budget: -1, reasoning_effort: 'low' } }) };
  if (name === './samplingManager') return { getGlobalSamplingParams: () => ({ temperature: 0.7, top_p: 0.9, top_k: 40, repeat_penalty: 1.1, max_tokens: -1 }) };
  if (name === 'electron') return { Notification: { isSupported: () => false }, app: { isReady: () => true, getPath: () => fixtureDirectory }, ipcMain: { handle: (name, fn) => handlers.set(name, fn), removeHandler: name => handlers.delete(name) } };
  return originalLoad.call(this, name, ...args);
};
const manager = require('../src/main/mcpManager');
const { getToolContext } = require('../src/main/promptBuilder');
const { registerIpcHandlers } = require('../src/main/ipcHandlers');

test('IPC executes MCP tools, emits cards, and re-prompts with JSON output', async () => {
  const fs = require('node:fs/promises');
  const directory = await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(), 'mcp-ipc-'));
  fixtureDirectory = directory;
  const database = require('../src/main/db');
  database.initDatabase(directory);
  const originalPath = manager.configPath;
  manager.configPath = require('node:path').join(directory, 'config.json');
  await fs.writeFile(manager.configPath, JSON.stringify({ mcpServers: { fixture: { command: 'fixture' } } }));
  const originalInit = manager.init;
  manager.init = async () => {};
  const executions = [];
  manager.servers.set('fixture', { name: 'fixture', definition: { command: 'fixture' }, enabled: true, status: 'connected', disabledTools: new Set(), tools: [
    { name: 'echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  ], client: { callTool: async input => { executions.push(input); return { content: [{ type: 'text', text: input.arguments.text }] }; } } });
  const sender = new EventEmitter();
  const events = [];
  sender.isDestroyed = () => false;
  sender.send = (channel, value) => {
    // Persist wire snapshots, matching the JSON-backed transcript representation.
    events.push(JSON.parse(JSON.stringify({ channel, ...value })));
    if (channel === 'engine:tool-limit-reached' && !value.resolved && value.requestId.startsWith('pause-'))
      queueMicrotask(() => handlers.get('engine:tool-limit-response')({ sender }, { requestId: value.requestId, action: 'allow' }));
    if (channel === 'engine:request-tool-approval' && !value.resolved)
      queueMicrotask(() => handlers.get('engine:tool-approval-response')({ sender },
        { requestId: value.requestId, approvalId: value.approvalId, action: 'allow' }));
  };
  const event = { sender };
  const dispose = registerIpcHandlers({ isTrustedSender: () => true, getEngineConfig: () => ({ port: 12345 }),
    getLocalModelMetadata: () => ({ hasReasoning: true, supportsReasoningEffort: true,
      supportsDisableReasoning: true, reasoningEfforts: ['low', 'high'] }) });
  const originalFetch = global.fetch;
  const requests = [];
  const name = manager.getTools()[0].function.name;
  global.fetch = async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:12345/v1/chat/completions');
    const body = JSON.parse(options.body);
    requests.push(body);
    return Response.json({ usage: requests.length === 1 ? null : { prompt_tokens: 12, completion_tokens: 3 }, choices: [{ finish_reason: requests.length === 1 ? 'tool_calls' : 'stop', message: requests.length === 1
      ? { content: null, tool_calls: [{ id: 'call1', type: 'function', function: { name, arguments: '{"text":"hello"}' } }] }
      : { content: 'Final answer [TASK COMPLETE]', reasoning_content: 'Final thought' } }] });
  };
  try {
    const context = await handlers.get('mcp:get-tools')(event);
    assert.equal(context.pluginTokens, Math.ceil(JSON.stringify(manager.getTools()).length / 4));
    // Renderer-supplied reasoning fields are ignored: the persisted intent is
    // resolved in main against this model's reported capabilities.
    const result = await handlers.get('engine:chat')(event, { requestId: 'request1', modelId: 'model', reasoningEffort: 'unsupported', messages: [{ role: 'system', content: 'test' }] });
    assert.ok(requests.every(request => request.reasoning_effort === 'low'));
    assert.ok(requests.every(request => !('chat_template_kwargs' in request) && !('thinking_budget' in request)));
    assert.equal(result.text, 'Final answer [TASK COMPLETE]');
    const usage = database.db.prepare('SELECT * FROM token_usage').all();
    assert.equal(usage.length, 1);
    assert.equal(usage[0].prompt_tokens, 12);
    assert.equal(usage[0].completion_tokens, 3);
    assert.equal(result.message.id, 'request1');
    assert.equal(result.message.content, 'Final answer [TASK COMPLETE]');
    assert.deepEqual(result.executionSteps.map(step => step.type), ['tool_call', 'thought']);
    assert.deepEqual(result.executionSteps[0].args, { text: 'hello' });
    assert.equal(result.executionSteps[0].serverName, 'fixture');
    const updates = events.filter(event => event.channel === 'stream:step-update');
    assert.ok(updates.some(event => event.executionSteps[0]?.status === 'running'));
    assert.equal(updates.at(-1).messageId, 'request1');
    assert.deepEqual(updates.at(-1).executionSteps, result.executionSteps);
    assert.equal(events.filter(e => e.channel === 'engine:stream-chunk').map(e => e.content).join(''), result.text);
    assert.equal(result.stats.totalTokens, 15);
    assert.equal(result.stats.scope, 'final');
    assert.deepEqual(result.stats, events.filter(e => e.type === 'stats').at(-1).stats);
    assert.equal(events.filter(e => e.type === 'thinking').at(-1).thinking.text, 'Final thought');
    assert.equal(executions.length, 1);
    assert.deepEqual(requests[0].tools.map(t => t.function.name),
      getToolContext(manager.getTools(), true, null, undefined, 'model').tools.map(t => t.function.name));
    assert.ok(requests[0].tools.some(tool => tool.function.name === 'find_and_prepare_mcp_tools'));
    assert.ok(requests[0].tools.some(tool => tool.function.name === 'manage_native_tools'));
    assert.ok(!requests[0].tools.some(tool => tool.function.name === 'search_chat_history'));
    assert.equal(requests[1].messages.at(-1).role, 'tool');
    assert.equal(requests[1].messages.at(-1).tool_call_id, 'call1');
    assert.equal(JSON.parse(requests[1].messages.at(-1).content).content[0].text, 'hello');
    assert.deepEqual(events.filter(e => e.type === 'tool').map(e => e.status), ['pending', 'complete']);
    await handlers.get('mcp:set-tool-enabled')(event, { name, enabled: false });
    assert.equal(events.at(-1).channel, 'mcp:changed');
    assert.equal(events.at(-1).pluginTokens, 0);
    assert.ok(getToolContext([]).toolTokens > 0);
    global.fetch = async () => Response.json({ choices: [{ message: { content: 'Next turn' }, finish_reason: 'stop' }] });
    const nextTurn = await handlers.get('engine:chat')(event, { requestId: 'request2', modelId: 'model', messages: [{ role: 'system', content: 'test' }] });
    assert.equal(nextTurn.stats.totalTokens, null);
    const historyRequests = [];
    global.fetch = async (_url, options) => {
      historyRequests.push(JSON.parse(options.body));
      return Response.json({ choices: [{ finish_reason: historyRequests.length === 1 ? 'tool_calls' : 'stop',
        message: historyRequests.length === 1
          ? { content: null, tool_calls: [{ id: 'history1', type: 'function', function: {
            name: 'search_memory', arguments: '{"query":"earlier discussion"}',
          } }] }
          : { content: 'No earlier discussion found. [TASK COMPLETE]' } }] });
    };
    await handlers.get('engine:chat')(event, { requestId: 'history', modelId: 'model', messages: [
      { role: 'system', content: 'test' }, { role: 'user', content: 'What did we talk about?' },
    ] });
    const memoryPage = JSON.parse(historyRequests[1].messages.at(-1).content);
    assert.deepEqual(memoryPage.results, { facts: [], chats: [] });
    assert.equal(memoryPage.has_more, false);
    assert.equal(memoryPage.next_cursor, null);
    assert.equal(events.filter(e => e.type === 'tool').at(-1).status, 'complete');
    memoryEnabled = false;
    global.fetch = async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.ok(!body.tools.some(tool => ['search_memory', 'save_memory'].includes(tool.function.name)));
      assert.ok(!body.messages.some(message => /Saved fact|BACKGROUND KNOWLEDGE/.test(message.content)));
      assert.match(body.messages[0].content, /Memory Palace is disabled/);
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Fresh reply' } }] });
    };
    await handlers.get('engine:chat')(event, { requestId: 'isolated', modelId: 'model', memoryEnabled: true,
      messages: [{ role: 'system', memoryContext: true, content: '[BACKGROUND KNOWLEDGE & USER PREFERENCES]\nSaved fact' }, { role: 'user', content: 'Hi' }] });
    memoryEnabled = true;
    // Real IPC pause/resume preserves the pending invocation and completed tool results.
    await handlers.get('mcp:set-tool-enabled')(event, { name, enabled: true });
    let xmlRounds = 0;
    global.fetch = async () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: ++xmlRounds === 1
      ? `<tool_call><function=${name}><parameter=text>Streaming arguments</parameter></function></tool_call>`
      : '[TASK COMPLETE]' } }] });
    const xmlResult = await handlers.get('engine:chat')(event, { requestId: 'xml-stream', modelId: 'model', messages: [{ role: 'system', content: 'test' }] });
    const liveEvents = events.filter(value => value.requestId === 'xml-stream');
    const start = liveEvents.find(value => value.type === 'tool_start');
    assert.equal(start.functionName, name);
    assert.ok(liveEvents.some(value => value.type === 'step-update' &&
      value.executionSteps.some(step => step.args?.text === 'Streaming arguments')));
    assert.equal(xmlResult.executionSteps[0].id, start.id);
    assert.equal(xmlResult.executionSteps[0].status, 'complete');
    assert.ok(!xmlResult.text.includes('<tool_call>'));
    for (const action of ['continue', 'stop', 'cancel']) {
      let rounds = 0, pauses = 0;
      const send = sender.send;
      sender.send = (channel, value) => {
        send(channel, value);
        if (channel === 'loop:paused' && value.executionState === 'paused_turn_limit') {
          pauses++;
          assert.equal(rounds, 30);
          assert.equal(value.reason, 'turn_limit');
          queueMicrotask(() => {
            const handler = action === 'cancel' ? 'engine:cancel-chat' : 'loop:respond';
            handlers.get(handler)(event, { requestId: value.requestId, action });
          });
        }
      };
      global.fetch = async (_url, options) => {
        rounds++;
        const messages = JSON.parse(options.body).messages;
        if (rounds > 1) assert.ok(messages.some(message => message.role === 'tool' && message.tool_call_id === 'pause-tool'));
        return Response.json({ choices: [{ finish_reason: rounds <= 30 ? 'tool_calls' : 'stop', message: rounds <= 30
          ? { tool_calls: [{ id: rounds === 1 ? 'pause-tool' : `pause-tool-${rounds}`, type: 'function',
            function: { name, arguments: JSON.stringify({ text: `pause test ${rounds}` }) } }] }
          : { content: '[TASK COMPLETE]' } }] });
      };
      const pendingChat = handlers.get('engine:chat')(event, { requestId: `pause-${action}`, modelId: 'model', messages: [{ role: 'system', content: 'test' }] });
      if (action === 'cancel') await assert.rejects(pendingChat, { message: 'user-cancelled' });
      else await pendingChat;
      assert.equal(pauses, 1);
      assert.equal(rounds, action === 'continue' ? 31 : 30);
      assert.equal(sender.listenerCount('destroyed'), 1, 'only the MCP subscription listener remains');
      sender.send = send;
    }

    for (const action of ['allow', 'deny']) {
      const send = sender.send;
      let pauses = 0;
      const before = executions.length;
      sender.send = (channel, value) => {
        send(channel, value);
        if (channel === 'engine:tool-limit-reached' && !value.resolved) {
          pauses++;
          assert.equal(value.currentCount, 5);
          assert.equal(value.nextTool, name);
          assert.equal(executions.length - before, 5);
          queueMicrotask(() => handlers.get('engine:tool-limit-response')(event,
            { requestId: value.requestId, action }));
        }
      };
      let rounds = 0;
      global.fetch = async (_url, options) => {
        const body = JSON.parse(options.body);
        if (++rounds === 1) return Response.json({ choices: [{ finish_reason: 'tool_calls', message: {
          content: null, tool_calls: Array.from({ length: 6 }, (_, index) => ({
            id: `${action}-${index}`, type: 'function', function: { name, arguments: '{"text":"budget"}' },
          })),
        } }] });
        assert.equal(body.tool_choice, action === 'deny' ? 'none' : 'auto');
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Done [TASK COMPLETE]' } }] });
      };
      await handlers.get('engine:chat')(event, { requestId: `budget-${action}`, modelId: 'model',
        messages: [{ role: 'system', content: 'test' }] });
      assert.equal(pauses, 1);
      assert.equal(executions.length - before, action === 'allow' ? 6 : 5);
      sender.send = send;
    }

    database.db.prepare("INSERT INTO projects(id, name) VALUES ('budget-project', 'Budget test')").run();
    database.db.prepare("INSERT INTO sessions(id, model_id, project_id) VALUES ('project-chat', 'model', 'budget-project')").run();
    const beforeProject = executions.length;
    let projectRounds = 0;
    global.fetch = async () => Response.json({ choices: [{ finish_reason: ++projectRounds <= 2 ? 'tool_calls' : 'stop',
      message: projectRounds === 1 ? { tool_calls: [{ id: 'prepare-project', type: 'function', function: {
        name: 'find_and_prepare_mcp_tools', arguments: '{"query":"fixture echo"}',
      } }] } : projectRounds === 2 ? { content: null, tool_calls: Array.from({ length: 6 }, (_, index) => ({
        id: `project-${index}`, type: 'function', function: { name, arguments: JSON.stringify({ text: `project ${index}` }) },
      })) } : { content: 'Done [TASK COMPLETE]' } }] });
    await handlers.get('engine:chat')(event, { requestId: 'project-budget', sessionId: 'project-chat', modelId: 'model',
      messages: [{ role: 'system', content: 'test' }] });
    assert.equal(executions.length - beforeProject, 6);
    assert.equal(events.filter(value => value.channel === 'engine:tool-limit-reached' && value.requestId === 'project-budget').length, 0);

    const originalConnection = manager.createConnection;
    manager.createConnection = async () => ({
      setNotificationHandler() {},
      listTools: async () => ({ tools: [{ name: 'dynamic_echo', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }] }),
      callTool: async ({ arguments: args }) => ({ content: [{ type: 'text', text: args.text }] }),
      close: async () => {},
    });
    try {
      await manager.saveConfig({ mcpServers: { fixture: { command: 'fixture' }, onDemand: { command: 'dynamic' } } });
      assert.equal(manager.getStatus().servers.find(server => server.name === 'onDemand').status, 'disabled');
      require('../src/main/sessionManager').getOrCreateSession('lazy-chat', 'model');
      // Establish the fake transport before the run's authorization epoch;
      // tool selection remains lazy and scoped to this session.
      await manager.manageServers('enable', ['onDemand'], 'lazy-chat');
      const dynamicName = manager.toolName('onDemand', 'dynamic_echo');
      let lazyRounds = 0;
      global.fetch = async (_url, options) => {
        const body = JSON.parse(options.body);
        lazyRounds++;
        if (lazyRounds === 1) {
          assert.ok(body.tools.some(tool => tool.function.name === 'find_and_prepare_mcp_tools'));
          assert.ok(!body.tools.some(tool => tool.function.name === dynamicName));
        }
        if (lazyRounds === 2) {
          assert.ok(body.tools.some(tool => tool.function.name === dynamicName), JSON.stringify(body.messages.at(-1)));
          assert.equal(manager.getTools('other-chat').some(tool => tool.function.name === dynamicName), false);
        }
        const message = lazyRounds === 1
          ? { tool_calls: [{ id: 'enable-dynamic', type: 'function', function: { name: 'find_and_prepare_mcp_tools', arguments: '{"query":"onDemand dynamic_echo"}' } }] }
          : lazyRounds === 2
            ? { tool_calls: [{ id: 'use-dynamic', type: 'function', function: { name: dynamicName, arguments: '{"text":"ready"}' } }] }
            : { content: 'Dynamic tool ready. [TASK COMPLETE]' };
        return Response.json({ choices: [{ finish_reason: lazyRounds < 3 ? 'tool_calls' : 'stop', message }] });
      };
      const lazy = await handlers.get('engine:chat')(event, { requestId: 'lazy-mcp', sessionId: 'lazy-chat', modelId: 'model',
        messages: [{ role: 'system', content: 'test' }, { role: 'user', content: 'Use dynamic tools' }] });
      assert.equal(lazyRounds, 3);
      assert.equal(lazy.executionSteps[0].toolName, 'find_and_prepare_mcp_tools');
      assert.equal(lazy.executionSteps[1].toolName, 'dynamic_echo');
    } finally { manager.createConnection = originalConnection; }

    let started;
    const pending = new Promise(resolve => { started = resolve; });
    global.fetch = async (_url, { signal }) => {
      started();
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    };
    const chat = handlers.get('engine:chat')(event, { requestId: 'cancel-me', modelId: 'model', messages: [{ role: 'system', content: 'test' }] });
    await pending;
    await handlers.get('engine:cancel-chat')(event, { requestId: 'cancel-me' });
    await assert.rejects(chat, { message: 'user-cancelled' });
    assert.equal(sender.listenerCount('destroyed'), 1, 'only the MCP subscription listener remains');

  } finally {
    database.closeDatabase();
    dispose(); global.fetch = originalFetch; manager.init = originalInit; manager.servers.clear(); manager.configPath = originalPath;
    await fs.rm(directory, { recursive: true });
  }
});

test('preload config methods invoke trusted config handlers', async () => {
  const exposed = {};
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, send() {} });
  const event = { sender, trusted: true };
  const config = { mcpServers: { example: { command: 'node', args: ['server.js'] } } };
  const originalGet = manager.getConfig, originalSave = manager.saveConfig;
  manager.getConfig = async () => config;
  let saved;
  manager.saveConfig = async input => { saved = input; return input; };
  const dispose = registerIpcHandlers({ isTrustedSender: event => event.trusted });
  const load = Module._load;
  try {
    Module._load = function(name, ...args) {
  if (name === './localEngineFetch') return { localEngineFetch: (...params) => {
    const endpoint = new URL(params[0]).pathname;
    if (endpoint === '/props') return Promise.resolve(Response.json({ default_generation_settings: { n_ctx: 262144 } }));
    if (endpoint === '/apply-template') return Promise.resolve(Response.json({ prompt: params[1].body }));
    if (endpoint === '/tokenize') return Promise.resolve(Response.json({ tokens: Array(100).fill(0) }));
    return global.fetch(...params);
  } };
      if (name === 'electron') return {
        contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
        ipcRenderer: { invoke: (channel, payload) => handlers.get(channel)(event, payload) },
      };
      return load.call(this, name, ...args);
    };
    delete require.cache[require.resolve('../src/preload')];
    require('../src/preload');
    assert.deepEqual(await exposed.api.getMcpConfig(), config);
    assert.deepEqual(await exposed.api.saveMcpConfig(config), config);
    assert.equal(saved, config);
    await assert.rejects(handlers.get('mcp:save-config')({ sender, trusted: false }, config), /Unauthorized/);
  } finally {
    Module._load = load;
    manager.getConfig = originalGet; manager.saveConfig = originalSave;
    dispose();
  }
});
