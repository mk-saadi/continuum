import test from 'node:test';
import assert from 'node:assert/strict';
import {getHibernatedTabs,setTabHibernated,subscribeHibernatedTabs} from '../src/lib/tabHibernationState.mjs';
test('sleep status is observable, isolated per tab, deduplicated and removed on wake',()=>{
 let calls=0;const off=subscribeHibernatedTabs(()=>calls++);
 const before=getHibernatedTabs();
 setTabHibernated('sleep-test',true);
 assert.equal(before.has('sleep-test'),false);
 assert.equal(getHibernatedTabs().has('sleep-test'),true);
 setTabHibernated('sleep-test',true);assert.equal(calls,1);
 setTabHibernated('other-test',true);
 setTabHibernated('sleep-test',false);
 assert.equal(getHibernatedTabs().has('sleep-test'),false);
 assert.equal(getHibernatedTabs().has('other-test'),true);
 setTabHibernated('other-test',false);off();assert.equal(calls,4);
});
