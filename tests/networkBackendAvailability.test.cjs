'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'network-availability-'));
const originalLoad = Module._load;
Module._load = function(name,...args) { return name === 'electron' ? {app:{isPackaged:false,isReady:()=>true,getPath:()=>directory}} : originalLoad.call(this,name,...args); };
const local = require('../src/main/localDevelopmentNetwork');
const originalActive = local.active, originalResources = local.resources;
const runtime = require('../src/main/networkRuntimePrerequisites'), originalVersions = runtime.assertVersions;
const resources = path.join(directory,'resources'); fs.cpSync(local.resources,resources,{recursive:true});
local.active = () => true; local.resources = resources; runtime.assertVersions = () => {};
const db = require('../src/main/db'); db.initDatabase(path.join(directory,'data'));
const workspace = path.join(directory,'workspace'); fs.mkdirSync(workspace);
const project = require('../src/main/projectManager').createProject({name:'Availability',root_path:workspace});
require('../src/main/sessionManager').getOrCreateSession('chat','fixture',project.id);
const context = require('../src/main/lspExecutionContext').createContext('chat','workspace_write','run');
const permissions = require('../src/main/toolPermissions');
const verification = require('../src/main/localResourceVerification');
const originalVerify = verification.assertLocalResources;
let verifications = 0, checkpoints = 0, executions = 0;
verification.assertLocalResources = (...args) => {verifications++; return originalVerify(...args);};
const recovery = require('../src/main/recoveryBoundary'), originalRecovery = recovery.withShellRecovery;
recovery.withShellRecovery = () => {checkpoints++;throw Error('Unexpected recovery capture');};
const network = require('../src/main/networkExecution'), originalExecute = network.service.execute;
network.service.execute = () => {executions++;throw Error('Unexpected backend execution');};
test.after(async()=>{
 verification.assertLocalResources = originalVerify; recovery.withShellRecovery = originalRecovery; network.service.execute = originalExecute;
 local.active = originalActive; local.resources = originalResources; runtime.assertVersions = originalVersions;
 db.closeDatabase(); Module._load = originalLoad; fs.rmSync(directory,{recursive:true,force:true});
});
test('deterministic resource failures disable all commands once per resource identity, before recovery; correction restores catalog',async()=>{
 const file = path.join(resources,'workspace-network/networkExecutionWorker.py'); const original = fs.readFileSync(file);
 fs.appendFileSync(file,'\n# tampered\n');
 const manifestPath = path.join(resources,'workspace-network/manifest.json'), manifest = fs.readFileSync(manifestPath);
 // Model a valid generated set from an older source revision.
 const staleManifest = JSON.parse(manifest); staleManifest.sha256['networkExecutionWorker.py'] = require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'); fs.writeFileSync(manifestPath,JSON.stringify(staleManifest));
 const {executeAgentTool} = require('../src/main/tools/agentTools');
 for (const command of ['true','pwd','npm run dev -- --port 5174']) {
   const availability = permissions.toolAvailability('execute_command',{permissionMode:'workspace_write',project,args:{command}});
   await assert.rejects(permissions.guardTool({name:'execute_command',args:{command},sessionId:'chat',permissionMode:'workspace_write',project,requestApproval(){throw Error('Unexpected approval');}}),{code:'NETWORK_RESOURCE_VALIDATION_FAILED'});
   assert.equal(availability.state,'unavailable'); assert.equal(availability.code,'NETWORK_RESOURCE_VALIDATION_FAILED');
   const result = await executeAgentTool({name:'execute_command',arguments:{command},sessionId:'chat',permissionMode:'workspace_write',executionContext:context});
   assert.equal(result.code,'NETWORK_RESOURCE_VALIDATION_FAILED'); assert.equal(result.executionStarted,false); assert.equal(result.status,'infrastructure_unavailable');
 }
 assert.equal(verifications,1); assert.equal(checkpoints,0); assert.equal(executions,0);
 fs.writeFileSync(file,original); fs.writeFileSync(manifestPath,manifest);
 assert.notEqual(permissions.toolAvailability('execute_command',{permissionMode:'workspace_write',project}).state,'unavailable');
 assert.equal(verifications,2);
 assert.equal(permissions.toolAvailability('execute_command',{permissionMode:'read_only',project}).state,'prohibited');
 assert.equal(permissions.toolAvailability('execute_command',{permissionMode:'ask_approval',project}).state,'approval_required');
 const caps = require('../src/main/executionCapabilities');
 assert.equal(caps.commandBackend('ask_approval',workspace),null);
 assert.equal(caps.preflight({command:'Xvfb'},true,'run',1).requiredCapability,'x11_display');
});
