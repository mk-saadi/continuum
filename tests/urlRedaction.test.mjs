import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import secrets from '../src/lib/secretRedaction.cjs';
import {formatToolResult,redactModelContent} from '../src/lib/toolResultFormatter.mjs';
import {sanitizeChatMessages} from '../src/lib/memoryChat.mjs';

const {redactSecrets} = secrets;
const id = randomUUID();
const origin = 'https://cdn-'+id.slice(0,8)+'.example';
const image = origin+'/assets/'+ 'a70b'.repeat(16)+'/photos/'+id+'.avif?width=1280&quality=80';
const opaque = 'zYx7wV2n'.repeat(7);
const secret = 'syntheticSensitiveValue';
test('ordinary URLs keep their exact spelling on unfamiliar origins and protocols',()=>{
  for (const host of [origin,'//static.example','http://localhost:5173','https://[::1]:3000','HTTPS://例子.测试']) {
    for (const path of [
      '/2027/stories/a-long-human-readable-news-article-title-with-a-date-2027-01-01',
      '/bundle/preview.'+'d3'.repeat(32)+'.webp',
      '/assets/'+id+'/300x400/medium/preview.jpeg?fit=crop&h=320&w=480#details',
      '/photos/2026/11/high-resolution-photo-of-a-city-at-night-1700000000.webp',
      '/assets/'+ 'b3e0'.repeat(10)+'/1024_512/photo.png',
      '/media/with%20space/'+id+'.jpg?format=webp&crop=1%2C2%2C3%2C4'
    ]) assert.equal(redactSecrets(host+path),host+path);
  }
});
test('credentials are masked even under public-looking asset paths',()=>{
  for(const url of [
    'https://name:'+secret+'@cdn.example/a.jpg',origin+'/auth/'+secret+'/image.webp',
    origin+'/image.jpg?access%255Ftoken='+secret,origin+'/x?accessToken='+secret,
    origin+'/a.jpg?X-Amz-Signature='+secret, origin+'/#access_token='+secret,
    origin+'/a.jpg?X-Goog-Credential='+secret,origin+'/?api_key%5B%5D='+secret,
    origin+'/?next='+encodeURIComponent(origin+'/?password='+secret),
    origin+'/ghp_'+secret+'.jpg', origin+'/sk%2D'+secret+'/file.png',
    '//another.example/preview.png?access_token='+secret,origin+'/webhooks/123/'+secret,
    origin+'/reset/'+secret,origin+'/asset.jpg?foo=ok&sig='+secret
  ]) {
    assert.ok(!redactSecrets(url).includes(secret),url);
    assert.ok(!redactModelContent({type:'image_url',image_url:{url}}).image_url.url.includes(secret));
  }
  for(const path of ['/images/'+opaque+'.jpg','/'+opaque+'/x.png','/s?x='+opaque,'/#'+opaque,'/download/'+ 'a10e'.repeat(16)])
    assert.ok(!redactSecrets(origin+path).includes(path));
  assert.ok(!redactSecrets('api_key='+image).includes(origin));
  assert.ok(!redactSecrets('Bearer '+opaque).includes(opaque));
});
test('native, web, delegated, Crew, external tools and replay share filtering',()=>{
  for (const name of ['execute_command','get_command_status','read_project_file','browser','web_search','read_web_page','spawn_sub_agent','manage_crew','mcp__remote__fetch']) {
    const payload = {text: image+'\n'+origin+'/a.jpg?token='+secret, nested: JSON.stringify({url:image,password:secret})};
    const formatted = formatToolResult(payload,name,{nativeTool:name});
    assert.ok(formatted.content.includes(image),name);
    assert.ok(!formatted.content.includes(secret),name);
    const replay = sanitizeChatMessages([{role:'assistant',tool_calls:[{id:'c',type:'function',function:{name,arguments:'{}'}}]},
      {role:'tool',tool_call_id:'c',content:JSON.stringify(payload)}]).at(-1).content;
    assert.ok(replay.includes(image),name);
    assert.ok(!replay.includes(secret),name);
  }
});
