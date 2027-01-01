import test from 'node:test';
import assert from 'node:assert/strict';
import {mascotStatus,countWorkers,workerLine,describeStatus} from '../src/lib/mascotStatus.mjs';
import actions from '../src/main/companion/mascotActions.js';
import {mascotEvent,watchMascotExpression} from '../src/lib/mascotActivity.mjs';

test('attached status ignores unrelated sessions, repeated text and tool payloads',()=>{
  const events=[];
  const stop=watchMascotExpression('active',(face,session)=>events.push(mascotStatus(session,face)));
  mascotEvent('other','other-run',{type:'begin'});
  assert.equal(events.length,1);
  mascotEvent('active','run',{type:'begin'});
  mascotEvent('active','run',{type:'run-started',runId:'run-id'});
  for (let i=0;i<50;i++) mascotEvent('active','run',{type:'text',delta:'private'});
  assert.equal(events.length,4);
  mascotEvent('active','run',{type:'step-update',executionSteps:[
    {type:'tool_call',id:'1',toolName:'spawn_sub_agent',childSessionId:'a',status:'running',args:{prompt:'private'}},
    {type:'tool_call',id:'2',toolName:'delegate_task',childSessionId:'a',status:'completed'},
    {type:'tool_call',id:'3',toolName:'spawn_sub_agent',childSessionId:'b',args:{crew_task_id:'task'},status:'running'},
    {type:'tool_call',id:'4',toolName:'web_search',status:'running'}]});
  const status=events.at(-1);
  assert.deepEqual(status.children,[['a','completed']]);
  assert.equal(status.crew,true);
  assert.equal(status.run,'run-id');
  assert.equal(JSON.stringify(status).includes('private'),false);
  assert.equal(describeStatus(status),'Searching the web…');
  assert.equal(describeStatus({...status,question:true}),'I have a question.');
  assert.equal(describeStatus({...status,approval:true}),'I need your permission.');
  assert.equal(describeStatus({busy:true,outcome:'completed',duration:154002}),'Finished in 2m 34s.');
  assert.equal(describeStatus({outcome:'interrupted'}),'Something went wrong.');
  stop();
});
test('dispatched totals distinguish working, waiting, blocked and finished',()=>{
  const counts=countWorkers(['running','settled','completed','sleeping','queued','failed']);
  assert.deepEqual(counts,{dispatched:6,working:1,finished:2,waiting:2,blocked:1});
  assert.match(workerLine('Crew',counts),/Crew 6.*1 working.*2 done/);
});
test('quick actions use selected chat and workspace ids, stop only an active run',()=>{
  const calls=[];
  const items=actions.menuItems({tabs:[{id:'chat',name:'A'}],projects:[{id:'project',name:'B'}],busy:true,run:'current'},(...args)=>calls.push(args));
  items[0].click();items[1].submenu[0].click();items[2].submenu[0].click();items[4].click();
  assert.deepEqual(calls,[['new','casual'],['project','project'],['switch','chat'],['stop','current']]);
  assert.equal(actions.menuItems({})[4].enabled,false);
});
test('folder offers require explicit acceptance',async()=>{
  const ask=response=>actions.offerFolder({showMessageBox:async()=>({response})},null,process.cwd());
  assert.equal(await ask(1),undefined);
  assert.equal((await ask(0)).root_path,process.cwd());
});

