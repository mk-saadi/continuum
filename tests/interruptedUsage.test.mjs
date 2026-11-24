import test from 'node:test';
import assert from 'node:assert/strict';
import { phaseStats, mergePhaseStats, recoverInterruptedStats } from '../src/lib/completionStats.mjs';
const phase = (usage, timings = null) => phaseStats({ usage, timings, startTime: 0, endTime: 1000 });
test('crash retains known usage and paired generation speed', () => {
 const known = phase({prompt_tokens:100,completion_tokens:20,total_tokens:120},{predicted_ms:500});
 const broken = phase(undefined);
 const stats = mergePhaseStats([known, broken], 0);
 assert.equal(stats.totalTokens,120);
 assert.equal(stats.completionTokens,20);
 assert.equal(stats.promptTokens,100);
 assert.equal(stats.tokensPerSecond,40);
 assert.equal(stats.usageCoverage,'partially_measured');
 assert.equal(stats.promptRequests,2);
 assert.equal(stats.totalCoverage,'partially_measured');
 assert.equal(mergePhaseStats([broken],0).totalTokens,null);
});
test('historical local crash recovers without changing stored object or elapsed time', () => {
 const saved={scope:'final',totalTokens:null,time:4934,raw:[{usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120},timings:{predicted_ms:500}},{usage:null,timings:null}]};
 const recovered=recoverInterruptedStats(saved);
 assert.equal(recovered.totalTokens,120);
 assert.equal(recovered.tokensPerSecond,40);
 assert.equal(recovered.time,4934);
 assert.equal(recovered.usageCoverage,'partially_measured');
 assert.equal(saved.totalTokens,null);
 assert.equal(recoverInterruptedStats({...saved,raw:[{usage:null}]}).totalTokens,null);
});
test('cumulative snapshots are never summed', () => {
 const a={...phase({prompt_tokens:10,completion_tokens:2,total_tokens:12}),usageSemantics:'cumulative'};
 const b={...phase({prompt_tokens:10,completion_tokens:4,total_tokens:14}),usageSemantics:'cumulative'};
 assert.equal(mergePhaseStats([a,b],0).totalTokens,14);
});
test('transport crash publishes known usage as terminal statistics', async () => {
 const { runMemoryChat } = await import('../src/lib/memoryChat.mjs');
 let calls=0, final;
 const chunk=(delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
 await assert.rejects(runMemoryChat({baseUrl:'http://localhost',modelId:'test',
  messages:[{role:'system',content:'Rules'}],
  memoryTools:[{name:'search_memory',description:'search',input_schema:{type:'object'}}],
  executeTool:async()=>({}),onStats:s=>{final=s;},
  fetchImpl:async()=>{
   if(calls++)return new Response(new ReadableStream({start(c){c.error(new Error('engine crashed'));}}));
   const events=[chunk({tool_calls:[{index:0,id:'call1',function:{name:'search_memory',arguments:'{}'}}]},'tool_calls'),
    {choices:[],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120},timings:{predicted_ms:500}}];
   return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(events.map(e=>`data: ${JSON.stringify(e)}\n\n`).join('')+'data: [DONE]\n\n'));c.close();}}));
  }}),/engine crashed/);
 assert.equal(final.totalTokens,120);
 assert.equal(final.completionTokens,20);
 assert.equal(final.promptRequests,2);
 assert.equal(final.usageCoverage,'partially_measured');
 assert.equal(final.tokensPerSecond,40);
});
