import React from 'react';
import {headPath,endsOf,shapePath} from '../../lib/charts/vendor/openGhostFlow.mjs';
import {pathOf} from '../../lib/charts/chartScene.mjs';

export default function FlowPrimitive({item,activeNode,onActivate}) {
  const p=item.props,f=item.fixed;
  if(item.type==='cluster')return <g className="flow-cluster" data-chart-key={item.key}>
    <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={8}/>
    <text x={p.x+14} y={p.y+18} dominantBaseline="central">{f.title}</text>
  </g>;
  if(item.type==='edge') {
    const ends=endsOf(f),lit=activeNode&&(f.a===activeNode||f.b===activeNode);
    return <g className={`flow-edge is-${f.style}${lit?' is-lit':activeNode?' is-faded':''}`} data-chart-key={item.key} data-from={f.a} data-to={f.b}>
      <path className="flow-edge-line" d={pathOf(p.pts)}/>
      {ends.end&&<path className="flow-arrow-head" d={headPath(ends.end,p.pts,false)}/>}
      {ends.start&&<path className="flow-arrow-head" d={headPath(ends.start,p.pts,true)}/>}
    </g>;
  }
  const w=p.w,h=p.h,shape=f.shape;
  let outline;
  if(['diamond','hexagon','lean','flag','cylinder'].includes(shape))outline=<path className="flow-shape" d={shapePath(shape,w,h)}/>;
  else if(shape==='circle')outline=<ellipse className="flow-shape" rx={w/2} ry={h/2}/>;
  else outline=<rect className="flow-shape" x={-w/2} y={-h/2} width={w} height={h} rx={shape==='stadium'?h/2:shape==='round'?10:6}/>;
  const head=f.head||0,lines=f.lines||[];
  const total=head?head*17+3+(lines.length-head)*15:lines.length*17;
  let y=-total/2;
  return <g className={`flow-node${f.key?' is-key':''}${activeNode===f.id?' is-hot':''}`} data-chart-key={item.key} data-flow-node={f.id} transform={`translate(${p.x} ${p.y})`} tabIndex={0} role="group" aria-label={lines.join(' ')} onFocus={()=>onActivate(f.id)}>
    {outline}
    {shape==='cylinder'&&<path className="flow-shape-detail" d={`M${-w/2},${-h/2+6}a${w/2},6 0 0 0 ${w},0`}/>}
    {shape==='subroutine'&&<path className="flow-shape-detail" d={`M${-w/2+6},${-h/2}v${h}M${w/2-6},${-h/2}v${h}`}/>}
    {lines.map((line,i)=>{
      const detail=head&&i>=head,lineHeight=detail?15:17;
      if(i===head&&head)y+=3;
      const cy=y+lineHeight/2;y+=lineHeight;
      return <text key={i} x={0} y={cy} textAnchor="middle" dominantBaseline="central" className={detail?'flow-node-detail':head?'flow-node-title':'flow-node-text'}>{line}</text>;
    })}
  </g>;
}
