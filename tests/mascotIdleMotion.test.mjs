import test from 'node:test';
import assert from 'node:assert/strict';
import {createMascotIdleMotion,IDLE_MOTIONS} from '../src/lib/mascotIdleMotion.mjs';
test('starts after ten seconds of actual cursor stillness, picks once, and eases out on movement',()=>{
 const motion=createMascotIdleMotion(0,()=>0);motion.pointerMove(20,30,0);
 motion.pointerMove(20,30,9000);assert.equal(motion.sample(9999,.03).mode,'');
 assert.equal(motion.sample(10000,.03).mode,'bob');
 const before={...motion.sample(11000,.4)};assert.notEqual(before.y,0);
 assert.equal(motion.sample(12000,.4).mode,'bob','Does not reroll every frame');
 motion.pointerMove(21,30,12001);const fading={...motion.sample(12001,.001)};
 assert.equal(fading.mode,'');assert.ok(Math.abs(fading.y)>0,'Movement eases out instead of snapping');
 for(let i=0;i<100;i++)motion.sample(12002+i*16,1/60);
 assert.equal(motion.sample(22000,.03).mode,'');
 assert.notEqual(motion.sample(22001,.03).mode,'bob','New idle episode gets a different variation');
});
test('all variations stay tiny and reduced motion is static',()=>{
 for(let i=0;i<IDLE_MOTIONS.length;i++){
  const motion=createMascotIdleMotion(0,()=>(i+.1)/IDLE_MOTIONS.length);
  for(let frame=0;frame<600;frame++){
   const p=motion.sample(10000+frame*33,1/30);
   assert.equal(p.mode,IDLE_MOTIONS[i]);
   assert.ok(Math.abs(p.x)<=2.3&&Math.abs(p.y)<=2.7&&Math.abs(p.angle)<=.015&&Math.abs(p.scale-1)<=.009);
  }
  const p=motion.sample(30000,.03,false);assert.deepEqual(p,{x:0,y:0,angle:0,scale:1,mode:''});
  assert.equal(motion.sample(39999,.03).mode,'','Fresh threshold after motion is enabled');
 }
});
