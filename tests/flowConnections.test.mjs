import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flowConnections,flowCurve} from '../src/lib/flowConnections.mjs';
test('defaults split, merge and pair equal rows without guessing unequal rows',()=>{
 assert.equal(flowConnections([[{}],[{},{},{}],[{}]]).length,6);
 assert.deepEqual(flowConnections([[{},{}],[{},{}]]).map(e=>e.to[1]),[0,1]);
 assert.equal(flowConnections([[{},{}],[{},{},{}]]).length,0);
});
test('explicit edges replace defaults and reject duplicates, unknown and skipping edges',()=>{
 const rows=[[{id:'a'},{id:'b'}],[{id:'c'},{id:'d'}],[{id:'e'}]];
 assert.deepEqual(flowConnections(rows,[{from:'a',to:'d'},{from:'a',to:'d'},{from:'b',to:'missing'},{from:'a',to:'e'}]),[{from:[0,0],to:[1,1]}]);
 assert.equal(flowConnections(rows,[]).length,0);
 assert.equal(flowCurve({x:10,y:20},{x:50,y:80}),'M 10 20 C 10 50, 50 50, 50 80');
});
