'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { continuity } = require('../src/main/promptContinuity');
const { assistantHistory } = require('../src/main/toolHistory');

test('cache loss distinguishes schemas, changes in history and engine misses without logging content', () => {
  const monitor = continuity('test', 'provider', 'model');
  const payload = { messages: [{ role: 'user', content: 'private' }] };
  const send = cachedTokens => monitor.observe(payload, { promptTokens: 10000, cachedTokens });
  assert.equal(send(0), undefined);
  assert.equal(send(null).regression, false);
  assert.equal(send(9800).regression, false);
  const warn = console.warn, logs = [];
  try {
    console.warn = (...args) => logs.push(args);
    assert.equal(send(0).change, 'prefix-intact');
    payload.tools = [{ name: 'private' }];
    assert.equal(send(12).change, 'tools');
    payload.messages[0].content += ' change';
    assert.equal(send(0).index, 0);
    assert.equal(logs.length, 3);
    assert.doesNotMatch(JSON.stringify(logs), /private/);
  } finally { console.warn = warn; }
});

for (const cloud of [false, true]) test('tool replay and late context stay in order, cloud=' + cloud, async () => {
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const modelId = 'test-' + cloud;
  const context = () => continuity('chat', 'test', modelId);
  const rows = [{ role: 'system', content: 'Core' }, { role: 'user', content: 'First' }];
  const bodies = [];
  let steps, note = '';
  const run = () => runMemoryChat({ cloud, modelId, baseUrl: 'http://localhost', messages: rows,
    promptContinuity: context(), refreshMemoryContext: () => [...(bodies.length ? ['B','stable'] : ['stable','B']), note].filter(Boolean),
    getTemporalContext: () => ({ role: 'system', temporalContext: true, content: 'frozen' }),
    onExecutionSteps: value => { steps = value; },
    guardToolContent: s => s.slice(0, 64),
    chatTools: [{ type: 'function', function: { name: 'execute_command', parameters: { type: 'object' } } }],
    executeTool: async () => { note = 'new context'; return 'data'.repeat(150); },
    fetchImpl: async (_, options) => {
      bodies.push(JSON.parse(options.body).messages);
      return Response.json({ choices: [bodies.length === 1 ? {
        finish_reason: 'tool_calls', message: { tool_calls: ['a','b'].map(id => ({
          id, type: 'function', function: { name: 'execute_command', arguments: '{  }' },
        })) },
      } : { finish_reason: 'stop', message: { content: 'Done' } }] });
    },
  });
  const answer = await run();
  assert.equal(bodies[1].at(-1).content, 'new context');
  rows.push(...assistantHistory({ content: answer, executionSteps: steps }, { local: !cloud }), { role: 'user', content: 'Again' });
  await run();
  for (let i = 1; i < bodies.length; i++)
    assert.deepEqual(bodies[i].slice(0, bodies[i-1].length), bodies[i-1]);
  assert.equal(bodies[2].filter(m => m.role === 'tool').length, 2);
  note = 'replacement';
  await run();
  assert.equal(bodies.at(-1).at(-1).content, 'replacement');
  assert.ok(!bodies.at(-1).some(m => m.content === 'new context'));
});

