const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
test('workspace text search handles literal case, locations, exclusions and limits', async () => {
 const root = await fs.mkdtemp('/tmp/workspace-text-');
 try {
  const service = {exports:{}};
  vm.runInNewContext(await fs.readFile(path.join(__dirname,'../src/main/workspaceExplorer.js'),'utf8'), {
   module:service, Buffer, process, URL,
   require: name => name === './projectManager' ? {getProject:()=>({root_path:root})} : name === './toolPermissions' ? require('../src/main/toolPermissions') : require(name)
  });
  const search = service.exports.searchText;
  await fs.mkdir(path.join(root,'src'));
  await fs.writeFile(path.join(root,'src/a.txt'),'Hello [x]\r\nhello [x] hello\nİ Hello');
  for (const folder of ['node_modules','.git','dist','.venv','.llm_workspace']) {
   await fs.mkdir(path.join(root,folder));
   await fs.writeFile(path.join(root,folder,'hidden.txt'),'Hello');
  }
  await fs.writeFile(path.join(root,'binary'),'Hello\0');
  await fs.writeFile(path.join(root,'large'),'Hello'.repeat(1700000));
  await fs.symlink(path.join(root,'src/a.txt'),path.join(root,'link'));
  let completed = false;
  const progress = [];
  let result = await search('test','hello',false, snapshot => {
   assert.equal(completed, false, 'matches arrive before search completes');
   progress.push(snapshot);
  });
  completed = true;
  assert.ok(progress.length > 0, 'text search streams matches');
  assert.equal(progress[0].items[0].path, 'src/a.txt');
  assert.equal(progress[0].items[0].matches.length, 4);
  const fileProgress = [];
  await service.exports.searchFiles('test', 'a.txt', snapshot => fileProgress.push(snapshot));
  assert.ok(fileProgress.length > 0, 'file search streams matches');
  assert.equal(fileProgress[0].items[0].path, 'src/a.txt');
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].matches.length,4);
  assert.equal(result.items[0].matches[3].column,3);
  result = await search('test','Hello',true);
  assert.equal(result.items[0].matches.length,2);
  result = await search('test','[x]');
  assert.equal(result.items[0].matches.length,2);
  assert.equal(result.items[0].matches[0].length,3);
  assert.equal((await search('test','.*')).items.length,0);
  assert.equal(result.items[0].matches[1].line,2);
  assert.equal(result.items[0].matches[1].column,7);
  assert.equal((await search('test','absent')).items.length,0);
  await assert.rejects(search('test','x\ny'),/single-line/);
  await assert.rejects(search('test','x','yes'),/boolean/);
  // More than the old 32 MB aggregate limit, including a match past 512 KB.
  for (let i = 0; i < 34; i++) {
   await fs.writeFile(path.join(root, `bulk-${i}.txt`), 'x'.repeat(1024 * 1024) + (i === 33 ? '\nlate needle' : ''));
  }
  result = await search('test','late needle');
  assert.equal(result.truncated, false);
  assert.equal(result.items[0].path, 'bulk-33.txt');
  assert.equal(result.items[0].matches[0].line, 2);
  await fs.writeFile(path.join(root,'many'),'unique-match '.repeat(500));
  result = await search('test','unique-match');
  assert.equal(result.truncated,false, 'exactly 500 matches is a complete result');
  await fs.writeFile(path.join(root,'many'),'unique-match '.repeat(600));
  result = await search('test','unique-match');
  assert.equal(result.truncated,true);
  assert.equal(result.items.reduce((sum,item)=>sum+item.matches.length,0),500);
 } finally {await fs.rm(root,{recursive:true,force:true});}
});

test('text search continues past the old entry and elapsed-time cutoffs', async () => {
 const root = await fs.mkdtemp('/tmp/workspace-text-traversal-');
 try {
  await fs.writeFile(path.join(root, 'last.txt'), 'found at the end');
  const service = {exports:{}};
  let clock = 0;
  class SlowClock extends Date { static now() { clock += 6000; return clock; } }
  const searchFs = Object.create(fs);
  searchFs.opendir = async directory => {
   const handle = await fs.opendir(directory);
   return (async function* () {
    // These excluded entries used to exhaust the scan budget before source.
    for (let i = 0; i < 20001; i++) yield { isSymbolicLink: () => true };
    yield* handle;
   })();
  };
  vm.runInNewContext(await fs.readFile(path.join(__dirname,'../src/main/workspaceExplorer.js'),'utf8'), {
   module: service, Buffer, process, URL, Date: SlowClock,
   require: name => name === 'node:fs/promises' ? searchFs : name === './projectManager' ? {getProject:()=>({root_path:root})} : name === './toolPermissions' ? require('../src/main/toolPermissions') : require(name)
  });
  const result = await service.exports.searchText('test', 'found');
  assert.equal(result.truncated, false);
  assert.equal(result.items[0].path, 'last.txt');
 } finally { await fs.rm(root, {recursive:true, force:true}); }
});
