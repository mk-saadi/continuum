'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {agentTools}=require('../src/main/tools/agentTools');
const {surface}=require('../src/main/consolidatedTools');
const {compact}=require('../src/main/nativeToolActivation');
const {saveMemoryTool:save}=require('../src/main/tools/saveMemory');
const {compile}=require('../src/main/toolSchemaValidation');
const tools=[...surface(agentTools),require('../src/main/engineManager').askUserTool,
  {type:'function',function:{name:save.name,description:save.description,parameters:save.input_schema}}];
const contract=tool=>JSON.parse(JSON.stringify(tool,(k,v)=>k==='description'&&typeof v==='string'?undefined:v));
test('compressed tool descriptions preserve every model-facing argument and constraint',()=>{
  for(const tool of tools){
    const wire=compact(tool);
    assert.deepEqual(contract(wire),contract(tool),tool.function.name);
    compile(wire.function.parameters);
  }
  // Guard the baseline catalog, independently of conditional session tools.
  assert.ok(Math.ceil(JSON.stringify(tools.map(compact)).length/4)<14000);
});
test('connection schema advertises only connection parameters, without changing legacy dispatch',()=>{
  const find=(list,name)=>list.find(t=>t.function.name===name).function.parameters.properties;
  const connection=find(tools,'manage_mcp_servers');
  assert.deepEqual(Object.keys(connection).sort(),['action','server_names']);
  assert.deepEqual(connection.action.enum,['enable','disable','restart']);
  for(const key of ['tool_names','query','cursor','limit']){
    assert.ok(find(tools,'mcp_tools')[key]);
    assert.ok(find(agentTools,'manage_mcp_servers')[key]);
  }
});