test('cache loss reports type-only first difference without logging content', () => {
  const monitor = continuity('type-diff', 'provider', 'model');
  const secret = 'secret-token-xyz';
  const warn = console.warn, logs = [];
  try {
    console.warn = (...args) => logs.push(args);
    assert.equal(monitor.observe({ messages: [{ role: 'user', content: [{ type: 'text', text: secret }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + secret } }] }] }, { promptTokens: 10000, cachedTokens: 0 }), undefined);
    const report = monitor.observe({ messages: [{ role: 'assistant', content: secret, tool_calls: [{ id: 'call-secret', type: 'function', function: { name: 'read', arguments: '{}' } }] }] }, { promptTokens: 10000, cachedTokens: 0 });
    assert.equal(report.change, 'user');
    assert.equal(report.index, 0);
    assert.deepEqual(report.firstDiffPrev, { role: 'user', kind: 'none', hasAttachment: true, hasToolCalls: false, hasToolCallId: false, isDynamic: false, historicalSnapshot: false });
    assert.deepEqual(report.firstDiffCurr, { role: 'assistant', kind: 'none', hasAttachment: false, hasToolCalls: true, hasToolCallId: false, isDynamic: false, historicalSnapshot: false });
    assert.equal(report.messageCountDelta, 0);
    // A pure append keeps the previous prefix intact; observe() scans only
    // the previous array, so the new message is reported as a count delta.
    const appended = monitor.observe({ messages: [{ role: 'assistant', content: secret, tool_calls: [{ id: 'call-secret', type: 'function', function: { name: 'read', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'call-secret', content: secret }] }, { promptTokens: 10000, cachedTokens: 0 });
    assert.equal(appended.change, 'prefix-intact');
    assert.equal(appended.index, -1);
    assert.equal(appended.firstDiffPrev, null);
    assert.equal(appended.messageCountDelta, 1);
    const truncated = monitor.observe({ messages: [{ role: 'assistant', content: secret, tool_calls: [{ id: 'call-secret', type: 'function', function: { name: 'read', arguments: '{}' } }] }] }, { promptTokens: 10000, cachedTokens: 0 });
    assert.equal(truncated.index, 1);
    assert.deepEqual(truncated.firstDiffPrev, { role: 'tool', kind: 'none', hasAttachment: false, hasToolCalls: false, hasToolCallId: true, isDynamic: false, historicalSnapshot: false });
    assert.equal(truncated.firstDiffCurr, 'missing');
    assert.equal(truncated.messageCountDelta, -1);
    const intact = monitor.observe({ messages: [{ role: 'assistant', content: secret, tool_calls: [{ id: 'call-secret', type: 'function', function: { name: 'read', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'call-secret', content: secret }] }, { promptTokens: 10000, cachedTokens: 0 });
    assert.equal(intact.change, 'prefix-intact');
    assert.equal(intact.firstDiffPrev, null);
    assert.equal(intact.messageCountDelta, 1);
    assert.doesNotMatch(JSON.stringify(logs), /secret-token|call-secret/);
  } finally { console.warn = warn; }
});

test('nested execution evidence never creates extra model calls', () => {
  const row = { content: 'ok', executionSteps: [
    { id: 'outer', type: 'tool_call', status: 'complete', toolName: 'execute_code', result: 'ok' },
    { id: 'inner', parentToolCallId: 'outer', type: 'tool_call', status: 'complete', toolName: 'read_project_file', result: 'internal only' },
  ] };
  assert.deepEqual(assistantHistory(row).map(m => m.role), ['assistant', 'tool', 'assistant']);
});

test('native result identity does not transfer to edits, other models or sessions', () => {
  const current = continuity('chat', 'local', 'one');
  const result = { content_hash: 'sha256:' + 'a'.repeat(64) };
  current.rememberTool({ id: 'a', toolName: 'read_project_file', result }, 'read_project_file');
  const message = { tool_call_id: 'a', content: JSON.stringify(result) };
  assert.equal(current.tool(message).nativeTool, 'read_project_file');
  assert.equal(continuity('elsewhere', 'local', 'one').tool(message), undefined);
  assert.equal(continuity('chat', 'local', 'two').tool(message), undefined);
  assert.equal(current.tool({ ...message, content: 'changed' }), undefined);
});

test('plan revisions, memory churn and crew changes keep every earlier message until revoked', () => {
  const ctx = continuity('journal', 'basalt', 'm');
  const base = [{ role: 'user', content: 'task' }];
  const note = content => ({ role: 'system', sessionNotes: true, content });
  const make = (version, memory = true, env = 'read') => {
    const history = [...base];
    ctx.place(history, [
      ['plan', { role: 'system', workspacePlan: true, content: 'step ' + version }],
      ['environment', note(env)],
      ['crew', note('members ' + version)],
      ...(memory ? [['memory', { ...note('cobalt'), memoryId: 2 }]] : []),
    ]);
    return history;
  };
  let previous = [];
  for (const version of [1,2,3,2]) {
    const history = make(version);
    assert.deepEqual(history.slice(0, previous.length).map(m => m.content), previous);
    assert.equal(history.filter(m => m.workspacePlan).length, 1);
    assert.equal(history.filter(m => m.content === 'cobalt').length, 1);
    previous = history.map(m => m.content);
    base.push({ role: 'assistant', tool_calls: [{ id: String(base.length), function: { name: 'read', arguments: '{}' } }] },
      { role: 'tool', content: 'result', tool_call_id: String(base.length) });
  }
  assert.ok(ctx.hasMemory(2, 'cobalt'));
  assert.ok(!ctx.hasMemory(2, 'edited'));
  assert.doesNotMatch(JSON.stringify(make(4, false, 'blocked')), /cobalt|"content":"read"/);
  base[0] = { role: 'user', content: 'branch' };
  assert.doesNotMatch(JSON.stringify(make(5, false)), /step 4|members 4/);
  ctx.resetContext();
  assert.doesNotMatch(JSON.stringify(make(6, false)), /step 5|members 5/);
});

test('replay of a guarded batch includes failure observations in chronological order', () => {
  const ctx = continuity('guard', 'llama.cpp', 'm');
  const message = { role: 'tool', tool_call_id: 'last', content: 'guarded' };
  ctx.rememberTool({ id: 'last', result: 'failure', toolName: 'read' }, 'read', message);
  ctx.rememberNotices(message, [{ content: 'counts' }, { content: 'loop' }]);
  const again = continuity('guard', 'llama.cpp', 'm');
  assert.deepEqual(again.tool({ ...message, content: 'failure' }).notices, ['counts','loop']);
  assert.equal(again.tool({ ...message, content: 'different' }), undefined);
});

test('summary prefix probes compare rendered tokens without replacing the ordinary baseline', () => {
  const ctx = continuity('rendered', 'basalt', 'model');
  const keys = Symbol.for('continuum.renderedBlocks');
  const original = { [keys]: ['first', 'second'] };
  ctx.rendered(original);
  assert.deepEqual(ctx.rendered({ [keys]: ['first', 'changed'] }, true),
    { matchedPrefixFloor: 512, previousFullBlocks: 2 });
  assert.equal(ctx.rendered(original).matchedPrefixFloor, 1024);
  ctx.resetContext();
  assert.ok(!ctx.rendered(original));
});

test('surface changes append once and compaction keeps only the active preference', () => {
  const history = [], c = continuity('surface', 'local', 'model');
  let last = [];
  for (const [surface, count] of [['main',0],['floating',1],['floating',1],['main',2],['floating',3]]) {
    history.push({role:'user', content:'Question '+history.length});
    const request = [...history];
    c.place(request, [['responseSurface', c.responsePreference(surface)]]);
    assert.deepEqual(request.slice(0,last.length).map(m=>m.content),last.map(m=>m.content));
    assert.equal(request.filter(m=>m.sessionNotes).length,count);
    last = request;
    history.push({role:'assistant', content:'Answer'});
  }
  c.resetContext();
  const next = [{role:'user',content:'Continue'}];
  c.place(next,[['responseSurface',c.responsePreference('floating')]]);
  assert.equal(next.length,2);
  assert.match(next.at(-1).content,/compact floating/);
});

for (const cloud of [false,true]) test('only a send from a different surface appends a preference, cloud='+cloud, async () => {
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const rows = [{role:'system',content:'Core'}];
  let previous = [];
  for (const [surface, count] of [['main',0],['floating',1],['floating',1],['main',2],['main',2]]) {
    rows.push({role:'user',content:'Send '+rows.length});
    const answer = await runMemoryChat({
      modelId:'mode', baseUrl:'http://localhost', cloud, messages:rows,
      promptContinuity:continuity('switch',cloud?'cloud':'local','mode'),
      refreshMemoryContext:(_,c)=>[c.responsePreference(surface)].filter(Boolean),
      fetchImpl:async (_,options)=>{
        const {messages} = JSON.parse(options.body);
        assert.deepEqual(messages.slice(0,previous.length),previous);
        const notices = messages.filter(m=>m.content.includes('[Response preference.'));
        assert.equal(notices.length,count);
        if (count) assert.match(notices.at(-1).content,surface==='main'?/normal response length/:/compact floating/);
        previous = messages;
        return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'Answer'}}]});
      }
    });
    rows.push({role:'assistant',content:answer});
  }
});

