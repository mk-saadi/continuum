import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserLayoutStore } from '../src/lib/browserLayoutState.mjs';
test('browser layout belongs to each chat and restores independently', () => {
  const saved = new Map(); const storage = { getItem:key=>saved.get(key), setItem:(key,value)=>saved.set(key,value) };
  const store = createBrowserLayoutStore(storage), a=store.forSession('a'), b=store.forSession('b');
  a.set('open',true); a.set('expanded',true); a.set('width',640); a.set('showNavigation',false);
  assert.equal(b.getSnapshot().open,false); assert.equal(b.getSnapshot().expanded,false); assert.equal(b.getSnapshot().width,null);
  b.set('open',true); b.set('open',value=>!value);
  assert.equal(a.getSnapshot().open,true);
  const restored=createBrowserLayoutStore(storage);
  assert.deepEqual(restored.forSession('a').getSnapshot(),a.getSnapshot());
  assert.deepEqual(restored.forSession('b').getSnapshot(),b.getSnapshot());
});
test('database layout wins over legacy state and updates stay owned by chat', async () => {
  const rows = new Map([['a',{open:true,home:true,width:700}]]);
  const persistence = async ({sessionId,state}) => { if (state) rows.set(sessionId,state); return rows.get(sessionId); };
  const store=createBrowserLayoutStore(null,persistence), a=store.forSession('a'), b=store.forSession('b');
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(a.getSnapshot().home,true); assert.equal(a.getSnapshot().width,700);
  a.set('home',false); b.set('open',true);
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(rows.get('a').home,false); assert.equal(rows.get('b').open,true);
  const reopened=createBrowserLayoutStore(null,persistence).forSession('a');
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(reopened.getSnapshot().open,true); assert.equal(reopened.getSnapshot().home,false);
});
