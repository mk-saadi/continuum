// Harmless disposable-workspace measurement; no model/network access.
// Usage: node scripts/audits/commandLifecycle.cjs /tmp/command-lifecycle.json
const fs=require('fs'),os=require('os'),path=require('path'),Module=require('module');
const repo=path.resolve(__dirname,'../..');
const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'phase3-measure-'));
const fsp=require('fs/promises');const lstat=fsp.lstat;let lstatCalls=0;fsp.lstat=(...args)=>{lstatCalls++;return lstat(...args);};
const load=Module._load;Module._load=function(name,...args){if(name==='electron')return {app:{isReady:()=>true,getPath:()=>temporary}};return load.call(this,name,...args);};
const database=require(repo+'/src/main/db');database.initDatabase(temporary);
(async()=>{
const workspace=path.join(temporary,'workspace');fs.mkdirSync(workspace);
let bytes=0;for(let i=0;i<1500;i++){const p=path.join(workspace,'src',`group-${Math.floor(i/10)}`,'nested',`source-${i}.js`);fs.mkdirSync(path.dirname(p),{recursive:true});const text=`export const value${i} = ${i};\n`+'// representative source text\n'.repeat(70);fs.writeFileSync(p,text);bytes+=Buffer.byteLength(text);}
const project=require(repo+'/src/main/projectManager').createProject({name:'Disposable timing fixture',root_path:workspace});
require(repo+'/src/main/sessionManager').getOrCreateSession('timing-fixture','fixture',project.id);
const run=require(repo+'/tests/helpers/approvedNativeCommand.cjs');
const results=[];
for(let i=0;i<4;i++){lstatCalls=0;const result=await run({name:'execute_command',arguments:{command:'printf PHASE3_OK',background:false},sessionId:'timing-fixture',permissionMode:'full_access'});if(result.exitCode!==0)throw Error(JSON.stringify(result));results.push({condition:i?'warm':'cold',lstatCalls,timing:result.lifecycle_timing,process_ms:result.duration_ms});}
const output={files:1500,bytes,condition:'Linux, temp workspace and SQLite/recovery store, full_access explicit foreground; no network or sandbox startup included',results};
fs.writeFileSync(process.argv[2],JSON.stringify(output,null,2));console.log(JSON.stringify(output));
})().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(async()=>{await new Promise(resolve=>setTimeout(resolve,300));await require(repo+'/src/main/recoveryMaintenanceGate').exclusive(async()=>{});database.closeDatabase();fs.rmSync(temporary,{recursive:true,force:true});});
