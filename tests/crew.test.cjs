'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-crew-'));
const original = Module._load;
let planWindows = [];
Module._load = function(name, ...args) {
  if (name === 'electron') return { BrowserWindow: { getAllWindows: () => planWindows }, app: { isReady: () => true, getPath: () => directory }, ipcMain: { handle() {}, removeHandler() {} }, shell: {} };
  return original.call(this, name, ...args);
};
const storage = require('../src/main/db');
storage.initDatabase();
const sessions = require('../src/main/sessionManager');
const project = require('../src/main/projectManager').createProject({ name: 'Crew', root_path: directory });
const crew = require('../src/main/crew');
const make = (id, workspace = true) => { sessions.getOrCreateSession(id, 'fixture', workspace ? project.id : null); return id; };
const start = id => crew.begin(make(id), 'run', '@crew Implement the scoped change.', 'workspace_write');
const op = (id, operation, args = {}) => crew.execute(id, { operation, ...args });
const member = (id, name = 'builder') => op(id, 'add_member', { name, profile: 'research' });
const plan = require('../src/main/workspacePlan');
const stepFor = id => {
  let current = plan.getPlan(id);
  if (!current) { plan.updatePlan(id, {action:'create',steps:[{description:'Deliver the request'}]}); current=plan.getPlan(id); }
  return current.steps[0].id;
};
const task = (id, description = 'Read and report evidence', dependencies = []) => op(id, 'add_task', { description, dependencies, plan_step_id:stepFor(id) }).created_task_id;

test('only explicit leading @crew activates; scope ends without affecting ordinary delegation', () => {
  for (const value of ['Explain @crew', '```\n@crew do things\n```', '@crewmate hello']) assert.equal(crew.request(value), false);
  assert.equal(crew.request(' @CrEw inspect'), true);
  make('ordinary');
  assert.equal(crew.begin('ordinary', 'r', 'normal request'), null);
  assert.equal(crew.enabled('ordinary'), false);
  assert.throws(() => crew.begin(make('casual', false), 'r', '@crew work'), /Workspace/);
  assert.throws(() => crew.begin(make('read-only'), 'r', '@crew work', 'read_only'), /writable/);
  assert.throws(() => crew.begin(make('empty'), 'r', '@crew', 'workspace_write'), /Request/);
  start('scope');
  assert.equal(crew.enabled('scope'), true);
  crew.end('scope', 'other-run'); assert.equal(crew.enabled('scope'), true);
  crew.end('scope', 'run'); assert.equal(crew.enabled('scope'), false);
  assert.equal(op('scope', 'inspect').code, 'CREW_NOT_ENABLED');
});

test('membership, atomic claiming and dependency readiness stay scoped to the owning chat', () => {
  start('tasks'); start('foreign'); member('tasks'); member('tasks', 'reviewer'); member('foreign');
  const first = task('tasks'), dependent = task('tasks', 'Review the first result', [first]);
  assert.equal(op('tasks', 'claim', { task_id: dependent, name: 'reviewer' }).code, 'CREW_DEPENDENCY_PENDING');
  assert.equal(op('foreign', 'claim', { task_id: first, name: 'builder' }).code, 'CREW_TASK_NOT_FOUND');
  assert.equal(op('foreign', 'add_task', { description: 'Bad dependency', dependencies: [first], plan_step_id:stepFor('foreign') }).code, 'CREW_TASK_NOT_FOUND');
  assert.equal(op('tasks', 'claim', { task_id: first, name: 'builder' }).success, true);
  assert.equal(op('tasks', 'claim', { task_id: first, name: 'reviewer' }).code, 'CREW_TASK_OWNED');
  assert.equal(op('tasks', 'complete', { task_id: first }).success, false);
  assert.equal(op('tasks', 'complete', { task_id: first, evidence: 'Read source; verified the result.' }).success, true);
  assert.equal(op('tasks', 'inspect').tasks.find(t => t.id === dependent).ready, true);
  assert.equal(op('tasks', 'claim', { task_id: dependent, name: 'reviewer' }).success, true);
});

test('dispatch reservation prevents duplicate children and wrong profiles; result does not auto-complete', () => {
  start('dispatch'); member('dispatch');
  const id = task('dispatch'); op('dispatch', 'claim', { task_id: id, name: 'builder' });
  assert.throws(() => crew.assignment('dispatch', id, 'workspace_worker'), /profile="research"/);
  const assignment = crew.assignment('dispatch', id, 'research');
  assert.throws(() => crew.assignment('dispatch', id, 'research'), /only one child/);
  assert.throws(() => crew.bindChild('dispatch', id, 'child', 'invalid'), /already has a child/);
  crew.bindChild('dispatch', id, 'child', assignment.reservation);
  crew.recordResult('dispatch', id, { summary: 'Partial findings' });
  const current = op('dispatch', 'inspect').tasks[0];
  assert.equal(current.child_session_id, 'child'); assert.equal(current.status, 'running');
  assert.equal(current.result, 'Partial findings');
  assert.equal(op('dispatch', 'block', { task_id: id, evidence: 'More evidence required.' }).success, true);
  assert.equal(op('dispatch', 'release', { task_id: id }).tasks[0].owner, null);
});

test('Crew data is durable; restart does not restore execution opt-in, and deletion cascades', () => {
  start('durable'); member('durable'); task('durable');
  const before = op('durable', 'inspect'); crew.end('durable', 'run');
  storage.closeDatabase(); storage.initDatabase();
  assert.equal(crew.enabled('durable'), false);
  crew.begin('durable', 'again', '@crew Continue existing assignments.', 'workspace_write');
  assert.equal(op('durable', 'inspect').crew_id, before.crew_id);
  assert.equal(op('durable', 'inspect').tasks[0].id, before.tasks[0].id);
  storage.db.prepare('DELETE FROM sessions WHERE id=?').run('durable');
  assert.equal(storage.db.prepare('SELECT count(*) n FROM crew_tasks WHERE crew_id=?').get(before.crew_id).n, 0);
  assert.equal(storage.db.prepare('SELECT count(*) n FROM crew_members WHERE crew_id=?').get(before.crew_id).n, 0);
  crew.end('durable', 'again');
});

