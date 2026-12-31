import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize from 'rehype-sanitize';
import images from '../src/main/signedImages.js';
import {formatToolResult} from '../src/lib/toolResultFormatter.mjs';
import {mediaSource,mediaUrlTransform,rehypeMediaSources,mediaSchema} from '../src/lib/markdownMedia.mjs';

const signed = 'https://static.example/assets/image.jpg?width=800&signature=synthetic-secret&crop=1%2C2';
const owner = 'chatA';
const request = url => ({url,method:'GET'});
async function folder(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'signed-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
test('signed image capability survives tool formatting and Markdown with no credentials, including restart before first render',async t=>{
  let calls=0;
  const data=await sharp({create:{width:11,height:8,channels:3,background:'blue'}}).jpeg().toBuffer();
  const rows = new Map();
  const store = { put(id,session,link) { rows.set(id,{session,link}); }, get(id) {return rows.get(id)?.link;} };
  const load=async url=>{
    assert.equal(url.href,signed);
    calls++;
    return Buffer.concat([data,Buffer.from('synthetic-secret')]);
  };
  const vault=images.createVault({store,load});
  const ref=vault.protect(signed,owner);
  assert.match(ref,/^media:\/\/signed\/[a-f0-9-]+\.webp$/);
  assert.equal(vault.protect(signed.replaceAll('&','&amp;'),owner),ref);
  assert.notEqual(vault.protect(signed,'another'),ref);
  assert.equal(vault.protect('https://public.example/x.png?width=200',owner),'https://public.example/x.png?width=200');
  for (const name of ['execute_command','read_project_file','read_web_page','get_command_status','manage_crew','spawn_sub_agent','browser','mcp__image']) {
    const result=formatToolResult(vault.protect({content:JSON.stringify({image:signed})},owner),name,{nativeTool:name});
    assert.ok(result.content.includes(ref),name);
    assert.ok(!JSON.stringify(result).includes('synthetic-secret'));
  }
  const html=renderToStaticMarkup(React.createElement(ReactMarkdown,{
    rehypePlugins:[rehypeRaw,rehypeMediaSources,[rehypeSanitize,mediaSchema]],urlTransform:mediaUrlTransform
  },'![image]('+ref+')'));
  assert.ok(html.includes('src="'+ref+'"'));
  assert.equal(calls,0);
  vault.forget();
  const restarted=images.createVault({store,load});
  const responses=await Promise.all([restarted.serve(request(ref)),restarted.serve(request(ref))]);
  assert.equal(calls,1);
  for (const response of responses) {
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('content-type'),'image/webp');
    const pixels=Buffer.from(await response.arrayBuffer());
    assert.equal((await sharp(pixels).metadata()).width,11);
    assert.ok(!pixels.includes('synthetic-secret'));
  }
  assert.equal((await restarted.serve(request(ref))).status,200);
  assert.equal(calls,2,'a later view fetches again');
  const offline=images.createVault({store,load:async()=>{throw Error('offline');}});
  assert.equal((await offline.serve(request(ref))).status,404);
  rows.clear();
  assert.equal((await restarted.serve(request(ref))).status,404);
});

test('invalid origins, tampered references and non-images cannot be rendered',async t=>{
  const directory=await folder(t);
  const vault=images.createVault({load:async()=>Buffer.from('<html>not an image</html>')});
  for (const url of ['http://static.example/a.jpg?s=test','https://127.0.0.1/a.jpg?s=test','https://[::1]/a.jpg?s=test','https://name:password@static.example/a.jpg?s=test','https://internal.local/a.jpg?s=test','https://static.example:8080/a.png?s=test']) {
    assert.ok(!vault.protect(url,owner).startsWith('media:'));
  }
  const ref=vault.protect(signed,owner);
  for (const invalid of [ref+'?x=1',ref+'#x',ref+'/../x','media://signed/path.png']) {
    assert.equal(mediaSource(invalid),'');
    assert.equal((await vault.serve(request(invalid))).status,404);
  }
  assert.equal((await vault.serve(request(ref))).status,404);
  assert.deepEqual(await fs.readdir(directory),[]);
  const extensionless=vault.protect({image_url:'https://static.example/render?sig=synthetic-secret'},owner);
  assert.match(extensionless.image_url,/^media:\/\/signed\//);
});

test('unavailable OS encryption never sends plaintext to SQLite',()=>{
  let inserts=0;
  const store=images.chatStore(()=>({prepare(){inserts++;}}),()=>{throw Error('keyring locked');});
  const vault=images.createVault({store});
  const ref=vault.protect(signed,owner);
  assert.match(ref,/^media:\/\/signed\//);
  assert.equal(inserts,0);
  assert.ok(!ref.includes('synthetic-secret'));
});

test('remove only legacy generated cache files',async t=>{
  const root=await folder(t);
  const dir=path.join(root,'signed-images');
  await fs.mkdir(dir);
  const file='11111111-1111-4111-8111-111111111111.webp';
  for(const name of [file,file+'.owner','unrelated.webp'])await fs.writeFile(path.join(dir,name),'fixture');
  await images.clearLegacyCache(root);
  assert.deepEqual(await fs.readdir(dir),['unrelated.webp']);
});
