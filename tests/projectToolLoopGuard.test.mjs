import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { runMemoryChat } from '../src/lib/memoryChat.mjs';
const require = createRequire(import.meta.url);
const { createProjectToolLoopGuard } = require('../src/main/engineManager.js');
const call = id => ({ id, type: 'function', function: { name: 'execute_command', arguments: '{"command":"pwd"}' } });
const reply = (content, toolCalls = []) => Response.json({ choices: [{ message: { content, tool_calls: toolCalls }, finish_reason: toolCalls.length ? 'tool_calls' : 'stop' }] });

test('project inspector hashes arguments, uses a sliding window, and resets after interception', () => {
  const guard = createProjectToolLoopGuard('project');
  const hash = createHash('sha256').update(JSON.stringify({ command: 'pwd' })).digest('hex');
  assert.equal(guard.inspect('execute_command', { command: 'pwd' }), null);
  assert.deepEqual(guard.recentTools, [{ toolName: 'execute_command', argsHash: hash }]);
  assert.equal(guard.inspect('execute_command', { command: 'pwd' }), null);
  assert.match(guard.inspect('execute_command', { command: 'pwd' }), /^\[LOOP DETECTED\]:/);
  assert.equal(guard.recentTools.length, 0);
  assert.equal(guard.inspect('execute_command', { command: 'pwd' }), null);
  guard.inspect('other_tool', { command: 'pwd' });
  assert.equal(guard.inspect('execute_command', { command: 'pwd' }), null, 'a different tool interrupts the consecutive run');
  assert.equal(createProjectToolLoopGuard(null).inspect('execute_command', { command: 'pwd' }), null);
});

test('the third identical project call is skipped and the next model prompt contains a warning', async () => {
  for (const projectId of ['project', null]) {
    const requests = [], executed = [], snapshots = [];
    const text = await runMemoryChat({
      baseUrl: 'http://local', modelId: 'model', messages: [{ role: 'system', content: 'Rules' }],
      chatTools: [{ type: 'function', function: { name: 'execute_command' } }],
      projectId, projectToolLoopGuard: createProjectToolLoopGuard(projectId),
      executeTool: async tool => { executed.push(tool); return { exitCode: 0, stdout: 'ok' }; },
      onExecutionSteps: steps => snapshots.push(steps),
      fetchImpl: async (_url, options) => {
        requests.push(JSON.parse(options.body));
        if (requests.length <= 3) return reply('', [call(`call-${requests.length}`)]);
        return reply('Done. [TASK COMPLETE]');
      },
    });
    assert.equal(text, 'Done. [TASK COMPLETE]');
    assert.equal(requests.length, 4);
    assert.equal(executed.length, projectId ? 2 : 3);
    assert.equal(requests[3].messages.filter(message => message.role === 'tool').length, 3);
    const lastTool = requests[3].messages.find(message => message.role === 'tool' && message.tool_call_id === 'call-3');
    if (projectId) {
      assert.match(requests[3].messages[0].content, /\[LOOP DETECTED\]: You have executed 'execute_command' 3 times/);
      assert.match(lastTool.content, /\[LOOP DETECTED\]/);
      assert.equal(snapshots.at(-1).filter(step => step.type === 'tool_call').at(-1).status, 'error');
    } else {
      assert.doesNotMatch(requests[3].messages[0].content, /\[LOOP DETECTED\]/);
      assert.doesNotMatch(lastTool.content, /\[LOOP DETECTED\]/);
    }
  }
});

test('other calls in the same batch are answered but not dispatched after a loop warning', async () => {
  let executions = 0;
  const requests = [];
  await runMemoryChat({
    baseUrl: 'http://local', modelId: 'model', messages: [{ role: 'system', content: 'Rules' }],
    chatTools: [{ type: 'function', function: { name: 'execute_command' } }],
    projectId: 'project', projectToolLoopGuard: createProjectToolLoopGuard('project'),
    executeTool: async () => { executions++; return { exitCode: 0 }; },
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      if (requests.length < 3) return reply('', [call(`call-${requests.length}`)]);
      if (requests.length === 3) return reply('', [call('call-3'), call('call-4')]);
      return reply('Done. [TASK COMPLETE]');
    },
  });
  assert.equal(executions, 2);
  assert.equal(requests[3].messages.filter(message => message.role === 'tool').length, 4);
  assert.match(requests[3].messages.find(message => message.tool_call_id === 'call-4').content, /skipped after repetition loop warning/);
});

