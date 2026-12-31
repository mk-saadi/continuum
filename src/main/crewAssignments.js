'use strict';
const {db}=require('./db');
const fail=(code,message,task)=>{throw Object.assign(new Error(message),{code,existingTaskId:task?.id});};
const canonical=value=>JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))));
// Only strip a presentation ordinal. Preserve literal case, Unicode and spacing
// for exact replay; approximate descriptions are refused, never silently merged.
const normalized=text=>text.trim().replace(/^(?:research|task|assignment)\s*\d+(?:\s*\/\s*\d+)?\s*[:.)-]\s*/i,'');
function shape(text){
  const paths=[...text.matchAll(/\b(?:[\w-]+\/)*[\w-]+\.[a-z0-9]{1,12}\b/gi)].map(match=>match[0]);
  let words=text.toLowerCase();for(const file of paths)words=words.replaceAll(file.toLowerCase(),file.split('/').pop().toLowerCase());
  const numbers=[...words.matchAll(/\b\d+(?:\.\d+)?\b/g)].map(match=>match[0]).sort().join(',');
  const stop=new Set('read only report the a an of in is are if whether for its to per one number word phrase please edits commands needed'.split(' '));
  return {paths,numbers,negation:/\b(?:no|not|never|without|only)\b/i.test(text),tokens:new Set((words.match(/[\w./]+/g)??[]).map(word=>word==='uses'?'use':word).filter(word=>!stop.has(word)))};
}
function similar(a,b){
  if(a.negation!==b.negation)return false;
  if(a.numbers!==b.numbers||a.paths.length!==b.paths.length)return false;
  const pa=[...a.paths].sort(),pb=[...b.paths].sort();
  if(pa.some((p,i)=>p!==pb[i]&&(p.includes('/')&&pb[i].includes('/')||p.split('/').pop()!==pb[i].split('/').pop())))return false;
  const shared=[...a.tokens].filter(word=>b.tokens.has(word)).length,min=Math.min(a.tokens.size,b.tokens.size),union=a.tokens.size+b.tokens.size-shared;
  return min>=3&&shared/min>=.9&&shared/union>=.65;
}
function existing(crewId,args){
  if(args.assignment_key!==undefined&&(typeof args.assignment_key!=='string'||!/^[-a-zA-Z0-9_./:]{1,100}$/.test(args.assignment_key)))fail('CREW_INVALID_ASSIGNMENT_KEY','assignment_key must be a stable short key for one outcome.');
  const rows=db.prepare('SELECT t.*,q.checks,q.retry_limit FROM crew_tasks t LEFT JOIN crew_quality q ON q.task_id=t.id WHERE t.crew_id=? AND t.plan_step_id=? ORDER BY t.rowid').all(crewId,args.plan_step_id);
  const description=normalized(args.description),candidate=shape(description),scope=JSON.stringify([...args.write_scope].sort()),deps=JSON.stringify([...args.dependencies].sort());
  for(const row of rows){
    const sameScope=JSON.stringify(JSON.parse(row.write_scope).sort())===scope,sameDeps=JSON.stringify(JSON.parse(row.dependencies).sort())===deps;
    const keyed=args.assignment_key&&row.assignment_key===args.assignment_key;
    const sameText=normalized(row.description)===description;
    if(keyed||sameScope&&sameDeps&&sameText){
      if(!keyed&&args.assignment_key&&row.assignment_key)fail('CREW_DUPLICATE_ASSIGNMENT','This outcome already has assignment key '+row.assignment_key+'. Reuse '+row.id+' instead of creating an alias for the same work.',row);
      const same=sameScope&&sameDeps&&sameText&&JSON.stringify(JSON.parse(row.checks??'[]'))===JSON.stringify(args.acceptance_checks)&&row.retry_limit===args.repair_limit&&Boolean(row.auto_complete)===args.auto_complete&&canonical(JSON.parse(row.budget))===canonical(args.budget)&&row.priority===(args.priority??0);
      if(!same)fail('CREW_ASSIGNMENT_CONFLICT','This assignment already exists with different settings. Inspect '+row.id+'; use its verify/recovery path instead of replacing it or refilling budgets.',row);
      if(args.assignment_key&&!row.assignment_key)db.prepare('UPDATE crew_tasks SET assignment_key=? WHERE id=?').run(args.assignment_key,row.id);
      return row;
    }
    if(sameScope&&sameDeps&&similar(candidate,shape(normalized(row.description))))fail('CREW_DUPLICATE_ASSIGNMENT','This appears to repeat '+row.id+'. Reuse that assignment. For distinct work, describe the different outcome or phase explicitly.',row);
  }
  return null;
}
function batch(sessionId,args){
  const crew=require('./crew');crew.collaborationContext(sessionId);
  if(!Array.isArray(args.assignments)||!args.assignments.length||args.assignments.length>25)fail('CREW_INVALID_BATCH','add_tasks needs 1–25 assignments.');
  if(args.dispatch!==undefined&&typeof args.dispatch!=='boolean')fail('CREW_INVALID_BATCH','dispatch must be boolean.');
  const allowed=new Set(['image_refs','browser','browser_test_origin','assignment_key','name','description','plan_step_id','write_scope','dependencies','depends_on_keys','acceptance_checks','repair_limit','auto_complete','budget','priority']);
  const result=db.transaction(()=>{
    const ids=new Map(),items=[];
    for(const value of args.assignments){
      if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.has(key))||!value.assignment_key||ids.has(value.assignment_key))fail('CREW_INVALID_BATCH','Use unique assignment_key values and only documented assignment fields.');
      const local=value.depends_on_keys??[];
      if(!Array.isArray(local)||!Array.isArray(value.dependencies??[])||local.some(key=>!ids.has(key)))fail('CREW_INVALID_DEPENDENCIES','depends_on_keys may reference only earlier keys in this batch.');
      const {depends_on_keys,...task}=value;
      const created=crew.execute(sessionId,{operation:'add_task',...task,dependencies:[...(task.dependencies??[]),...local.map(key=>ids.get(key))]});
      if(!created.success)fail(created.code,created.error,{id:created.existing_task_id});
      ids.set(value.assignment_key,created.created_task_id);items.push({key:value.assignment_key,task_id:created.created_task_id,name:value.name,reused:Boolean(created.reused_task_id)});
    }
    if(args.dispatch)for(const [index,item] of items.entries()){
      const row=db.prepare('SELECT status FROM crew_tasks WHERE id=?').get(item.task_id),queued=db.prepare('SELECT member FROM crew_dispatches WHERE task_id=?').get(item.task_id);
      if(queued&&queued.member!==item.name)fail('CREW_ASSIGNMENT_CONFLICT','This assignment is already dispatched to '+queued.member+'. Reuse its actual member.',{id:item.task_id});
      if(row.status==='blocked')fail('CREW_ASSIGNMENT_CONFLICT','Reused work is blocked. Inspect and recover this assignment.',{id:item.task_id});
      if(row.status==='completed'||queued)continue;
      if(row.status!=='pending')fail('CREW_ASSIGNMENT_CONFLICT','Reused work is blocked or active. Resume/reconcile the same assignment; batch dispatch cannot replace it.',{id:item.task_id});
      require('./crewCollaboration').dispatch(sessionId,item.task_id,item.name,args.assignments[index]);
    }
    return {success:true,crew_id:crew.collaborationContext(sessionId).crew.id,assignments:items,queued:Boolean(args.dispatch),next_action:args.dispatch?'Use wait. Queued work on one member runs serially; configured checks and auto-completion advance it without lead relays.':'Dispatch the returned exact task IDs when ready.'};
  }).immediate();
  return result;
}
function compact(result,operation){
  if(!result?.success||['inspect','read_messages','wait'].includes(operation)||!result.crew_id)return result;
  const crew=require('./crew'),session=db.prepare('SELECT session_id FROM crews WHERE id=?').get(result.crew_id)?.session_id;
  const id=result.created_task_id??result.completed_task_id??result.claimed_task_id;
  const {tasks,members,member_sessions,dispatches,messages,board,proposals,objective,...rest}=result;
  return {...rest,...(id?{task:crew.inspect(session,{task_id:id}).tasks[0]}:{}),
    next_tasks:db.prepare("SELECT t.id,substr(t.description,1,110) description,t.plan_step_id FROM crew_tasks t LEFT JOIN crew_dispatches d ON d.task_id=t.id WHERE t.crew_id=? AND t.status='pending' AND d.task_id IS NULL ORDER BY t.rowid LIMIT 5").all(result.crew_id),
    next_action:result.next_action??'Use returned IDs, batch queued work when possible, then wait. Inspect only a decision or blocker; do not recreate completed assignments.'};
}
module.exports={existing,batch,compact};
