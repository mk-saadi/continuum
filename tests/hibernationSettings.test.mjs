import test from 'node:test';
import assert from 'node:assert/strict';
import {readHibernationDelay,setHibernationMinutes,HIBERNATION_KEY} from '../src/lib/hibernation.mjs';
test('hibernation defaults, supported delays, Never, invalid saved values and updates',()=>{
 const values=new Map();let events=0;
 globalThis.localStorage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
 globalThis.window={dispatchEvent:()=>events++};
 try{
 assert.equal(readHibernationDelay(),300000);
 for(const minutes of [1,5,15,30,0]){setHibernationMinutes(minutes);assert.equal(readHibernationDelay(),minutes*60000);}
 assert.equal(events,5);setHibernationMinutes(-1);assert.equal(events,5);
 values.set(HIBERNATION_KEY,'invalid');assert.equal(readHibernationDelay(),300000);
 }finally{delete globalThis.localStorage;delete globalThis.window;}
});
