const test = require('node:test');
const assert = require('node:assert/strict');
const {installBrowserPermissions} = require('../src/main/browserPermissions');

test('embedded storage access requires visible user control and a current HTTPS document',async()=>{
  let request, check, prompts=0;
  const wc = {getURL:()=> 'https://example.org/login',isDestroyed:()=>false};
  const tab = {presented:true,epoch:1};
  const frame = 'https://identity.example.org';
  installBrowserPermissions({
    setPermissionRequestHandler:handler=>request=handler,
    setPermissionCheckHandler:handler=>check=handler
  },()=>tab,async(site,top)=>{
    prompts++;
    assert.equal(site,frame);
    assert.equal(top,'https://example.org');
    return true;
  });
  const attempt=(permission='storage-access',requestingUrl=frame)=>new Promise(done=>
    request(wc,permission,done,{requestingUrl,isMainFrame:false}));
  assert.equal(await attempt('media'),false);
  assert.equal(await attempt('storage-access','http://example.org'),false);
  tab.agentActive=true;
  assert.equal(await attempt(),false);
  tab.agentActive=false;
  tab.presented=false;
  assert.equal(await attempt(),false);
  assert.equal(prompts,0);
  tab.presented=true;
  const stale=attempt();
  tab.epoch++;
  assert.equal(await stale,false);
  assert.equal(await attempt(),true);
  assert.equal(check(wc,'storage-access',frame),true);
  assert.equal(check(wc,'storage-access','https://other.example.org'),false);
  tab.epoch++;
  assert.equal(check(wc,'storage-access',frame),true);
});

test('denying cookie access silences retries across pages and tabs for only that site pair', async () => {
  let request, prompts = 0;
  const tab = {presented:true, epoch:1};
  const reddit = {getURL:()=> 'https://www.reddit.com/post', isDestroyed:()=>false};
  const google = 'https://www.google.com';
  installBrowserPermissions({
    setPermissionRequestHandler:handler => request = handler,
    setPermissionCheckHandler:()=>{}
  }, () => tab, async () => { prompts++; return false; });
  const attempt = (wc, requestingUrl = google) => new Promise(done =>
    request(wc, 'storage-access', done, {requestingUrl, isMainFrame:false}));
  assert.equal(await attempt(reddit), false);
  assert.equal(await attempt(reddit), false);
  tab.epoch++;
  assert.equal(await attempt({...reddit, getURL:()=> 'https://www.reddit.com/other'}, google + '/widget'), false);
  assert.equal(prompts, 1);
  assert.equal(await attempt(reddit, 'https://other.example'), false);
  assert.equal(await attempt({...reddit, getURL:()=> 'https://example.org'}), false);
  assert.equal(prompts, 3);
});

test('both choices survive reopening SQLite and reset affects only one pair', t => {
  const {DatabaseSync} = require('node:sqlite');
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'cookie-choice-'));
  let db;
  t.after(()=>{ db.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const frame='https://www.google.com';
  const top='https://www.reddit.com';
  const other='https://example.org';
  const answers=[false,true,null];
  let prompts=0, request;
  function start(){
    db=new DatabaseSync(dir+'/test.db');
    return installBrowserPermissions({
      setPermissionRequestHandler:fn=>request=fn,
      setPermissionCheckHandler:()=>{}
    },()=>({presented:true,epoch:1}),async()=>answers[prompts++],db);
  }
  const visit=site=>new Promise(done=>request({getURL:()=>site,isDestroyed:()=>false},
    'storage-access',done,{requestingUrl:frame,isMainFrame:false}));
  return (async()=>{
    start();
    assert.equal(await visit(top),false);
    assert.equal(await visit(other),true);
    db.close();
    const choices=start();
    assert.equal(await visit(top),false);
    assert.equal(await visit(other),true);
    assert.equal(prompts,2);
    choices.reset({top,frame});
    db.close();
    const reopened=start();
    assert.equal(await visit(top),false);
    assert.equal(prompts,3);
    assert.deepEqual(reopened.list(),[{top:other,frame,allowed:true}]);
  })();
});
