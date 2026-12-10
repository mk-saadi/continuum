const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { ModelDownloads, groupFiles, repoId, modelFile, registerModelDownloads } = require('../src/main/modelDownloads');
const sha = 'a'.repeat(40);
const wait = async predicate => { for (let i = 0; i < 200; i++) { if (await predicate()) return; await new Promise(r => setTimeout(r, 10)); } throw Error('Timed out'); };
async function fixture(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'continuum-download-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const config = { appDataDirectory: path.join(root, 'data'), modelDirectory: path.join(root, 'models') };
  const bodies = options.bodies || { 'weights.gguf': Buffer.from('GGUFmodel weights') };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, ...init });
    if (url.includes('/api/models?')) return Response.json([{ id: 'owner/test', downloads: 12, gated: 'auto', siblings:[{rfilename:'weights.gguf'}] }, { id:'owner/private', private:true }]);
    if (url.includes('/api/models/')) return Response.json({ id:'owner/test', sha, gated: options.gated || false, siblings: Object.entries(bodies).map(([rfilename, body]) => ({ rfilename, size:body.length, lfs:{size:body.length,sha256:crypto.createHash('sha256').update(body).digest('hex')} })) });
    if (url.includes('/raw/')) return new Response('# Model');
    const name = decodeURIComponent(url.split('/').pop()); const body = bodies[name];
    if (options.resolve) return options.resolve(url, init, body);
    const offset = Number(init.headers?.Range?.match(/bytes=(\d+)/)?.[1] || 0);
    return new Response(body.subarray(offset), {status:offset?206:200,headers:offset?{'content-range':`bytes ${offset}-${body.length-1}/${body.length}`}:{}});
  };
  const service = new ModelDownloads({ getConfig: () => config, fetchImpl });
  t.after(() => service.dispose());
  return { service, config, calls, bodies };
}
test('split grouping requires every shard and keeps projectors separate', () => {
  const groups = groupFiles([{path:'m-Q4-00001-of-00002.gguf',size:10},{path:'m-Q4-00002-of-00002.gguf',size:20},{path:'mmproj.gguf',size:3},{path:'m-Q8-00001-of-00002.gguf',size:50}]);
  assert.equal(groups.length,2); assert.equal(groups[0].size,30); assert.equal(groups[0].complete,true); assert.equal(groups[1].complete,false);
});
test('rejects traversal and unsupported file types', () => {
  for (const v of ['../foo','foo/..','foo/bar/baz','https://example.com']) assert.throws(() => repoId(v));
  for (const v of ['../model.gguf','a/../model.gguf','a\\model.gguf','config.json']) assert.throws(() => modelFile(v));
});
test('public search retains gated models and excludes private models', async t => {
  const {service} = await fixture(t); const result = await service.search({query:'test'});
  assert.equal(result.models.length,1); assert.equal(result.models[0].gated,true);
});
test('gated downloads are rejected before creating files', async t => {
  const {service,config} = await fixture(t,{gated:'manual'});
  await assert.rejects(service.start({repo:'owner/test',files:['weights.gguf']}), /Gated/);
  await assert.rejects(fs.stat(config.modelDirectory),/ENOENT/);
});
test('downloads split companions and projector directly into configured directory; persists completion', async t => {
  const bodies = {'model-00001-of-00002.gguf':Buffer.from('GGUFone'),'model-00002-of-00002.gguf':Buffer.from('GGUFtwo'),'mmproj.gguf':Buffer.from('GGUFvision')};
  const {service,config,calls} = await fixture(t,{bodies});
  const id = await service.start({repo:'owner/test',files:['model-00001-of-00002.gguf','mmproj.gguf']});
  await wait(() => service.jobs[0].status === 'completed');
  for (const [name,body] of Object.entries(bodies)) assert.deepEqual(await fs.readFile(path.join(config.modelDirectory,name)),body);
  assert.equal(service.jobs[0].files.length,3); assert.equal(service.jobs[0].id,id);
  assert.ok(calls.filter(c=>c.url.includes('/resolve/')).every(c=>c.url.includes(sha)));
  const restored = new ModelDownloads({getConfig:()=>config}); assert.equal((await restored.snapshot()).jobs[0].status,'completed');
});
test('never overwrites an existing model and serializes duplicate starts', async t => {
  const {service,config} = await fixture(t);
  const results = await Promise.allSettled([service.start({repo:'owner/test',files:['weights.gguf']}),service.start({repo:'owner/test',files:['weights.gguf']})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  await wait(()=>service.jobs[0].status==='completed');
  await assert.rejects(service.start({repo:'owner/test',files:['weights.gguf']}), /already exists/);
  assert.equal((await fs.readFile(path.join(config.modelDirectory,'weights.gguf'))).toString(),'GGUFmodel weights');
});
test('resumes interrupted bytes after restart using the pinned revision', async t => {
  let fail = true;
  const {service,config,calls,bodies} = await fixture(t,{resolve: (_url,init,body) => {
    const offset = Number(init.headers?.Range?.match(/bytes=(\d+)/)?.[1] || 0);
    if (fail) {fail=false; return new Response(body.subarray(0,4));}
    return new Response(body.subarray(offset),{status:206,headers:{'content-range':`bytes ${offset}-${body.length-1}/${body.length}`}});
  }});
  await service.start({repo:'owner/test',files:['weights.gguf']}); await wait(()=>service.jobs[0].status==='error');
  await assert.rejects(fs.stat(path.join(config.modelDirectory,'weights.gguf')),/ENOENT/);
  const restored = new ModelDownloads({getConfig:()=>config,fetchImpl:service.fetch});
  const job = (await restored.snapshot()).jobs[0]; await restored.control({id:job.id,action:'resume'}); await wait(()=>restored.jobs[0].status==='completed');
  assert.equal(calls.filter(c=>c.url.includes('/resolve/')).at(-1).headers.Range,'bytes=4-');
  assert.deepEqual(await fs.readFile(path.join(config.modelDirectory,'weights.gguf')),bodies['weights.gguf']);
});
test('checksum mismatch never publishes a corrupt model', async t => {
  const {service,config} = await fixture(t,{resolve:(_u,_i,body)=>new Response(Buffer.alloc(body.length,65))});
  await service.start({repo:'owner/test',files:['weights.gguf']}); await wait(()=>service.jobs[0].status==='error');
  assert.match(service.jobs[0].error,/verification failed/); await assert.rejects(fs.stat(path.join(config.modelDirectory,'weights.gguf')),/ENOENT/);
});
test('untrusted IPC senders cannot search or start downloads', () => {
  const handlers = new Map(); const dispose = registerModelDownloads({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},isTrustedSender:()=>false});
  assert.throws(()=>handlers.get('model-hub:start')({},{}),/Unauthorized/); dispose(); assert.equal(handlers.size,0);
});
test('pause waits for the stream to close and resume finishes the download', async t => {
  let started, release; const streamStarted = new Promise(r=>started=r); const gate = new Promise(r=>release=r);
  let first = true;
  const {service,config} = await fixture(t,{resolve:(_url,init,body)=>{
    const offset = Number(init.headers?.Range?.match(/bytes=(\d+)/)?.[1] || 0);
    if (!first) return new Response(body.subarray(offset),{status:206,headers:{'content-range':`bytes ${offset}-${body.length-1}/${body.length}`}});
    first=false;
    return new Response(new ReadableStream({start(controller){controller.enqueue(body.subarray(0,4));started();init.signal.addEventListener('abort',()=>controller.error(new Error('aborted')),{once:true});gate.then(()=>{try{controller.enqueue(body.subarray(4));controller.close();}catch{}});}}));
  }});
  const id=await service.start({repo:'owner/test',files:['weights.gguf']});await streamStarted;
  await wait(()=>service.jobs[0].received===4);
  await service.control({id,action:'pause'});assert.equal(service.jobs[0].status,'paused');assert.equal(service.controllers.size,0);
  await service.control({id,action:'resume'});await wait(()=>service.jobs[0].status==='completed');release();
  assert.equal((await fs.readFile(path.join(config.modelDirectory,'weights.gguf'))).toString(),'GGUFmodel weights');
});
test('server ignoring Range restarts the partial file without appending duplicate bytes', async t => {
  let first=true;
  const {service,config,bodies} = await fixture(t,{resolve:(_url,_init,body)=>{if(first){first=false;return new Response(body.subarray(0,4));}return new Response(body);}});
  const id=await service.start({repo:'owner/test',files:['weights.gguf']});await wait(()=>service.jobs[0].status==='error');
  await service.control({id,action:'resume'});await wait(()=>service.jobs[0].status==='completed');
  assert.deepEqual(await fs.readFile(path.join(config.modelDirectory,'weights.gguf')),bodies['weights.gguf']);assert.equal(service.jobs[0].received,service.jobs[0].total);
});
test('cancelling a failed download removes its partial files; new jobs use the current setting', async t => {
  const {service,config} = await fixture(t,{resolve:(_url,_init,body)=>new Response(body.subarray(0,4))});
  const id=await service.start({repo:'owner/test',files:['weights.gguf']});await wait(()=>service.jobs[0].status==='error');
  const staging=path.join(config.modelDirectory,'.continuum-downloads',id);assert.ok(await fs.stat(staging));
  await service.control({id,action:'cancel'});await assert.rejects(fs.stat(staging),/ENOENT/);
  assert.equal((await service.snapshot()).jobs.length,0);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(config.appDataDirectory,'model-downloads.json'),'utf8')),[]);
  config.modelDirectory=path.join(config.appDataDirectory,'new-model-directory');
  await service.start({repo:'owner/test',files:['weights.gguf']});await wait(()=>service.jobs[0].status==='error');
  assert.equal(service.jobs[0].directory,config.modelDirectory);
});
test('Basalt packs are selectable alongside GGUF, independently of GGUF shard grouping', () => {
  assert.equal(modelFile('packs/model-NVFP4.basalt'),'packs/model-NVFP4.basalt');
  const groups=groupFiles([{path:'model-NVFP4.basalt',size:12},{path:'model-Q4.gguf',size:10},{path:'model-00001-of-00002.basalt',size:5},{path:'mmproj.gguf',size:3}]);
  assert.equal(groups.length,3); assert.equal(groups[0].format,'basalt');assert.equal(groups[0].complete,true);assert.equal(groups[1].format,'gguf');assert.equal(groups[2].expected,1);
});
test('Basalt downloads use checksum verification, configured directory and restart persistence', async t => {
  const bodies={'model-NVFP4.basalt':Buffer.from('Basalt pack fixture')};
  const {service,config}=await fixture(t,{bodies});
  const detail=await service.detail('owner/test');assert.equal(detail.groups[0].format,'basalt');
  await service.start({repo:'owner/test',files:detail.groups[0].files});await wait(()=>service.jobs[0].status==='completed');
  assert.deepEqual(await fs.readFile(path.join(config.modelDirectory,'model-NVFP4.basalt')),bodies['model-NVFP4.basalt']);
  const restored=new ModelDownloads({getConfig:()=>config});assert.equal((await restored.snapshot()).jobs[0].status,'completed');
});
test('search checks actual model files and excludes unsupported or projector-only repositories', async () => {
  const entries=[
    {id:'owner/gguf',siblings:[{rfilename:'sub/model.GGUF'}]},
    {id:'owner/basalt',siblings:[{rfilename:'pack.basalt'}]},
    {id:'owner/misleading-GGUF',tags:['gguf'],siblings:[{rfilename:'model.safetensors'}]},
    {id:'owner/projector',siblings:[{rfilename:'mmproj.gguf'}]},
    {id:'owner/gated',gated:'auto',tags:['gguf']},
    {id:'owner/private',private:true,siblings:[{rfilename:'model.gguf'}]}
  ];
  const service=new ModelDownloads({getConfig:()=>({}),fetchImpl:async()=>Response.json(entries)});
  const result=await service.search();assert.deepEqual(result.models.map(m=>m.id),['owner/gguf','owner/basalt','owner/gated']);assert.equal(result.hasMore,false);
});
test('supported search fills pages from upstream batches and retains overflow without duplicates', async () => {
  let calls=0;
  const entries=(start,n)=>Array.from({length:n},(_,i)=>({id:`owner/model-${start+i}`,siblings:[{rfilename:i%2?'model.safetensors':'model.basalt'}]}));
  const service=new ModelDownloads({getConfig:()=>({}),fetchImpl:async url=>{
    calls++;
    return url.includes('cursor=second')?Response.json(entries(50,50)):Response.json(entries(0,50),{headers:{link:'<https://huggingface.co/api/models?cursor=second>; rel="next"'}});
  }});
  const first=await service.search();assert.equal(first.models.length,30);assert.equal(first.hasMore,true);
  const second=await service.search({page:1});assert.equal(second.models.length,20);assert.equal(second.hasMore,false);
  assert.equal(new Set([...first.models,...second.models].map(m=>m.id)).size,50);assert.equal(calls,2);
  await service.search();assert.equal(calls,2);
});

