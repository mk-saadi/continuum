// ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron tests/attachments.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-attachments-'));
const userData = path.join(directory, 'profile');
const handlers = new Map();
const originalLoad = Module._load;
Module._load = function (name, ...args) {
  if (name === './modelCapabilities' && args[0]?.filename.endsWith('/attachmentAccess.js')) return {queryCapabilities: async () => ({image:true})};
  if (name === 'electron') return {
    app: { isReady: () => true, getPath: () => userData },
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler), removeHandler: (channel) => handlers.delete(channel) },
  };
  return originalLoad.call(this, name, ...args);
};
const { db, initDatabase, closeDatabase } = require('../src/main/db');
const sessions = require('../src/main/sessionManager');
const { processUploads } = require('../src/main/fileUploads');
const { prepareChatMessages, messageForModel } = require('../src/main/promptBuilder');
const { registerIpcHandlers } = require('../src/main/ipcHandlers');
(async () => {
 try {
  initDatabase();
  require('../src/main/capabilityOverrides').saveOverrides({type:'local',modelId:'/fixture-model.gguf'},{image:true});
  const image = path.join(directory, 'image.PNG');
  const text = path.join(directory, 'notes.txt');
  const markdown = path.join(directory, 'plan.md');
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  fs.writeFileSync(image, bytes); fs.writeFileSync(text, 'Attachment text'); fs.writeFileSync(markdown, '# Project plan');
  const dispose = registerIpcHandlers({getEngineConfig: () => ({modelPath:'/fixture-model.gguf',port:8080}), isTrustedSender: (event) => event.trusted === true});
  await assert.rejects(handlers.get('file:process-uploads')({trusted: false}, [image]), /Unauthorized/);
  await assert.rejects(handlers.get('file:process-uploads')({trusted: true}, [image, text, markdown, image]), /paths are not attachment authorization/);
  const attachments = await processUploads([image, text, markdown, image]);
  assert.equal(attachments.length, 4);
  assert.equal(new Set(attachments.map(a => a.file_path)).size, 4);
  assert.equal(attachments[0].mime_type, 'image/png');
  for (const attachment of attachments) assert.equal(path.dirname(attachment.file_path), path.join(userData, 'App_Data', 'attachments'));
  assert.deepEqual(fs.readFileSync(attachments[0].file_path), bytes);
  assert.deepEqual(fs.readFileSync(image), bytes);

  // Legacy JPEG byte envelopes remain compatible; new envelopes retain source formats.
  const { JPEG_BASE64 } = await import('./fixtures/visionImages.mjs');
  const jpegBytes = Buffer.from(JPEG_BASE64, 'base64');
  const dataUrl = `data:image/jpeg;base64,${jpegBytes.toString('base64')}`;
  const optimized = [...await handlers.get('file:process-uploads')({trusted: true}, [{name: 'optimized.jpg', dataUrl}]), ...await processUploads([text])];
  assert.equal(optimized[0].mime_type, 'image/jpeg');
  assert.deepEqual(fs.readFileSync(optimized[0].file_path), jpegBytes);
  assert.equal(optimized[1].mime_type, 'text/plain');
  await assert.rejects(processUploads([{name: 'bad.jpg', dataUrl: 'data:image/jpeg;base64,aGVsbG8='}]), /Invalid image attachment|could not be safely decoded/);
  await assert.rejects(processUploads([{name: 'bad.png', dataUrl: 'data:image/png;base64,AAAA'}]), /could not be safely decoded/);

  const prompt = prepareChatMessages({sessionId: 'vision', modelId: 'model', userText: '', attachments});
  const parts = prompt.findLast(message => message.role === 'user').content;
  assert.equal(parts[0].type, 'text');
  assert.match(parts[0].text, /Attached File: notes.txt/); assert.match(parts[0].text, /plan.md/);
  assert.match(parts[0].text, /Attachment text/);
  assert.match(parts[0].text, /# Project plan/);
  assert.ok(!parts[0].text.includes(attachments[0].file_path));
  assert.match(parts[0].text, /attachment_id/);
  assert.equal(parts.filter(p => p.type === 'image_url').length, 2);
  assert.equal(parts[1].image_url.url, `data:image/png;base64,${bytes.toString('base64')}`);
  const original = sessions.loadSession('vision').messages[0];
  assert.equal(original.attachments.length, 4);
  sessions.saveMessage('vision', 'assistant', 'A picture');
  const next = prepareChatMessages({sessionId: 'vision', modelId: 'model', userText: 'Follow up'});
  const historical = next.find(message => message.role === 'user').content;
  assert.equal(typeof historical, 'string');
  assert.match(historical, /Historical image pixels are not included/);
  assert.match(historical, /Attachment text/);
  assert.match(historical, /attachment_id/);
  const edited = sessions.editMessage(original.id, 'Describe again');
  assert.equal(edited.length, 1); assert.equal(edited[0].attachments.length, 4);
  const regenerated = prepareChatMessages({sessionId: 'vision', modelId: 'model', userText: 'Describe again', regenerate: true});
  assert.equal(regenerated.find(message => message.role === 'user').content[1].image_url.url, parts[1].image_url.url);
  assert.equal(sessions.loadSession('vision').messages.length, 1);

  const plain = prepareChatMessages({sessionId: 'text', modelId: 'model', userText: 'Read this', attachments: [attachments[1]]});
  const plainMessage = plain.findLast(message => message.role === 'user').content;
  assert.equal(typeof plainMessage, 'string');
  assert.match(plainMessage, /Attached File: notes.txt[\s\S]*Attachment text[\s\S]*User Prompt: Read this/);
  assert.throws(() => sessions.saveMessage('text', 'user', 'bad', [{file_path: text, mime_type: 'text/plain'}]), /Invalid managed/);
  assert.throws(() => sessions.saveMessage('text', 'user', 'bad', [{...attachments[0], mime_type: 'text/plain'}]), /Invalid managed/);
  assert.equal(sessions.loadSession('text').messages.length, 1);

  const beforeFailedInsert = db.prepare('SELECT COUNT(*) AS n FROM message_attachments').get().n;
  db.prepare("CREATE TRIGGER fail_attachment BEFORE INSERT ON message_attachments WHEN NEW.mime_type = 'text/plain' BEGIN SELECT RAISE(ABORT, 'test attachment failure'); END;").run();
  assert.throws(() => sessions.saveMessage('text', 'user', 'roll back', attachments), /test attachment failure/);
  assert.equal(sessions.loadSession('text').messages.length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM message_attachments').get().n, beforeFailedInsert);
  db.prepare('DROP TRIGGER fail_attachment').run();

  // Current text projection, Unicode and fences (unrelated to image conversion).
  for (const [name, raw, inline] of [
    ['data.json', '{"hello":"世界"}', true],
    ['script.js', 'console.log("hello");', true],
    ['script.py', 'print("hello")', true],
    ['table.csv', 'name,value\nhello,1', true],
    ['fences.md', '```js\nhello\n```', true],
    ['below.txt', 'a'.repeat(50 * 1024 - 1), true],
    ['limit.txt', 'a'.repeat(50 * 1024), true],
    ['unicode.txt', 'é'.repeat(26 * 1024), true],
  ]) {
    const source = path.join(directory, name);
    fs.writeFileSync(source, raw);
    const uploaded = await processUploads([source]);
    const result = messageForModel({role: 'user', content: 'Read it', attachments: uploaded}).content;
    assert.ok(result.includes(`[Attached File: ${name}]`));
    assert.ok(result.endsWith('User Prompt: Read it'));
    if (inline) assert.ok(result.includes(raw));
    else {
      assert.ok(!result.includes(uploaded[0].file_path));
      assert.match(result, /Attachment access:/);
      assert.ok(!result.includes(raw));
    }
    if (name === 'fences.md') assert.ok(result.includes('\n````\n' + raw + '\n````\n'));
  }

  const invalidPdf = path.join(directory, 'invalid.pdf');
  fs.writeFileSync(invalidPdf, '%PDF-binary-placeholder');
  await assert.rejects(processUploads([invalidPdf]));

  // A missing legacy image must not block a follow-up or remove its siblings.
  fs.unlinkSync(attachments[0].file_path);
  const continued = prepareChatMessages({sessionId: 'vision', modelId: 'model', userText: 'continue'});
  const prior = continued.find(m => m.role === 'user');
  assert.match(prior.content, /Unavailable attachment/);
  assert.match(prior.content, /Attachment text/);
  assert.equal(sessions.loadSession('vision').messages.length, 2);
  assert.throws(() => sessions.saveMessage('vision', 'user', 'invalid upload', [attachments[0]]), /ENOENT/);
  await assert.rejects(processUploads([path.join(directory, 'no.exe')]), /Supported formats/);
  await assert.rejects(processUploads(Array(11).fill(text)), /at most 10/);
  const before = fs.readdirSync(path.join(userData, 'App_Data', 'attachments')).sort();
  const copy = fs.promises.copyFile;
  let copies = 0;
  try {
   fs.promises.copyFile = async (...args) => { if (++copies === 2) throw new Error('Copy failure'); return copy(...args); };
   await assert.rejects(processUploads([text, markdown]), /Copy failure/);
  } finally { fs.promises.copyFile = copy; }
  assert.deepEqual(fs.readdirSync(path.join(userData, 'App_Data', 'attachments')).sort(), before);
  sessions.deleteSession('vision');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM message_attachments').get().n, 1);
  dispose();
  console.log('Attachment IPC, copying, rollback, persistence, multimodal prompts, loading, and regeneration checks passed.');
 } finally {
  closeDatabase(); Module._load = originalLoad; fs.rmSync(directory, {recursive: true, force: true});
 }
})().catch(error => { console.error(error); process.exitCode = 1; });
