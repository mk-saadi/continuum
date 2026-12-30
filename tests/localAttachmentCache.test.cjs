// ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/localAttachmentCache.test.cjs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'local-attachment-cache-'));
const load = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => directory }, BrowserWindow: { getAllWindows: () => [] } };
  return load.call(this, name, ...args);
};
const database = require('../src/main/db');
database.initDatabase(directory);
const builder = require('../src/main/promptBuilder'), sessions = require('../src/main/sessionManager');
const store = require('../src/main/attachmentStore'), rag = require('../src/main/ragManager');
test.after(() => { database.closeDatabase(); Module._load = load; fs.rmSync(directory, { recursive: true, force: true }); });

test('complete attachment once, no retrieval, stable next user request including reasoning', async () => {
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const sessionId = 'complete', modelId = 'fixture.basalt';
  sessions.getOrCreateSession(sessionId, modelId);
  const nativePath = path.join(directory, 'book.txt');
  const raw = 'paragraph\n'.repeat(23000);
  fs.writeFileSync(nativePath, raw);
  const attachments = await store.stage([{ nativePath }], { sessionId, keepCopy: false });
  const options = { sessionId, modelId, contextWindowLimit: 307200, localHistory: true };
  const requests = [];
  for (const userText of ['Read this', 'Next question', 'Last question']) {
    builder.prepareChatMessages({ ...options, userText, attachments: requests.length ? [] : attachments });
    const messages = builder.rebuildChatMessages(options);
    const boundary = history => builder.refreshProfilePrompt(history, options);
    let steps;
    const answer = await runMemoryChat({ modelId, baseUrl: 'http://localhost', messages: boundary(messages),
      getTemporalContext: () => ({ role: 'system', temporalContext: true, content: 'Initial time' }),
      onRequestBoundary: boundary, refreshMemoryContext: () => 'Stable notes',
      getExecutionEnvironment: () => ({ role: 'system', workspaceExecutionEnvironment: true, content: 'ENV' }),
      retrieveDocuments: (question, inlineVersions) => {
        assert.equal(question, userText);
        return rag.retrieveContext(sessionId, question, { inlineVersions, embedder: { embed: () => assert.fail('duplicate retrieval') } });
      },
      onExecutionSteps: value => { steps = value; },
      fetchImpl: async (_, opts) => {
        const body = JSON.parse(opts.body);
        const prompt = body.messages.map(m => m.content).join(' ');
        assert.equal(prompt.split(raw).length, 2);
        assert.match(prompt, /Complete file contents/);
        const previous = requests.at(-1);
        if (previous) {
          assert.deepEqual(body.messages.slice(0, previous.length), previous);
          assert.equal(body.messages.at(-2).reasoning_content, 'Reasoning');
        }
        requests.push(body.messages);
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Answer', reasoning_content: 'Reasoning' } }] });
      } });
    sessions.saveMessage(sessionId, 'assistant', answer, [], null, null, null, null, { modelId }, steps);
  }
  assert.equal(requests.length, 3);
  const partial = builder.rebuildChatMessages({ ...options, contextWindowLimit: 20000 }).find(m => m.role === 'user');
  assert.match(partial.content, /Partial attachment.*start_line=1601/);
  assert.deepEqual(partial.inlineVersions, []);
  const original = global.fetch;
  try {
    let attempts = 0;
    global.fetch = async () => ++attempts === 1 ? new Response('Loading', { status: 503 })
      : Response.json({ tokens: Array(51000).fill(1) });
    const attachmentTokens = await builder.measureAttachmentTokens(sessions.getActiveMessages(sessionId),
      { modelId, port: 9999, contextWindowLimit: 75309 });
    const measured = builder.rebuildChatMessages({ ...options, contextWindowLimit: 75309, attachmentTokens });
    assert.equal(attempts, 2);
    assert.ok(measured.find(m => m.role === 'user').content.includes(raw));
  } finally { global.fetch = original; }
});

test('local grouped calls and reasoning survive reconstruction without entering cloud messages', async () => {
  const { sanitizeChatMessages } = await import('../src/lib/memoryChat.mjs');
  const row = { model_id: 'local', role: 'assistant', content: 'ReadyDone', executionSteps: [
    { type: 'thought', content: 'before', durationMs: 1 },
    { type: 'text', content: 'Ready', startOffset: 0, endOffset: 5 },
    ...['a', 'b'].map(id => ({ id, type: 'tool_call', status: 'complete', localRound: 1, toolName: 'read', args: {}, result: 'ok' })),
    { type: 'thought', content: 'after', durationMs: 1 },
  ] };
  const history = builder.messagesForModel([row], { localHistory: true, modelId: 'local' });
  const wire = sanitizeChatMessages(history, undefined, { localHistory: true });
  assert.deepEqual(wire.map(m => m.role), ['assistant', 'tool', 'tool', 'assistant']);
  assert.deepEqual(wire[0].tool_calls.map(c => c.id), ['a','b']);
  assert.equal(wire[0].reasoning_content, 'before');
  assert.equal(wire.at(-1).reasoning_content, 'after');
  assert.doesNotMatch(JSON.stringify(sanitizeChatMessages(history)), /before|after/);
  assert.doesNotMatch(JSON.stringify(builder.messagesForModel([row], { localHistory: true, modelId: 'other' })), /before|after/);
});
