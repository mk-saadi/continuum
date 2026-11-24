const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('owned commands without a live preview capability are unavailable; cross-session access stays denied', async () => {
  const module = {exports:{}};
  const requireFixture = name => {
    if (name === './developmentServerIntent') return require('../src/main/developmentServerIntent');
    if (name === './db') return {db:{prepare:()=>({run(){},all(){return []}})}};
    if (name === './toolPermissions') return {sessionProject:()=>({root_path:'/workspace'})};
    if (name === './networkExecution') return {trustedIdentity:context=>({sessionId:context.sessionId,workspace:'/workspace',revision:1})};
    if (name === './recoveryMaintenanceGate') return {background:fn=>fn()};
    return require(name);
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/main/backgroundCommands'),'utf8'),
    {module,exports:module.exports,require:requireFixture,console,AbortController,structuredClone,performance,setInterval,clearInterval,setTimeout,clearTimeout});
  const background = module.exports;
  const owner = {sessionId:'owner',runId:'run',workspace:'/workspace',signal:new AbortController().signal};
  background.openRun(owner);
  let emit;
  const command = background.start(owner,'npm run dev',null,async(signal,update)=> {
    emit = update;
    return new Promise(resolve=>signal.addEventListener('abort',()=>resolve({status:'cancelled'}),{once:true}));
  },()=>{},true,false);
  await new Promise(resolve=>setImmediate(resolve));
  const args = {sessionId:'owner'};
  assert.throws(()=>background.previewAuthority(command.command_id,args),{code:'PREVIEW_COMMAND_UNAVAILABLE'});
  assert.throws(()=>background.previewAuthority(command.command_id,{sessionId:'other'}),error=>error.message.includes('authorization denied') && !error.code);
  emit({status:'running',previewAuthority:{validate(){},connect(){return 'socket'}}});
  assert.equal(background.previewAuthority(command.command_id,args).connect(5173),'socket');
  await background.stopForSession(command.command_id,'owner','/workspace');
  assert.throws(()=>background.previewAuthority(command.command_id,args),{code:'PREVIEW_COMMAND_UNAVAILABLE'});
  const redirected = background.start(owner, 'vite --port 5174 > server.log 2>&1', null, async () => ({status:'completed',exitCode:0}), () => {}, true, false);
  await new Promise(resolve=>setImmediate(resolve));
  const finished = background.status(redirected.command_id, owner);
  assert.equal(finished.serverIntent.ports[0],5174);
  assert.equal(finished.previewLifecycle.code,'PROJECT_SERVER_LIFECYCLE_ENDED');
  assert.match(finished.previewLifecycle.message,/descendant state is unknown/);
  assert.throws(()=>background.previewAuthority(redirected.command_id,args),{code:'PREVIEW_COMMAND_UNAVAILABLE'});
  await background.shutdown();
});