test('status observes only the attached plan and reminds once for an upcoming schedule',async t=>{
  const {observeStatus}=await import('../src/hooks/companionStatus.js');
  const emitted=[];
  let planListener,changed;
  const nextRunAt=Date.now()+599999;
  globalThis.window={
    memoryPalace:{getPlan:async()=>({steps:[]}),onPlanUpdated:fn=>{planListener=fn;return ()=>{planListener=null;};}},
    api:{scheduledTasks:{
      list:async()=>[{id:'paused',name:'Paused',enabled:false,nextRunAt},{id:'one',name:'Daily check',enabled:true,nextRunAt}],
      onEvent:fn=>{changed=fn;return ()=>{changed=null;};}
    }}
  };
  t.after(()=>{delete globalThis.window;});
  const stop=observeStatus('plan-chat',state=>emitted.push(state));
  planListener({sessionId:'other',plan:{steps:[{status:'pending'}]}});
  assert.equal(emitted.length,1);
  planListener({sessionId:'plan-chat',plan:{steps:[{status:'completed'},{status:'pending'}]}});
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.deepEqual(emitted.at(-1).plan,{done:1,total:2});
  assert.equal(emitted.at(-1).reminder,'Daily check in 10 min');
  await changed();
  stop();
  assert.equal(emitted.filter(item=>item.reminder).length,1);
  assert.equal(changed,null);
  assert.equal(planListener,null);
});

test('idle HUD has no secondary message whether the model is loaded or unloaded', () => {
  for (const expression of ['idle', 'sleepy']) {
    assert.equal(describeStatus({expression}), '');
  }
  assert.equal(describeStatus({active:true, tool:'run_tests'}), 'Running tests…');
});

test('both HUDs track recovery, the final reply and composing in the attached session', async () => {
  const {hudCard} = await import('../src/lib/mascotHud.mjs');
  const {mascotComposing} = await import('../src/lib/mascotActivity.mjs');
  const {runDesktopChat} = await import('../src/lib/desktopChat.mjs');
  const id = 'retry-preview';
  let card, send;
  const stop = watchMascotExpression(id, (expression, session) => {
    card = hudCard(mascotStatus(session, expression), 'Test');
  });
  const old = globalThis.window;
  globalThis.window = {chatAPI:{
    onEvent(fn) { send = fn; return () => {}; },
    async run({requestId}) {
      const event = data => send({sessionId:id, requestId, ...data});
      event({type:'recovery', recovery:{state:'waiting', attempt:2, maxRetries:10, delayMs:4100}});
      assert.equal(card.tag, 'WAIT');
      assert.match(card.label, /retry 2 of 10 in about 5s/);
      event({type:'recovery', recovery:{state:'retrying'}});
      assert.equal(card.label, 'Reconnecting…');
      event({type:'text', delta:'progress'});
      assert.equal(card.tag, 'REPLY');
      event({type:'task-outcome',outcome:'completed'});
      return {text:'progressFirst line\nsecond line', executionSteps:[{type:'text',endOffset:8}]};
    },
  }};
  try {
    await runDesktopChat({sessionId:id, messages:[], modelId:'test'});
    assert.equal(card.label, 'First line second line');
    assert.equal(card.tag, 'DONE');
    mascotComposing(id,true);
    assert.deepEqual(card,{tag:'LISTENING',title:'Test'});
    assert.equal(hudCard({outcome:'completed',settled:true},'Test').tag,'IDLE');
  } finally {
    stop();
    globalThis.window = old;
  }
});

test('worker totals replace redundant delegation text while preserving other activity', async () => {
  const {hudCard} = await import('../src/lib/mascotHud.mjs');
  const status = {active:true,tool:'spawn_sub_agent',category:'Working with agents…',
    workers:{agents:countWorkers(['running','completed'])}};
  const card = hudCard(status,'he');
  assert.equal(card.title,'he');
  assert.equal(card.counts,'Subagents 2 · 1 working · 1 done');
  assert.equal(card.label,'');
  assert.equal(hudCard({...status,workers:null},'he').label,status.category);
  assert.equal(hudCard({...status,approval:true},'he').label,'I need your permission.');
  assert.equal(hudCard({...status,tool:'run_tests'},'he').label,'Running tests…');
  const crew = hudCard({...status,tool:'manage_crew',workers:{
    crew:countWorkers(['running','running','running','completed','completed'])}},'he');
  assert.equal(crew.label,'');
  assert.equal(crew.counts,'Crew 5 · 3 working · 2 done');
});
