'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path'), Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'e1-native-')), load=Module._load;
Module._load=function(name,...args){if(name==='electron')return {app:{isReady:()=>true,getPath:()=>directory}};return load.call(this,name,...args);};
const database=require('../src/main/db'); database.initDatabase(directory);
const root=path.join(directory,'project');fs.mkdirSync(root);
const project=require('../src/main/projectManager').createProject({name:'E1',root_path:root});
require('../src/main/sessionManager').getOrCreateSession('e1','model',project.id);
const {executeAgentTool,atomicWriteFile}=require('../src/main/tools/agentTools');
const run=(name,args)=>executeAgentTool({name,arguments:args,sessionId:'e1',permissionMode:'workspace_write'});
test.after(()=>{database.closeDatabase();Module._load=load;fs.rmSync(directory,{recursive:true,force:true});});
test('original blank-line failure succeeds without reread; sequential batch is current',async()=>{
 fs.writeFileSync(path.join(root,'source.js'),'function f() {\n\n    run();\n}\n');
 let result=await run('str_replace_editor',{relative_path:'source.js',old_str:'function f() {\n  run();\n}',new_str:'function f() {\n  stop();\n}'});assert.equal(result.success,true,JSON.stringify(result));
 result=await run('edit_project_files',{edits:[{relative_path:'source.js',old_str:'stop();',new_str:'next();'},{relative_path:'source.js',old_str:'next();',new_str:'done();'}]});assert.equal(result.success,true,JSON.stringify(result));assert.match(fs.readFileSync(path.join(root,'source.js'),'utf8'),/done\(\)/);
});
test('ambiguous response is bounded and changes zero bytes',async()=>{const text='  run();\n    run();';fs.writeFileSync(path.join(root,'dup.js'),text);const r=await run('str_replace_editor',{relative_path:'dup.js',old_str:' run();',new_str:'stop();'});assert.equal(r.category,'ambiguous-match');assert.equal(r.path,'dup.js');assert.equal(r.candidates.length,2);assert.equal(fs.readFileSync(path.join(root,'dup.js'),'utf8'),text);});
test('revision conflict and compare-before-write preserve intervening bytes',async()=>{const file=path.join(root,'version.js');fs.writeFileSync(file,'current();');let r=await run('str_replace_editor',{relative_path:'version.js',old_str:'current();',new_str:'lost();',expected_content_hash:'0'.repeat(64)});assert.equal(r.code,'STALE_FILE');await assert.rejects(atomicWriteFile(file,'lost();',{expectedHash:'sha256:'+'0'.repeat(64)}),e=>e.code==='STALE_FILE');assert.equal(fs.readFileSync(file,'utf8'),'current();');assert.equal(fs.readdirSync(root).some(n=>n.includes('.tmp-')),false);});
test('invalid paths, symlink escape and binary input reject',async()=>{fs.writeFileSync(path.join(directory,'outside.js'),'run();');fs.symlinkSync(directory,path.join(root,'escape'));fs.writeFileSync(path.join(root,'binary.js'),Buffer.from([0,1,2]));for(const relative_path of ['../outside.js','escape/outside.js','binary.js']){const r=await run('str_replace_editor',{relative_path,old_str:'run();',new_str:'lost();'});assert.equal(r.success,false,relative_path);}assert.equal(fs.readFileSync(path.join(directory,'outside.js'),'utf8'),'run();');});
test('race during temporary write preserves concurrent edit without recovery rollback',async()=>{const file=path.join(root,'race.js');fs.writeFileSync(file,'before();');const promises=require('node:fs/promises'),write=promises.writeFile;let injected=false;promises.writeFile=async function(target,...args){const result=await write.call(this,target,...args);if(String(target).startsWith(file+'.tmp-')){fs.writeFileSync(file,'concurrent();');injected=true;}return result;};try{const r=await run('str_replace_editor',{relative_path:'race.js',old_str:'before();',new_str:'after();'});assert.equal(injected,true);assert.equal(r.code,'STALE_FILE');assert.equal(fs.readFileSync(file,'utf8'),'concurrent();');}finally{promises.writeFile=write;}});
test('oversized replacement rejects without changing file',async()=>{const file=path.join(root,'size.js');fs.writeFileSync(file,'run();');const r=await run('str_replace_editor',{relative_path:'size.js',old_str:'run();',new_str:'x'.repeat(2097153)});assert.equal(r.success,false);assert.equal(fs.readFileSync(file,'utf8'),'run();');});
test('batch race rolls back its own bytes and preserves concurrent bytes',async()=>{for(const name of ['a.js','b.js'])fs.writeFileSync(path.join(root,name),'before();');const file=path.join(root,'b.js'),promises=require('node:fs/promises'),write=promises.writeFile;promises.writeFile=async function(target,...args){const result=await write.call(this,target,...args);if(String(target).startsWith(file+'.tmp-'))fs.writeFileSync(file,'concurrent();');return result;};try{const r=await run('edit_project_files',{edits:['a.js','b.js'].map(relative_path=>({relative_path,old_str:'before();',new_str:'after();'}))});assert.equal(r.code,'STALE_FILE');assert.equal(fs.readFileSync(path.join(root,'a.js'),'utf8'),'before();');assert.equal(fs.readFileSync(file,'utf8'),'concurrent();');}finally{promises.writeFile=write;}});

