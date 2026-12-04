import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { Worker } from 'node:worker_threads';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { formatToolResult, NATIVE_RESULT } from '../src/lib/toolResultFormatter.mjs';
import { sanitizeChatMessages, runMemoryChat } from '../src/lib/memoryChat.mjs';
const require = createRequire(import.meta.url);
const { searchMemoryDatabase } = require('../src/main/memorySearchCore');

function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), 'memory-pagination-'));
  const filename = path.join(directory, 'memory.db');
  const db = new Database(filename);
  db.exec(`CREATE TABLE sessions(id TEXT PRIMARY KEY, project_id TEXT, title TEXT);
    CREATE TABLE messages(id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT,
      created_at TEXT, parent_id INTEGER, variant_index INTEGER, archived INTEGER,
      is_summarized INTEGER, status TEXT, variants TEXT, active_variant_index INTEGER);
    CREATE TABLE permanent_memories(id INTEGER PRIMARY KEY,category TEXT,content TEXT,scope TEXT,is_active INTEGER,superseded_by INTEGER);
    INSERT INTO sessions VALUES ('chat','project','History');`);
  const insert = db.prepare("INSERT INTO messages VALUES (?, 'chat', ?, ?, '2026-12-01 00:00:00',NULL,0,1,1,'completed',?,0)");
  for (let i = 1; i <= 13; i++) insert.run(i, i % 2 ? 'user' : 'assistant',
    i === 7 ? 'Selected unrelated reply' : `DeepSeek message ${i} sk-1234567890abcdefghijk`,
    JSON.stringify([{content:'Selected unrelated reply'}, {content:'DeepSeek alternate reply'}]));
  for (let i=1;i<=7;i++) db.prepare("INSERT INTO permanent_memories VALUES (?,'rule',?,'global',1,NULL)").run(i,`DeepSeek fact ${i}`);
  return { db, filename, close() { db.close(); rmSync(directory, {recursive:true,force:true}); } };
}
function worker(filename, request) {
  return new Promise((resolve,reject) => {
    const w = new Worker(new URL('../src/main/memorySearchWorker.js', import.meta.url), {
      workerData:{databasePath:filename,request}, execArgv:[],
    });
    w.once('message', message => message.error ? reject(new Error(message.error)) : resolve(message.result));
    w.once('error',reject);
  });
}

test('worker pagination survives formatting and wire sanitization with complete, unique results', async () => {
  const f=fixture();
  try {
    for (const order of ['newest','oldest']) {
      const chats=[], facts=[]; let cursor; let pages=0;
      do {
        const raw=await worker(f.filename,{query:'deepseek',modelId:'model',target:'all',order,cursor});
        const formatted=formatToolResult(raw,'search_memory',{nativeTool:'search_memory'});
        assert.doesNotMatch(formatted.content,/sk-1234567890/);
        const wire=sanitizeChatMessages([
          {role:'assistant',content:null,tool_calls:[{id:'search',type:'function',function:{name:'search_memory',arguments:'{}'}}]},
          {role:'tool',tool_call_id:'search',content:formatted.content,[NATIVE_RESULT]:'search_memory'},
        ]).at(-1).content;
        const page=JSON.parse(wire);
        assert.equal(page.next_cursor,JSON.parse(raw).next_cursor);
        chats.push(...page.results.chats);facts.push(...page.results.facts);
        assert.ok(page.results.chats.length<=5 && page.results.facts.length<=5);
        assert.equal(page.has_more, page.next_cursor!==null);
        cursor=page.next_cursor;
        assert.ok(++pages<10);
      } while(cursor);
      assert.deepEqual(chats.map(x=>x.id),Array.from({length:13},(_,i)=>order==='newest'?13-i:i+1));
      assert.deepEqual(facts.map(x=>x.id),[7,6,5,4,3,2,1]);
      assert.equal(chats.find(x=>x.id===7).saved_variant_index,1);
      assert.match(chats.find(x=>x.id===7).excerpt,/alternate reply/);
      assert.ok(chats.every(x=>x.archived && x.is_summarized));
    }
    const first=searchMemoryDatabase(f.db,{query:'deepseek',modelId:'model',target:'session'});
    assert.throws(()=>searchMemoryDatabase(f.db,{query:'other',modelId:'model',target:'session',cursor:first.nextCursor}),/Invalid search cursor/);
    for (const filters of [{role:'user'}, {project_id:'project',session_id:'chat',since:'2026-12-01',until:'2026-12-01'}]) {
      const ids=[];let cursor;
      do {
        const result=searchMemoryDatabase(f.db,{query:'deepseek',modelId:'model',target:'session',...filters,cursor});
        ids.push(...result.chatMatches.map(row=>row.id));cursor=result.nextCursor;
      } while(cursor);
      const expected=Array.from({length:13},(_,i)=>13-i).filter(id=>!filters.role || id%2);
      assert.deepEqual(ids,expected);
    }
    const timed=searchMemoryDatabase(f.db,{query:'deepseek',modelId:'model',deadline:Date.now()-1});
    assert.equal(timed.partial,true);assert.equal(timed.timedOut,true);
    const none=JSON.parse(await worker(f.filename,{query:'no-match',modelId:'model'}));
    assert.equal(none.has_more,false);assert.equal(none.next_cursor,null);
  } finally { f.close(); }
});

