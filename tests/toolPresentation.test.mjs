import test from 'node:test';
import assert from 'node:assert/strict';
import {compareLines, editPreviews, searchGroups} from '../src/lib/toolPresentation.mjs';
test('line comparison preserves unchanged context and distinguishes additions/removals',()=>{
 const rows=compareLines(['start','old','end'],['start','new','extra','end'],19,19);
 assert.deepEqual(rows.map(r=>r.type),['context','removed','added','added','context']);
 assert.equal(rows[1].oldLine,20);assert.equal(rows[3].newLine,21);assert.equal(rows[4].newLine,22);
});
test('recorded applied previews take priority over requested text and carry source coordinates',()=>{
 const files=editPreviews({args:{old_str:'wrong',new_str:'wrong'},result:{edit_previews:[{path:'a.js',hunks:[{oldStart:10,newStart:10,oldLines:['  old();'],newLines:['  new();']}]}]}});
 assert.equal(files[0].confirmed,true);assert.equal(files[0].rows[0].text,'  old();');assert.equal(files[0].rows[1].newLine,10);
});
test('old batch records show requested changes without invented file coordinates',()=>{
 const files=editPreviews({args:{edits:[{relative_path:'a',old_str:'same\nold',new_str:'same\nnew'},{relative_path:'b',old_str:'x',new_str:'y'}]}});
 assert.equal(files.length,2);assert.equal(files[0].confirmed,false);assert.equal(files[0].rows[0].oldLine,null);
 assert.equal(files[0].rows.filter(r=>r.type==='removed').length,1);
});
test('truncated saved previews never invent missing code',()=>{
 assert.deepEqual(editPreviews({result:{edit_previews:[{path:'a',truncated:true,hunks:[]}]}})[0].rows,[]);
});
test('search groups preserve recorded paths, lines, and snippets from JSON-string results',()=>{
 const groups=searchGroups({result:JSON.stringify({matches:[{file_path:'a.js',line_number:5,snippet:'foo'},{file_path:'b.js',line_number:7,snippet:'foo'},{file_path:'a.js',line_number:9,snippet:'food'}]})});
 assert.equal(groups.length,2);assert.equal(groups[0].matches.length,2);assert.equal(groups[0].matches[1].line_number,9);
 assert.equal(searchGroups({result:'not structured'}),null);
});
test('legacy unified patches show requested source coordinates and context',()=>{
 const files=editPreviews({args:{patch:'--- a/a.js\n+++ b/a.js\n@@ -12,2 +12,2 @@\n same();\n-old();\n+new();\n'}});
 assert.equal(files[0].path,'a.js');assert.equal(files[0].confirmed,false);
 assert.deepEqual(files[0].rows.map(r=>r.type),['context','removed','added']);assert.equal(files[0].rows[2].newLine,13);
});
test('legacy replacement excerpts have explicit local numbering without fabricated file coordinates',()=>{
 const file=editPreviews({args:{old_str:'old',new_str:'new'}})[0];
 assert.equal(file.rows[0].oldLine,null);assert.equal(file.rows[0].excerptLine,1);assert.equal(file.rows[1].excerptLine,1);
});
test('display compaction retains applied line coordinates and structured search results beyond text preview limit',async()=>{
 const {compactStepsForDisplay}=await import('../src/lib/toolDisplay.mjs');
 const result={edit_previews:[{path:'a',hunks:[{oldStart:200,newStart:200,oldLines:['a'.repeat(11000)],newLines:['b']}]}]};
 const search={matches:[{file_path:'a',line_number:7,snippet:'x'.repeat(11000)}]};
 const steps=compactStepsForDisplay([{type:'tool_call',toolName:'edit_project_files',result},{type:'tool_call',toolName:'search_project_content',result:search}]);
 assert.equal(steps[0].result.edit_previews[0].hunks[0].oldStart,200);assert.equal(steps[1].result.matches[0].line_number,7);
});
test('JSON detection handles structured payloads and rejects ordinary tool logs',async()=>{
 const {isJsonText}=await import('../src/lib/toolPresentation.mjs');
 for(const value of ['{"success":true,"items":[1,null]}','["a",2]','false','0','"text"'])assert.equal(isJsonText(value),true);
 for(const value of ['','running command…','{invalid','{"a":1}\nexit 0'])assert.equal(isJsonText(value),false);
});
test('native web findings retain structured results beyond the display JSON cap',async()=>{
 const {webToolView}=await import('../src/lib/toolPresentation.mjs');
 const {compactStepsForDisplay}=await import('../src/lib/toolDisplay.mjs');
 const step={type:'tool_call',toolName:'web_search',status:'complete',result:{success:true,query:'test',results:Array.from({length:20},(_,i)=>({title:'Result '+i,url:'https://example.com/'+i,snippet:'x'.repeat(600)}))}};
 const compact=compactStepsForDisplay([step])[0];
 assert.equal(webToolView(compact).results.length,20);assert.equal(webToolView(compact).results[19].title,'Result 19');
});
test('MCP web responses unwrap structured findings or preserve readable full page text',async()=>{
 const {webToolView}=await import('../src/lib/toolPresentation.mjs');
 assert.equal(webToolView({toolName:'get_web_search_summaries',result:{content:[{type:'text',text:JSON.stringify({results:[]})}]}}).type,'search');
 const text='Page findings '.repeat(1500);
 assert.equal(webToolView({toolName:'get_single_web_page_content',result:text}).text,text);
 assert.equal(webToolView({toolName:'web_search',status:'error',result:{success:false}}),null);
});
