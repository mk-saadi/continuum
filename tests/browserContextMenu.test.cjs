const test = require('node:test');
const assert = require('node:assert/strict');
const { template, download } = require('../src/main/browserContextMenu');
function fixture(params) {
  const calls = [];
  const wc = Object.fromEntries(['downloadURL','copyImageAt','cut','copy','paste','selectAll','reload','inspectElement'].map(name=>[name,(...args)=>calls.push([name,...args])]));
  wc.navigationHistory = {canGoBack:()=>false,canGoForward:()=>true,goBack(){},goForward(){}};
  return { calls, items: template({params,wc,openTab:url=>calls.push(['open',url]),external:url=>calls.push(['external',url]),clipboard:{writeText:text=>calls.push(['clipboard',text])}}) };
}
test('link/image menu actions target the clicked resource',()=>{
  const f=fixture({linkURL:'https://example.com/file',mediaType:'image',srcURL:'https://example.com/picture.png',x:20,y:30});
  f.items.find(i=>i.label==='Open link in new tab').click();
  f.items.find(i=>i.label==='Copy image').click();
  f.items.find(i=>i.label==='Save image as…').click();
  assert.deepEqual(f.calls,[['open','https://example.com/file'],['copyImageAt',20,30],['downloadURL','https://example.com/picture.png']]);
  assert.equal(f.items.find(i=>i.label==='Back').enabled,false);
});
test('video saves, edit capabilities, and unsafe URLs are handled separately',()=>{
  const f=fixture({mediaType:'video',srcURL:'blob:https://example.com/clip',isEditable:true,editFlags:{canCut:false,canCopy:true,canPaste:true}});
  assert.ok(f.items.find(i=>i.label==='Save video as…')); assert.equal(f.items.find(i=>i.label==='Cut').enabled,false);
  const unsafe=fixture({linkURL:'javascript:alert(1)',mediaType:'image',srcURL:'file:///private/photo.png'});
  assert.ok(!unsafe.items.some(i=>/Save|Download|Open link/.test(i.label||'')));
});
test('downloads always configure a native destination chooser; unrelated guests are rejected',()=>{
  let options,blocked=false;
  const input={event:{preventDefault:()=>blocked=true},item:{getFilename:()=> '../photo.png',setSaveDialogOptions:value=>options=value},contents:{},owned:()=>true,downloadsPath:'/tmp/downloads'};
  download(input); assert.equal(options.defaultPath,'/tmp/downloads/photo.png'); assert.equal(blocked,false);
  options=null; download({...input,owned:()=>false}); assert.equal(blocked,true); assert.equal(options,null);
});