test('cursor exception requires native provenance and rejects nested or malformed tokens', () => {
  const cursor=Buffer.from(JSON.stringify({v:1,f:'0123456789abcdef',p:null,c:7,pd:true,cd:false})).toString('base64url');
  const output={has_more:true,next_cursor:cursor,results:{next_cursor:cursor,secret:'sk-1234567890abcdefghijk'}};
  assert.equal(JSON.parse(formatToolResult(output,'search_memory').content).next_cursor,'[redacted token]');
  const trusted=JSON.parse(formatToolResult(output,'search_memory',{nativeTool:'search_memory'}).content);
  assert.equal(trusted.next_cursor,cursor);assert.equal(trusted.results.next_cursor,'[redacted token]');
  assert.equal(trusted.results.secret,'[redacted]');
  const malicious=Buffer.from(JSON.stringify({v:1,f:'0123456789abcdef',p:null,c:7,pd:true,cd:false,secret:'private data'})).toString('base64url');
  assert.equal(JSON.parse(formatToolResult({...output,next_cursor:malicious},'search_memory',{nativeTool:'search_memory'}).content).next_cursor,'[redacted token]');
});

test('memory dispatcher retains cursor provenance through a complete model request',async()=>{
  const f=fixture();const requests=[];
  try {
    await runMemoryChat({messages:[{role:'system',content:'Use memory.'},{role:'user',content:'Search history'}],
      chatTools:[{type:'function',function:{name:'search_memory',parameters:{type:'object'}}}],
      resolveTool:()=>({serverName:'memory',toolName:'search_memory'}),
      executeTool:()=>worker(f.filename,{query:'deepseek',modelId:'model'}),
      fetchImpl:async(_url,options)=>{
        const body=JSON.parse(options.body);requests.push(body);
        return Response.json({choices:[{finish_reason:requests.length===1?'tool_calls':'stop',message:requests.length===1
          ?{content:null,tool_calls:[{id:'search',type:'function',function:{name:'search_memory',arguments:'{"query":"deepseek"}'}}]}
          :{content:'Results incomplete. [TASK COMPLETE]'}}]});
      },
    });
    const page=JSON.parse(requests[1].messages.find(x=>x.role==='tool').content);
    assert.equal(page.has_more,true);assert.notEqual(page.next_cursor,'[redacted token]');
    assert.ok(searchMemoryDatabase(f.db,{query:'deepseek',modelId:'model',cursor:page.next_cursor}).chatMatches.length);
  } finally { f.close(); }
});
