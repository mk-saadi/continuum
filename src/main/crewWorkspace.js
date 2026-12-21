'use strict';

// Assignment-owned copies, not Git worktrees: no shared index, hooks, refs, or
// assumptions about a clean repository. Persisted records never grant execution.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { db } = require('./db');
const capabilities = new WeakSet();
const preparing = new Set();
const preparationQueues = new Map();
const omitted = new Set(['.git', '.llm_workspace', 'node_modules', '.venv', 'venv', 'dist', 'build', 'coverage', '.next', '.cache']);
const forbidden = new Set(['.git','.llm_workspace','node_modules','.venv','venv']);
const LIMITS = { files: 20000, bytes: 256 * 1024 * 1024, file: 16 * 1024 * 1024 };
const inside = (root, target) => target === root || target.startsWith(root + path.sep);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const digest = data => createHash('sha256').update(data).digest('hex');
function relative(value) {
  if (typeof value !== 'string' || !value || value.length > 512 || value.includes('\0') || value.includes('\\') || path.isAbsolute(value) || value.split('/').some(p => !p || p === '.' || p === '..' || forbidden.has(p)))
    fail('CREW_INVALID_SCOPE', 'Use explicit workspace-relative paths, directory/ or directory/**. Root-wide, traversal, dependency, and Git/internal paths are unavailable.');
  return value;
}
function normalizeScopes(values = []) {
  if (!Array.isArray(values) || values.length > 32) fail('CREW_INVALID_SCOPE', 'write_scope must be an array of at most 32 paths.');
  const result = values.map(value => {
    const directory = typeof value === 'string' && (value.endsWith('/**') || value.endsWith('/'));
    const name = relative(directory ? value.replace(/(?:\/\*\*|\/)$/, '') : value);
    if (/[*?\[\]{}]/.test(name)) fail('CREW_INVALID_SCOPE', 'Use exact paths or directory/**; other glob patterns are unsupported.');
    return name + (directory ? '/' : '');
  });
  if(result.join('').length>2000)fail('CREW_INVALID_SCOPE','Keep the combined write scope below 2,000 characters.');
  return [...new Set(result)].sort();
}
function covers(scopes, name) { return scopes.some(scope => scope.endsWith('/') ? name.startsWith(scope) : name === scope); }
function overlaps(a, b) {
  return a.some(x => b.some(y => x === y || (x.endsWith('/') && y.startsWith(x)) || (y.endsWith('/') && x.startsWith(y)) || x === y.replace(/\/$/, '') || y === x.replace(/\/$/, '')));
}
function skipGenerated(name,scopes) {
  return omitted.has(path.posix.basename(name))&&!scopes.some(scope=>scope===name||scope.startsWith(name+'/'));
}
function sourceRoot(sessionId) {
  const project = require('./toolPermissions').sessionProject(sessionId);
  if (!project?.root_path) fail('CREW_WORKSPACE_REQUIRED', 'Crew isolation requires an owning workspace.');
  return fs.realpathSync(project.root_path);
}
function privateRoots(root) {
  return [require('./configStore').getConfig().appDataDirectory,require('electron').app.getPath('userData')]
    .filter(Boolean).map(p=>path.resolve(p)).filter(p=>p!==root&&inside(root,p));
}
function noLinks(root, name, { write = false } = {}) {
  const target = path.resolve(root, name);
  if (!inside(root, target)) fail('CREW_SCOPE_ESCAPE', 'Path leaves the assignment workspace.');
  if(write&&privateRoots(root).some(hidden=>inside(hidden,target))) fail('CREW_SCOPE_ESCAPE','Application-private storage is outside assignment scope.');
  let current = root;
  for (const part of path.relative(root, target).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink() || (write && stat.isFile() && stat.nlink > 1)) fail('CREW_SCOPE_ESCAPE', 'Symlink and hardlink aliases cannot be used for assignment writes.');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return target;
}
function assertAvailable(sessionId, taskId, scopes) {
  const root = sourceRoot(sessionId);
  for (const scope of scopes) {
    const target=noLinks(root,scope.replace(/\/$/,''));
    if(privateRoots(root).some(hidden=>inside(hidden,target)||inside(target,hidden)))fail('CREW_INVALID_SCOPE','Scope includes application-private storage.');
    if(!scope.endsWith('/')&&fs.existsSync(target)&&fs.statSync(target).isDirectory()) fail('CREW_INVALID_SCOPE','Directory scopes must end with / or /**.');
  }
  const rows = db.prepare(`SELECT t.id,t.write_scope,c.session_id,w.state FROM crew_tasks t
    JOIN crews c ON c.id=t.crew_id LEFT JOIN crew_workspaces w ON w.task_id=t.id
    WHERE t.id<>? AND (t.status='running' OR w.state IN ('preparing','ready'))`).all(taskId);
  for (const row of rows) {
    let sameRoot = false;
    try { sameRoot = sourceRoot(row.session_id) === root; } catch { /* Deleted workspace grants nothing. */ }
    if (sameRoot && overlaps(scopes, JSON.parse(row.write_scope)))
      fail('CREW_SCOPE_CONFLICT', `Write scope overlaps assignment ${row.id}. Integrate or discard its isolated changes, then retry.`);
  }
}
function record(taskId) { return db.prepare('SELECT * FROM crew_workspaces WHERE task_id=?').get(taskId); }
function assignment(sessionId, taskId) {
  const row = db.prepare('SELECT t.* FROM crew_tasks t JOIN crews c ON c.id=t.crew_id WHERE c.session_id=? AND t.id=?').get(sessionId, taskId);
  if (!row) fail('CREW_TASK_NOT_FOUND', 'Assignment does not belong to this chat.');
  return row;
}
async function prepareCopy(sessionId, taskId, signal) {
  const task = assignment(sessionId, taskId), root = sourceRoot(sessionId);
  const scopes = normalizeScopes(JSON.parse(task.write_scope));
  if (!scopes.length) fail('CREW_SCOPE_REQUIRED', 'Editing assignments require write_scope before dispatch.');
  assertAvailable(sessionId, taskId, scopes);
  for (const scope of scopes) {
    const target = noLinks(root,scope.replace(/\/$/,''));
    if (!scope.endsWith('/') && fs.existsSync(target) && fs.statSync(target).isDirectory()) fail('CREW_INVALID_SCOPE','Directory scopes must end with / or /**.');
  }
  const previous = record(taskId);
  if (previous) {
    if (previous.state !== 'ready' || previous.source_root !== root) fail('CREW_WORKSPACE_UNAVAILABLE', 'Assignment copy is unavailable; create a new assignment.');
    await fsp.access(previous.root_path);
    return previous;
  }
  const held = db.prepare("SELECT coalesce(sum(CASE WHEN state='preparing' AND byte_count=0 THEN ? ELSE byte_count END),0) AS bytes FROM crew_workspaces WHERE source_root=? AND state IN ('ready','preparing')").get(LIMITS.bytes,root).bytes;
  const remaining = Math.max(0,512*1024*1024-held);
  if(!remaining)fail('CREW_SNAPSHOT_LIMIT','Private workspace storage reached 512 MiB for this project. Integrate or discard saved assignments first.');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'continuum-crew-'));
  const copy = path.join(directory, 'workspace');
  fs.mkdirSync(copy);
  db.prepare("INSERT INTO crew_workspaces(task_id,source_root,root_path,manifest,state) VALUES(?,?,?,'{}','preparing')").run(taskId, root, copy);
  preparing.add(taskId);
  const manifest = {}, dependencies = [], warnings = [];
  const privatePaths=privateRoots(root);
  let files = 0, bytes = 0;
  const walk = async (from, to, prefix = '') => {
    for (const entry of await fsp.readdir(from, { withFileTypes: true })) {
      signal?.throwIfAborted();
      const name = prefix + entry.name, source = path.join(from, entry.name), destination = path.join(to, entry.name);
      if (privatePaths.some(hidden=>inside(hidden,source))) continue;
      if (forbidden.has(entry.name) || skipGenerated(name,scopes)) {
        if (entry.name === 'node_modules' && entry.isDirectory()) { await fsp.mkdir(destination); dependencies.push({source, destination}); }
        continue;
      }
      if (++files > LIMITS.files) fail('CREW_SNAPSHOT_LIMIT', 'Workspace copy exceeds 20,000 entries. Narrow the project workspace.');
      const stat = await fsp.lstat(source);
      if (stat.isDirectory()) { await fsp.mkdir(destination); await walk(source, destination, name + '/'); }
      else if (stat.isFile()) {
        if(stat.size>LIMITS.file)fail('CREW_SNAPSHOT_LIMIT','A source file exceeds the 16 MiB snapshot limit. Narrow the project workspace.');
        bytes+=stat.size;
        if(bytes>LIMITS.bytes)fail('CREW_SNAPSHOT_LIMIT','Workspace copy exceeds 256 MiB. Narrow the project workspace.');
        if(bytes>remaining)fail('CREW_SNAPSHOT_LIMIT','Project snapshots exceed 512 MiB. Integrate or discard saved assignments first.');
        await fsp.copyFile(source, destination, fs.constants.COPYFILE_FICLONE);
        await fsp.chmod(destination, stat.mode & 0o777);
        // Hash the copied bytes, including dirty/untracked user edits.
        manifest[name] = { hash: digest(await fsp.readFile(destination)), mode: stat.mode & 0o777 };
      } else if (stat.isSymbolicLink()) warnings.push(`Omitted symlink: ${name}`);
      else warnings.push(`Omitted special file: ${name}`);
    }
  };
  try {
    await walk(root, copy);
    // Empty directory scopes are safe scratch/output areas inside this copy.
    for (const scope of scopes.filter(s => s.endsWith('/'))) await fsp.mkdir(noLinks(copy, scope.slice(0,-1)), {recursive:true});
    signal?.throwIfAborted();
    db.prepare("UPDATE crew_workspaces SET manifest=?,dependencies=?,warnings=?,byte_count=?,state='ready' WHERE task_id=?").run(JSON.stringify(manifest), JSON.stringify(dependencies), JSON.stringify(warnings.slice(0,30)),bytes,taskId);
    return record(taskId);
  } catch (error) {
    db.prepare("UPDATE crew_workspaces SET state='failed' WHERE task_id=?").run(taskId);
    await fsp.rm(directory,{recursive:true,force:true});
    throw error;
  } finally { preparing.delete(taskId); }
}
// Serialize copy preparation per project so peak storage accounting is exact;
// model/tool execution still runs concurrently after preparation.
async function prepare(sessionId,taskId,signal) {
  const root=sourceRoot(sessionId),previous=preparationQueues.get(root)??Promise.resolve();
  const next=previous.catch(()=>{}).then(()=>{signal?.throwIfAborted();return prepareCopy(sessionId,taskId,signal);});
  preparationQueues.set(root,next);
  try{return await next;}finally{if(preparationQueues.get(root)===next)preparationQueues.delete(root);}
}
function ownedCopies(sessionId) {
  return db.prepare('SELECT w.root_path FROM crew_workspaces w JOIN crew_tasks t ON t.id=w.task_id JOIN crews c ON c.id=t.crew_id WHERE c.session_id=?').all(sessionId).map(row=>row.root_path);
}
function removeCopies(roots) {
  for(const root of roots) {
    const parent=path.dirname(root);
    if(path.dirname(parent)!==os.tmpdir()||!path.basename(parent).startsWith('continuum-crew-')||path.basename(root)!=='workspace')fail('CREW_UNSAFE_CLEANUP','Refusing to remove an unrecognized assignment-copy path.');
    fs.rmSync(parent,{recursive:true,force:true});
  }
}
function capability(sessionId, taskId, { writable = true } = {}) {
  const task = taskId ? assignment(sessionId, taskId) : null;
  const saved = task && record(taskId);
  const source = sourceRoot(sessionId);
  if (writable && (!saved || saved.state !== 'ready' || saved.source_root !== source)) fail('CREW_WORKSPACE_UNAVAILABLE', 'An active isolated assignment copy is required.');
  const token = Object.freeze({sessionId,taskId,sourceRoot:source,root:saved?.state==='ready'?saved.root_path:source,
    scopes:writable?normalizeScopes(JSON.parse(task.write_scope)):[],dependencies:saved?.state==='ready'?JSON.parse(saved.dependencies):[],writable});
  capabilities.add(token);
  return token;
}
function validate(token) {
  if (!capabilities.has(token) || sourceRoot(token.sessionId) !== token.sourceRoot || !require('./crew').enabled(token.sessionId) || require('./crew').cancelled(token.sessionId))
    fail('CREW_WORKSPACE_REVOKED', 'Crew workspace authorization expired.');
  if (token.writable) {
    const task=assignment(token.sessionId,token.taskId),saved=record(token.taskId);
    if(task.status!=='running'||saved?.state!=='ready'||saved.root_path!==token.root) fail('CREW_WORKSPACE_REVOKED','Assignment is no longer writable.');
  }
  return token;
}
function assertPaths(token, names) {
  validate(token);
  for (const name of names) {
    relative(name);
    if (!token.writable || !covers(token.scopes,name)) fail('CREW_WRITE_OUT_OF_SCOPE', `Write outside assignment scope: ${name}`);
    noLinks(token.root,name,{write:true});
  }
}
function validateTool(token, name, args, patchPaths = []) {
  validate(token);
  if (name.startsWith('git_') || name === 'code_intelligence' || require('./tools/lspTools').LSP_TOOL_NAMES.includes(name))
    fail('CREW_ISOLATED_TOOL', 'Git and LSP tools are unavailable inside isolated Crew execution. Ask the lead for repository integration or semantic operations.');
  const paths = name==='write_project_file'?[args.relative_path]:name==='edit_project_files'?args.edits.map(edit=>edit.relative_path):name==='apply_patch'?patchPaths:
    name==='move_project_file'?[args.source_path,args.destination_path]:name==='delete_project_file'?[args.path]:[];
  if (paths.length) assertPaths(token,paths);
  // Isolated file readers cannot follow absolute paths back into the main copy.
  for (const key of ['relative_path','cwd']) if(typeof args[key]==='string') noLinks(token.root,args[key]);
  if (args.target_file) noLinks(token.root,args.target_file);
}
function filesystem(token) {
  validate(token);
  const writablePaths = [];
  for(const scope of token.scopes) {
    const target=noLinks(token.root,scope.replace(/\/$/,''),{write:true});
    if(fs.existsSync(target)) writablePaths.push(target);
  }
  return { writable:false, writablePaths, dependencyMounts:token.dependencies, maskWorkspaceSockets:true };
}
// Computed only at verification boundaries and explicit completion, never on
// every inspect/UI refresh. Dependency/generated/internal trees stay excluded.
function fingerprint(token,scopes=[]) {
  validate(token);
  const hash=createHash('sha256'),hidden=privateRoots(token.root);let count=0,bytes=0;
  const walk=directory=>{
    for(const entry of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
      const full=path.join(directory,entry.name),name=path.relative(token.root,full).split(path.sep).join('/');
      if(forbidden.has(entry.name)||skipGenerated(name,scopes)||hidden.some(root=>inside(root,full)))continue;
      // Ignore siblings of exact owned files; recurse only into scope ancestors.
      const owned=!scopes.length||covers(scopes,name)||scopes.some(scope=>scope.replace(/\/$/,'')===name);
      const ancestor=scopes.some(scope=>scope.startsWith(name+'/'));
      if(!owned&&!ancestor)continue;
      if(++count>LIMITS.files)fail('CREW_SNAPSHOT_LIMIT','Too many files to verify. Narrow the workspace.');
      const stat=fs.lstatSync(full);
      if(stat.isDirectory()){if(owned)hash.update('directory:'+name+'\0');walk(full);}
      else if(stat.isSymbolicLink())hash.update(JSON.stringify([name,'symlink',fs.readlinkSync(full)]));
      else if(stat.isFile()){
        if(stat.size>LIMITS.file||(bytes+=stat.size)>LIMITS.bytes)fail('CREW_SNAPSHOT_LIMIT','Workspace is too large for bounded verification.');
        hash.update(JSON.stringify([name,stat.mode&0o777,digest(fs.readFileSync(full))]));
      } else fail('CREW_UNSAFE_OUTPUT','Special files cannot be verified: '+name);
    }
  };
  walk(token.root);return hash.digest('hex');
}
function fileHash(token,name){
  validate(token);const target=noLinks(token.root,name),stat=fs.lstatSync(target);
  if(!stat.isFile()||stat.size>LIMITS.file)fail('CREW_UNSAFE_OUTPUT','Review input is unavailable or too large.');
  return 'sha256:'+digest(fs.readFileSync(target));
}
function checkFile(token,name) {
  validate(token);relative(name);
  try{return {exists:fs.lstatSync(noLinks(token.root,name)).isFile()};}catch(error){if(error.code==='ENOENT')return {exists:false};throw error;}
}
function prepareRepair(sessionId,taskId) {
  assignment(sessionId,taskId);
  const saved=record(taskId);
  if(saved?.state==='integrated') db.prepare('DELETE FROM crew_workspaces WHERE task_id=?').run(taskId);
  else if(saved?.state!=='ready')fail('CREW_WORKSPACE_UNAVAILABLE','No safe assignment copy is available for repair.');
}
function changedFiles(saved) {
  if(saved?.state!=='ready') fail('CREW_WORKSPACE_UNAVAILABLE','No ready assignment copy exists.');
  const baseline=JSON.parse(saved.manifest), found={}, scopes=JSON.parse(db.prepare('SELECT write_scope FROM crew_tasks WHERE id=?').get(saved.task_id).write_scope);
  let count=0,bytes=0;
  const walk=directory=>{
    for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {
      const target=path.join(directory,entry.name),name=path.relative(saved.root_path,target).split(path.sep).join('/');
      if(forbidden.has(entry.name)||skipGenerated(name,scopes))continue;
      if(++count>LIMITS.files)fail('CREW_SNAPSHOT_LIMIT','Too many assignment outputs to integrate.');
      const stat=fs.lstatSync(target);
      if(stat.isDirectory())walk(target);
      else {
        if(!stat.isFile()||stat.nlink>1)fail('CREW_UNSAFE_OUTPUT',`Integration refuses symlinks, hardlinks, or special files: ${name}`);
        if(stat.size>LIMITS.file||(bytes+=stat.size)>LIMITS.bytes)fail('CREW_SNAPSHOT_LIMIT','Assignment outputs exceed integration limits.');
        found[name]={hash:digest(fs.readFileSync(target)),mode:stat.mode&0o777};
      }
    }
  };
  walk(saved.root_path);
  return [...new Set([...Object.keys(baseline),...Object.keys(found)])].filter(name=>JSON.stringify(baseline[name])!==JSON.stringify(found[name])).map(name=>{
    if(!covers(scopes,name))fail('CREW_WRITE_OUT_OF_SCOPE',`Assignment changed an undeclared file: ${name}`);
    return {path:name,change:!found[name]?'deleted':!baseline[name]?'added':'modified',before:baseline[name]??null,after:found[name]??null};
  });
}
function changes(sessionId,taskId,{offset=0}={}) {
  if(!Number.isSafeInteger(offset)||offset<0)fail('CREW_INVALID_OFFSET','offset must be a nonnegative integer.');
  assignment(sessionId,taskId);
  const saved=record(taskId);
  const files=changedFiles(saved);
  return {success:true,task_id:taskId,workspace_path:saved.root_path,files:files.slice(offset,offset+10).map(file=>{
    const result={path:file.path,change:file.change,baseline_hash:file.before?.hash??null};
    if(file.after){const bytes=fs.readFileSync(noLinks(saved.root_path,file.path));result.content_preview=bytes.includes(0)?'[binary]':bytes.toString('utf8').slice(0,500);result.truncated=bytes.length>500;}
    return result;
  }),total:files.length,has_more:offset+10<files.length,...(offset+10<files.length?{next_offset:offset+10}:{}),warnings:JSON.parse(saved.warnings),next_action:'These are private assignment outputs, not merged changes. Inspect files as needed; integrate checks main files against the baseline before writing.'};
}
function integrate(...args){return require('./recoveryMaintenanceGate').run(()=>integrateAssignment(...args));}
async function integrateAssignment(sessionId,taskId,signal) {
  require('./crew').assertDependencies(sessionId,taskId);
  const task=assignment(sessionId,taskId),saved=record(taskId);
  const state=require('./crew').inspect(sessionId,{task_id:taskId}).tasks[0];
  if(state.worker_status==='completed'&&saved?.state==='ready')require('./crewQuality').assertIntegratable(sessionId,taskId);
  if(!state.ready_to_integrate){
    if(['partial','failed','cancelled','interrupted'].includes(state.worker_status))fail('CREW_ASSIGNMENT_INCOMPLETE','The worker stopped unsuccessfully. Inspect its outcome and budget coverage; waiting or verify cannot make partial work integrable. Preserve its private copy and respect the user budget.');
    fail('CREW_CHILD_ACTIVE','Wait for a successful settled assignment before integration.');
  }
  if(sourceRoot(sessionId)!==saved?.source_root)fail('CREW_WORKSPACE_REVOKED','Owning workspace changed.');
  require('./crewQuality').assertIntegratable(sessionId,taskId);
  const files=changedFiles(saved),root=saved.source_root;
  let transferBytes=0;
  for(const file of files){for(const base of [root,saved.root_path]){try{transferBytes+=fs.lstatSync(noLinks(base,file.path)).size;}catch(error){if(error.code!=='ENOENT')throw error;}}}
  if(transferBytes>32*1024*1024)fail('CREW_INTEGRATION_LIMIT','Integration exceeds the 32 MiB transfer limit. Split the work into smaller assignments; both workspaces are unchanged.');
  if(require('./backgroundCommands').workspaceBusy(root))fail('CREW_INTEGRATION_BUSY','Wait for main-workspace commands before integrating.');
  const release=require('./workspaceGit').enter(root,'Crew integration',true);
  try {
    // Existing recovery captures original user bytes, including dirty files.
    const checkpoint=files.length?await require('./recoveryStore').captureOperation({root,chatSessionId:sessionId,toolName:'crew_integrate',paths:files.map(f=>f.path),required:files.map(f=>f.path),uncontained:false}):null;
    signal?.throwIfAborted();
    require('./crew').collaborationContext(sessionId);
    if(sourceRoot(sessionId)!==root)fail('CREW_WORKSPACE_REVOKED','Owning workspace changed.');
    const originals=new Map(),outputs=new Map();
    // No await between final validation and writes: native main-process tools
    // cannot interleave. External edits conflict instead of being merged blindly.
    for(const file of files) {
      const target=noLinks(root,file.path,{write:true});
      let current=null;
      try { const stat=fs.lstatSync(target);if(!stat.isFile()||stat.nlink>1)fail('CREW_INTEGRATION_CONFLICT',`Unsafe main-workspace target: ${file.path}`);const data=fs.readFileSync(target);current={hash:digest(data),mode:stat.mode&0o777};originals.set(file.path,{data,mode:current.mode}); }
      catch(error){if(error.code!=='ENOENT')throw error;originals.set(file.path,null);}
      if(JSON.stringify(current)!==JSON.stringify(file.before))fail('CREW_INTEGRATION_CONFLICT',`Main workspace changed since this assignment started: ${file.path}. No files integrated. Preserve both copies and resolve through the lead.`);
      if(file.after) {const data=fs.readFileSync(noLinks(saved.root_path,file.path));if(digest(data)!==file.after.hash)fail('CREW_INTEGRATION_CONFLICT','Assignment output changed during integration.');outputs.set(file.path,data);}
    }
    const version=target=>{try{const stat=fs.lstatSync(target);if(!stat.isFile()||stat.nlink>1)return 'unsafe';return {hash:digest(fs.readFileSync(target)),mode:stat.mode&0o777};}catch(error){if(error.code==='ENOENT')return null;throw error;}};
    const written=[];
    const write=(target,data,mode)=>{fs.mkdirSync(path.dirname(target),{recursive:true});const temp=path.join(path.dirname(target),'.crew-'+randomUUID());try{fs.writeFileSync(temp,data,{flag:'wx',mode});fs.renameSync(temp,target);}finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}};
    try {
      if(checkpoint)await require('./crewRecovery').beforeIntegration(sessionId,taskId,checkpoint.checkpointId,files);
      signal?.throwIfAborted();require('./crew').collaborationContext(sessionId);
      if(sourceRoot(sessionId)!==root)fail('CREW_WORKSPACE_REVOKED','Owning workspace changed.');
      for(const file of files){const target=noLinks(root,file.path,{write:true});if(JSON.stringify(version(target))!==JSON.stringify(file.before))fail('CREW_INTEGRATION_CONFLICT',`Main workspace changed during integration: ${file.path}`);if(file.after)write(target,outputs.get(file.path),file.after.mode);else fs.unlinkSync(target);written.push(file);}
      db.transaction(()=>{
        if(checkpoint)require('./crewRecovery').mark(checkpoint.checkpointId,'applied');
        db.prepare("UPDATE crew_workspaces SET state='integrated' WHERE task_id=?").run(taskId);
        require('./crewQuality').integrated(taskId,files,require('./crewQuality').diffEvidence(files,originals,outputs));
      }).immediate();
    }catch(error){
      for(const file of written.reverse()){const old=originals.get(file.path),target=noLinks(root,file.path,{write:true});if(JSON.stringify(version(target))!==JSON.stringify(file.after)){error.message+=' Preserve newer main-workspace edit: '+file.path;continue;}if(old)write(target,old.data,old.mode);else fs.unlinkSync(target);}
      if(checkpoint)error.recoveryCheckpointId=checkpoint.checkpointId;
      if(checkpoint&&files.every(file=>JSON.stringify(version(noLinks(root,file.path)))===JSON.stringify(file.before)))require('./crewRecovery').mark(checkpoint.checkpointId,'reverted');
      throw error;
    }
    if(checkpoint)try{await require('./recoveryStore').recordOpPostState(checkpoint.checkpointId,await require('./recoveryStore').snapshotCurrentState(root,files.map(f=>f.path),false));}catch{/* Recovery remains conservative. */}
    let cleanupWarning;
    try{await fsp.rm(path.dirname(saved.root_path),{recursive:true,force:true});}catch(error){cleanupWarning='Changes integrated, but private-copy cleanup failed: '+error.message;}
    return {success:true,...(cleanupWarning?{cleanup_warning:cleanupWarning}:{}),task_id:taskId,integrated_files:files.map(f=>f.path),recoveryCheckpointId:checkpoint?.checkpointId??null,next_action:'Integration succeeded. Automatic merged checks and independent review handle verification; use wait for the next actionable decision or settled run. Do not repeat reviewer file reads or complete linked plan steps before assignment completion.'};
  }finally{release();}
}
async function discard(sessionId,taskId) {
  const task=assignment(sessionId,taskId),saved=record(taskId);
  if(task.child_session_id){const child=require('./subagents/sessionManager').getSession(task.child_session_id);if(['created','running','waiting','queued'].includes(child?.status))fail('CREW_CHILD_ACTIVE','Stop the member and wait for settlement before discarding.');}
  if(!saved)return {success:true,discarded:false};
  if(saved.state==='integrated')fail('CREW_ALREADY_INTEGRATED','Changes already landed. Use the existing recovery checkpoint to restore them.');
  if(preparing.has(taskId))fail('CREW_CHILD_ACTIVE','Assignment copy is still being prepared.');
  if(!['ready','failed','preparing','discarded'].includes(saved.state))fail('CREW_WORKSPACE_UNAVAILABLE','Assignment copy is not discardable in this state.');
  db.prepare("UPDATE crew_workspaces SET state='discarded' WHERE task_id=?").run(taskId);
  db.prepare("UPDATE crew_tasks SET status='blocked',evidence='Isolated changes explicitly discarded by the lead.' WHERE id=? AND status IN ('pending','running','blocked')").run(taskId);
  await fsp.rm(path.dirname(saved.root_path),{recursive:true,force:true});
  return {success:true,discarded:true,task_id:taskId};
}
module.exports={fileHash,fingerprint,checkFile,prepareRepair,ownedCopies,removeCopies,normalizeScopes,covers,overlaps,assertAvailable,prepare,capability,validate,validateTool,assertPaths,filesystem,record,changes,integrate,discard};