test('Crew tools and prompt are opt-in while ordinary subagents remain in the catalog', () => {
  const { getToolContext, buildSessionSystemPrompt } = require('../src/main/promptBuilder');
  const tools = id => getToolContext([], true, id, 'workspace_write', 'fixture', { fullCatalog: true }).tools.map(t => t.function.name);
  make('visibility');
  assert.ok(!tools('visibility').includes('manage_crew'));
  assert.ok(tools('visibility').includes('spawn_sub_agent'));
  start('visibility');
  assert.ok(tools('visibility').includes('manage_crew'));
  assert.ok(getToolContext([], true, 'visibility', 'workspace_write', 'fixture').tools.some(t => t.function.name === 'manage_crew'), 'Explicit @crew adds coordination for this Compact run');
  require('../src/main/toolProfiles').saveSelection('visibility', 'dynamic');
  const activation = require('../src/main/nativeToolActivation'); activation.begin('visibility', 'run');
  activation.manage({ action: 'activate', tool_names: ['manage_crew'] }, 'visibility', getToolContext([], true, 'visibility', 'workspace_write', 'fixture', { fullCatalog: true }).tools, 'run');
  assert.ok(getToolContext([], true, 'visibility', 'workspace_write', 'fixture').tools.some(t => t.function.name === 'manage_crew'));
  activation.end('visibility', 'run');
  assert.match(buildSessionSystemPrompt({ sessionId: 'visibility', modelId: 'fixture' }).content, /CREW — EXECUTION CONTROLS/);
  crew.end('visibility', 'run');
  assert.ok(!tools('visibility').includes('manage_crew'));
});
test('normal tool dispatcher enforces Read Only and current permission revocation', async () => {
  start('policy');
  const { executeAgentTool } = require('../src/main/tools/agentTools');
  const call = permissionMode => executeAgentTool({ sessionId: 'policy', permissionMode, name: 'manage_crew', arguments: { operation: 'add_member', name: 'reader' } });
  assert.equal((await call('read_only')).success, false);
  assert.equal((await call('workspace_write')).success, true);
  const contexts = require('../src/main/lspExecutionContext');
  contexts.createContext('policy', 'read_only', 'revoked');
  assert.equal(op('policy', 'add_task', { description: 'Must not mutate' }).code, 'CREW_READ_ONLY');
  assert.equal(op('policy', 'inspect').tasks.length, 0);
});

test('bounded task pages preserve full task retrieval without a fixed member cap', () => {
  start('bounds');
  for (let i = 0; i < 6; i++) assert.equal(member('bounds', 'worker' + i).success, true);
  assert.equal(member('bounds', 'extra').success, true);
  for (let i = 0; i < 12; i++) task('bounds', 'Task ' + i);
  const first = op('bounds', 'inspect'); assert.equal(first.tasks.length, 10); assert.equal(first.next_offset, 10);
  const second = op('bounds', 'inspect', { offset: first.next_offset }); assert.equal(second.tasks.length, 2); assert.equal(second.has_more, false);
  assert.equal(op('bounds', 'inspect', { task_id: second.tasks[0].id }).tasks.length, 1);
});
test('Crew dispatch reuses ordinary subagents, carries the budget and signal, and waits for settlement', async () => {
  const budgetScope = { id: 'fixture', toolCalls: 0, maxToolCalls: 10 };
  crew.begin(make('worker-route'), 'run', '@crew Inspect', 'workspace_write', budgetScope); member('worker-route');
  const taskId = task('worker-route'); op('worker-route', 'claim', { task_id: taskId, name: 'builder' });
  const runtime = require('../src/main/subagents');
  const childSessions = require('../src/main/subagents/sessionManager');
  const originalRun = runtime.runInvestigation;
  const controller = new AbortController();
  let calls = 0;
  let activeTask = taskId, expectedProfile = 'research';
  runtime.runInvestigation = async options => {
    calls++;
    assert.equal(options.budgetScope, budgetScope);
    assert.equal(options.signal.aborted, false);
    const child = childSessions.createSession({ parentSessionId: options.parentSessionId });
    childSessions.startSession(child); options.onSpawn(child.id);
    if (options.parentSessionId === 'worker-route') {
      assert.match(options.task, /Crew assignment/);
      assert.equal(options.profile, expectedProfile);
      assert.equal(op('worker-route', 'complete', { task_id: activeTask, evidence: 'premature' }).code, 'CREW_CHILD_ACTIVE');
      assert.equal(op('worker-route', 'release', { task_id: activeTask }).code, 'CREW_CHILD_ACTIVE');
    } else assert.doesNotMatch(options.task, /Crew assignment/);
    childSessions.completeSession(child, { result: 'Actual child output' });
    return 'Actual child output';
  };
  try {
    const spawn = require('../src/main/tools/subagent').executeSpawnSubagent;
    const common = { task: 'Read evidence', investigate: true, profile: 'research', rootPath: directory, signal: controller.signal, budgetScope };
    assert.equal(await spawn({ ...common, investigate: undefined, profile: 'reviewer', parentSessionId: 'worker-route', crew_task_id: taskId }), 'Actual child output');
    assert.equal(op('worker-route', 'inspect').tasks[0].result, 'Actual child output');
    assert.equal(op('worker-route', 'inspect').tasks[0].status, 'running');
    assert.equal(op('worker-route', 'complete', { task_id: taskId, evidence: 'Reviewed child findings against source.' }).success, true);
    op('worker-route', 'add_member', { name: 'verifier', profile: 'reviewer' });
    activeTask = task('worker-route', 'Verify the findings against source', [taskId]); expectedProfile = 'reviewer';
    op('worker-route', 'claim', { task_id: activeTask, name: 'verifier' });
    await spawn({ ...common, investigate: undefined, profile: 'research', parentSessionId: 'worker-route', crew_task_id: activeTask,
      executionContext: require('../src/main/lspExecutionContext').forTool('worker-route', 'workspace_write') });
    assert.equal(op('worker-route', 'complete', { task_id: activeTask, evidence: 'Verified the reported evidence.' }).success, true);
    await spawn({ ...common, parentSessionId: make('ordinary-worker') });
    assert.equal(calls, 3);
  } finally { runtime.runInvestigation = originalRun; }
});
test('saved Crew modal data is read-only and includes all pages after opt-in ends', () => {
  const id = op('bounds', 'inspect').crew_id;
  crew.end('bounds', 'run');
  const snapshot = crew.display(id);
  assert.equal(snapshot.found, true);
  assert.equal(snapshot.active, false);
  assert.equal(snapshot.tasks.length, 12);
  assert.equal(crew.enabled('bounds'), false);
  assert.equal(crew.display('missing').found, false);
});
test('Crew display preserves long runtime routing IDs while redacting returned secrets', () => {
  start('routing-id'); member('routing-id');
  const taskId = task('routing-id'); op('routing-id', 'claim', { task_id: taskId, name: 'builder' });
  const reservation = crew.assignment('routing-id', taskId, 'research').reservation;
  const child = require('../src/main/subagents/sessionManager').createSession({ parentSessionId: 'routing-id' });
  crew.bindChild('routing-id', taskId, child.id, reservation);
  crew.recordResult('routing-id', taskId, 'api_key=sk-abcdefghijklmnopqrstuvwxyz1234567890');
  const displayed = crew.display(op('routing-id', 'inspect').crew_id).tasks[0];
  assert.equal(displayed.child_session_id, child.id);
  assert.ok(!displayed.result.includes('abcdefghijklmnopqrstuvwxyz'));
});
test.after(() => { storage.closeDatabase(); Module._load = original; fs.rmSync(directory, { recursive: true, force: true }); });

