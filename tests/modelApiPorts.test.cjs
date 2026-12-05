const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelApiPorts } = require('../src/main/modelApiPorts');
test('model ports persist independently and reject another running model’s current or pending endpoint', () => {
  let engines = [{modelPath:'/a',port:8080},{modelPath:'/b',port:8081}];
  let stored;
  const db={prepare:()=>({get:()=>stored?{value_json:stored}:undefined,run:(_key,json)=>{stored=json;}})};
  const ports=createModelApiPorts({getEngines:()=>engines});ports.load(db);
  assert.equal(ports.get('/a'),undefined);
  assert.throws(()=>ports.save('/a',8081),/another model/);
  assert.deepEqual(ports.save('/a',9090),{port:9090});
  assert.throws(()=>ports.save('/b',9090),/another model/);
  assert.equal(ports.get('/b'),undefined);
  ports.save('/b',null);assert.equal(ports.get('/b'),null);
  const restored=createModelApiPorts({getEngines:()=>engines});restored.load(db);
  assert.equal(restored.get('/a'),9090);assert.equal(restored.get('/b'),null);
  for(const value of [0,-1,65536,1.5,'8080','http://127.0.0.1:8081/v1',undefined])assert.throws(()=>ports.save('/a',value),/API port/);
  assert.doesNotThrow(()=>ports.save('/a',8080),'own running port is allowed');
  engines=[];assert.doesNotThrow(()=>ports.assertAvailable('/new',8080),'unloaded model preferences do not lock ports forever');
});
test('additional models use predictable ports, skip conflicts, and reuse released slots', async () => {
  let engines=[];
  const ports=createModelApiPorts({getEngines:()=>engines});
  const probe=async port=>port===null?45678:port;
  for(const [modelPath,expected] of [['/a',8080],['/b',9090],['/c',10100],['/d',11110]]){
    const port=await ports.allocate(modelPath,8080,probe);assert.equal(port,expected);engines.push({modelPath,port});
  }
  engines=engines.filter(engine=>engine.modelPath!=='/b');
  assert.equal(await ports.allocate('/replacement',8080,probe),9090);
  const busyProbe=async port=>{if(port===9090)throw Object.assign(Error('busy'),{code:'EADDRINUSE'});return port;};
  assert.equal(await ports.allocate('/next',8080,busyProbe),12120);
  assert.equal(await ports.allocate('/automatic',null,probe),45678);
  engines=[];
  await assert.rejects(ports.allocate('/first',8080,async()=>{throw Object.assign(Error('busy'),{code:'EADDRINUSE'})}),/busy/);
});
test('saved primary port is reassigned when loading models in a different order', async () => {
  let engines=[{modelPath:'/first',port:8080}];
  let stored=JSON.stringify({'/second':8080});
  const db={prepare:()=>({get:()=>({value_json:stored}),run:(_key,value)=>{stored=value}})};
  const ports=createModelApiPorts({getEngines:()=>engines});ports.load(db);
  const requested=[];
  assert.equal(await ports.allocate('/second',8080,async value=>{requested.push(value);return value}),9090);
  assert.deepEqual(requested,[9090],'never probes or changes the first model endpoint');
  assert.equal(engines[0].port,8080);
  assert.equal(ports.get('/second'),9090);
  assert.equal(JSON.parse(stored)['/second'],9090);
  assert.throws(()=>ports.save('/second',8080),/another model/,'manual saves remain guarded');
  engines.push({modelPath:'/third',port:9090});
  assert.equal(await ports.allocate('/second',8080,async value=>value),10100);
});
