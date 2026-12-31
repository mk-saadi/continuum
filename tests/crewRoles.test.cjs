'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'crew-roles-')),load=Module._load;
Module._load=function(name,...args){if(name==='electron')return {app:{isReady:()=>true,getPath:()=>directory},BrowserWindow:{getAllWindows:()=>[]}};return load.call(this,name,...args);};
const storage=require('../src/main/db');storage.initDatabase(directory);
const crew=require('../src/main/crew'),roles=require('../src/main/crewRoles'),collab=require('../src/main/crewCollaboration'),plans=require('../src/main/workspacePlan'),contexts=require('../src/main/lspExecutionContext'),models=require('../src/main/subagents/modelSelection');
const parents=new Set();let serial=0;
const op=(id,operation,args={})=>crew.execute(id,{operation,...args});
const until=async condition=>{for(let n=0;n<400;n++){if(condition())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Crew role test timed out');};
function fixture(){const id='role-'+(++serial),root=path.join(directory,id);fs.mkdirSync(path.join(root,'.continuum/crew-roles'),{recursive:true});fs.writeFileSync(path.join(root,'value.txt'),'evidence');const project=require('../src/main/projectManager').createProject({name:id,root_path:root});require('../src/main/sessionManager').getOrCreateSession(id,'fixture',project.id);const context=contexts.createContext(id,'workspace_write','run');crew.begin(id,'run','@crew Run the role fixture.','workspace_write');parents.add(id);plans.updatePlan(id,{action:'create',steps:[{description:'Inspect evidence'}]});return {id,root,context,step:plans.getPlan(id).steps[0].id};}
function write(f,name,value){fs.writeFileSync(path.join(f.root,'.continuum/crew-roles',name+'.json'),JSON.stringify(value));}
function task(f,description='Inspect the value'){return op(f.id,'add_task',{description,plan_step_id:f.step}).created_task_id;}
const response=(content,calls=[])=>Response.json({choices:[{finish_reason:calls.length?'tool_calls':'stop',message:{content,tool_calls:calls}}],usage:{prompt_tokens:100,completion_tokens:20}});
const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
test.after(async()=>{for(const id of parents)crew.end(id,'run');await new Promise(resolve=>setImmediate(resolve));storage.closeDatabase();Module._load=load;fs.rmSync(directory,{recursive:true,force:true});});

test('JSON roles validate capability ceilings, paths, tools, models, and tighter limits',()=>{
  const f=fixture();write(f,'review-migration',{name:'Migration reviewer',profile:'reviewer',instructions:'Inspect migration compatibility.',tools:['read_project_file','run_tests'],limits:{maxToolCalls:4}});
  assert.equal(op(f.id,'list_roles').roles[0].role,'review-migration');
  assert.equal(op(f.id,'add_member',{name:'reviewer',role:'review-migration'}).success,true);
  assert.equal(crew.inspect(f.id).members[0].profile,'reviewer');
  assert.equal(op(f.id,'add_member',{name:'wrong',role:'review-migration',profile:'workspace_worker'}).success,false);
  for(const value of [{profile:'research',tools:['execute_command']},{tools:['spawn_sub_agent']},{profile:'workspace_worker',tools:['send_email']},{limits:{maxConcurrency:100}},{limits:{maxTurns:0}},{model:{type:'arbitrary'}},{instructions:'x'.repeat(8001)}])assert.throws(()=>roles.normalize(value));
  assert.equal(op(f.id,'list_roles',{role:'../outside'}).success,false);
  fs.symlinkSync(path.join(f.root,'value.txt'),path.join(f.root,'.continuum/crew-roles','alias.json'));assert.ok(op(f.id,'list_roles').roles.find(role=>role.role==='alias').error);
  for(let n=0;n<20;n++)write(f,'extra-'+n,{instructions:'role '+n});
  assert.equal(op(f.id,'list_roles').roles.length,10);assert.equal(op(f.id,'list_roles').has_more,true);
  models.setEngineConfigProvider(id=>id==='pinned'?{modelPath:'pinned',port:19,activeModelConfig:{parallel:2,contextLength:8192}}:null);
  assert.equal(models.resolveChildEngine({provider:'local',modelId:'parent',port:9},{modelSelection:{type:'local',modelId:'pinned'}}).maxConcurrency,2);
  assert.throws(()=>models.resolveChildEngine(null,{modelSelection:{type:'local',modelId:'missing'}}),/not loaded/);
  models.setEngineConfigProvider(null);
  storage.db.prepare("INSERT INTO app_settings(key,value_json) VALUES('delegationRoleModels','null') ON CONFLICT(key) DO UPDATE SET value_json='null'").run();
  assert.deepEqual(models.getRoleModels(),{subagent:{},crew:{},crewInherit:true});
  storage.db.prepare("DELETE FROM app_settings WHERE key='delegationRoleModels'").run();
});
test('membership grows beyond the old cap while prompts remain paginated, and retirement preserves history',()=>{
  const f=fixture();for(let n=0;n<120;n++)assert.equal(op(f.id,'add_member',{name:'reader-'+String(n).padStart(3,'0')}).success,true);
  const first=crew.inspect(f.id);assert.equal(first.members.length,10);assert.equal(first.total_members,120);assert.equal(first.next_member_offset,10);
  assert.equal(crew.inspect(f.id,{member_offset:110}).members.length,10);
  assert.equal(op(f.id,'retire_member',{name:'reader-000'}).success,true);assert.equal(crew.inspect(f.id).active_members,119);
  const work=task(f);assert.equal(op(f.id,'claim',{task_id:work,name:'reader-000'}).code,'CREW_MEMBER_RETIRED');
  assert.equal(op(f.id,'reactivate_member',{name:'reader-000'}).success,true);assert.equal(op(f.id,'claim',{task_id:work,name:'reader-000'}).success,true);
  assert.equal(op(f.id,'retire_member',{name:'reader-000'}).code,'CREW_MEMBER_BUSY');
  const saved=crew.display(first.crew_id);assert.equal(saved.members.length,120);
  for(let n=0;n<65;n++)assert.ok(task(f,'Independent task '+n));
  assert.equal(crew.inspect(f.id).total_tasks,66);assert.equal(crew.inspect(f.id).tasks.length,10);assert.equal(crew.display(first.crew_id).tasks.length,66);
});
test('personas and roles are frozen per member; tools, models and lifetime limits survive later assignments',async()=>{
  const f=fixture(),agents=require('../src/main/agentManager');
  const persona=agents.createAgent({name:'Careful auditor',system_prompt:'PERSONA_ORIGINAL: explain uncertainty.',model_id:'do-not-load-this-persona-model'});
  write(f,'auditor',{name:'Audit role',profile:'research',persona_id:persona.id,instructions:'ROLE_ORIGINAL: inspect precise evidence.',model:null,tools:['read_project_file'],limits:{maxToolCalls:3,maxTurns:6}});
  assert.equal(op(f.id,'list_roles',{personas:true}).personas.some(row=>row.id===persona.id),true);
  assert.equal(op(f.id,'add_member',{name:'auditor',role:'auditor'}).success,true);
  agents.updateAgent(persona.id,{...persona,system_prompt:'PERSONA_CHANGED'});write(f,'auditor',{instructions:'ROLE_CHANGED'});
  models.saveRoleModel({scope:'crew',inherit:false});models.saveRoleModel({scope:'crew',role:'research',selection:{type:'local',modelId:'unloaded-default'}});
  const requests=[],replies=[response('',[call('read-one','read_project_file',{relative_path:'value.txt'}),call('forbidden','execute_command',{command:'touch forbidden.txt'})]),response('Evidence inspected.'),response('',[call('read-two','read_project_file',{relative_path:'value.txt'})]),response('Second assignment inspected.')];
  const options={engine:{provider:'local',port:9,modelId:'parent-model',contextLength:32768,maxConcurrency:1},rootPath:f.root,executionContext:f.context,fetchImpl:async(_url,request)=>{const body=JSON.parse(request.body);requests.push(body);assert.ok(replies.length);return replies.shift();}};
  try{
    collab.configure(f.id,options);const first=task(f);assert.equal(op(f.id,'dispatch',{task_id:first,name:'auditor'}).success,true);
    await until(()=>crew.inspect(f.id,{task_id:first}).tasks[0].assignment_status==='settled');
    const childId=crew.inspect(f.id,{task_id:first}).tasks[0].child_session_id,child=require('../src/main/subagents/sessionManager').getSession(childId);
    assert.equal(child.model,'parent-model');assert.ok(requests[0].messages.some(row=>String(row.content).includes('PERSONA_ORIGINAL')&&String(row.content).includes('ROLE_ORIGINAL')));
    assert.ok(!requests[0].tools.some(tool=>tool.function.name==='execute_command'));assert.ok(requests[0].tools.some(tool=>tool.function.name==='read_project_file'));assert.equal(fs.existsSync(path.join(f.root,'forbidden.txt')),false);
    assert.equal(child.budgetState.budgets.maxToolCalls,3);assert.equal(child.budgetState.budgets.maxTurns,6);
    assert.throws(()=>require('../src/main/subagents/executionBudget').renewBudget(child.budgetState,{maxToolCalls:4}),/role/);
    assert.equal(op(f.id,'complete',{task_id:first,evidence:'Read the requested file.'}).success,true);
    assert.equal(op(f.id,'retire_member',{name:'auditor'}).success,true);assert.equal(op(f.id,'message',{recipient:'auditor',message:'late mail'}).success,false);
    assert.equal(op(f.id,'reactivate_member',{name:'auditor'}).success,true);
    const second=task(f,'Inspect the value after role reactivation.');op(f.id,'dispatch',{task_id:second,name:'auditor'});await until(()=>crew.inspect(f.id,{task_id:second}).tasks[0].assignment_status==='settled');
    assert.equal(crew.inspect(f.id,{task_id:second}).tasks[0].child_session_id,childId);assert.equal(child.budgetState.toolCalls,2);assert.equal(requests.length,4);assert.equal(child.context.filter(row=>row.crewRolePolicy).length,1);
    for (const i of [0, 2]) {
      assert.deepEqual(requests[i+1].messages.slice(0, requests[i].messages.length), requests[i].messages);
      assert.equal(requests[i].messages.filter(m=>m.content?.includes('ROLE_ORIGINAL')).length,1);
      assert.ok(requests[i].messages.slice(1).every(m=>m.role!=='system' && !m.crewRolePolicy));
    }
    const reports = child.activity.filter(e=>e.cacheReport).map(e=>e.cacheReport);
    assert.equal(reports.length,2,'each assignment starts a fresh baseline after its handoff');
    assert.ok(reports.every(r=>r.source==='crew' && r.change==='prefix-intact' && r.cachedTokens===null));
    const persisted=require('../src/main/subagents/persistence').readPersistedContinuation(childId);assert.equal(persisted.continuation.options.crewRole.limits.maxToolCalls,3);
    const state=require('../src/main/subagents/continuationState');const restored=state.deserializeBudgetState(state.serializeBudgetState(child.budgetState));assert.throws(()=>require('../src/main/subagents/executionBudget').renewBudget(restored,{maxTurns:7}),/role/);
  }finally{models.saveRoleModel({scope:'crew',inherit:true});}
});
test('larger teams use the existing inference lane capacity instead of creating new slots',async()=>{
  const f=fixture();let active=0,peak=0,requests=0;
  collab.configure(f.id,{engine:{provider:'local',port:9,modelId:'capacity-model',contextLength:32768,maxConcurrency:1},rootPath:f.root,executionContext:f.context,fetchImpl:async()=>{active++;peak=Math.max(peak,active);requests++;await new Promise(resolve=>setTimeout(resolve,5));active--;return response('Inspected the requested scope.');}});
  const work=[];for(let n=0;n<12;n++){op(f.id,'add_member',{name:'worker-'+n});const id=task(f,'Inspect the value for capacity lane '+n);work.push(id);assert.equal(op(f.id,'dispatch',{task_id:id,name:'worker-'+n}).success,true);}
  await until(()=>work.every(id=>crew.inspect(f.id,{task_id:id}).tasks[0].assignment_status==='settled'));
  assert.equal(requests,12);assert.equal(peak,1);
});
test('role and membership schema upgrades default to ordinary active members without restoring execution',async()=>{
  const f=fixture();op(f.id,'add_member',{name:'legacy'});const crewId=crew.inspect(f.id).crew_id;
  for(const id of parents)crew.end(id,'run');await new Promise(resolve=>setImmediate(resolve));
  storage.db.prepare('ALTER TABLE crew_members DROP COLUMN role_config').run();storage.db.prepare('ALTER TABLE crew_members DROP COLUMN retired').run();storage.closeDatabase();storage.initDatabase(directory);
  assert.equal(crew.enabled(f.id),false);const member=crew.display(crewId).members.find(row=>row.name==='legacy');assert.equal(member.role,null);assert.equal(member.retired,false);
});

test('crew member settles once on repeated reasoning without executing tools',async()=>{
  const f=fixture();
  let requests=0;
  collab.configure(f.id,{engine:{provider:'local',port:9,modelId:'parent-model',contextLength:32768},rootPath:f.root,executionContext:f.context,
    fetchImpl:async()=>{
      requests++;
      return Response.json({choices:[{finish_reason:'tool_calls',message:{content:'',
        reasoning_content:'I should inspect the implementation carefully before choosing the next approach.\n'.repeat(5),
        tool_calls:[call('pending','read_project_file',{relative_path:'value.txt'})]}}]});
    }});
  assert.ok(op(f.id,'add_member',{name:'reader'}).success);
  const work=task(f);
  assert.ok(op(f.id,'dispatch',{task_id:work,name:'reader'}).success);
  const current=()=>crew.inspect(f.id,{task_id:work}).tasks[0];
  await until(()=>current().assignment_status==='settled');
  const child=require('../src/main/subagents/sessionManager').getSession(current().child_session_id);
  assert.equal(child.stopReason,'no_progress');
  assert.equal(requests,1);
});
