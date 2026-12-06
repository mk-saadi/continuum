const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sidebar-pages-'));
const originalLoad = Module._load;
Module._load = function(name, ...args) {
 if(name==='electron') return { app:{isReady:()=>true,getPath:()=>directory} };
 return originalLoad.call(this,name,...args);
};
const storage=require('../src/main/db');
const {getSidebarSessions,getFolderPage}=require('../src/main/sidebarSessions');
try {
 storage.initDatabase(directory);const {db}=storage;
 db.prepare("INSERT INTO projects(id,name) VALUES('p','Workspace')").run();
 db.prepare("INSERT INTO chat_folders(name) VALUES('Folder'),('Empty')").run();
 const insert=db.prepare('INSERT INTO sessions(id,folder_name,project_id,title,last_active_at) VALUES(?,?,?,?,?)');
 for(const scope of [null,'p']) for(let i=0;i<123;i++) insert.run(`${scope??'c'}-${String(i).padStart(3,'0')}`,'Folder',scope,`Chat ${i}`,'2026-12-06T00:00:00Z');
 const {getProjectPage}=require('../src/main/sidebarSessions');
 const first=getProjectPage({projectId:'p'});
 assert.equal(first.total,123);assert.equal(first.sessions.length,20);
 const second=getProjectPage({projectId:'p',page:2});
 assert.ok(second.sessions.every(row=>!first.sessions.some(other=>other.id===row.id)));
 const last=getProjectPage({projectId:'p',page:999});
 assert.equal(last.page,7);assert.equal(last.sessions.length,3);
 const match=getProjectPage({projectId:'p',query:'cHaT 0'});
 assert.equal(match.total,1);assert.equal(match.sessions[0].id,'p-000');
 assert.equal(getProjectPage({projectId:'p',query:'%'}).total,0);
 assert.equal(getProjectPage({projectId:'missing'}).total,0);
 assert.throws(()=>getProjectPage({projectId:'p',page:-1}),/page/);
 assert.throws(()=>getProjectPage({projectId:'p',query:42}),/search/);
 const group=getSidebarSessions().find(g=>g.folder_name==='Folder');
 assert.equal(group.sessions.length,100,'only 50 rows per folder/project scope cross IPC');
 assert.deepEqual(group.countsByProject,{'':123,p:123});
 assert.equal(getSidebarSessions().find(g=>g.folder_name==='Empty').sessions.length,0);
 for(const projectId of [null,'p']) {
  const initial=group.sessions.filter(row=>row.project_id===projectId);
  const last=initial.at(-1);
  const second=getFolderPage({folderName:'Folder',projectId,cursor:{id:last.id,lastActiveAt:last.last_active_at}});
  assert.equal(second.sessions.length,50);assert.equal(second.hasMore,true);
  const third=getFolderPage({folderName:'Folder',projectId,cursor:second.cursor});
  assert.equal(third.sessions.length,23);assert.equal(third.hasMore,false);
  const all=[...initial,...second.sessions,...third.sessions];
  assert.equal(new Set(all.map(row=>row.id)).size,123,'keyset pages neither duplicate nor omit timestamp ties');
  assert.ok(all.every(row=>row.project_id===projectId),'project scope retained');
 }
 const search=getSidebarSessions({query:'Chat 0'}).find(g=>g.folder_name==='Folder');
 assert.equal(search.countsByProject[''],1,'search finds older rows outside first page');
 const pinned=getSidebarSessions({sessionId:'c-000'}).find(g=>g.folder_name==='Folder');
 assert.ok(pinned.sessions.some(row=>row.id==='c-000'&&row.sidebarPinned),'older active chat metadata retained');
 assert.throws(()=>getFolderPage({folderName:'Folder',cursor:{id:4}}),/cursor/);
 console.log('Sidebar first-page limits, counts, keyset pagination, project isolation, old-chat search and pinned chat metadata passed.');
} finally {storage.closeDatabase();Module._load=originalLoad;fs.rmSync(directory,{recursive:true,force:true});}
