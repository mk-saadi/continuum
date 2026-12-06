import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyStreamStatus } from '../src/lib/tabUnread.mjs';
test('only successful background completions mark the matching tab unread', () => {
  const state={activeTabId:'a',tabs:[{id:'a',sessionId:'one'},{id:'b',sessionId:'two'}]};
  const done={sessionId:'two',status:'idle',completed:true};
  assert.equal(applyStreamStatus(state,done).tabs[1].unreadResponse,true);
  assert.equal(applyStreamStatus({...state,activeTabId:'b'},done).tabs[1].unreadResponse,false);
  assert.equal(applyStreamStatus({...state,activeTabId:'b'},done,'engine').tabs[1].unreadResponse,true);
  assert.ok(!applyStreamStatus(state,{...done,completed:false}).tabs[1].unreadResponse);
  const unread=applyStreamStatus(state,done);
  assert.equal(applyStreamStatus(unread,{sessionId:'two',status:'generating'}).tabs[1].unreadResponse,false);
});
