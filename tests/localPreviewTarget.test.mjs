import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveLocalPreviewTarget as resolve} from '../src/lib/localPreviewTarget.mjs';
const command = {command_id:'project', status:'running', authorization:{mode:'workspace_write'}, commandEnvironment:{sandboxed:true}, stdout:'Local: http://127.0.0.1:5173/'};
function fixture(records=[command], status={available:true,status:'ready',guestPort:5173,url:'http://127.2.3.4:43210/'}) {
  const calls=[];
  return {calls, getBackgroundCommands:async id=>{calls.push(['list',id]);return records;},getCommandPreview:async (...args)=>{calls.push(['status',...args]);return status;},createCommandPreview:async (...args)=>{calls.push(['create',...args]);return {status:'ready',url:'http://127.2.3.4:43210/'};}};
}
test('chat localhost resolves to isolated command gateway and retains path/query/fragment',async()=>{
 const api=fixture();
 assert.deepEqual(await resolve('http://localhost:5173/settings?q=yes#part','chat-a',api),{url:'http://127.2.3.4:43210/settings?q=yes#part',sessionId:'chat-a',destination:'/settings?q=yes#part',commandId:'project'});
 assert.deepEqual(api.calls,[['list','chat-a'],['status','chat-a','project']]);
});
test('uncreated matching command preview uses the same gateway creation as sidebar',async()=>{
 const api=fixture([command],{available:true,status:'not_created'});
 assert.equal((await resolve('http://localhost:5173/','chat',api)).commandId,'project');
 assert.deepEqual(api.calls.at(-1),['create','chat','project',5173]);
});
test('explicit host servers and unrelated ports retain direct URLs',async()=>{
 for(const records of [[{...command,commandEnvironment:{sandboxed:false},authorization:{mode:'full_access'}}],[]]) {
  assert.equal((await resolve('http://localhost:5173/','chat',fixture(records))).commandId,undefined);
 }
 assert.equal((await resolve('http://localhost:6000/','chat',fixture())).commandId,undefined);
});
test('stopped commands cannot capture a host link and gateway port supersedes stale output',async()=>{
 await assert.rejects(resolve('http://localhost:5173/','chat',fixture([{...command,status:'completed'}])), /has stopped/);
 assert.equal((await resolve('http://localhost:5173/','chat',fixture([command],{available:true,status:'ready',guestPort:5174,url:'http://127.2.3.4:43210/'}))).commandId,undefined);
});
test('ambiguous or unavailable sandbox matches never fall back to host',async()=>{
 await assert.rejects(resolve('http://localhost:5173/','chat',fixture([command,{...command,command_id:'second'}])),/Several workspace servers/);
 await assert.rejects(resolve('http://localhost:5173/','chat',fixture([command],{available:false})),/no longer available/);
 const api=fixture([command],{available:true,status:'not_created'});api.createCommandPreview=async()=>({status:'unavailable',error:'Port not ready'});
 await assert.rejects(resolve('http://localhost:5173/','chat',api),/Port not ready/);
});
test('authorization/list failures propagate instead of silently opening the host app',async()=>{
 const api=fixture(); api.getCommandPreview=async()=>{throw Error('denied')};
 await assert.rejects(resolve('http://localhost:5173/','chat',api),/denied/);
 await assert.rejects(resolve('https://example.com','chat',api),/localhost/);
});
test('IPv6 and IPv4 loopback share port routing; HTTPS sandbox targets fail explicitly', async () => {
 for (const host of ['[::1]', '127.0.0.1', '127.3.4.5']) {
   assert.equal((await resolve(`http://${host}:5173/deep?q=1#part`, 'chat', fixture())).url, 'http://127.2.3.4:43210/deep?q=1#part');
 }
 await assert.rejects(resolve('https://localhost:5173/', 'chat', fixture()), /HTTP servers only/);
});
test('pre-execution failed launches retain an explicitly requested port without stdout', async () => {
 const failed = {...command, status:'failed', executionStarted:false, stdout:'', command_summary:'npm run dev -- --host 0.0.0.0 --port 5174', serverIntent:{kind:'development_server',ports:[5174]}, code:'NETWORK_RESOURCE_VALIDATION_FAILED'};
 await assert.rejects(resolve('http://localhost:5174/','chat',fixture([failed],{available:false})), /has stopped/);
 assert.equal((await resolve('http://localhost:6000/','chat',fixture([failed],{available:false}))).commandId,undefined);
 const host = {...failed, authorization:{mode:'full_access'},commandEnvironment:{sandboxed:false}};
 assert.equal((await resolve('http://localhost:5174/','chat',fixture([host]))).commandId,undefined);
});
test('intent supports redirected live output, terminal recovery and corrected command precedence',async()=>{
 const stopped={...command,stdout:'',status:'completed',session_id:'chat',serverIntent:{kind:'development_server',ports:[5174]},ended_at:new Date().toISOString()};
 await assert.rejects(resolve('http://localhost:5174','chat',fixture([stopped],{available:false})),{code:'PROJECT_SERVER_LIFECYCLE_ENDED'});
 const live={...stopped,command_id:'corrected',status:'running'};
 const api=fixture([stopped,live],{available:true,status:'not_created'});
 assert.equal((await resolve('http://localhost:5174','chat',api)).commandId,'corrected');
 assert.equal(api.calls.at(-1)[0],'create');
});
test('unrelated port mentions, other chats and old attempts cannot claim host navigation',async()=>{
 const record={...command,stdout:'',command_summary:'echo "--port 5174"',executionStarted:false,status:'completed'};
 for(const candidate of [record,{...record,session_id:'other',serverIntent:{kind:'development_server',ports:[5174]}},{...record,serverIntent:{kind:'development_server',ports:[5174]},ended_at:new Date(Date.now()-3600000).toISOString()}]) {
 assert.equal((await resolve('http://localhost:5174','chat',fixture([candidate],{available:false}))).commandId,undefined);
 }
});
