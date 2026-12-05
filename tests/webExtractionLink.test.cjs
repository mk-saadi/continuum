const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const os=require('node:os');const Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'extract-link-'));
const originalLoad=Module._load;
Module._load=function(name,...args){if(name==='electron')return {app:{isReady:()=>true,getPath:()=>directory},ipcMain:{handle(){},removeHandler(){}}};return originalLoad.call(this,name,...args)};
const {initDatabase,closeDatabase}=require('../src/main/db');
(async()=>{
  initDatabase(directory);
  require('../src/main/sessionManager').getOrCreateSession('extract-parent','model');
  const runner=require('../src/main/subAgentRunner');const original=runner.extractWebPageData;
  const pending=[],linked=[];
  runner.extractWebPageData=options=>{
    const child=`child-${options.parentToolCallId}`;
    options.onSpawn(child);
    return new Promise(resolve=>pending.push({options,resolve}));
  };
  try{
    const {executeAgentTool}=require('../src/main/tools/agentTools');
    const calls=['page-a','page-b'].map(id=>executeAgentTool({id,name:'extract_web_page_data',arguments:{url:'https://example.com',query:id},sessionId:'extract-parent',permissionMode:'read_only',permissionGranted:true,onChildSession:child=>linked.push({id,child})}));
    for(let i=0;i<100&&pending.length<2;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(pending.length,2,'both extractions started before either completed');
    assert.deepEqual(linked,[{id:'page-a',child:'child-page-a'},{id:'page-b',child:'child-page-b'}]);
    for(const {options,resolve} of pending){assert.equal(options.parentSessionId,'extract-parent');resolve(`summary-${options.query}`)}
    assert.deepEqual(await Promise.all(calls),['summary-page-a','summary-page-b']);
    console.log('PASS: parallel page extraction publishes each child session before completion and preserves parent call ownership/results');
  }finally{runner.extractWebPageData=original;}
})().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{closeDatabase();Module._load=originalLoad;fs.rmSync(directory,{recursive:true,force:true})});
