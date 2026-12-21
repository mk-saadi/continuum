'use strict';

// Bounded shared facts and suggestions. Neither grants execution authority,
// changes the main plan, nor starts a member or a model request.
const {db}=require('./db');
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const readOperations=new Set(['read_board','read_proposals']);
const operations=new Set([...readOperations,'append_board','edit_board','remove_board','propose_task','approve_proposal','reject_proposal']);
function text(value,name,max){
  if(typeof value!=='string'||!value.trim()||value.length>max||value.includes('\0'))fail('CREW_INVALID_ARGUMENT',`${name} must contain 1–${max} characters.`);
  return value.trim();
}
function id(value){if(!Number.isSafeInteger(value)||value<1)fail('CREW_INVALID_ARGUMENT','Supply an exact positive entry_id or proposal_id.');return value;}
function step(sessionId,value){if(value!==undefined&&value!==null&&(!Number.isSafeInteger(value)||!db.prepare('SELECT 1 FROM workspace_plan_steps WHERE session_id=? AND id=?').get(sessionId,value)))fail('CREW_PLAN_STEP_REQUIRED','Use a plan_step_id from the owning chat’s main plan.');}
function proposal(row){return {...row,dependencies:JSON.parse(row.dependencies),write_scope:JSON.parse(row.write_scope),acceptance_checks:JSON.parse(row.checks),checks:undefined};}
function snapshot(crewId,{compact=true}={}){
  const board=db.prepare('SELECT id,author,body,edited_by_lead,created_at FROM crew_board_entries WHERE crew_id=? ORDER BY id').all(crewId);
  const proposals=db.prepare('SELECT id,author,description,status,task_id,note FROM crew_task_proposals WHERE crew_id=? ORDER BY id').all(crewId);
  const pending=proposals.filter(row=>row.status==='pending');
  const visible=compact?pending.slice(0,3):proposals;
  return {coordination_revision:db.prepare('SELECT coordination_revision FROM crews WHERE id=?').get(crewId)?.coordination_revision??0,
    board:{entries:(compact?board.slice(-5):board).map(row=>({...row,body:row.body.slice(0,compact?180:600)})),total:board.length,has_more:compact&&board.length>5},
    proposals:{items:visible.map(row=>({...row,description:row.description.slice(0,compact?180:400),note:row.note.slice(0,compact?180:400)})),total:proposals.length,pending:pending.length,has_more:compact&&pending.length>3}};
}
function execute(sessionId,args,member=null){
  const crew=require('./crew');
  const author=member??'lead';
  if(!operations.has(args.operation))fail('CREW_INVALID_OPERATION','Unknown coordination operation.');
  const owner=readOperations.has(args.operation)?{id:crew.inspect(sessionId).crew_id}:crew.collaborationContext(sessionId).crew;
  if(member!==null&&!db.prepare('SELECT 1 FROM crew_members WHERE crew_id=? AND name=?').get(owner.id,member))fail('CREW_MEMBER_NOT_FOUND','Use a registered member.');
  if(!Number.isSafeInteger(args.offset??0)||(args.offset??0)<0)fail('CREW_INVALID_OFFSET','offset must be nonnegative.');
  const offset=args.offset??0;
  if(args.operation==='read_board'){
    const rows=args.entry_id!==undefined?[db.prepare('SELECT * FROM crew_board_entries WHERE crew_id=? AND id=?').get(owner.id,id(args.entry_id))].filter(Boolean):db.prepare('SELECT * FROM crew_board_entries WHERE crew_id=? ORDER BY id LIMIT 9 OFFSET ?').all(owner.id,offset);
    if(args.entry_id!==undefined&&!rows.length)fail('CREW_ENTRY_NOT_FOUND','No board entry with this ID belongs to this Crew.');
    return {success:true,entries:rows.slice(0,8),has_more:rows.length>8,...(rows.length>8?{next_offset:offset+8}:{})};
  }
  if(args.operation==='read_proposals'){
    if(args.proposal_id!==undefined){const row=db.prepare('SELECT * FROM crew_task_proposals WHERE crew_id=? AND id=?').get(owner.id,id(args.proposal_id));if(!row)fail('CREW_PROPOSAL_NOT_FOUND','No proposal with this ID belongs to this Crew.');return {success:true,proposal:proposal(row)};}
    const rows=db.prepare('SELECT id,author,status,substr(description,1,250) description,task_id,note FROM crew_task_proposals WHERE crew_id=? ORDER BY id LIMIT 6 OFFSET ?').all(owner.id,offset);
    return {success:true,proposals:rows.slice(0,5),has_more:rows.length>5,...(rows.length>5?{next_offset:offset+5}:{})};
  }
  if(member!==null&&!['append_board','propose_task'].includes(args.operation))fail('CREW_LEAD_ONLY','Members may append facts or propose tasks; only the lead edits the board and approves assignments.');
  const result=db.transaction(()=>{
    if(args.operation==='append_board'){
      if(db.prepare('SELECT count(*) n FROM crew_board_entries WHERE crew_id=?').get(owner.id).n>=32)fail('CREW_BOARD_LIMIT','Board is full (32 entries). Ask the lead to consolidate or remove old entries.');
      const row=db.prepare('INSERT INTO crew_board_entries(crew_id,author,body) VALUES(?,?,?)').run(owner.id,author,text(args.entry,'entry',600));
      return {success:true,entry_id:Number(row.lastInsertRowid)};
    }
    if(['edit_board','remove_board'].includes(args.operation)){
      const row=db.prepare('SELECT id FROM crew_board_entries WHERE crew_id=? AND id=?').get(owner.id,id(args.entry_id));
      if(!row)fail('CREW_ENTRY_NOT_FOUND','No board entry with this ID belongs to this Crew.');
      if(args.operation==='remove_board')db.prepare('DELETE FROM crew_board_entries WHERE crew_id=? AND id=?').run(owner.id,row.id);
      else db.prepare('UPDATE crew_board_entries SET body=?,edited_by_lead=1 WHERE crew_id=? AND id=?').run(text(args.entry,'entry',600),owner.id,row.id);
      return {success:true,entry_id:row.id};
    }
    if(args.operation==='propose_task'){
      if(db.prepare('SELECT count(*) n FROM crew_task_proposals WHERE crew_id=?').get(owner.id).n>=32)fail('CREW_PROPOSAL_LIMIT','Proposal limit reached (32 per Crew). Reuse existing proposals.');
      const description=text(args.description,'description',2000);step(sessionId,args.plan_step_id);
      const scope=require('./crewWorkspace').normalizeScopes(args.write_scope),checks=require('./crewQuality').normalizeChecks(args.acceptance_checks);
      const dependencies=args.dependencies??[],limit=args.repair_limit??1;
      if(!Array.isArray(dependencies)||dependencies.length>50||new Set(dependencies).size!==dependencies.length||dependencies.some(value=>!db.prepare('SELECT 1 FROM crew_tasks WHERE crew_id=? AND id=?').get(owner.id,value)))fail('CREW_INVALID_DEPENDENCIES','Proposed prerequisites must be unique existing assignments in this Crew.');
      if(!Number.isSafeInteger(limit)||limit<0||limit>2)fail('CREW_INVALID_RETRY_LIMIT','repair_limit must be 0, 1 or 2.');
      const row=db.prepare('INSERT INTO crew_task_proposals(crew_id,author,description,plan_step_id,dependencies,write_scope,checks,repair_limit) VALUES(?,?,?,?,?,?,?,?)').run(owner.id,author,description,args.plan_step_id??null,JSON.stringify(dependencies),JSON.stringify(scope),JSON.stringify(checks),limit);
      return {success:true,proposal_id:Number(row.lastInsertRowid),next_action:'Proposal saved for the lead. It is not an assignment and cannot execute until approved and dispatched.'};
    }
    const row=db.prepare('SELECT * FROM crew_task_proposals WHERE crew_id=? AND id=?').get(owner.id,id(args.proposal_id));
    if(!row)fail('CREW_PROPOSAL_NOT_FOUND','No proposal with this ID belongs to this Crew.');
    if(row.status==='approved'&&args.operation==='approve_proposal')return {success:true,proposal_id:row.id,created_task_id:row.task_id,already_approved:true};
    if(row.status!=='pending')fail('CREW_PROPOSAL_RESOLVED','This proposal has already been resolved.');
    if(args.operation==='reject_proposal'){
      db.prepare("UPDATE crew_task_proposals SET status='rejected',note=? WHERE id=?").run(text(args.evidence,'evidence',1000),row.id);
      return {success:true,proposal_id:row.id,status:'rejected'};
    }
    const value=proposal(row);
    const planStep=args.plan_step_id??value.plan_step_id;
    if(planStep==null)fail('CREW_PLAN_STEP_REQUIRED','Approve with an existing plan_step_id from this chat.');
    step(sessionId,planStep);
    if(!value.dependencies.length&&args.dependencies===undefined)fail('CREW_DEPENDENCIES_REQUIRED','Approve with explicit dependencies: prerequisite task IDs, or [] only for independent work. Prose descriptions do not create graph edges.');
    if(args.dependencies!==undefined&&(!Array.isArray(args.dependencies)||value.dependencies.some(id=>!args.dependencies.includes(id))))fail('CREW_INVALID_DEPENDENCIES','Approval must retain every proposed prerequisite. Add required task IDs; do not silently drop dependencies.');
    const accepted=crew.execute(sessionId,{operation:'add_task',description:value.description,plan_step_id:args.plan_step_id??value.plan_step_id,dependencies:args.dependencies??value.dependencies,write_scope:value.write_scope,acceptance_checks:args.acceptance_checks??value.acceptance_checks,repair_limit:value.repair_limit,auto_complete:args.auto_complete,budget:args.budget,priority:args.priority});
    if(!accepted.success)fail(accepted.code,accepted.error);
    db.prepare("UPDATE crew_task_proposals SET status='approved',task_id=? WHERE id=?").run(accepted.created_task_id,row.id);
    return {success:true,proposal_id:row.id,created_task_id:accepted.created_task_id,next_action:'Approved as a pending assignment linked to the main plan. Dispatch it to a registered member when ready.'};
  }).immediate();
  if(!result.already_approved)db.prepare('UPDATE crews SET coordination_revision=coordination_revision+1 WHERE id=?').run(owner.id);
  require('./crewCollaboration').changed(sessionId);
  return result;
}
module.exports={operations,execute,snapshot};
