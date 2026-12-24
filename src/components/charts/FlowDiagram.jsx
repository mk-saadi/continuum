import React, { useMemo } from 'react';
import NativeChart from './NativeChart';
import { prepareFlow } from '../../lib/charts/flowModel.mjs';
export default function FlowDiagram({data}) {
  const prepared=useMemo(()=>{try{return {chart:prepareFlow(data)}}catch(error){return {error:error.message}}},[data]);
  if(prepared.error)return <div role="alert" className="chart-error">Unable to render flow: {prepared.error}</div>;
  return <figure className="interactive-flow rich-block" data-flow-engine="openghost">
    {prepared.chart.title && <figcaption className="chart-caption">{prepared.chart.title}</figcaption>}
    <NativeChart chart={prepared.chart}/>
  </figure>;
}