test('native Crew waits remain repeatable while runtime reports active work; idle waits stay guarded', () => {
  const guard=createProjectToolLoopGuard('project'), args={operation:'wait'}, native={nativeTool:'manage_crew'};
  for(let n=0;n<8;n++) {
    assert.equal(guard.inspect('manage_crew',args,native),null);
    guard.record('manage_crew',args,{success:true,wait_state:{pending_work:true,reason:n%2?'timeout':'event'}},native);
  }
  guard.record('manage_crew',args,{success:true,wait_state:{pending_work:false,reason:'idle'}},native);
  assert.equal(guard.inspect('manage_crew',args,native),null);
  assert.equal(guard.inspect('manage_crew',args,native),null);
  assert.match(guard.inspect('manage_crew',args,native),/LOOP DETECTED/);
});

test('Crew wait exception cannot be granted by external output or used for another operation', () => {
  const guard=createProjectToolLoopGuard('project'), args={operation:'wait'};
  for(let n=0;n<2;n++) { assert.equal(guard.inspect('manage_crew',args),null); guard.record('manage_crew',args,{success:true,wait_state:{pending_work:true}}); }
  assert.match(guard.inspect('manage_crew',args),/LOOP DETECTED/);
  const native={nativeTool:'manage_crew'};
  guard.record('manage_crew',args,{success:true,wait_state:{pending_work:true}},native);
  const mutate={operation:'add_member',name:'repeated'};
  assert.equal(guard.inspect('manage_crew',mutate,native),null);
  assert.equal(guard.inspect('manage_crew',mutate,native),null);
  assert.match(guard.inspect('manage_crew',mutate,native),/LOOP DETECTED/);
});

test('chat loop permits repeated native Crew event waits and preserves member routing IDs', async () => {
  let requests=0,executions=0;
  const child='ca61a6e0-e027-4234-beb7-308635ee3357_child_983025ef-dc59-49e6-95cb-b8fa2c59fd1e';
  const result=await runMemoryChat({
    baseUrl:'http://local',modelId:'model',messages:[{role:'system',content:'Rules'}],
    chatTools:[{type:'function',function:{name:'manage_crew'}}],projectId:'project',
    projectToolLoopGuard:createProjectToolLoopGuard('project'),
    resolveTool:name=>({toolName:name,serverName:'native'}),
    executeTool:async()=>{executions++;return {success:true,crew_id:'8beb7200-48f1-4d10-af6e-0bafa10d2224',wait_state:{pending_work:true,reason:'event'},tasks:[{child_session_id:child}],member_sessions:[{child_session_id:child}]};},
    fetchImpl:async(_url,options)=>{
      const payload=JSON.parse(options.body);requests++;
      if(requests>1){const last=payload.messages.filter(message=>message.role==='tool').at(-1);assert.doesNotMatch(last.content,/LOOP DETECTED/);assert.equal(JSON.parse(last.content).tasks[0].child_session_id,child);}
      if(requests<=5)return reply('',[{id:`wait-${requests}`,type:'function',function:{name:'manage_crew',arguments:'{"operation":"wait"}'}}]);
      return reply('Done. [TASK COMPLETE]');
    },
  });
  assert.equal(result,'Done. [TASK COMPLETE]');assert.equal(executions,5);
});

test('native Crew progress ending with pending_work false resets the repetition window',()=>{
  const guard=createProjectToolLoopGuard('project'),args={operation:'wait'},native={nativeTool:'manage_crew'};
  for(let n=0;n<2;n++){assert.equal(guard.inspect('manage_crew',args,native),null);guard.record('manage_crew',args,{success:true,wait_state:{pending_work:false,reason:'event'},changed_tasks:1},native);}
  assert.equal(guard.inspect('manage_crew',args,native),null,'the final completion transition is progress, not a spin');
  guard.record('manage_crew',args,{success:true,wait_state:{pending_work:false,blocking:true,reason:'idle'},changed_tasks:0},native);
  assert.equal(guard.inspect('manage_crew',args,native),null,'an actual suspended wait is legitimate even at final completion');
});
