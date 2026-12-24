import { flowConnections } from '../flowConnections.mjs';
const shapes = new Set(['rect','round','stadium','circle','diamond','hexagon','cylinder','subroutine','lean','flag']);
const directions = new Set(['TD','TB','BT','LR','RL']);
const text = (value, length) => String(value ?? '').slice(0,length);

export function prepareFlow(input) {
  if (!input || typeof input !== 'object') throw Error('Flow data must be an object.');
  const direction = input.direction || 'TD';
  if (!directions.has(direction)) throw Error('Flow direction must be TD, BT, LR, or RL.');
  const rows = Array.isArray(input.steps) ? input.steps.map(step => Array.isArray(step?.parallel) ? step.parallel : [step]) : null;
  const source = Array.isArray(input.nodes) ? input.nodes : rows?.flat();
  if (!source?.length || source.length > 64) throw Error('Flows need 1–64 nodes.');
  const ids = new Set();
  const nodes = source.map((entry, seq) => {
    const node = typeof entry === 'string' ? {title:entry} : entry;
    if (!node || typeof node.title !== 'string' || !node.title.trim()) throw Error('Every flow node needs a title.');
    const id = node.id ?? `__flow_${seq}`;
    if (typeof id !== 'string' || !id || id.length > 100 || ids.has(id)) throw Error('Flow node ids must be unique strings.');
    ids.add(id);
    const shape = node.shape || 'rect';
    if (!shapes.has(shape)) throw Error('Unsupported flow node shape.');
    const title = text(node.title,120), body = text(node.body,400);
    return {id,label:body?`${title}\n${body}`:title,shape,seq,group:node.group,
      parts:body && ['rect','round','stadium','subroutine','cylinder'].includes(shape)?{head:title,detail:body,soft:false}:null};
  });
  if (input.groups !== undefined && (!Array.isArray(input.groups) || input.groups.length>16)) throw Error('Flows support up to 16 groups.');
  const nodeIds = new Set(ids);
  const groups = (Array.isArray(input.groups) ? input.groups : []).map((group,seq) => {
    if (!group || typeof group.id !== 'string' || !group.id || group.id.length>100 || ids.has(group.id)) throw Error('Flow groups need unique ids distinct from nodes.');
    ids.add(group.id);
    if (group.direction && !directions.has(group.direction)) throw Error('Invalid flow group direction.');
    return {id:group.id,title:text(group.title || group.id,100),parent:group.parent,dir:group.direction==='TB'?'TD':group.direction,seq};
  });
  if (groups.length>16) throw Error('Flows support up to 16 groups.');
  const byGroup = new Map(groups.map(g => [g.id,g]));
  for (const group of groups) {
    const seen = new Set([group.id]);
    for (let parent=group.parent;parent;parent=byGroup.get(parent)?.parent) {
      if (!byGroup.has(parent) || seen.has(parent) || seen.size>=8) throw Error('Flow group parents must form a hierarchy of at most eight levels.');
      seen.add(parent);
    }
  }
  for (const node of nodes) if (node.group && !byGroup.has(node.group)) throw Error('Unknown flow node group.');
  let sourceEdges;
  if (input.edges !== undefined) {
    if (!Array.isArray(input.edges)) throw Error('Flow edges must be an array.');
    sourceEdges=input.edges;
  } else if (rows && !Array.isArray(input.nodes)) {
    let index=0;
    const mapped=rows.map(row=>row.map(()=>nodes[index++]));
    sourceEdges=flowConnections(mapped).map(e=>({from:mapped[e.from[0]][e.from[1]].id,to:mapped[e.to[0]][e.to[1]].id}));
  } else sourceEdges=[];
  if (sourceEdges.length>160) throw Error('Flows support up to 160 edges.');
  const edges=sourceEdges.map(edge=>{
    if (!edge || !nodeIds.has(edge.from) || !nodeIds.has(edge.to)) throw Error('Flow edges must reference existing node ids.');
    if (edge.from===edge.to) throw Error('Self-links need a separate return-path node.');
    return {from:edge.from,to:edge.to,label:text(edge.label,120),style:['dashed','thick'].includes(edge.style)?edge.style:'solid',head:edge.head==='none'?'none':'arrow',both:edge.both===true};
  });
  return {type:'flow',title:text(input.title,160),series:[],graph:{dir:direction==='TB'?'TD':direction,nodes,edges,groups}};
}