test('canonical replacement tool guards original revisions for sequential edits and rejects a stale batch without writes',async()=>{
 const crypto=require('node:crypto');
 const file=path.join(root,'revision-batch.js');fs.writeFileSync(file,'before();\n');
 const hash='sha256:'+crypto.createHash('sha256').update('before();\n').digest('hex');
 let result=await run('edit_project_files',{edits:[
  {relative_path:'revision-batch.js',old_str:'before();',new_str:'middle();',expected_content_hash:hash},
  {relative_path:'revision-batch.js',old_str:'middle();',new_str:'after();',expected_content_hash:hash},
 ]});
 assert.equal(result.success,true,JSON.stringify(result));assert.equal(fs.readFileSync(file,'utf8'),'after();\n');
 fs.writeFileSync(path.join(root,'untouched.js'),'keep();');
 result=await run('edit_project_files',{edits:[
  {relative_path:'untouched.js',old_str:'keep();',new_str:'changed();'},
  {relative_path:'revision-batch.js',old_str:'after();',new_str:'wrong();',expected_content_hash:hash},
 ]});
 assert.equal(result.success,false);assert.equal(result.changed_since_read,true);
 assert.equal(result.zero_writes,true);assert.equal(fs.readFileSync(path.join(root,'untouched.js'),'utf8'),'keep();');
 assert.equal(fs.readFileSync(file,'utf8'),'after();\n');
 result=await run('edit_project_files',{edits:[{relative_path:'untouched.js',old_str:'keep();',new_str:'bad();',expected_content_hash:'invalid'}]});
 assert.equal(result.code,'EDIT_ARGUMENT_INVALID');assert.equal(result.zero_writes,true);
});

test('successful edits record actual normalized lines and file coordinates for the UI', async()=>{
 fs.writeFileSync(path.join(root,'preview.js'),'header();\n    before();\nfooter();');
 const result=await run('str_replace_editor',{relative_path:'preview.js',old_str:'before();',new_str:'after();'});
 assert.equal(result.success,true);
 assert.equal(result.edit_previews[0].path,'preview.js');
 assert.equal(result.edit_previews[0].hunks[0].oldStart,1);
 assert.deepEqual(result.edit_previews[0].hunks[0].oldLines,['header();','    before();','footer();']);
 assert.deepEqual(result.edit_previews[0].hunks[0].newLines,['header();','    after();','footer();']);
});

test('new-file writes record additions without a phantom removed empty line', async()=>{
 const result=await run('write_project_file',{relative_path:'created-preview.js',content:'created();',include_diff:true});
 assert.equal(result.success,true,JSON.stringify(result));
 assert.deepEqual(result.edit_previews[0].hunks[0].oldLines,[]);
 assert.deepEqual(result.edit_previews[0].hunks[0].newLines,['created();']);
});

test('applied patch changes retain exact removed and added file lines', async()=>{
 fs.writeFileSync(path.join(root,'patch-preview.js'),'before();');
 const result=await run('apply_patch',{patch:'--- a/patch-preview.js\n+++ b/patch-preview.js\n@@ -1 +1 @@\n-before();\n+after();\n'});
 assert.equal(result.success,true,JSON.stringify(result));
 assert.deepEqual(result.edit_previews[0].hunks[0].oldLines,['before();']);
 assert.deepEqual(result.edit_previews[0].hunks[0].newLines,['after();']);
});
