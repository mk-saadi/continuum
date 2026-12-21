'use strict';
const {db}=require('./db');
// Longest remaining downstream chain, plus an explicit bounded lead priority.
// Computed at admission; inference lanes still own capacity and cancellation.
function scores(crewId){
  const rows=db.prepare('SELECT id,status,dependencies,priority FROM crew_tasks WHERE crew_id=? ORDER BY rowid DESC').all(crewId),depth=new Map();
  // Edges only reference earlier assignments, so reverse creation order is a
  // topological traversal and cannot overflow the JavaScript call stack.
  for(const row of rows)if(row.status!=='completed')for(const parent of JSON.parse(row.dependencies))depth.set(parent,Math.max(depth.get(parent)??0,1+(depth.get(row.id)??0)));
  return new Map(rows.map(row=>[row.id,Math.max(-100,Math.min(100,row.priority*10+(depth.get(row.id)??0)))]));
}
function priority(session){if(!session?.crewAssignmentId)return 0;const row=db.prepare('SELECT crew_id FROM crew_tasks WHERE id=?').get(session.crewAssignmentId);return row?scores(row.crew_id).get(session.crewAssignmentId)??0:0;}
module.exports={scores,priority};