test('dismiss removes finished history durably without deleting model files', async t => {
  const {service, config} = await fixture(t);
  const id = await service.start({repo:'owner/test',files:['weights.gguf']});
  await wait(() => service.jobs[0].status === 'completed');
  await service.control({id, action:'dismiss'});
  assert.equal((await service.snapshot()).jobs.length, 0);
  const restored = new ModelDownloads({getConfig:()=>config});
  assert.equal((await restored.snapshot()).jobs.length, 0);
  assert.ok(await fs.stat(path.join(config.modelDirectory, 'weights.gguf')));
});

test('dismiss refuses unfinished downloads', async t => {
  const {service} = await fixture(t);
  service.load();
  service.jobs = [{id:crypto.randomUUID(),status:'paused',files:[]}];
  await assert.rejects(service.control({id:service.jobs[0].id,action:'dismiss'}), /unavailable/);
  assert.equal(service.jobs.length, 1);
});

test('loading removes legacy cancelled history from disk', async t => {
  const {service,config} = await fixture(t);
  await fs.mkdir(config.appDataDirectory,{recursive:true});
  const job={id:crypto.randomUUID(),directory:config.modelDirectory,files:[],status:'cancelled'};
  await fs.writeFile(path.join(config.appDataDirectory,'model-downloads.json'),JSON.stringify([job]));
  assert.deepEqual((await service.snapshot()).jobs,[]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(config.appDataDirectory,'model-downloads.json'),'utf8')),[]);
});
test('details inherit capabilities from the declared base model configuration and template',async()=>{
 const service=new ModelDownloads({getConfig:()=>({}),fetchImpl:async url=>{
  if(url.includes('/api/models/owner/base'))return Response.json({sha,tags:[],siblings:[{rfilename:'config.json'},{rfilename:'tokenizer_config.json'}]});
  if(url.includes('/api/models/'))return Response.json({sha,cardData:{base_model:'owner/base'},siblings:[]});
  if(url.endsWith('/config.json'))return Response.json({vision_config:{}});
  if(url.endsWith('/tokenizer_config.json'))return Response.json({chat_template:'{% if tools %}{{ tools | tojson }}{% endif %} enable_thinking'});
  return new Response('Model card');
 }});
 const detail=await service.detail('owner/quantized');
 for(const c of Object.values(detail.capabilities)){assert.equal(c.status,'supported');assert.match(c.source,/owner\/base/);}
});
test('unavailable optional capability metadata never blocks model details',async()=>{
 const service=new ModelDownloads({getConfig:()=>({}),fetchImpl:async url=>{
  if(url.includes('/api/models/owner/quantized'))return Response.json({sha,cardData:{base_model:'owner/base'},siblings:[{rfilename:'config.json'}]});
  return new Response('unavailable',{status:403});
 }});
 const detail=await service.detail('owner/quantized');for(const c of Object.values(detail.capabilities))assert.equal(c.status,'unknown');
});
