const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module'),path=require('node:path');
const esbuild=require('esbuild');
test('C7 rendered composer context ring uses selected live input for label, progress and tooltip',async()=>{
 const {selectContextOccupancy}=await import('../src/lib/contextDisplay.mjs');
 const bundled=esbuild.buildSync({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import ContextUsage from './src/components/ContextUsage.jsx';export default palace=>renderToStaticMarkup(<ContextUsage palace={palace}/>);`,loader:'jsx',resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false,loader:{'.css':'empty'},external:['react','react-dom/server']});
 const m=new Module(path.resolve('tests/c7-render.cjs'),module);m.filename=path.resolve('tests/c7-render.cjs');m.paths=module.paths;m._compile(bundled.outputFiles[0].text,m.filename);
 const live={sessionId:'chat',modelId:'qwen',promptTokens:66125,method:'server-template-tokenizer',telemetry:{peakPromptTokens:66125}};
 const base={prepared:31247,limit:74112,sessionId:'chat',modelId:'qwen'};
 for(const running of [true,false]){
  const selected=selectContextOccupancy({...base,live:running?live:null,persisted:{lastPromptTokens:66125}});
  const html=m.exports.default({contextTokens:selected.tokens,preparedContextTokens:31247,limit:74112,contextMode:selected.mode,liveTelemetry:running?live:null,turnTelemetry:live.telemetry});
  assert.match(html,/66\.1k \/ 74\.1k.*Last measured/);
  assert.match(html,/aria-valuenow="89"/);
 }
});
