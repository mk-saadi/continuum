'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'crew-coordination-')),load=Module._load;
Module._load=function(name,...args){if(name==='electron')return {app:{isReady:()=>true,getPath:()=>directory},BrowserWindow:{getAllWindows:()=>[]}};return load.call(this,name,...args);};
const storage=require('../src/main/db');storage.initDatabase(directory);
const crew=require('../src/main/crew'),collab=require('../src/main/crewCollaboration'),contexts=require('../src/main/lspExecutionContext'),plans=require('../src/main/workspacePlan'),children=require('../src/main/subagents/sessionManager');
const project=require('../src/main/projectManager').createProject({name:'Coordination',root_path:directory});
let serial=0;const ids=new Set(),op=(id,operation,args={})=>crew.execute(id,{operation,...args});
function fixture(){const id='coordination-'+(++serial);ids.add(id);require('../src/main/sessionManager').getOrCreateSession(id,'fixture',project.id);contexts.createContext(id,'workspace_write','run');crew.begin(id,'run','@crew Coordinate the scoped task.','workspace_write');plans.updatePlan(id,{action:'create',steps:[{description:'Implement the task'}]});return {id,step:plans.getPlan(id).steps[0].id};}
function member(f,name='reader'){
  assert.equal(op(f.id,'add_member',{name}).success,true);
  const task=op(f.id,'add_task',{description:'Inspect evidence',plan_step_id:f.step}).created_task_id;
  assert.equal(op(f.id,'claim',{name,task_id:task}).success,true);
  const reserved=crew.assignment(f.id,task,'research'),child=children.createSession({parentSessionId:f.id});children.startSession(child);crew.bindChild(f.id,task,child.id,reserved.reservation);collab.bind(child,f.id,name);
  return {child,task,call:(operation,args={})=>collab.childTool(child,{operation,...args})};
}
test.after(async()=>{for(const id of ids)crew.end(id,'run');await new Promise(resolve=>setImmediate(resolve));storage.closeDatabase();Module._load=load;fs.rmSync(directory,{recursive:true,force:true});});

