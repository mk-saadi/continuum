const { createRequire } = require('node:module');
const req = createRequire(process.cwd() + '/package.json');
const { _electron } = req('playwright');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const assert = require('node:assert/strict');
const model = process.env.BASALT_TEST_MODEL, installation = process.env.BASALT_TEST_INSTALL;
if (!model || !installation) throw Error('Provide explicit test installation/model paths.');
// Opt-in real GPU acceptance: provide BASALT_TEST_INSTALL and BASALT_TEST_MODEL.
// Optional BASALT_TEST_EXPERT_CACHE leaves extra memory for long agent prompts.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-basalt-live-'));
fs.writeFileSync(path.join(profile,'directories.json'),JSON.stringify({modelDirectory:path.dirname(model),enginePaths:{basalt:installation}}));
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
 const env = { ...process.env, NODE_ENV: 'production' }; delete env.ELECTRON_RUN_AS_NODE;
 let app, page;
 const evidence = { profile, model, context: 16384, installation, checks: {} };
 try {
  app = await _electron.launch({ executablePath: req('electron'), args: ['--no-sandbox', '--disable-gpu', '--user-data-dir=' + profile, process.cwd()], env, timeout: 45000 });
  app.process().stdout.on('data', d => fs.appendFileSync('/tmp/continuum-basalt-app.log',d));
  app.process().stderr.on('data', d => fs.appendFileSync('/tmp/continuum-basalt-app.log',d));
  await app.evaluate(({BrowserWindow}) => { for(const win of BrowserWindow.getAllWindows()) { win.setSize(1440,1000);win.webContents.setZoomFactor(1); } });
  page = await app.firstWindow(); await page.waitForFunction(() => !!window.modelsAPI && !!window.api, { timeout: 30000 });
  await page.evaluate(async ({installation}) => { const config = await window.api.getConfig(); await window.api.setEnginePaths({...config.enginePaths, basalt: installation}); }, {installation});
  const scanned = await page.evaluate(folder => window.modelsAPI.scanLocalModels(folder), path.dirname(model));
  assert(scanned.success, scanned.error); assert(scanned.models.some(m => m.id === model && m.engine === 'basalt'));
  evidence.checks.scanned = scanned.models.map(m => ({id:m.id, engine:m.engine, architecture:m.architecture}));
  console.log('SCANNED', evidence.checks.scanned);
  // Open the real model selector and its extension-routed load dialog.
  await page.evaluate(folder => window.api.setModelDirectory(folder),path.dirname(model));
  await page.getByRole('button', {name:'Select or load model'}).click();
  await page.locator('.model-selector-row').first().waitFor({timeout:30000});
  const rows = page.locator('.model-selector-row');
  const count = await rows.count(); console.log('UI rows', count);
  const exactRow=page.locator('.model-selector-row').filter({hasText:path.basename(model)});
  await exactRow.getByRole('button',{name:/Load settings for/}).click();
  await page.getByRole('heading',{name:'Model load settings · Basalt'}).waitFor();
  await page.getByLabel(/Context length/).fill('16384');
  if (process.env.BASALT_TEST_EXPERT_CACHE) await page.getByLabel('GPU expert cache count',{exact:true}).fill(process.env.BASALT_TEST_EXPERT_CACHE);
  await page.screenshot({path:'/tmp/continuum-basalt-load.png'});
  evidence.checks.loadDialog = true;
  await page.evaluate(() => { window.basaltLogs=[];window.terminalAPI.onOutput(e=>window.basaltLogs.push(e)); });
  await page.getByRole('button',{name:'Load with Basalt',exact:true}).click();
  let status;
  for (let i=0;i<360;i++) {
   status = await page.evaluate(()=>window.terminalAPI.status());
   const entry=status.engines?.find(e=>e.modelPath===model);
   if(i%10===0) console.log('STATE',JSON.stringify(entry ?? status));
   if(entry?.contextStatus==='ready') {evidence.checks.ready=entry;break;}
   if(i>3 && !entry) throw Error('Basalt process exited during load');
   if(entry?.contextStatus==='startup-failed') throw Error(entry.warmupError);
   await wait(1000);
  }
  assert(evidence.checks.ready,'Not ready in six minutes');
  console.log('READY');
  // All model requests go through the app-owned transport and context/media guards.
  const result = await app.evaluate(async (_e,{model}) => {
   const require = process.getBuiltinModule('module').createRequire(process.cwd()+'/main.js');
   const state = JSON.parse(require('node:fs').readFileSync(require('node:path').join(_e.app.getPath('userData'),'engine-runtime.json'),'utf8'));
   const port = state.engines.find(e=>e.modelPath===model).port;
   const fetch = require('./src/main/localEngineFetch').localEngineFetch;
   const payload = {model,messages:[{role:'user',content:'Reply with exactly BASALT_OK. Do not use tools.'}],stream:true,stream_options:{include_usage:true},max_tokens:32,reasoning_effort:'none',temperature:0};
   const response=await fetch(`http://127.0.0.1:${port}/v1/chat/completions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(120000)});
   if(!response.ok)throw Error(await response.text());
   const completion=await require('./src/main/subagents/providers/streamCompletion').readCompletion(response);
   const measurement=await require('./src/main/contextBudget').createPromptMeasurer(fetch)(`http://127.0.0.1:${port}/v1/chat/completions`,payload,{},16384);
   return {completion,measurement,port};
  },{model});
  evidence.checks.streaming=result; console.log('STREAM',JSON.stringify(result));
  assert.equal(result.completion.choices[0].message.content,'BASALT_OK');
  assert.equal(result.measurement.tokens,result.completion.usage.prompt_tokens);
  evidence.checks.toolsAndCancellation = await app.evaluate(async (_e,{model,port}) => {
    const require=process.getBuiltinModule('module').createRequire(process.cwd()+'/main.js');
    const fetch=require('./src/main/localEngineFetch').localEngineFetch;
    const complete=async payload=>{
      const r=await fetch(`http://127.0.0.1:${port}/v1/chat/completions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,max_tokens:96,reasoning_effort:'none',temperature:0,...payload}),signal:AbortSignal.timeout(120000)});
      if(!r.ok)throw Error(await r.text());return require('./src/main/subagents/providers/streamCompletion').readCompletion(r);
    };
    const tools=[{type:'function',function:{name:'add_numbers',description:'Add two integers.',parameters:{type:'object',properties:{a:{type:'integer'},b:{type:'integer'}},required:['a','b'],additionalProperties:false}}}];
    const messages=[{role:'user',content:'Use add_numbers to add 3 and 4. Then give the result.'}];
    const first=await complete({messages,tools,tool_choice:{type:'function',function:{name:'add_numbers'}},stream:true});
    const call=first.choices[0].message.tool_calls?.[0];if(!call)throw Error('Missing tool call: '+JSON.stringify(first));
    const args=JSON.parse(call.function.arguments);
    const answer=await complete({messages:[...messages,first.choices[0].message,{role:'tool',tool_call_id:call.id,content:JSON.stringify({result:args.a+args.b})}],tools,tool_choice:'none',stream:true});
    const controller=new AbortController();
    const r=await fetch(`http://127.0.0.1:${port}/v1/chat/completions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,messages:[{role:'user',content:'Count every integer from 1 to 1000, one per line.'}],stream:true,max_tokens:2048,reasoning_effort:'none'}),signal:controller.signal});
    if(!r.ok)throw Error(await r.text());const reader=r.body.getReader();await reader.read();controller.abort();await reader.cancel().catch(()=>{});
    return {call,answer:answer.choices[0].message.content,cancelled:controller.signal.aborted};
  },{model,port:result.port});
  console.log('TOOLS_CANCEL',JSON.stringify(evidence.checks.toolsAndCancellation));
  assert.equal(evidence.checks.toolsAndCancellation.call.function.name,'add_numbers');
  assert.match(evidence.checks.toolsAndCancellation.answer,/7/);
  await page.evaluate(model=>window.api.saveProfileSettings(model,{thinkingBudget:0,memoryEnabled:false,maxTokens:64}),model);
  evidence.checks.agentChat=await page.evaluate(model=>window.chatAPI.run({requestId:'basalt-real-app-chat',modelId:model,modelName:'Basalt Qwen4',messages:[{role:'user',content:'Reply with exactly BASALT_APP_OK. Do not use any tools.'}],activeChatProvider:{type:'local'}}),model);
  console.log('AGENT_CHAT',JSON.stringify(evidence.checks.agentChat));
  assert.match(evidence.checks.agentChat.text,/BASALT_APP_OK/);
  evidence.checks.telemetry=await page.evaluate(()=>window.api.getEngineTelemetry());
  console.log('TELEMETRY',JSON.stringify(evidence.checks.telemetry));
  await page.screenshot({path:'/tmp/continuum-basalt-ready.png'});
  await page.evaluate(model=>window.api.unloadEngine(model),model);
  await page.waitForFunction(()=>window.terminalAPI.status().then(s=>!s.running),{timeout:10000});
  evidence.checks.unloaded=true;

 } catch(e) {evidence.error=e.stack;console.error(e); if(page) { evidence.engineLogs=await page.evaluate(()=>window.basaltLogs).catch(()=>[]); } if(page) await page.screenshot({path:'/tmp/continuum-basalt-failure.png'}).catch(()=>{});process.exitCode=1;}
 finally { if(app) await app.close().catch(()=>{});fs.writeFileSync('/tmp/continuum-basalt-live.json',JSON.stringify(evidence,null,2)); }
})();
