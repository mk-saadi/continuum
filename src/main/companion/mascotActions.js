const path=require('node:path');
const fs=require('node:fs/promises');

function menuItems({tabs=[],projects=[],run,busy,privacy},command) {
  const item=(label,type,value,enabled=true)=>({label,enabled,click:()=>command(type,value)});
  const choices=(label,list,type)=>({label,enabled:!!list.length,submenu:list.map(({name,id},i)=>
    item(privacy ? label+' '+(i+1) : name.replaceAll('&','&&').slice(0,80),type,id))});
  return [
    item('New Casual chat','new','casual'),
    projects.length ? choices('New Workspace chat',projects,'project') : item('New Workspace chat…','chooseFolder'),
    choices('Switch conversation',tabs,'switch'),
    {type:'separator'},item('Stop generation','stop',run,!!busy),
    item('Open main application','reveal'),item('Open floating chat','compact'),
    {type:'separator'},item('Hide mascot','close')
  ];
}

// Query only the current request's dispatch records. Multiple assignments for
// one member count once, with running work taking precedence over old results.
function workerStates(sessionId,detail) {
  const children=detail.children.map(([id,fallback])=>{
    const child=require('../subagents/sessionManager').getSession(id);
    return child?.parentSessionId===sessionId ? child.status : fallback;
  });
  const members=new Map();
  if (detail.crew && detail.run) {
    const rows=require('../db').db.prepare(`SELECT d.member,CASE WHEN d.status='settled'
      THEN COALESCE(o.outcome,d.status) ELSE d.status END status FROM crew_dispatches d
      LEFT JOIN crew_assignment_outcomes o ON o.task_id=d.task_id
      JOIN crew_tasks t ON t.id=d.task_id JOIN crews c ON c.id=t.crew_id
      WHERE c.session_id=? AND d.run_id=?`).all(sessionId,detail.run);
    for (const {member,status} of rows) {
      const prior=members.get(member);
      if (!prior || status==='running' || (prior!=='running' && !['settled','completed'].includes(status))) members.set(member,status);
    }
  }
  return {agents:children,members:[...members.values()]};
}

async function offerFolder(dialog,win,folder) {
  if (!path.isAbsolute(folder) || !(await fs.stat(folder)).isDirectory()) return;
  const {response}=await dialog.showMessageBox(win,{type:'question',message:'Open this folder as a Workspace?',
    detail:folder,buttons:['Open Workspace','Cancel'],defaultId:0,cancelId:1});
  if (response===0) return {name:path.basename(folder)||folder,root_path:folder};
}
module.exports={menuItems,workerStates,offerFolder};