test('local retrieval survives a new question at wire index 41 and expires with its sources', async () => {
  const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
  const rows = [{ role: 'system', content: 'Core' },
    ...Array.from({ length: 39 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'turn ' + i }))];
  const requests = [];
  let sources = ['version-one'];
  const run = () => runMemoryChat({
    modelId: 'local', baseUrl: 'http://localhost', messages: rows,
    promptContinuity: continuity('retrieval', 'basalt', 'local'),
    getTemporalContext: () => ({ role: 'system', temporalContext: true, content: 'fixed' }),
    refreshMemoryContext: () => sources.length > 1 ? ['stable note', 'new note'] : ['stable note'],
    retrieveDocuments: async (query, inline, onScope) => {
      onScope?.(sources);
      const source = sources.at(-1);
      return source ? [{ file_name: 'notes.md', chunk_index: 0, chunk_text: source + query }] : [];
    },
    fetchImpl: async (_, options) => {
      requests.push(JSON.parse(options.body).messages);
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Done' } }] });
    },
  });
  rows.push({ role: 'assistant', content: await run() }, { role: 'user', content: 'Follow-up' });
  sources = [...sources, 'second-file'];
  assert.match(requests[0][41].content, /version-oneturn 38/);
  await run();
  assert.deepEqual(requests[1].slice(0, requests[0].length), requests[0]);
  const appended = requests[1].slice(requests[0].length);
  assert.deepEqual(appended.map(m => m.role), ['assistant', 'user', 'user', 'user']);
  assert.equal(appended[0].content, 'Done');
  assert.equal(appended[1].content, 'Follow-up');
  assert.match(appended[2].content, /second-fileFollow-up/);
  assert.equal(appended[3].content, 'new note');
  await run();
  assert.deepEqual(requests[2], requests[1]);
  sources = ['version-two'];
  await run();
  assert.doesNotMatch(JSON.stringify(requests[3]), /version-one/);
  sources = [];
  await run();
  assert.doesNotMatch(JSON.stringify(requests[4]), /Context from attached documents/);
});

test('local activation routing is scoped to live optional tools and fails closed', () => {
  const ctx=continuity('activation-revocation','local','example');
  const tool=name=>({type:'function',function:{name,parameters:{type:'object'}}});
  const discovery=tool('manage_native_tools'), search=tool('web_search');
  const base=ctx.localCatalog([discovery]);
  const active=ctx.localCatalog([search, discovery]);
  assert.deepEqual(base.catalog,active.catalog);
  assert.equal(active.entries.length,1);
  const call=(name,args)=>({id:'test',type:'function',function:{name:'call_activated_tool',arguments:JSON.stringify({name,arguments:args})}});
  for (const invalid of [call('manage_native_tools',{}),call('execute_command',{}),call('web_search',[]),call('web_search','{')])
    assert.ok(active.unwrap(invalid).argumentError);
  const valid=call('web_search',{query:'fixture'});
  assert.equal(active.unwrap(valid).function.name,'web_search');
  const revoked=ctx.localCatalog([discovery]);
  assert.equal(revoked.entries.length,0);
  assert.ok(revoked.unwrap(valid).argumentError);
  assert.equal(ctx.localCatalog([]),null);
  assert.equal(ctx.localCatalog([discovery,tool('call_activated_tool')]),null);
});