test('Crew uses one run budget across members and cannot reset it by re-entering', () => {
  const id = make('shared-budget');
  const scope = { id: 'budget', toolCalls: 3, maxToolCalls: 4 };
  crew.begin(id, 'budget-run', '@crew Inspect sources', 'workspace_write', scope);
  member(id, 'one'); member(id, 'two');
  const a = task(id), b = task(id);
  const ca = new AbortController(), cb = new AbortController();
  const first = crew.workerContext(id, a, ca), second = crew.workerContext(id, b, cb);
  assert.equal(first.budgetScope, scope); assert.equal(second.budgetScope, scope);
  const budgets = require('../src/main/subagents/executionBudget');
  const state = () => ({ budgets:{maxToolCalls:10}, toolCalls:0, blockedCalls:0, scope, toolsUsed:new Map() });
  assert.equal(budgets.dispatchTool(state(), null, 'read'), null);
  assert.equal(second.budgetScope.toolCalls, 4);
  assert.equal(budgets.dispatchTool(state(), null, 'read'), 'aggregate_tool_limit');
  assert.equal(storage.db.prepare('SELECT tool_calls FROM crew_runs WHERE crew_id=?').get(op(id, 'inspect').crew_id).tool_calls, 4);
  assert.throws(() => crew.begin(id, 'other', '@crew Reset', 'workspace_write'), /already active/);
  const snapshot = crew.display(op(id, 'inspect').crew_id);
  assert.equal(snapshot.run.tool_calls, 4); assert.equal(snapshot.run.max_tool_calls, 4);
  first.release(); second.release(); crew.end(id, 'budget-run');
  assert.equal(crew.display(snapshot.crew_id).run.status, 'ended');
});

test('cancelling a queued member never starts inference; one slot keeps other work running', async () => {
  const id = 'queued-cancel'; start(id); member(id, 'one'); member(id, 'two');
  const a = task(id), b = task(id);
  op(id, 'claim', {task_id:a,name:'one'}); op(id, 'claim', {task_id:b,name:'two'});
  const ca = new AbortController(), cb = new AbortController();
  const first = crew.workerContext(id, a, ca), second = crew.workerContext(id, b, cb);
  const scheduler = require('../src/main/subagents/inferenceScheduler').createInferenceScheduler();
  let finish, started = 0;
  const running = scheduler.submit({provider:'local',model:'one-slot',maxConcurrency:1,signal:ca.signal,task:()=>new Promise(resolve=>{finish=resolve;started++;})});
  const queued = scheduler.submit({provider:'local',model:'one-slot',maxConcurrency:1,signal:cb.signal,task:()=>{started++;}});
  const rejected = assert.rejects(queued, /stopped/);
  assert.equal(op(id,'cancel',{task_id:b}).success,true);
  await rejected;
  assert.equal(started,1); assert.equal(ca.signal.aborted,false);
  assert.equal(op(id,'inspect').tasks.find(t=>t.id===b).status,'blocked');
  finish(); await running; first.release(); second.release(); crew.end(id,'run');
});

test('whole Crew cancellation aborts workers, blocks unfinished tasks and gates redispatch', () => {
  const id = 'cancel-all'; start(id); member(id);
  const a = task(id), b = task(id); op(id,'claim',{task_id:a,name:'builder'});
  const controller = new AbortController(), context = crew.workerContext(id,a,controller);
  const before = op(id,'inspect');
  assert.equal(crew.cancelDisplay(before.crew_id).success,true);
  assert.equal(controller.signal.aborted,true); assert.equal(context.signal.aborted,true);
  assert.ok(op(id,'inspect').tasks.every(t=>t.status==='blocked'));
  assert.equal(op(id,'add_task',{description:'bypass'}).code,'CREW_CANCELLED');
  assert.throws(()=>crew.dispatchInfo(id,a), /stopped/);
  assert.equal(crew.display(before.crew_id).run.status,'cancelled');
  context.release(); crew.end(id,'run');
  start(id); assert.equal(op(id,'release',{task_id:b}).success,true);
  crew.end(id,'run');
  assert.throws(()=>crew.cancelDisplay(before.crew_id), /@crew/);
});

test('parent end aborts remaining workers and preserves an honest blocked assignment', () => {
  const id = 'end-live'; start(id); member(id);
  const a = task(id); op(id,'claim',{task_id:a,name:'builder'});
  const controller = new AbortController(); crew.workerContext(id,a,controller);
  const crewId = op(id,'inspect').crew_id;
  crew.end(id,'run');
  assert.equal(controller.signal.aborted,true);
  const saved = crew.display(crewId);
  assert.equal(saved.run.status,'interrupted'); assert.equal(saved.tasks[0].status,'blocked');
});

