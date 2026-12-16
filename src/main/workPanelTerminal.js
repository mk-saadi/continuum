'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
let activeService=null;
function createTerminalService({db,spawn,send=()=>{},ensureSession=()=>{},root=path.parse(process.cwd()).root}) {
  const sessionDb=db;
  db=new (require('better-sqlite3'))(':memory:');
  db.pragma('foreign_keys = ON');
  db.prepare(`CREATE TABLE IF NOT EXISTS work_panel_terminals (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL,
    cwd TEXT NOT NULL, title TEXT NOT NULL, shell TEXT NOT NULL, cols INTEGER NOT NULL DEFAULT 80,
    rows INTEGER NOT NULL DEFAULT 24, status TEXT NOT NULL, exit_code INTEGER,
    created_at INTEGER NOT NULL
  )`).run();
  db.prepare(`CREATE TABLE IF NOT EXISTS work_panel_terminal_output (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, terminal_id TEXT NOT NULL REFERENCES work_panel_terminals(id) ON DELETE CASCADE,
    data TEXT NOT NULL
  )`).run();
  db.prepare('CREATE INDEX IF NOT EXISTS idx_work_terminal_output ON work_panel_terminal_output(terminal_id,seq)').run();
  db.prepare("UPDATE work_panel_terminals SET status='restored' WHERE status='running'").run();
  const processes=new Map();
  let stopped=false;
  const available=sessionId=>{
    if(typeof sessionId!=='string'||!sessionDb.prepare('SELECT id FROM sessions WHERE id=?').get(sessionId))throw new Error('Open a saved chat to use a terminal.');
    return sessionId;
  };
  const owned=({id,sessionId})=>{
    available(sessionId);
    const record=db.prepare('SELECT * FROM work_panel_terminals WHERE id=? AND session_id=?').get(id,sessionId);
    if(!record)throw new Error('Terminal does not belong to this chat or has been closed.');
    return record;
  };
  const snapshot=record=>({id:record.id,sessionId:record.session_id,kind:'terminal',title:record.title,cwd:record.cwd,status:record.status,exitCode:record.exit_code,cols:record.cols,rows:record.rows,createdAt:record.created_at});
  const publish=record=>send({type:'changed',...snapshot(record)});
  function currentDirectory(entry) {
    if(process.platform!=='linux')return;
    try {const cwd=fs.readlinkSync(`/proc/${entry.pty.pid}/cwd`); if(fs.statSync(cwd).isDirectory() && entry.record.cwd!==cwd){entry.record.cwd=cwd;db.prepare('UPDATE work_panel_terminals SET cwd=? WHERE id=?').run(cwd,entry.record.id);publish(entry.record);}}catch{}
  }
  function flush(entry) {
    clearTimeout(entry.timer);entry.timer=null;
    currentDirectory(entry);
    if(!entry.pending.length)return;
    const data=entry.pending.join('');entry.pending=[];entry.bytes=0;
    // Session-only output survives renderer reloads, never app restarts.
    const seq=Number(db.prepare('INSERT INTO work_panel_terminal_output(terminal_id,data) VALUES (?,?)').run(entry.record.id,data).lastInsertRowid);
    send({type:'data',id:entry.record.id,sessionId:entry.record.session_id,seq,data});
    entry.pty.resume?.();
  }
  function run(record) {
    if(stopped)throw new Error('The app is shutting down.');
    if(processes.has(record.id))return snapshot(record);
    if(!fs.existsSync(record.cwd)||!fs.statSync(record.cwd).isDirectory())throw new Error('The terminal directory is no longer available.');
    const env=require('./appBrowserRouting').environment(record.session_id,{...process.env,TERM:'xterm-256color',COLORTERM:'truecolor'});
    delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;delete env.NODE_CHANNEL_FD;
    const pty=spawn(record.shell,process.platform==='win32'?[]:['-i'],{name:'xterm-256color',cols:record.cols,rows:record.rows,cwd:record.cwd,env});
    const entry={pty,record,pending:[],bytes:0,timer:null};processes.set(record.id,entry);
    record.status='running';record.exit_code=null;
    db.prepare("UPDATE work_panel_terminals SET status='running',exit_code=NULL WHERE id=?").run(record.id);
    pty.onData(data=>{
      if(processes.get(record.id)!==entry)return;
      entry.pending.push(data);entry.bytes+=Buffer.byteLength(data);
      if(entry.bytes>=256*1024) {pty.pause?.();flush(entry);}
      else if(!entry.timer)entry.timer=setTimeout(()=>{try{flush(entry);}catch(error){send({type:'error',id:record.id,sessionId:record.session_id,message:error.message});}},30);
    });
    pty.onExit(({exitCode})=>{
      if(processes.get(record.id)!==entry)return;
      flush(entry);processes.delete(record.id);record.status='exited';record.exit_code=exitCode;
      db.prepare("UPDATE work_panel_terminals SET status='exited',exit_code=? WHERE id=?").run(exitCode,record.id);publish(record);
    });
    publish(record);return snapshot(record);
  }
  function terminalChildren(pid) {
    if(process.platform!=='linux')return [];
    const records=[];
    for(const name of fs.readdirSync('/proc')) {
      if(!/^\d+$/.test(name))continue;
      try {const value=fs.readFileSync(`/proc/${name}/stat`,'utf8');const fields=value.slice(value.lastIndexOf(')')+2).split(' ');records.push({pid:Number(name),parent:Number(fields[1]),started:fields[19]});}catch{}
    }
    const descendants=[],parents=new Set([pid]);
    let changed=true;while(changed){changed=false;for(const row of records)if(!parents.has(row.pid)&&parents.has(row.parent)){parents.add(row.pid);descendants.push(row);changed=true;}}
    return descendants.reverse();
  }
  function terminate(entry) {
    currentDirectory(entry);flush(entry);processes.delete(entry.record.id);
    // PTY children own their process group. Close both the terminal and its
    // process tree so hiding keeps work alive, but explicit closure cannot leak it.
    // Interactive shells put foreground/background jobs in separate groups.
    // Capture descendants before the shell exits, and verify process start time
    // before signaling so a reused PID cannot target an unrelated process.
    for(const child of terminalChildren(entry.pty.pid)) {
      try {const value=fs.readFileSync(`/proc/${child.pid}/stat`,'utf8');if(value.slice(value.lastIndexOf(')')+2).split(' ')[19]===child.started)process.kill(child.pid,'SIGKILL');}catch{}
    }
    try{entry.pty.kill();}catch{}
    require('./engineRuntimeState').killProcessTreeSync(entry.pty.pid);
  }
  const service={
    list({sessionId}) {if(typeof sessionId!=='string')throw new Error('Invalid chat.');if(!sessionDb.prepare('SELECT id FROM sessions WHERE id=?').get(sessionId))return [];return db.prepare('SELECT * FROM work_panel_terminals WHERE session_id=? ORDER BY created_at,id').all(sessionId).map(snapshot);},
    create(input) {
      ensureSession(input);
      const {sessionId}=input;
      available(sessionId);
      const folder=sessionDb.prepare('SELECT p.root_path FROM projects p JOIN sessions s ON s.project_id=p.id WHERE s.id=?').get(sessionId)?.root_path;
      const cwd=folder?path.resolve(folder):root;
      const shell=process.platform==='win32'?(process.env.ComSpec||'cmd.exe'):(process.env.SHELL||os.userInfo().shell||'/bin/bash');
      const record={id:randomUUID(),session_id:sessionId,cwd,title:`Terminal · ${path.basename(cwd)||cwd}`,shell,cols:80,rows:24,status:'restored',exit_code:null,created_at:Date.now()};
      db.prepare('INSERT INTO work_panel_terminals(id,session_id,cwd,title,shell,status,created_at) VALUES (?,?,?,?,?,?,?)').run(record.id,sessionId,cwd,record.title,shell,record.status,record.created_at);
      try{return run(record);}catch(error){db.prepare('DELETE FROM work_panel_terminals WHERE id=?').run(record.id);throw error;}
    },
    start(input) {return run(owned(input));},
    read(input) {
      const record=owned(input),entry=processes.get(record.id);if(entry)flush(entry);
      const rows=[];let bytes=0;for(const row of db.prepare('SELECT seq,data FROM work_panel_terminal_output WHERE terminal_id=? ORDER BY seq DESC LIMIT 256').iterate(record.id)){if(rows.length && bytes+Buffer.byteLength(row.data)>2*1024*1024)break;rows.push(row);bytes+=Buffer.byteLength(row.data);}rows.reverse();
      return {...snapshot(record),chunks:rows,earlier:rows.length>0&&!!db.prepare('SELECT 1 FROM work_panel_terminal_output WHERE terminal_id=? AND seq<? LIMIT 1').get(record.id,rows[0].seq)};
    },
    write(input) {
      const record=owned(input);
      if(typeof input.data!=='string'||Buffer.byteLength(input.data)>256*1024)throw new Error('Terminal input is too large.');
      const entry=processes.get(record.id);if(!entry)throw new Error('Start a shell before typing.');entry.pty.write(input.data);
    },
    resize(input) {
      const record=owned(input);
      if(!Number.isInteger(input.cols)||!Number.isInteger(input.rows)||input.cols<2||input.cols>1000||input.rows<2||input.rows>500)throw new Error('Invalid terminal dimensions.');
      processes.get(record.id)?.pty.resize(input.cols,input.rows);
      db.prepare('UPDATE work_panel_terminals SET cols=?,rows=? WHERE id=?').run(input.cols,input.rows,record.id);
      const entry=processes.get(record.id);if(entry){entry.record.cols=input.cols;entry.record.rows=input.rows;}
    },
    close(input) {
      const record=owned(input),entry=processes.get(record.id);if(entry)terminate(entry);
      db.prepare('DELETE FROM work_panel_terminals WHERE id=?').run(record.id);
      send({type:'closed',id:record.id,sessionId:record.session_id});
    },
    forgetSession(sessionId) {
      for(const entry of [...processes.values()])if(entry.record.session_id===sessionId)terminate(entry);
      db.prepare('DELETE FROM work_panel_terminals WHERE session_id=?').run(sessionId);
    },
    export(input,file) {
      const record=owned(input),entry=processes.get(record.id);if(entry)flush(entry);
      const fd=fs.openSync(file,'w',0o600);
      try{for(const row of db.prepare('SELECT data FROM work_panel_terminal_output WHERE terminal_id=? ORDER BY seq').iterate(record.id))fs.writeSync(fd,row.data);}finally{fs.closeSync(fd);}
    },
    shutdownSync() {
      if(stopped)return;stopped=true;
      for(const entry of [...processes.values()])terminate(entry);
      db.close();
    }
  };
  return service;
}
function attach(window) {
  const {ipcMain,dialog}=require('electron');
  const db=require('./db').db;
  // Remove history written by earlier versions; new terminals use memory only.
  db.prepare('DROP TABLE IF EXISTS work_panel_terminal_output').run();
  db.prepare('DROP TABLE IF EXISTS work_panel_terminals').run();
  const ensureSession=({sessionId,projectId=null,modelId=null})=>{
    if(typeof sessionId!=='string'||!sessionId||sessionId.length>256||sessionId.includes('\0'))throw new Error('Invalid chat.');
    require('./sessionDeletion').assertAvailable(sessionId);
    if(db.prepare('SELECT id FROM sessions WHERE id=?').get(sessionId))return;
    if(projectId!==null&&(typeof projectId!=='string'||!db.prepare('SELECT id FROM projects WHERE id=?').get(projectId)))throw new Error('Workspace not found.');
    if(modelId!==null&&(typeof modelId!=='string'||modelId.length>8192))throw new Error('Invalid model selection.');
    db.prepare('INSERT INTO sessions(id,model_id,project_id,title) VALUES (?,?,?,?)').run(sessionId,modelId,projectId,'New chat');
  };
  const service=createTerminalService({db,ensureSession,spawn:(...args)=>require('node-pty').spawn(...args),send:event=>{if(!window.isDestroyed())window.webContents.send('work-terminal:event',event);}});
  activeService=service;
  for(const method of ['list','create','start','read','write','resize','close','export']) ipcMain.handle(`work-terminal:${method}`,async(event,input={})=>{
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame)throw new Error('Unauthorized terminal request.');
    if(method==='export') {
      service.read(input); // Ownership check before opening a native dialog.
      const result=await dialog.showSaveDialog(window,{title:'Save terminal output',defaultPath:'terminal-output.txt',filters:[{name:'Text files',extensions:['txt']}]});
      if(!result.canceled&&result.filePath)service.export(input,result.filePath);
      return {canceled:result.canceled};
    }
    return service[method](input);
  });
  window.on('close',event=>{if(!event.defaultPrevented)service.shutdownSync();});
  window.once('closed',()=>{service.shutdownSync();if(activeService===service)activeService=null;for(const method of ['list','create','start','read','write','resize','close','export'])ipcMain.removeHandler(`work-terminal:${method}`);});
  return service;
}
module.exports={createTerminalService,attach,shutdownSync:()=>activeService?.shutdownSync(),forgetSession:sessionId=>activeService?.forgetSession(sessionId)};
