'use strict';
const fs=require('node:fs'),{db}=require('./db');
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
function owner(crewId){const row=db.prepare('SELECT c.*,p.root_path,p.permission_mode FROM crews c JOIN sessions s ON s.id=c.session_id JOIN projects p ON p.id=s.project_id WHERE c.id=?').get(crewId);if(!row)fail('CREW_NOT_FOUND','No owning Workspace Crew was found.');row.root=fs.realpathSync(row.root_path);return row;}
function runId(value){if(typeof value!=='string'||!value||value.length>128)fail('CREW_INVALID_ARGUMENT','Use a saved run_id.');return value;}
async function beforeIntegration(sessionId,taskId,checkpointId,files){
  const state=require('./crew').collaborationContext(sessionId),store=require('./recoveryStore');
  const cp=store.getCheckpoint(checkpointId);store.assertCheckpointInRoot(checkpointId,owner(state.crew.id).root);
  if(!cp.coverage.complete)fail('CREW_RECOVERY_INCOMPLETE','Integration requires complete recovery before-images.');
  const post=Object.fromEntries(files.map(file=>[file.path,file.after?{k:'file',h:file.after.hash}:{k:'absent'}]));
  await store.setCheckpointPinned(checkpointId,true);
  db.prepare('INSERT INTO crew_checkpoints(crew_id,run_id,task_id,checkpoint_id,root,post_state) VALUES(?,?,?,?,?,?)').run(state.crew.id,state.run.runId,taskId,checkpointId,cp.manifest.root,JSON.stringify(post));
}
function mark(checkpointId,state){if(checkpointId)db.prepare('UPDATE crew_checkpoints SET state=? WHERE checkpoint_id=?').run(state,checkpointId);}
function snapshot(crewId){return db.prepare("SELECT c.run_id,count(*) integrations,min(c.created_at) created_at,max(c.id) last_id,r.checkpoint_id,r.state FROM crew_checkpoints c LEFT JOIN crew_restore_points r ON r.crew_id=c.crew_id AND r.run_id=c.run_id WHERE c.crew_id=? AND c.state IN ('prepared','applied') GROUP BY c.run_id ORDER BY last_id DESC LIMIT 10").all(crewId);}
function stopped(row,isActive){
  if((typeof isActive==='function'?isActive():isActive)||require('./crew').enabled(row.session_id)||require('./crewCollaboration').isSettling(row.session_id))fail('CREW_RECOVERY_BUSY','Stop the owning run and wait for members to settle before changing the workspace.');
  for(const other of db.prepare('SELECT c.session_id,p.root_path FROM crews c JOIN sessions s ON s.id=c.session_id JOIN projects p ON p.id=s.project_id').all())if(require('./crew').enabled(other.session_id)&&fs.realpathSync(other.root_path)===row.root)fail('CREW_RECOVERY_BUSY','Another Crew is active in this workspace.');
  if(require('./backgroundCommands').workspaceBusy(row.root))fail('CREW_RECOVERY_BUSY','Wait for workspace commands before rollback.');
  if(!require('./customPermissions').crewWritable(require('./lspExecutionContext').currentMode(row.session_id,row.permission_mode)))fail('CREW_READ_ONLY','Rollback is blocked in Read Only.');
}
async function composite(row,run){
  const links=db.prepare("SELECT * FROM crew_checkpoints WHERE crew_id=? AND run_id=? AND state IN ('prepared','applied') ORDER BY id").all(row.id,runId(run));
  if(!links.length)fail('CREW_CHECKPOINT_NOT_FOUND','No integrated-file checkpoint belongs to this Crew run.');
  if(links.length>1000||links.some(link=>link.root!==row.root))fail('CREW_RECOVERY_LIMIT','Workspace changed or run exceeds combined rollback limits. Use individual recovery checkpoints.');
  // Old databases could reuse SQLite rowids after pruning. Never interpret a
  // different checkpoint now occupying that number as this Crew's history.
  for(const link of links){
    let cp;try{cp=require('./recoveryStore').assertCheckpointInRoot(link.checkpoint_id,row.root);}catch{fail('CREW_RECOVERY_UNAVAILABLE','Crew recovery history was removed; rollback is unavailable. Workspace unchanged.');}
    const expected=Object.keys(JSON.parse(link.post_state)).sort(),actual=Object.keys(cp.manifest.paths).sort();
    if(cp.chat_session_id!==row.session_id||cp.tool_name!=='crew_integrate'||cp.created_at>link.created_at||JSON.stringify(actual)!==JSON.stringify(expected))fail('CREW_RECOVERY_UNAVAILABLE','Crew recovery history no longer matches its journal; rollback is unavailable. Workspace unchanged.');
  }
  const signature=links.map(link=>link.id+':'+link.state).join(','),saved=db.prepare('SELECT * FROM crew_restore_points WHERE crew_id=? AND run_id=?').get(row.id,run);
  if(saved?.state==='restored')fail('CREW_ALREADY_RESTORED','This Crew run was already rolled back.');
  if(saved?.signature===signature){require('./recoveryStore').assertCheckpointInRoot(saved.checkpoint_id,row.root);return saved.checkpoint_id;}
  const checkpoint=await require('./recoveryStore').composeCrewCheckpoint({root:row.root,chatSessionId:row.session_id,parts:links.map(link=>({checkpointId:link.checkpoint_id,postState:JSON.parse(link.post_state)}))});
  db.prepare("INSERT INTO crew_restore_points(crew_id,run_id,checkpoint_id,signature) VALUES(?,?,?,?) ON CONFLICT(crew_id,run_id) DO UPDATE SET checkpoint_id=excluded.checkpoint_id,signature=excluded.signature,state='available'").run(row.id,run,checkpoint.checkpointId,signature);
  return checkpoint.checkpointId;
}
async function restore(crewId,run,{preview=true,checkpointId,isActive=false}={}){
  const row=owner(crewId);stopped(row,isActive);
  return require('./recoveryMaintenanceGate').run(async()=>{
    const release=require('./workspaceGit').enter(row.root,'Crew rollback',true);
    try{
      const id=await composite(row,run);stopped(row,isActive);
      const store=require('./recoveryStore'),plan=await store.restoreCheckpoint(id,{dryRun:true});
      if(preview)return {success:true,checkpoint_id:id,preview:plan};
      if(checkpointId!==id)fail('CREW_CHECKPOINT_CHANGED','Preview the current Crew rollback before applying it.');
      if(!plan.complete||plan.safety?.verdict!=='safe')fail('CREW_ROLLBACK_CONFLICT','Rollback is blocked by changed files, missing recovery bytes, or a risky restore. Inspect normal recovery history; no force is applied.');
      stopped(row,isActive);
      const result=await store.restoreCheckpoint(id,{requireCompleteUndo:true,writeLease:release});
      db.transaction(()=>{
        const affected=new Set(db.prepare('SELECT DISTINCT task_id FROM crew_checkpoints WHERE crew_id=? AND run_id=?').all(row.id,run).map(task=>task.task_id));
        const tasks=db.prepare('SELECT id,dependencies,plan_step_id FROM crew_tasks WHERE crew_id=? ORDER BY rowid').all(row.id);
        for(const task of tasks)if(JSON.parse(task.dependencies).some(parent=>affected.has(parent)))affected.add(task.id);
        for(const task of tasks)if(affected.has(task.id)){
          db.prepare("UPDATE crew_tasks SET status='blocked',evidence='Crew rollback invalidated this assignment; reconcile and create fresh work.' WHERE id=?").run(task.id);
          db.prepare("UPDATE crew_quality SET state='stale',fingerprint=NULL,review=NULL WHERE task_id=?").run(task.id);
          db.prepare("UPDATE crew_dispatches SET status='rolled_back' WHERE task_id=?").run(task.id);
          db.prepare("UPDATE crew_assignment_outcomes SET outcome='rolled_back' WHERE task_id=?").run(task.id);
          if(task.plan_step_id)db.prepare("UPDATE workspace_plan_steps SET status='blocked',note='Crew rollback invalidated linked work; the lead must reconcile progress.' WHERE session_id=? AND id=?").run(row.session_id,task.plan_step_id);
        }
        db.prepare('UPDATE crew_restore_points SET state=? WHERE crew_id=? AND run_id=?').run(result.complete?'restored':'partial',row.id,run);
      }).immediate();
      require('./workspacePlan').notifyCrewProgress(row.session_id);
      return {success:result.complete,checkpoint_id:id,result};
    }finally{release();}
  });
}
async function release(crewId,run,isActive=false){const row=owner(crewId);stopped(row,isActive);runId(run);const ids=new Set(db.prepare('SELECT checkpoint_id FROM crew_checkpoints WHERE crew_id=? AND run_id=? UNION SELECT checkpoint_id FROM crew_restore_points WHERE crew_id=? AND run_id=?').all(row.id,run,row.id,run).map(row=>row.checkpoint_id));for(const id of ids){require('./recoveryStore').assertCheckpointInRoot(id,row.root);await require('./recoveryStore').setCheckpointPinned(id,false);}return {success:true,released:ids.size};}
module.exports={beforeIntegration,mark,snapshot,restore,release};