test('members append shared facts; only the lead edits or removes, even for a member named lead',()=>{
  const f=fixture(),m=member(f,'lead');
  const entry=m.call('append_board',{entry:'Parser returns a number.'});assert.equal(entry.success,true);
  assert.equal(m.call('read_board').entries[0].body,'Parser returns a number.');
  for(const operation of ['edit_board','remove_board','approve_proposal','reject_proposal'])assert.equal(m.call(operation,{entry_id:entry.entry_id,entry:'overwrite',proposal_id:1,evidence:'pretend'}).success,false);
  assert.equal(op(f.id,'edit_board',{entry_id:entry.entry_id,entry:'Agreed interface: parser returns a finite number.'}).success,true);
  assert.equal(crew.inspect(f.id).board.entries[0].edited_by_lead,1);
  assert.equal(collab.childTool({...m.child},{operation:'append_board',entry:'forged identity'}).success,false);
  assert.equal(op(f.id,'remove_board',{entry_id:entry.entry_id}).success,true);assert.equal(crew.inspect(f.id).board.total,0);
  children.completeSession(m.child,{result:'Finished'});
  assert.equal(m.call('append_board',{entry:'idle write'}).success,false);
});
test('board previews and pages are bounded; revision changes surface through wait without repeated content',async()=>{
  const f=fixture();collab.configure(f.id,{});await new Promise(resolve=>setImmediate(resolve));
  const entries=[];for(let n=0;n<32;n++)entries.push(op(f.id,'append_board',{entry:`Fact ${n}: `+'x'.repeat(300)}).entry_id);
  assert.equal(op(f.id,'append_board',{entry:'overflow'}).code,'CREW_BOARD_LIMIT');
  const preview=crew.inspect(f.id).board;assert.equal(preview.entries.length,5);assert.equal(preview.has_more,true);assert.ok(preview.entries.every(row=>row.body.length<=180));
  const first=op(f.id,'read_board');assert.equal(first.entries.length,8);assert.equal(first.next_offset,8);
  collab.waitSnapshot(f.id,'event');assert.equal(collab.waitSnapshot(f.id,'event').coordination,undefined);
  op(f.id,'edit_board',{entry_id:entries[0],entry:'An older interface was corrected.'});
  assert.ok(collab.waitSnapshot(f.id,'event').coordination);assert.equal(collab.waitSnapshot(f.id,'event').coordination,undefined);
  assert.equal(op(f.id,'read_board',{entry_id:entries[0]}).entries[0].body,'An older interface was corrected.');
});
test('member proposals stay outside the task graph until approved, and approval is idempotent',()=>{
  const f=fixture(),m=member(f),before=plans.getPlan(f.id),count=crew.inspect(f.id).total_tasks;
  const proposed=m.call('propose_task',{description:'Add a discovered regression test.',plan_step_id:f.step,write_scope:['test/**'],dependencies:[m.task],acceptance_checks:[{kind:'file_exists',path:'test/value.test.cjs'}],auto_complete:true});
  assert.equal(proposed.success,true);assert.equal(crew.inspect(f.id).total_tasks,count);assert.equal(crew.inspect(f.id).proposals.pending,1);
  assert.equal(plans.getPlan(f.id).revision,before.revision);
  assert.equal(m.call('approve_proposal',{proposal_id:proposed.proposal_id}).success,false);
  const accepted=op(f.id,'approve_proposal',{proposal_id:proposed.proposal_id});assert.equal(accepted.success,true,accepted.error);
  const task=crew.inspect(f.id,{task_id:accepted.created_task_id}).tasks[0];assert.equal(task.status,'pending');assert.equal(task.owner,null);assert.equal(task.plan_step_id,f.step);assert.equal(task.auto_complete,false,'a member cannot opt into automatic transitions');assert.deepEqual(task.dependencies,[m.task]);
  assert.equal(op(f.id,'approve_proposal',{proposal_id:proposed.proposal_id}).created_task_id,task.id);assert.equal(crew.inspect(f.id).total_tasks,count+1);
  const rejected=m.call('propose_task',{description:'Optional follow-up'});assert.equal(op(f.id,'reject_proposal',{proposal_id:rejected.proposal_id,evidence:'Outside the current request.'}).success,true);
  assert.equal(op(f.id,'approve_proposal',{proposal_id:rejected.proposal_id,plan_step_id:f.step}).code,'CREW_PROPOSAL_RESOLVED');
  assert.equal(m.call('read_proposals',{proposal_id:rejected.proposal_id}).proposal.note,'Outside the current request.');
});
test('proposal approval validates the main plan and remains atomic on errors',()=>{
  const f=fixture(),other=fixture(),m=member(f);
  const proposed=m.call('propose_task',{description:'Investigate another interface.'});
  const count=crew.inspect(f.id).total_tasks;
  assert.equal(op(f.id,'approve_proposal',{proposal_id:proposed.proposal_id,plan_step_id:other.step}).code,'CREW_PLAN_STEP_REQUIRED');
  assert.equal(crew.inspect(f.id).total_tasks,count);assert.equal(crew.inspect(f.id).proposals.pending,1);
  assert.equal(op(other.id,'approve_proposal',{proposal_id:proposed.proposal_id,plan_step_id:other.step}).code,'CREW_PROPOSAL_NOT_FOUND');
  const entry=op(f.id,'append_board',{entry:'Private to this Crew.'}).entry_id;
  assert.equal(op(other.id,'edit_board',{entry_id:entry,entry:'foreign overwrite'}).code,'CREW_ENTRY_NOT_FOUND');
  assert.equal(op(f.id,'approve_proposal',{proposal_id:proposed.proposal_id,plan_step_id:f.step,dependencies:[],auto_complete:true}).code,'CREW_CHECKS_REQUIRED');
  assert.equal(crew.inspect(f.id).proposals.pending,1);assert.equal(crew.inspect(f.id).total_tasks,count);
});
test('proposal validation and limits cannot bypass scope rules or grow prompt state without bounds',()=>{
  const f=fixture(),m=member(f);
  assert.equal(m.call('propose_task',{description:'Escape',write_scope:['../outside']}).success,false);
  assert.equal(m.call('propose_task',{description:'Invalid check',acceptance_checks:[{kind:'test',command:'true',cwd:'../outside'}]}).success,false);
  for(let n=0;n<32;n++)assert.equal(m.call('propose_task',{description:`Follow-up ${n}: `+'x'.repeat(300)}).success,true);
  assert.equal(m.call('propose_task',{description:'overflow'}).success,false);
  const preview=crew.inspect(f.id).proposals;assert.equal(preview.items.length,3);assert.equal(preview.has_more,true);assert.equal(preview.pending,32);
  assert.equal(op(f.id,'read_proposals').proposals.length,5);
});
test('the real member loop receives shared facts and can propose work without lead relaying or automatic dispatch',async()=>{
  const f=fixture();op(f.id,'append_board',{entry:'Agreed interface: parser returns a finite number.'});
  op(f.id,'add_member',{name:'reader'});
  const task=op(f.id,'add_task',{description:'Inspect the interface and report discovered follow-up work.',plan_step_id:f.step}).created_task_id;
  const call=(id,args)=>({id,type:'function',function:{name:'manage_crew',arguments:JSON.stringify(args)}});
  const turns=[[
    call('shared-fact',{operation:'append_board',entry:'Observed fact: empty input needs explicit handling.'}),
    call('suggestion',{operation:'propose_task',description:'Add empty-input regression coverage.',plan_step_id:f.step,write_scope:['test/**']})
  ],[call('finished',{operation:'report',task_id:task,status:'finished',note:'Inspected interface; proposed the discovered regression.'})]];
  let requests=0;
  collab.configure(f.id,{engine:{provider:'local',modelId:'coordination-fixture',port:9,contextLength:32768,maxConcurrency:1},rootPath:directory,executionContext:contexts.forTool(f.id,'workspace_write'),fetchImpl:async(_url,request)=>{
    const body=JSON.parse(request.body);assert.ok(body.messages.some(message=>String(message.content).includes('Agreed interface: parser returns a finite number.')));
    requests++;assert.ok(turns.length,'No relay or replacement model request is expected');
    return Response.json({choices:[{finish_reason:'tool_calls',message:{content:'',tool_calls:turns.shift()}}],usage:{prompt_tokens:100,completion_tokens:20}});
  }});
  assert.equal(op(f.id,'dispatch',{task_id:task,name:'reader'}).success,true);
  for(let n=0;n<300&&crew.inspect(f.id,{task_id:task}).tasks[0].assignment_status!=='settled';n++)await new Promise(resolve=>setTimeout(resolve,10));
  const state=crew.inspect(f.id);assert.equal(state.tasks[0].assignment_status,'settled');assert.equal(requests,2);assert.equal(state.board.total,2);assert.equal(state.proposals.pending,1);assert.equal(state.total_tasks,1);
});
test('revocation and cancellation stop coordination mutations without hiding saved facts',()=>{
  const f=fixture(),m=member(f);op(f.id,'append_board',{entry:'Keep the agreed interface.'});
  contexts.createContext(f.id,'read_only','run');assert.equal(m.call('append_board',{entry:'revoked'}).success,false);assert.equal(op(f.id,'append_board',{entry:'revoked'}).code,'CREW_READ_ONLY');assert.equal(op(f.id,'read_board').entries.length,1);
  contexts.createContext(f.id,'workspace_write','run');assert.equal(op(f.id,'cancel').success,true);
  assert.equal(op(f.id,'append_board',{entry:'cancelled'}).code,'CREW_CANCELLED');assert.equal(op(f.id,'read_board').entries.length,1);
  crew.end(f.id,'run');assert.equal(m.call('propose_task',{description:'expired'}).success,false);assert.equal(op(f.id,'read_board').code,'CREW_NOT_ENABLED');
});
test('coordination persists, deletion cascades, and schema upgrades never enable automation or restore authority',async()=>{
  const f=fixture();const entry=op(f.id,'append_board',{entry:'Persist this decision.'});op(f.id,'propose_task',{description:'Saved suggestion'});
  const task=op(f.id,'add_task',{description:'Manual by default',plan_step_id:f.step}).created_task_id;
  const crewId=crew.inspect(f.id).crew_id;crew.end(f.id,'run');
  for(const id of ids)crew.end(id,'run');await new Promise(resolve=>setImmediate(resolve));
  storage.db.prepare('ALTER TABLE crews DROP COLUMN coordination_revision').run();storage.db.prepare('ALTER TABLE crew_tasks DROP COLUMN auto_complete').run();
  storage.closeDatabase();storage.initDatabase(directory);
  assert.equal(crew.enabled(f.id),false);const display=crew.display(crewId);assert.equal(display.board.entries[0].id,entry.entry_id);assert.equal(display.proposals.pending,1);assert.equal(display.tasks.find(row=>row.id===task).auto_complete,false);
  storage.db.prepare('DELETE FROM sessions WHERE id=?').run(f.id);
  assert.equal(storage.db.prepare('SELECT count(*) n FROM crew_board_entries WHERE crew_id=?').get(crewId).n,0);assert.equal(storage.db.prepare('SELECT count(*) n FROM crew_task_proposals WHERE crew_id=?').get(crewId).n,0);
});

test('approval validates lead dependencies atomically and overrides an empty member proposal',()=>{
  const f=fixture(),m=member(f),p=m.call('propose_task',{description:'Follow-up after the prerequisite.'});
  const before=crew.inspect(f.id).total_tasks;
  assert.equal(op(f.id,'approve_proposal',{proposal_id:p.proposal_id,plan_step_id:f.step,dependencies:['missing-task']}).code,'CREW_TASK_NOT_FOUND');
  assert.equal(crew.inspect(f.id).total_tasks,before);assert.equal(crew.inspect(f.id).proposals.pending,1);
  const approved=op(f.id,'approve_proposal',{proposal_id:p.proposal_id,plan_step_id:f.step,dependencies:[m.task]});
  assert.equal(approved.success,true);const child=crew.inspect(f.id,{task_id:approved.created_task_id}).tasks[0];
  assert.deepEqual(child.dependencies,[m.task]);assert.equal(child.ready,false);
});
