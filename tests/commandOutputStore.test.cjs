'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createStore} = require('../src/main/commandOutputStore');
const {redactSecrets} = require('../src/lib/secretRedaction.cjs');
const owner = {workspace:'/project',sessionId:'one',mode:'workspace_write',child:'child',assignment:'task'};
function fixture(t,options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'command-output-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return {dir,store:createStore(dir,options)};
}
const finish = {stdout:'',stderr:'',exitCode:0,output_truncated:true};
test('public asset paths survive while credentials, signatures and unknown opaque values stay protected',async()=>{
  const {redactModelContent} = await import('../src/lib/toolResultFormatter.mjs');
  const images = [
    'https://i.guim.co.uk/img/media/628c47c1c0280a3de58271c7dae75c4fe91eb581/259_0_2570_2056/master/2570.jpg',
    'https://ichef.bbci.co.uk/news/1024/branded_news/edef/live/af544f80-12a3-4a11-a046-191feacf2412.jpg',
    'https://www.aljazeera.com/wp-content/uploads/2026/12/reuters_6b35fedc-1798700764.jpg'
  ];
  for (const image of images) {
    assert.equal(redactModelContent(image+'?width=200&quality=85'),image+'?width=200&quality=85');
    for (const name of ['token','api_key','s','X-Amz-Signature','sig','access%5ftoken','X-Goog-Credential','session']) {
      const url = image+'?width=200&'+name+'=hiddenvalue';
      assert.ok(!redactModelContent({url}).url.includes('hiddenvalue'));
    }
    assert.ok(!redactSecrets(image.replace('https://','https://user:hiddenvalue@')).includes('hiddenvalue'));
    assert.ok(!redactSecrets('password='+image).includes('https'));
  }
  const token = 'ab12CD'.repeat(10);
  const unfamiliar = images[0].replace('i.guim.co.uk','unfamiliar.example');
  assert.equal(redactSecrets(unfamiliar),unfamiliar);
  for (const value of ['https://ichef.bbci.co.uk/news/'+token+'.jpg',images[0]+'?x='+token])
    assert.match(redactSecrets(value),/redacted/);
  assert.doesNotMatch(redactSecrets('--password=hiddenvalue'),/hiddenvalue/);
});
test('pages survive restart, enforce ownership and remove private data before disk, search and paging',async t=>{
  const {dir,store} = fixture(t);
  const capture=store.begin(owner);
  capture.add('stdout','first\napi_ke');
  capture.add('stdout','y=TOPSECRET\n-----BEGIN PRIVATE KEY-----\nTOPSECRET\n');
  capture.add('stdout','TOPSECRET\n-----END PRIVATE KEY-----\nlast\n');
  capture.add('stderr','diagnostic');
  const result=capture.finish(finish);
  for(const name of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir,name),'utf8'),/TOPSECRET/);
  const restored=createStore(dir);
  const args={command_id:result.output_id};
  assert.equal(restored.list(owner)[0].output_id,result.output_id);
  assert.equal((await restored.read(owner,{...args,tail_lines:1})).content,'last\n');
  assert.equal((await restored.read({...owner,child:null},{...args,stream:'stderr'})).content,'diagnostic');
  assert.equal((await restored.read(owner,{...args,query:'TOPSECRET'})).content,'');
  for(const overrides of [{workspace:'elsewhere'},{sessionId:'two'},{child:'other'},{assignment:'other'},{mode:'read_only'}])
    await assert.rejects(restored.read({...owner,...overrides},args),/unavailable/);
  restored.deleteSession(owner.sessionId);
  assert.deepEqual(fs.readdirSync(dir),[]);
});
test('a large single line paginates without losing Unicode or modifying the source',async t=>{
  const {store}=fixture(t);
  const capture=store.begin(owner);
  const line='🏡 '.repeat(10000)+'\nlast';
  capture.add('stdout',line);
  const {output_id}=capture.finish(finish);
  let page, text='';
  do {
    page=await store.read(owner,{command_id:output_id,start_line:page?.next_start_line,offset:page?.next_offset});
    text+=page.content;
  } while(page.next_start_line);
  assert.equal(text,line);
});
test('JSON projection, quota reporting, expired IDs and small result cleanup', async t=>{
  const {store,dir}=fixture(t,{workspaceLimit:100});
  const small=store.begin(owner); small.add('stdout','ok');
  assert.deepEqual(small.finish({stdout:'ok',stderr:''}),{});
  assert.deepEqual(fs.readdirSync(dir),[]);
  const capture=store.begin(owner);
  capture.add('stdout','[{"one":1,"two":2},{"one":3}]');
  const {output_id}=capture.finish(finish);
  assert.equal((await store.read(owner,{command_id:output_id,fields:['one'],start_line:2})).content,'{"one":3}\n');
  const overflow=store.begin(owner); overflow.add('stdout','a'.repeat(90));
  assert.equal(overflow.finish(finish).full_output_available,false);
  const temp=fixture(t,{ttl:-1}).store;
  const expired=temp.begin(owner); expired.add('stdout','gone');
  const id=expired.finish(finish).output_id;
  temp.cleanup();
  await assert.rejects(temp.read(owner,{command_id:id}),/expired/);
});

test('remaining input budget controls delivery, with fallback when no measurement exists',()=>{
  const {budget,remaining}=require('../src/main/commandOutputStore');
  assert.equal(remaining({budgetContract:{usableInputTokens:20000},tokens:15000},32000),5000);
  assert.ok(budget(5000)<budget(32000));
  assert.equal(remaining(null,32000),32000);
});

test('a 155-line command fits without losing 90 middle lines, and protected URLs remain sanitized on disk',async t=>{
  const {store,dir}=fixture(t);
  const stdout=Array.from({length:155},(_,i)=>'story '+i+' with ordinary text\n').join('');
  const capture=store.begin(owner);
  capture.add('stdout',stdout);
  assert.deepEqual(capture.finish({stdout,stderr:''}),{});
  const signed=store.begin(owner);
  signed.add('stdout','https://www.aljazeera.com/wp-content/uploads/2026/12/image-1798723678.jpg?width=123&accessToken=hiddenvalue\n');
  const result=signed.finish(finish);
  const page=await store.read(owner,{command_id:result.output_id});
  assert.match(page.content,/media:\/\/signed\/[a-f0-9-]+\.webp/);
  assert.doesNotMatch(page.content,/hiddenvalue/);
  for(const name of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir,name),'utf8'),/hiddenvalue/);
});
