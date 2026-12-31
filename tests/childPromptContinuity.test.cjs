'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { scheduleInference } = require('../src/main/subagents/inferenceScheduler');
const { appendUpdate } = require('../src/main/subagents/promptContinuity');
const local = { provider: 'local', port: 9, modelId: 'fixture' };
const seed = () => [{ role: 'system', content: 'private rules' }, { role: 'user', content: 'private task' }];
const result = usage => Response.json({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage });
const usage = cached_tokens => ({ prompt_tokens: 10000, prompt_tokens_details: { cached_tokens } });

test('per-child comparisons survive follow-ups, skip failed requests and summaries, and reset on committed compaction', async t => {
  const logs = [];
  t.mock.method(console, 'warn', (...args) => logs.push(args));
  const a = { id: 'private-a' }, b = { id: 'private-b' };
  const rows = seed(), requests = [];
  const send = async (session, options = {}) => {
    const { cached = 9900, blocks = ['one','two'], summary, failed, engine = local, messages = rows } = options;
    await scheduleInference({ session, engine, summary, payload: { messages }, fetchImpl: async (_, request) => {
      requests.push(JSON.parse(request.body));
      request.onRequestMeasurement({ [Symbol.for('continuum.renderedBlocks')]: blocks });
      if (failed) return new Response('busy', { status: 503 });
      return result(usage(cached));
    } });
    return session.activity.at(-1).cacheReport;
  };
  assert.equal(await send(a), undefined);
  assert.equal(await send(b, { cached: 0 }), undefined);
  await send(a, { failed: true, messages: seed().reverse(), blocks: [] });
  await send(a, { summary: true, messages: seed().reverse(), blocks: [] });
  rows.push({ role: 'assistant', content: 'prior answer' }, { role: 'user', content: 'follow-up' });
  const miss = await send(a, { cached: 0 });
  assert.deepEqual(requests.at(-1).messages.slice(0, 2), requests[0].messages);
  assert.equal(miss.source, 'subagent');
  assert.equal(miss.change, 'prefix-intact');
  assert.equal(miss.messageCountDelta, 2);
  assert.equal(miss.matchedPrefixFloor, 1024);
  assert.equal(miss.regression, true);
  assert.equal((await send(a, { blocks: ['one','different'] })).change, 'rendered-prefix');
  rows[1].content = 'private replacement';
  const change = await send(a, { cached: 100 });
  assert.equal(change.index, 1);
  assert.equal(change.firstDiffPrev.role, 'user');
  assert.equal(change.firstDiffCurr.role, 'user');
  a.compactionState = { version: 1 };
  assert.equal(await send(a, { cached: 0 }), undefined);
  assert.equal(await send(a, { engine: { ...local, modelId: 'other' }, cached: 0 }), undefined);
  assert.equal(logs.length, 2);
  assert.doesNotMatch(JSON.stringify(logs), /private|replacement|prior answer|follow-up/);
});

test('cloud child policy snapshots append once and never become leading instructions', async t => {
  const cloud = require('../src/main/cloudProviders');
  const engine = { provider: 'cloud', modelId: 'fixture', chatTarget: { type: 'cloud', provider: 'fixture', model: 'm' } };
  const session = { id: 'child' }, rows = seed(), sent = [];
  t.mock.method(cloud, 'createCloudFetch', (_, options) => {
    assert.equal(options.cacheIdentity, session.id);
    return async (_, request) => {
      sent.push(JSON.parse(request.body).messages);
      return result({ prompt_tokens: 5000, cache_read_input_tokens: 4950 });
    };
  });
  for (const workspace of ['first', 'first', 'new']) {
    appendUpdate(rows, 'crewWorkspacePolicy', workspace);
    appendUpdate(rows, 'crewRolePolicy', 'research');
    await scheduleInference({ engine, session, payload: { messages: rows } });
  }
  assert.deepEqual(sent[1], sent[0]);
  assert.deepEqual(sent[2].slice(0, sent[0].length), sent[0]);
  assert.deepEqual(sent[2].at(-1), { role: 'user', content: 'new' });
  assert.equal(sent[2].filter(m => m.role === 'system').length, 1);
  assert.ok(rows[2].crewWorkspacePolicy);
  assert.equal(session.activity.at(-1).cacheReport.cachedTokens, 4950);
});

test('split streaming timings distinguish measured reuse from unreported cache counts', async () => {
  const session = {};
  const send = async chunks => {
    const frames = [...chunks, { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }];
    await scheduleInference({ session, engine: local, payload: { messages: seed() },
      fetchImpl: async () => new Response(frames.map(v => 'data: ' + JSON.stringify(v) + '\n\n').join('') + 'data: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream' } }) });
    return session.activity.at(-1).cacheReport;
  };
  await send([{ usage: { prompt_tokens: 4000 } }]);
  const measured = await send([{ timings: { cache_n: 3950 } }, { timings: { prompt_n: 100 } }]);
  assert.equal(measured.promptTokens, 4050);
  assert.equal(measured.cachedTokens, 3950);
  const unknown = await send([{ usage: { prompt_tokens: 4100 } }]);
  assert.equal(unknown.cachedTokens, null);
  assert.equal(unknown.regression, false);
});

test('cloud pause sends nothing, resume preserves exact body and steer only extends the message tail',async t=>{
  const bridge=require('../src/main/cloudProviders');
  const sessions=require('../src/main/subagents/sessionManager');
  const controls=require('../src/main/subagents/liveControl');
  const session=sessions.createSession({parentSessionId:'cache-parent'});
  sessions.startSession(session);
  const target={parentSessionId:session.parentSessionId,childSessionId:session.id};
  const engine={provider:'cloud',modelId:'m',chatTarget:{provider:'fixture',model:'m',type:'cloud'}};
  const rows=seed(),sent=[];
  t.mock.method(bridge,'createCloudFetch',(_,options)=>{
    assert.equal(options.cacheIdentity,session.id);
    return async (_,request)=>{sent.push(JSON.parse(request.body));return result(usage(sent.length>1?9900:0));};
  });
  const send=()=>scheduleInference({session,engine,allowTools:true,payload:{
    messages:rows,tools:[{type:'function',function:{name:'read_project_file'}}]}});
  await send();
  controls.command({...target,action:'pause'});
  const resumeRequest=send();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sent.length,1);
  controls.command({...target,action:'resume'});
  await resumeRequest;
  assert.deepEqual(sent[1],sent[0]);
  controls.command({...target,action:'steer',text:'Only inspect tests.'});
  controls.append(session,row=>rows.push(row));
  await send();
  const {messages,...rest}=sent[2];
  assert.deepEqual({...rest,messages:messages.slice(0,-1)},sent[0]);
  assert.equal(messages.at(-1).role,'user');
  assert.match(messages.at(-1).content,/Only inspect tests/);
});