test('persistent Crew members wake for mail and reuse context for dependent assignments', async () => {
  const id='persistent-members';start(id);member(id,'reader');member(id,'reviewer');
  const collab=require('../src/main/crewCollaboration');
  collab.configure(id,{engine:{provider:'local',modelId:'fixture',port:9},rootPath:directory,executionContext:require('../src/main/lspExecutionContext').forTool(id,'workspace_write')});
  const runtime=require('../src/main/subagents'), cm=require('../src/main/subagents/continuationManager'), sm=require('../src/main/subagents/sessionManager');
  const original=runtime.runInvestigation, originalTurn=cm.runMemberTurn;
  const children=[],turns=[];
  const until=async predicate=>{for(let n=0;n<100;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Crew event did not settle');};
  runtime.runInvestigation=async options=>{
    const child=sm.createSession({parentSessionId:options.parentSessionId});sm.startSession(child);child.context=[{role:'system',content:'Read-only research member.'},{role:'user',content:options.task}];
    options.onSpawn(child.id);children.push(child);
    sm.completeSession(child,{result:'Evidence from first assignment'});return 'Evidence from first assignment';
  };
  cm.runMemberTurn=async(childId,instruction,options)=>{
    options.signal.throwIfAborted();const child=sm.getSession(childId);
    assert.equal(child.parentSessionId,options.parentSessionId);
    child.context.push({role:'user',content:instruction});turns.push({childId,instruction});return 'Follow-up with retained context';
  };
  try {
    const first=task(id), second=task(id,'Review after prerequisite',[first]);
    assert.equal(op(id,'dispatch',{task_id:second,name:'reader'}).success,true);
    await new Promise(resolve=>setImmediate(resolve));assert.equal(children.length,0,'dependency sleeps without inference');
    assert.equal(op(id,'message',{recipient:'reader',message:'Check the edge case too.'}).success,true);
    assert.equal(op(id,'dispatch',{task_id:first,name:'reader'}).success,true);
    await until(()=>turns.length===1);
    assert.equal(children.length,1);assert.equal(turns[0].childId,children[0].id);
    assert.match(turns[0].instruction,/edge case/);
    await until(()=>crew.inspect(id).messages[0].status==='delivered');
    assert.equal(collab.childTool(children[0],{operation:'message',recipient:'lead',message:'My independent finding.'}).success,true);
    assert.equal(crew.inspect(id).messages.at(-1).sender,'reader');
    assert.equal(collab.childTool({...children[0]},{operation:'inspect'}).success,false,'identity cannot be spoofed');
    assert.equal(collab.childTool(children[0],{operation:'complete',task_id:first,evidence:'fake'}).success,false,'member cannot complete lead tasks');
    assert.equal(op(id,'complete',{task_id:first,evidence:'Verified first evidence.'}).success,true);
    await until(()=>crew.inspect(id,{task_id:second}).tasks[0].result);
    assert.equal(children.length,1,'second assignment did not spawn a new child');
    assert.equal(crew.inspect(id,{task_id:second}).tasks[0].child_session_id,children[0].id);
    assert.equal(children[0].context.length,3,'current instructions, compact handoff and new assignment retained');
    const snapshot=crew.display(crew.inspect(id).crew_id);assert.equal(snapshot.member_sessions[0].child_session_id,children[0].id);
    assert.equal(op(id,'message',{recipient:'foreign',message:'No'}).success,false);
    crew.end(id,'run');assert.equal(collab.childTool(children[0],{operation:'inspect'}).success,false,'parent end revokes member messaging');
  } finally { runtime.runInvestigation=original;cm.runMemberTurn=originalTurn;crew.end(id,'run'); }
});

test('real Crew child tool loop exposes bounded internal messaging and wakes on the same transcript', async () => {
  const id='real-member-loop';start(id);member(id,'reader');
  const collab=require('../src/main/crewCollaboration');
  const requests=[];
  const assignmentId=task(id,'Inspect workspace files read-only');
  const response=(content,calls=[])=>Response.json({choices:[{finish_reason:calls.length?'tool_calls':'stop',message:{content,tool_calls:calls}}],usage:{prompt_tokens:100,completion_tokens:30}});
  const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const responses=[response('',[call('crew-read','list_directory',{})]),response('',[call('crew-mail','manage_crew',{operation:'message',recipient:'lead',message:'Independent evidence available.'}),call('crew-report','manage_crew',{operation:'report',task_id:assignmentId,status:'finished',note:'Inspected directory; findings returned.'})]),response('Follow-up uses the original directory evidence.')];
  collab.configure(id,{engine:{provider:'local',modelId:'fixture',port:9,contextLength:32768,maxConcurrency:1},rootPath:directory,
    executionContext:require('../src/main/lspExecutionContext').forTool(id,'workspace_write'),
    fetchImpl:async(_url,options)=>{requests.push({...JSON.parse(options.body),_url:String(_url)});assert.ok(responses.length,'unexpected generation');return responses.shift();}});
  const until=async predicate=>{for(let n=0;n<200;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Real member did not settle');};
  try {
    const a=assignmentId;assert.equal(op(id,'dispatch',{task_id:a,name:'reader'}).success,true);
    await until(()=>crew.inspect(id,{task_id:a}).tasks[0].result);
    const first=crew.inspect(id,{task_id:a}).tasks[0];assert.equal(first.status,'running',first.result);
    assert.match(first.result,/Inspected directory/);
    assert.equal(first.member_status,'finished');
    assert.equal(plan.getPlan(id).steps[0].status,'pending');
    assert.ok(!requests[0].tools.some(tool=>tool.function.name==='update_plan'),'members cannot edit the main plan');
    assert.equal(crew.inspect(id).messages[0].sender,'reader');
    const tool=requests[0].tools.find(tool=>tool.function.name==='manage_crew');
    assert.deepEqual(tool.function.parameters.properties.operation.enum,['inspect','message','read_messages','wait_for_message','report','read_board','append_board','propose_task','read_proposals']);
    assert.equal(tool.function.parameters.properties.auto_complete,undefined,'members cannot enable automatic transitions');
    assert.equal(op(id,'message',{recipient:'reader',message:'Explain your existing evidence.'}).success,true);
    await until(()=>crew.inspect(id).messages.at(-1).status==='delivered');
    assert.equal(requests.length,3);
    assert.ok(requests[2].messages.some(message=>String(message.content).includes('Inspected directory; findings returned.')));
    assert.equal(crew.inspect(id).member_sessions[0].child_session_id,first.child_session_id);
  } finally {crew.end(id,'run');}
});

test('Crew mailbox is bounded, scoped and cancelled without replay', () => {
  const id='mail-bounds';start(id);member(id,'reader');
  const collab=require('../src/main/crewCollaboration');collab.configure(id,{});
  for(let n=0;n<100;n++) assert.equal(op(id,'message',{recipient:'reader',message:`Evidence ${n}`}).success,true);
  assert.match(op(id,'message',{recipient:'reader',message:'Overflow'}).error,/100/);
  assert.equal(crew.inspect(id).messages.length,3,'bounded inspection');
  assert.equal(op(id,'cancel').success,true);
  assert.ok(crew.inspect(id).messages.every(mail=>mail.status==='blocked'));
  const crewId=crew.inspect(id).crew_id;crew.end(id,'run');
  assert.equal(crew.display(crewId).active,false);
  assert.equal(op(id,'message',{recipient:'reader',message:'No authorization'}).success,false);
  start(id);assert.ok(crew.inspect(id).messages.every(mail=>mail.status==='blocked'),'new run does not replay old mail');crew.end(id,'run');
});

test('large mailboxes cannot bury targeted tasks; full messages remain paginated and scoped', () => {
  const id='compact-mailbox';start(id);member(id,'reader');
  const taskId=task(id,'Inspect a bounded source file');
  const crewId=crew.inspect(id).crew_id;
  const body='Finding: '+ 'b'.repeat(1800),result='Reply: '+ 'r'.repeat(3900);
  for(let n=0;n<30;n++) storage.db.prepare('INSERT INTO crew_messages(crew_id,run_id,sender,recipient,body,status,result) VALUES(?,?,?,?,?,?,?)')
    .run(crewId,'run','reader','lead',body,'delivered',result);
  const inspected=crew.inspect(id,{task_id:taskId});
  assert.equal(Object.keys(inspected)[1],'tasks');assert.equal(inspected.tasks[0].id,taskId);
  assert.equal(inspected.messages.length,3);assert.equal(inspected.total_messages,30);
  assert.ok(inspected.messages.every(mail=>mail.preview.length<=120 && !Object.hasOwn(mail,'result')));
  assert.ok(JSON.stringify(inspected).length<4000,'targeted response stays small even with a large mailbox');
  let after_id=0,ids=[];
  for(;;){const page=op(id,'read_messages',{after_id});assert.equal(page.success,true);assert.ok(page.messages.length<=5);ids.push(...page.messages.map(mail=>mail.id));if(!page.has_more)break;after_id=page.next_after_id;}
  assert.equal(new Set(ids).size,30);
  const collab=require('../src/main/crewCollaboration');collab.configure(id,{});
  collab.waitSnapshot(id,'event');
  storage.db.prepare("UPDATE crew_messages SET status='blocked' WHERE id=?").run(ids[0]);
  const event=collab.waitSnapshot(id,'event');assert.equal(event.messages[0].id,ids[0],'older message status changes remain observable without repeating bodies');
  assert.equal(event.messages[0].status,'blocked');
  let offset=0,text='';
  for(;;){const page=op(id,'read_messages',{message_id:ids[0],offset});assert.equal(page.success,true);assert.ok(page.content.length<=2000);text+=page.content;if(!page.has_more)break;offset=page.next_offset;}
  assert.equal(text,`Message:\n${body}\n\nReply / outcome:\n${result}`);
  start('foreign-mailbox');assert.equal(op('foreign-mailbox','read_messages',{message_id:ids[0]}).success,false);
  assert.equal(op(id,'read_messages',{after_id:-1}).success,false);
  assert.equal(crew.display(crewId).messages.length,20,'native viewer retains rich display history');
  crew.end(id,'run');crew.end('foreign-mailbox','run');
});

test('wait snapshots contain changed statuses only and completion readiness tracks active member turns', () => {
  const id='compact-waits';start(id);member(id,'reader');
  const collab=require('../src/main/crewCollaboration');collab.configure(id,{});
  const taskId=task(id);op(id,'claim',{task_id:taskId,name:'reader'});
  const sm=require('../src/main/subagents/sessionManager');
  const child=sm.createSession({parentSessionId:id});sm.startSession(child);
  const reserved=crew.assignment(id,taskId,'research');crew.bindChild(id,taskId,child.id,reserved.reservation);
  crew.recordResult(id,taskId,'A'.repeat(4000));
  const active=crew.inspect(id,{task_id:taskId}).tasks[0];
  assert.equal(active.ready_to_complete,false);assert.equal(active.completion_blocker,'member_active');
  const first=collab.waitSnapshot(id,'event');assert.equal(first.tasks.length,1);assert.equal(first.tasks[0].has_result,true);
  assert.equal(Object.hasOwn(first.tasks[0],'result'),false);assert.equal(Object.hasOwn(first.tasks[0],'description'),false);
  assert.ok(JSON.stringify(first).length<2000);
  assert.deepEqual(collab.waitSnapshot(id,'timeout').tasks,[],'unchanged task statuses are not repeated');
  const rejected=op(id,'complete',{task_id:taskId,evidence:'Too soon'});
  assert.deepEqual(rejected.recovery_call,{tool:'manage_crew',arguments:{operation:'wait'}});
  sm.completeSession(child,{result:'Settled evidence'});
  const changed=collab.waitSnapshot(id,'event');assert.equal(changed.tasks.length,1);assert.equal(changed.tasks[0].ready_to_complete,true);
  assert.equal(changed.tasks[0].completion_blocker,null);
  assert.equal(op(id,'complete',{task_id:taskId,evidence:'Verified evidence'}).success,true);
  assert.equal(collab.waitSnapshot(id,'event').tasks[0].status,'completed');crew.end(id,'run');
});

test('member sleep releases inference and resumes the same unfinished assignment on a message', async () => {
  const id='member-sleep';start(id);member(id,'checker');
  const collab=require('../src/main/crewCollaboration'),sm=require('../src/main/subagents/sessionManager');
  const response=(content,calls=[])=>Response.json({choices:[{finish_reason:calls.length?'tool_calls':'stop',message:{content,tool_calls:calls}}],usage:{prompt_tokens:100,completion_tokens:30}});
  const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const responses=[response('',[call('sleep-read','list_directory',{})]),response('',[call('sleep','manage_crew',{operation:'wait_for_message'})]),response('',[call('awake-mail','manage_crew',{operation:'message',recipient:'lead',message:'Verified incoming evidence.'})]),response('Original assignment finished after the incoming message.')];
  const requests=[];
  collab.configure(id,{engine:{provider:'local',modelId:'fixture',port:9,contextLength:32768,maxConcurrency:1},rootPath:directory,executionContext:require('../src/main/lspExecutionContext').forTool(id,'workspace_write'),fetchImpl:async(_url,options)=>{requests.push(JSON.parse(options.body));assert.ok(responses.length,'sleep must not poll');return responses.shift();}});
  const until=async predicate=>{for(let n=0;n<200;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Member sleep/wake did not settle');};
  const taskId=task(id,'Inspect workspace, wait for a message, then verify its evidence.');
  try {
    assert.equal(op(id,'dispatch',{task_id:taskId,name:'checker'}).success,true);
    await until(()=>crew.inspect(id,{task_id:taskId}).tasks[0].assignment_status==='sleeping');
    const sleeping=crew.inspect(id,{task_id:taskId}).tasks[0];
    assert.equal(sleeping.result,null);assert.equal(sleeping.ready_to_complete,false);assert.equal(sleeping.completion_blocker,'waiting_for_message');
    assert.equal(crew.display(crew.inspect(id).crew_id).member_sessions[0].waiting_for_message,true);
    assert.equal(collab.waitSnapshot(id,'event').wait_state.pending_work,true);
    assert.equal(op(id,'complete',{task_id:taskId,evidence:'Too early'}).code,'CREW_WAITING_FOR_MESSAGE');
    await new Promise(resolve=>setTimeout(resolve,40));assert.equal(requests.length,2,'no inference while sleeping');
    const childId=sleeping.child_session_id,used=sm.getSession(childId).budgetState.toolCalls;
    assert.equal(op(id,'message',{recipient:'checker',message:'Here is the evidence to verify.'}).success,true);
    await until(()=>crew.inspect(id,{task_id:taskId}).tasks[0].ready_to_complete);
    const settled=crew.inspect(id,{task_id:taskId}).tasks[0];
    assert.equal(settled.child_session_id,childId);assert.match(settled.result,/Original assignment finished/);
    assert.equal(requests.length,4);assert.ok(requests[2].messages.some(message=>String(message.content).includes('Continue your suspended Crew assignment')));
    assert.ok(sm.getSession(childId).budgetState.toolCalls>used,'consumption remains cumulative');
    assert.equal(op(id,'complete',{task_id:taskId,evidence:'Verified resumed assignment result.'}).success,true);
  } finally {crew.end(id,'run');}
});

test('finished assignment can complete while its member processes later mail; active assignment still cannot', async () => {
  const id='assignment-vs-mail';start(id);member(id,'reader');
  const collab=require('../src/main/crewCollaboration'),runtime=require('../src/main/subagents'),cm=require('../src/main/subagents/continuationManager'),sm=require('../src/main/subagents/sessionManager');
  collab.configure(id,{rootPath:directory,executionContext:require('../src/main/lspExecutionContext').forTool(id,'workspace_write')});
  const original=runtime.runInvestigation,originalTurn=cm.runMemberTurn;
  let child,finish,mailStarted=false;
  const until=async predicate=>{for(let n=0;n<100;n++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Mail turn did not start');};
  runtime.runInvestigation=async options=>{child=sm.createSession({parentSessionId:id});sm.startSession(child);options.onSpawn(child.id);await new Promise(resolve=>setImmediate(resolve));sm.completeSession(child,{result:'Finished assignment evidence'});return 'Finished assignment evidence';};
  cm.runMemberTurn=async()=>{sm.waitSession(child);sm.resumeSession(child);mailStarted=true;await new Promise(resolve=>{finish=resolve;});sm.completeSession(child,{result:'Mail handled'});return 'Mail handled';};
  try {
    const taskId=task(id);op(id,'dispatch',{task_id:taskId,name:'reader'});
    await until(()=>crew.inspect(id,{task_id:taskId}).tasks[0].ready_to_complete);
    op(id,'message',{recipient:'reader',message:'A separate follow-up question.'});await until(()=>mailStarted);
    assert.equal(child.status,'running');
    assert.equal(crew.inspect(id,{task_id:taskId}).tasks[0].ready_to_complete,true,'mail turn does not undo settled assignment');
    assert.equal(op(id,'complete',{task_id:taskId,evidence:'Verified the already finished assignment.'}).success,true);
    finish();await until(()=>child.status==='completed');
  } finally {finish?.();runtime.runInvestigation=original;cm.runMemberTurn=originalTurn;crew.end(id,'run');}
});

test('parent end blocks sleeping assignments and does not restore their execution on a new request', async () => {
  const id='sleep-end';start(id);member(id,'reader');
  const collab=require('../src/main/crewCollaboration'),runtime=require('../src/main/subagents'),sm=require('../src/main/subagents/sessionManager');
  collab.configure(id,{rootPath:directory,executionContext:require('../src/main/lspExecutionContext').forTool(id,'workspace_write')});
  const original=runtime.runInvestigation;let child,calls=0;
  runtime.runInvestigation=async options=>{calls++;child=sm.createSession({parentSessionId:id});sm.startSession(child);options.onSpawn(child.id);child.crewWaiting=true;sm.completeSession(child,{result:'Waiting'});return 'Waiting';};
  try {
    const a=task(id);op(id,'dispatch',{task_id:a,name:'reader'});
    for(let n=0;n<100 && crew.inspect(id,{task_id:a}).tasks[0].assignment_status!=='sleeping';n++) await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(crew.inspect(id,{task_id:a}).tasks[0].assignment_status,'sleeping');
    const crewId=crew.inspect(id).crew_id;crew.end(id,'run');
    assert.equal(crew.display(crewId).run.status,'interrupted');assert.equal(crew.display(crewId).tasks[0].status,'blocked');
    assert.equal(collab.childTool(child,{operation:'wait_for_message'}).success,false);
    crew.begin(id,'new-run','@crew Inspect saved records only.','workspace_write');
    await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1,'no replay after parent end');
    assert.equal(crew.inspect(id,{task_id:a}).tasks[0].status,'blocked');
    crew.end(id,'new-run');
  } finally {runtime.runInvestigation=original;crew.end(id,'run');}
});

test('mail arriving before the sleep boundary wakes the assignment once without a second spawn', async () => {
  const id='early-sleep-mail';start(id);member(id,'reader');
  const collab=require('../src/main/crewCollaboration'),runtime=require('../src/main/subagents'),cm=require('../src/main/subagents/continuationManager'),sm=require('../src/main/subagents/sessionManager');
  collab.configure(id,{rootPath:directory,executionContext:require('../src/main/lspExecutionContext').forTool(id,'workspace_write')});
  const original=runtime.runInvestigation,originalTurn=cm.runMemberTurn;let spawns=0,resumes=0;
  runtime.runInvestigation=async options=>{spawns++;const child=sm.createSession({parentSessionId:id});sm.startSession(child);options.onSpawn(child.id);op(id,'message',{recipient:'reader',message:'Arrived before you slept.'});child.crewWaiting=true;sm.completeSession(child,{result:'Waiting'});return 'Waiting';};
  cm.runMemberTurn=async(childId,instruction)=>{resumes++;assert.match(instruction,/Continue your suspended Crew assignment/);assert.match(instruction,/Arrived before/);return 'Task finished using the early message';};
  try {
    const a=task(id);op(id,'dispatch',{task_id:a,name:'reader'});
    for(let n=0;n<100&&!crew.inspect(id,{task_id:a}).tasks[0].ready_to_complete;n++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(crew.inspect(id,{task_id:a}).tasks[0].ready_to_complete,true);
    assert.equal(spawns,1);assert.equal(resumes,1);assert.equal(crew.inspect(id).messages[0].status,'delivered');
  } finally {runtime.runInvestigation=original;cm.runMemberTurn=originalTurn;crew.end(id,'run');}
});

test('cancelling a sleeping Crew prevents late mail from waking it', async () => {
  const id='cancel-sleep';start(id);member(id,'reader');
  const collab=require('../src/main/crewCollaboration'),runtime=require('../src/main/subagents'),sm=require('../src/main/subagents/sessionManager');
  collab.configure(id,{rootPath:directory,executionContext:require('../src/main/lspExecutionContext').forTool(id,'workspace_write')});
  const original=runtime.runInvestigation;let spawns=0;
  runtime.runInvestigation=async options=>{spawns++;const child=sm.createSession({parentSessionId:id});sm.startSession(child);options.onSpawn(child.id);child.crewWaiting=true;sm.completeSession(child,{result:'Waiting'});return 'Waiting';};
  try {
    const a=task(id);op(id,'dispatch',{task_id:a,name:'reader'});
    for(let n=0;n<100&&crew.inspect(id,{task_id:a}).tasks[0].assignment_status!=='sleeping';n++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(crew.inspect(id,{task_id:a}).tasks[0].assignment_status,'sleeping');
    assert.equal(op(id,'cancel').success,true);
    assert.equal(crew.inspect(id,{task_id:a}).tasks[0].status,'blocked');
    assert.equal(op(id,'message',{recipient:'reader',message:'Late message'}).success,false);
    await new Promise(resolve=>setImmediate(resolve));assert.equal(spawns,1);
  } finally {runtime.runInvestigation=original;crew.end(id,'run');}
});

test('sleep does not bypass an exhausted shared tool allowance', async () => {
  const id=make('sleep-budget');crew.begin(id,'run','@crew Verify limits.','workspace_write',{id:'sleep-budget-scope',toolCalls:0,maxToolCalls:1});member(id,'reader');
  const collab=require('../src/main/crewCollaboration');let requests=0;
  collab.configure(id,{engine:{provider:'local',modelId:'fixture',port:9,contextLength:32768,maxConcurrency:1},rootPath:directory,executionContext:require('../src/main/lspExecutionContext').forTool(id,'workspace_write'),fetchImpl:async()=>{
    requests++;return Response.json({choices:[{finish_reason:requests===1?'tool_calls':'stop',message:requests===1?{content:'',tool_calls:[{id:'budget-sleep',type:'function',function:{name:'manage_crew',arguments:'{"operation":"wait_for_message"}'}}]}:{content:'Tool budget exhausted; assignment unfinished.'}}],usage:{prompt_tokens:100,completion_tokens:30}});
  }});
  try {
    const a=task(id);op(id,'dispatch',{task_id:a,name:'reader'});
    for(let n=0;n<200&&crew.inspect(id,{task_id:a}).tasks[0].status!=='blocked';n++)await new Promise(resolve=>setTimeout(resolve,10));
    const stopped=crew.inspect(id,{task_id:a}).tasks[0];assert.equal(stopped.status,'blocked');assert.equal(stopped.ready_to_complete,false);assert.notEqual(stopped.assignment_status,'sleeping');
    assert.equal(crew.inspect(id).run.tool_calls,1);assert.equal(op(id,'complete',{task_id:a,evidence:'Cannot pretend success'}).code,'CREW_ASSIGNMENT_INCOMPLETE');
  } finally {crew.end(id,'run');}
});

test('whole Crew cancellation is terminal for every mutation but still inspectable', () => {
  const id='terminal-cancel';start(id);member(id);const taskId=task(id);
  assert.equal(crew.cancelled(id),false);
  op(id,'cancel'); assert.equal(crew.cancelled(id),true);
  for(const operation of ['dispatch','add_task','add_member','message','release','complete','cancel']) {
    const result=op(id,operation,{task_id:taskId,name:'builder'});
    assert.equal(result.code,'CREW_CANCELLED');assert.equal(result.terminal,true);assert.equal(result.retryable,false);
    assert.match(result.next_action,/Do not retry/);
  }
  assert.equal(op(id,'inspect').success,true);
  crew.end(id,'run');assert.equal(crew.cancelled(id),false);
});


test('assignments require a main-plan step owned by this chat; legacy links can be repaired', () => {
  const id='plan-links', foreign='foreign-plan-links'; start(id);start(foreign);
  assert.equal(op(id,'add_task',{description:'Missing link'}).code,'CREW_PLAN_STEP_REQUIRED');
  assert.equal(op(id,'add_task',{description:'Foreign link',plan_step_id:stepFor(foreign)}).code,'CREW_PLAN_STEP_REQUIRED');
  const step=stepFor(id), taskId=task(id);
  const linked=crew.inspect(id,{task_id:taskId}).tasks[0];
  assert.equal(linked.plan_step_id,step);assert.equal(linked.plan_step_description,'Deliver the request');
  assert.equal(op(id,'link_task',{task_id:taskId,plan_step_id:stepFor(foreign)}).success,false);
  plan.updatePlan(id,{action:'update',remove_step_ids:[step],steps:[{description:'Revised deliverable'}]});
  member(id);
  assert.equal(op(id,'claim',{task_id:taskId,name:'builder'}).code,'CREW_PLAN_STEP_REQUIRED');
  assert.equal(op(id,'link_task',{task_id:taskId,plan_step_id:stepFor(id)}).success,true);
  assert.equal(plan.updatePlan(id,{action:'update',requirements:[{id:'r1',step_ids:[stepFor(id)]}]}).success,true);
  assert.equal(op(id,'claim',{task_id:taskId,name:'builder'}).success,true);
  // Existing rows with no link remain readable and can be attached by the lead.
  storage.db.prepare('UPDATE crew_tasks SET plan_step_id=NULL WHERE id=?').run(taskId);
  assert.equal(crew.inspect(id,{task_id:taskId}).tasks[0].plan_step_id,null);
  assert.equal(op(id,'link_task',{task_id:taskId,plan_step_id:stepFor(id)}).success,true);
  crew.end(id,'run');crew.end(foreign,'run');
});

test('runtime-bound members report only their assignment; reports never complete plans or dependencies', async () => {
  const id='member-plan-report';start(id);member(id,'builder');member(id,'other');
  const taskId=task(id), dependent=task(id,'Review implementation',[taskId]);
  op(id,'claim',{task_id:taskId,name:'builder'});
  const sm=require('../src/main/subagents/sessionManager'), collab=require('../src/main/crewCollaboration');
  const child=sm.createSession({parentSessionId:id});sm.startSession(child);
  const reservation=crew.assignment(id,taskId,'research');crew.bindChild(id,taskId,child.id,reservation.reservation);collab.bind(child,id,'builder');
  const other=sm.createSession({parentSessionId:id});sm.startSession(other);collab.bind(other,id,'other');
  const before=plan.getPlan(id);
  collab.configure(id,{});collab.waitSnapshot(id,'event');
  const report={operation:'report',task_id:taskId,status:'finished',note:'Changed parser; focused tests passed.'};
  assert.equal(collab.childTool(other,report).success,false);
  assert.equal(collab.childTool({...child},report).success,false,'copied identities have no authority');
  assert.equal(collab.childTool(child,{...report,status:'completed'}).success,false);
  assert.equal(collab.childTool(child,{...report,note:''}).success,false);
  assert.equal(collab.childTool(child,{operation:'complete',task_id:taskId,evidence:'Claim'}).success,false);
  assert.equal(collab.childTool(child,report).success,true);
  assert.equal(collab.waitSnapshot(id,'event').tasks[0].member_status,'finished');
  const after=plan.getPlan(id);
  assert.equal(after.revision,before.revision);assert.equal(after.steps[0].status,'pending');
  assert.deepEqual(after.steps[0].crew,{total:2,completed:0,awaiting_review:1,blocked:0});
  assert.equal(crew.inspect(id,{task_id:dependent}).tasks[0].ready,false);
  assert.equal(op(id,'complete',{task_id:taskId,evidence:'Not settled'}).success,false);
  assert.equal(op(id,'link_task',{task_id:taskId,plan_step_id:stepFor(id)}).success,false);
  assert.equal(collab.childTool(child,{...report,status:'blocked',note:'Need the API contract.'}).success,true);
  assert.equal(plan.getPlan(id).steps[0].crew.blocked,1);
  sm.completeSession(child,{result:'Focused tests passed.'});crew.recordResult(id,taskId,'Focused tests passed.');
  assert.equal(collab.childTool(child,report).success,false,'idle members cannot report');
  assert.equal(op(id,'complete',{task_id:taskId,evidence:'Reviewed changes and test output.'}).success,true);
  assert.equal(plan.getPlan(id).steps[0].crew.completed,1);
  assert.equal(plan.getPlan(id).steps[0].status,'pending','only the main agent advances the plan');
  assert.equal(crew.inspect(id,{task_id:dependent}).tasks[0].ready,true);
  storage.closeDatabase();storage.initDatabase();
  assert.equal(crew.inspect(id,{task_id:taskId}).tasks[0].member_note,'Need the API contract.');
  crew.end(id,'run');sm.completeSession(other,{result:'No assignment.'});
});

test('Crew progress reuses the plan push, coalescing notifications without changing revision', async () => {
  const id='crew-plan-push';start(id);task(id);
  await new Promise(resolve=>setImmediate(resolve));
  const sent=[];
  planWindows=[{isDestroyed:()=>false,webContents:{isDestroyed:()=>false,send:(channel,payload)=>sent.push({channel,payload})}}];
  try {
    plan.notifyCrewProgress(id);plan.notifyCrewProgress(id);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(sent.length,1);assert.equal(sent[0].channel,'session:plan-updated');
    assert.equal(sent[0].payload.sessionId,id);assert.equal(sent[0].payload.plan.revision,1);
    assert.equal(sent[0].payload.plan.steps[0].crew.total,1);
  } finally {planWindows=[];crew.end(id,'run');}
});


test('a queued assignment whose plan step is removed stops with a repairable blocker', async () => {
  const id='removed-queued-plan';start(id);member(id);
  const collab=require('../src/main/crewCollaboration');collab.configure(id,{});
  const taskId=task(id),step=stepFor(id);
  assert.equal(op(id,'dispatch',{task_id:taskId,name:'builder'}).success,true);
  plan.updatePlan(id,{action:'update',remove_step_ids:[step],steps:[{description:'Replacement step'}]});
  await new Promise(resolve=>setImmediate(resolve));
  const blocked=crew.inspect(id,{task_id:taskId}).tasks[0];
  assert.equal(blocked.status,'blocked');assert.equal(blocked.assignment_status,'blocked');
  assert.match(blocked.evidence,/plan_step_id/);assert.equal(blocked.child_session_id,null);
  assert.equal(op(id,'link_task',{task_id:taskId,plan_step_id:stepFor(id)}).success,true);
  assert.equal(op(id,'release',{task_id:taskId}).success,true);
  crew.end(id,'run');
});

test('migration keeps legacy assignments and adds nullable plan links without restoring authority', () => {
  const id='legacy-plan-migration';start(id);const taskId=task(id);crew.end(id,'run');
  // Emulate the pre-link schema in this fixture's disposable database.
  for (const column of ['plan_step_id','member_status','member_note']) storage.db.prepare(`ALTER TABLE crew_tasks DROP COLUMN ${column}`).run();
  storage.closeDatabase();storage.initDatabase();
  const crewId=storage.db.prepare('SELECT id FROM crews WHERE session_id=?').get(id).id;
  const saved=crew.display(crewId).tasks.find(item=>item.id===taskId);
  assert.equal(saved.plan_step_id,null);assert.equal(saved.member_status,null);assert.equal(saved.member_note,'');
  assert.equal(crew.enabled(id),false);
});


test('checkpoint reader returns owned empty history and budget/reporting guidance distinguishes reservations from execution',()=>{
  start('checkpoint-reader');
  const result=op('checkpoint-reader','read_checkpoints');
  assert.equal(result.success,true);assert.deepEqual(result.checkpoints,[]);
  assert.equal(result.crew_id,op('checkpoint-reader','inspect').crew_id);
  const instructions=crew.section('checkpoint-reader');
  assert.match(instructions,/reserved tokens are an allowance held for unknown usage/);
  assert.match(instructions,/configuration or queue admission alone is NOT EXERCISED/);
  assert.match(instructions,/do not create replacement assignments or raise ceilings/);
});

test('embedded protocol tags are rejected before Crew mutation with separate-field guidance',()=>{
  start('malformed-protocol');
  const bad={operation:'add_member',name:'marge</arg_value><arg_key>role</arg_key>tiny-js-worker'};
  const result=op('malformed-protocol',bad.operation,{name:bad.name});
  assert.equal(result.code,'CREW_MALFORMED_ARGUMENTS');assert.equal(result.not_executed,true);
  assert.deepEqual(result.invalid_fields,['name']);assert.equal(result.error_type,'validation');
  assert.match(result.suggested_action,/separate properties/);
  assert.equal(op('malformed-protocol','inspect').members.length,0);
  const correct=op('malformed-protocol','add_member',{name:'marge',profile:'research'});
  assert.equal(correct.success,true);
  const rejected=op('malformed-protocol','add_task',{task_id:'task-a</arg_value><arg_key>description</arg_key>lost'});
  assert.equal(rejected.code,'CREW_MALFORMED_ARGUMENTS');assert.deepEqual(rejected.invalid_fields,['task_id']);
  assert.equal(op('malformed-protocol','inspect').tasks.length,0);
  // XML discussed as task content is data, not an invalid routing identity.
  const ordinary=op('malformed-protocol','add_task',{description:'Document literal <arg_key> syntax.',plan_step_id:stepFor('malformed-protocol')});
  assert.equal(ordinary.success,true);
});

test('unfinished Crew work cannot complete its main-plan step and legacy false completion stays visibly blocked',()=>{
  const id='truthful-progress';start(id);member(id);
  const taskId=task(id,'Deliver and independently verify the implementation'),step=stepFor(id);
  const before=plan.getPlan(id).revision;
  let result=plan.updatePlan(id,{action:'update',steps:[{id:step,status:'completed',note:'All activities were attempted.'}]});
  assert.equal(result.code,'CREW_WORK_UNFINISHED');assert.match(result.next_action,/unfinished/);
  assert.equal(plan.getPlan(id).revision,before,'rejected completion is atomic');
  op(id,'claim',{task_id:taskId,name:'reader'});op(id,'block',{task_id:taskId,evidence:'Verification could not finish.'});
  result=plan.updatePlan(id,{action:'update',steps:[{id:step,status:'completed'}]});assert.equal(result.code,'CREW_WORK_UNFINISHED');
  assert.equal(plan.updatePlan(id,{action:'update',steps:[{id:step,status:'blocked',note:'Crew verification remains unfinished.'}]}).success,true);
  storage.db.prepare("UPDATE workspace_plan_steps SET status='completed' WHERE id=? AND session_id=?").run(step,id);
  const saved=plan.getPlan(id);assert.equal(saved.steps[0].status,'blocked');assert.equal(saved.steps[0].completion_blocker,'unfinished_crew_assignments');
  const list=plan.getProjectPlans(id,{action:'list',limit:50});
  assert.equal(list.plans.find(item=>item.session_id===id).status,'blocked','project summaries agree with detailed progress');
  storage.db.prepare("UPDATE crew_tasks SET status='completed' WHERE id=?").run(taskId);
  storage.db.prepare("UPDATE crew_quality SET state='stale' WHERE task_id=?").run(taskId);
  assert.equal(plan.updatePlan(id,{action:'update',steps:[{id:step,status:'completed'}]}).code,'CREW_WORK_UNFINISHED');
  storage.db.prepare("UPDATE crew_quality SET state='passed' WHERE task_id=?").run(taskId);
  assert.equal(plan.updatePlan(id,{action:'update',steps:[{id:step,status:'completed'}]}).success,true);
});

test('the real main-plan refusal stops Crew lead execution before a following file write',async()=>{
  const id='stop-on-real-refusal';start(id);member(id);task(id,'Unfinished implementation');const step=stepFor(id);
  const {runMemoryChat}=await import('../src/lib/memoryChat.mjs');let requests=0,writes=0,stats;
  const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const output=await runMemoryChat({baseUrl:'http://fixture',modelId:'fixture',messages:[{role:'system',content:'Rules.'},{role:'user',content:'@crew Stop on any failed lead tool call.'}],
    chatTools:['update_plan','write_project_file'].map(name=>({type:'function',function:{name}})),resolveTool:name=>({toolName:name,serverName:'native'}),onStats:value=>{stats=value;},
    fetchImpl:async()=>{requests++;assert.equal(requests,1);return Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:[call('too-early','update_plan',{action:'update',steps:[{id:step,status:'completed'}]}),call('must-not-write','write_project_file',{relative_path:'unexpected.txt',content:'never'})]}}]});},
    executeTool:async tool=>{if(tool.name==='update_plan')return plan.updatePlan(id,JSON.parse(tool.arguments));writes++;return {success:true};}});
  assert.equal(writes,0);assert.equal(plan.getPlan(id).steps[0].status,'pending');
  assert.deepEqual(stats.toolOutcomes,{tool_calls:1,failed_calls:1,validation_refusals:1,not_executed:1});assert.match(output,/CREW_WORK_UNFINISHED/);
  crew.end(id,'run');
});
