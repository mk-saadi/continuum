const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rag-test-'));
const originalLoad = Module._load;
const { pathToFileURL } = require('node:url');
// Redirect only the ESM embedding library; exercise the real RAG and IPC paths.
Module.register(`data:text/javascript,${encodeURIComponent(`
  export async function resolve(specifier, context, nextResolve) {
    if (specifier === '@xenova/transformers') return { url: ${JSON.stringify(pathToFileURL(path.join(__dirname, 'fixtures/transformers.mjs')).href)}, shortCircuit: true };
    return nextResolve(specifier, context);
  }
`)}`, pathToFileURL(__filename));
global.embeddingTest = { loads: 0, calls: [], failLoad: true };
const handlers = new Map();
Module._load = function(name, ...args) {
  if (name === './localEngineFetch') return {localEngineFetch:(...input)=>global.fetch(...input)};
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => root }, ipcMain: { handle: (name, fn) => handlers.set(name, fn), removeHandler: name => handlers.delete(name) } };
  return originalLoad.call(this, name, ...args);
};
const { initDatabase, closeDatabase, db } = require('../src/main/db');
const { processUploads } = require('../src/main/fileUploads');
const sessions = require('../src/main/sessionManager');
const rag = require('../src/main/ragManager');
const { getRagSettings, saveRagSettings } = require('../src/main/configManager');
function pdf(text) {
  const stream = `BT /F1 12 Tf 50 750 Td (${text}) Tj ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let data = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((body, i) => { offsets.push(Buffer.byteLength(data)); data += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = Buffer.byteLength(data);
  data += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(data);
}
(async () => {
  try {
    initDatabase();
    assert.equal(getRagSettings().embeddingPort, 8081);
    saveRagSettings({ embeddingPort: 9091, embeddingModel: 'embed', embeddingApiKey: '' });
    closeDatabase(); initDatabase();
    assert.equal(getRagSettings().embeddingPort, 9091);
    assert.throws(() => saveRagSettings({ embeddingPort: 0 }), /Invalid/);
    const chunks = rag.chunkText('a'.repeat(900));
    assert.deepEqual(chunks.map(s => s.length), [500, 450]);
    assert.equal(rag.chunkText('😀'.repeat(501))[0].length, 1000);
    assert.deepEqual(rag.chunkText(' \n '), []);
    assert.throws(() => rag.chunkText('test', 50, 50), /Invalid/);
    assert.equal(rag.cosineSimilarity([1, 0], [2, 0]), 1);
    assert.equal(rag.cosineSimilarity([1, 0], [0, 1]), 0);
    assert.throws(() => rag.cosineSimilarity([0, 0], [1, 0]), /zero/);
    assert.throws(() => rag.cosineSimilarity([1], [1, 0]), /dimensions/);
    assert.throws(() => rag.normalized([null]), /invalid/);
    const parsed = await rag.parseDocument('sample.pdf', pdf('PDF offline document text'));
    assert.match(parsed, /PDF offline document text/);
    assert.equal((await rag.parseDocument('blank.pdf', pdf(''))).trim(), '');
    const source = path.join(root, 'guide.txt');
    fs.writeFileSync(source, 'alpha '.repeat(150));
    const other = path.join(root, 'other.csv'); fs.writeFileSync(other, 'beta,private\n1,2');
    const markdown = path.join(root, 'readme.md'); fs.writeFileSync(markdown, '# markdown');
    const pdfFile = path.join(root, 'guide.pdf'); fs.writeFileSync(pdfFile, pdf('PDF offline document text'));
    const files = await processUploads([source, other, markdown, pdfFile]);
    let calls = 0;
    const embedder = { modelKey: 'test:embed', embed: async text => { calls++; return text.includes('alpha') ? [1, 0] : [0, 1]; } };
    const progress = [];
    await rag.indexDocuments(files, { embedder, onProgress: value => progress.push(value) });
    assert.ok(progress.some(p => p.stage === 'Indexing' && p.total > 1));
    assert.ok(progress.some(p => p.fileName === 'guide.pdf' && p.stage === 'Indexed'));
    const count = calls;
    const cachedProgress = [];
    await rag.indexDocuments(files, { embedder, onProgress: value => cachedProgress.push(value) });
    assert.deepEqual(cachedProgress, []);
    assert.equal(calls, count);
    const matches = rag.findRelevantChunks([1, 0], 3, { filePaths: [files[0].file_path], modelKey: embedder.modelKey });
    assert.ok(matches.length > 0 && matches.every(row => row.file_name === 'guide.txt' && row.score === 1));
    assert.deepEqual(rag.findRelevantChunks([1, 0]), []);
    assert.deepEqual(rag.findRelevantChunks([1, 0], 3, { filePaths: [files[0].file_path], modelKey: 'different' }), []);
    sessions.getOrCreateSession('a', 'chat');
    const saved = sessions.saveMessage('a', 'user', 'alpha?', [files[0]]);
    sessions.getOrCreateSession('b', 'chat');
    sessions.saveMessage('b', 'user', 'beta?', await require('../src/main/attachmentStore').stage(
      [{ nativePath: other }], { sessionId: 'b' }));
    const retrievalProgress = [];
    assert.ok((await rag.retrieveContext('a', 'alpha?', { embedder, onProgress: value => retrievalProgress.push(value) })).every(row => row.file_name === 'guide.txt'));
    assert.deepEqual(retrievalProgress, []);
    const branch = sessions.branchChat('a', saved.id);
    assert.ok((await rag.retrieveContext(branch.sessionId, 'alpha?', { embedder })).length);
    sessions.deleteMessage('a', saved.id);
    assert.deepEqual(await rag.retrieveContext('a', 'alpha?', { embedder }), []);
    const before = db.prepare('SELECT COUNT(*) AS n FROM document_chunks').get().n;
    fs.writeFileSync(files[0].file_path, 'changed '.repeat(200));
    let n = 0;
    await assert.rejects(rag.indexDocuments([files[0]], { embedder: { ...embedder, embed: async () => { if (++n === 2) throw new Error('offline'); return [1, 0]; } } }), /offline/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM document_chunks').get().n, before);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(rag.indexDocuments([files[0]], { embedder, signal: controller.signal }), { name: 'AbortError' });
    await assert.rejects(rag.indexDocuments([{ file_path: source, mime_type: 'text/plain' }], { embedder }), /Invalid managed/);
    const client = await rag.createEmbedder();
    await assert.rejects(client.embed('retry'), /model load failed/);
    const [firstVector, secondVector] = await Promise.all([client.embed('query'), client.embed('second query')]);
    assert.deepEqual(firstVector, [0.6, 0.8]);
    assert.deepEqual(secondVector, [0.6, 0.8]);
    assert.equal(global.embeddingTest.loads, 2); // One failure, one shared retry.
    assert.deepEqual(global.embeddingTest.options, { quantized: true });
    assert.equal(global.embeddingTest.model, 'Xenova/all-MiniLM-L6-v2');
    assert.equal(global.embeddingTest.task, 'feature-extraction');
    assert.equal(global.embeddingTest.cacheDir, path.join(root, 'App_Data', 'embedding-models'));
    assert.ok(client.modelKey.startsWith('transformers:Xenova/all-MiniLM-L6-v2:'));
    assert.deepEqual(global.embeddingTest.calls[0].options, { pooling: 'mean', normalize: true });
    const abortDuring = new AbortController();
    const cancelled = await rag.createEmbedder({ signal: abortDuring.signal });
    global.embeddingTest.duringInference = () => abortDuring.abort();
    await assert.rejects(cancelled.embed('cancel'), { name: 'AbortError' });
    global.embeddingTest.duringInference = null;
    await assert.rejects(rag.createEmbedder({ signal: controller.signal }), { name: 'AbortError' });
    const { EventEmitter } = require('node:events');
    const manager = require('../src/main/mcpManager');
    const originalInit = manager.init, originalFetch = global.fetch;
    manager.init = async () => {};
    const events = [];
    const sender = new EventEmitter(); sender.isDestroyed = () => false;
    sender.send = (_channel, value) => events.push(value);
    const { registerIpcHandlers } = require('../src/main/ipcHandlers');
    const dispose = registerIpcHandlers({ isTrustedSender: event => event.trusted, getEngineConfig: () => ({ port: 8080 }) });
    const prompts = [];
    global.fetch = async (url, options) => {
      assert.ok(url.endsWith('/v1/chat/completions'), 'RAG must not make embedding HTTP requests');
      const payload = JSON.parse(options.body);
      const excerpts = payload.messages.filter(m => m.content?.includes('Context from attached documents:'));
      if (prompts.length === 2) {
        assert.equal(excerpts.length, 0);
        assert.doesNotMatch(JSON.stringify(payload.messages), /beta,private/);
        assert.match(payload.messages.at(-1).content, /Unavailable attachment.*other.csv/);
        prompts.push(payload.messages);
        return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'File missing' } }] });
      }
      assert.equal(excerpts.length, prompts.length + 1);
      for (const excerpt of excerpts) {
        assert.equal(excerpt.role, 'user');
        assert.match(excerpt.content, /beta,private/);
      }
      if (prompts.length) assert.deepEqual(payload.messages.slice(0, prompts[0].length), prompts[0]);
      prompts.push(payload.messages);
      assert.doesNotMatch(JSON.stringify(payload.messages), /changed changed|alpha alpha/);
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'CSV answer' } }] });
    };
    try {
      await assert.rejects(handlers.get('rag:index')({ trusted: false, sender }, { requestId: 'bad', attachments: [files[1]] }), /Unauthorized/);
      const [authorizedDocument] = await require('../src/main/attachmentStore').stage([{nativePath:files[1].file_path}],{sessionId:'b'});
      await handlers.get('rag:index')({ trusted: true, sender }, { requestId: 'index', sessionId:'b', attachments: [authorizedDocument] });
      assert.ok(events.some(event => event.requestId === 'index' && event.type === 'indexing' && event.stage === 'Indexed'));
      // Simulate a checkpoint that moved the CSV out of inline history.
      require('../src/main/toolProfiles').saveSelection('b', 'full');
      db.prepare("UPDATE messages SET archived=1 WHERE session_id='b'").run();
      db.prepare("INSERT INTO session_summaries(session_id,summary_text) VALUES ('b','Earlier work')").run();
      for (const question of ['beta?', 'and now?']) {
        sessions.saveMessage('b', 'user', question);
        const result = await handlers.get('engine:chat')({ trusted: true, sender }, {
          requestId: 'chat' + prompts.length, sessionId: 'b', modelId: 'chat',
          messages: [{ role: 'system', content: 'Rules' }, { role: 'user', content: question }],
        });
        assert.equal(result.text, 'CSV answer');
      }
      fs.unlinkSync(other);
      sessions.saveMessage('b', 'user', 'can you check again?');
      const missing = await handlers.get('engine:chat')({ trusted: true, sender }, {
        requestId: 'missing', sessionId: 'b', modelId: 'chat',
        messages: [{ role: 'system', content: 'Rules' }, { role: 'user', content: 'can you check again?' }],
      });
      assert.equal(missing.text, 'File missing');
      assert.equal(prompts.length, 3);
      assert.equal(sender.listenerCount('destroyed'), 0);
    } finally { dispose(); manager.init = originalInit; global.fetch = originalFetch; }
    // Multiple uploads per turn, with both inline and retrieved documents.
    const store = require('../src/main/attachmentStore');
    const builder = require('../src/main/promptBuilder');
    const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
    const sessionId = 'multi-doc', modelId = 'fixture.basalt';
    sessions.getOrCreateSession(sessionId, modelId);
    require('../src/main/toolProfiles').saveSelection(sessionId, 'full');
    const secondPdf = path.join(root, 'second.pdf');
    fs.writeFileSync(secondPdf, pdf('Second PDF contents'));
    const sent = [];
    for (const files of [[pdfFile, markdown], [secondPdf, source], [], []]) {
      if (sent.length === 3) fs.unlinkSync(pdfFile);
      const attachments = await store.stage(files.map(nativePath => ({ nativePath })), { sessionId });
      await store.withSnapshots(sessionId, attachments, async () => {
        sessions.saveMessage(sessionId, 'user', 'question ' + sent.length, attachments);
        const answer = await runMemoryChat({
          baseUrl: 'http://localhost', modelId,
          messages: builder.rebuildChatMessages({ sessionId, modelId, localHistory: true }),
          promptContinuity: require('../src/main/promptContinuity').continuity(sessionId, 'basalt', modelId),
          getTemporalContext: () => ({ role: 'system', temporalContext: true, content: 'fixed' }),
          retrieveDocuments: (question, inlineVersions, onScope) =>
            rag.retrieveContext(sessionId, question, { inlineVersions, onScope, embedder }),
          fetchImpl: async (_, options) => {
            const messages = JSON.parse(options.body).messages;
            const previous = sent.at(-1);
            if (previous && sent.length < 3) assert.deepEqual(messages.slice(0, previous.length), previous);
            sent.push(messages);
            return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Answer' } }] });
          },
        });
        sessions.saveMessage(sessionId, 'assistant', answer, [], null, null, null, null, { modelId });
      });
    }
    assert.match(JSON.stringify(sent[0]), /PDF offline document text/);
    assert.match(JSON.stringify(sent[1]), /Second PDF contents/);
    assert.match(JSON.stringify(sent[3]), /Unavailable attachment/);
    assert.doesNotMatch(JSON.stringify(sent[3]), /PDF offline document text/);
    assert.match(sent[3].findLast(m => m.content?.includes('Context from attached documents:')).content, /Second PDF contents/);
    console.log('PDF/TXT/MD/CSV parsing, chunking, local pipeline initialization, retry, pooling, persistence, cache, scoped retrieval, branches, cancellation, and atomic failure passed.');
  } finally { closeDatabase(); Module._load = originalLoad; delete global.embeddingTest; fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
