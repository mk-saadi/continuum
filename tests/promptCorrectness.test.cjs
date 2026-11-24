// Low-risk correctness fixes: MCP capability naming, ask_user accuracy,
// temporal anchor dates. Run with: node --test tests/promptCorrectness.test.cjs
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const crypto = require('node:crypto');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-correctness-'));
const originalLoad = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron') return {
    app: { isReady: () => true, getPath: () => directory },
    ipcMain: { handle: () => {}, removeHandler: () => {} },
  };
  return originalLoad.call(this, name, ...args);
};

const { initDatabase, closeDatabase } = require('../src/main/db');
initDatabase();
const sessions = require('../src/main/sessionManager');
const profiles = require('../src/main/profileSettings');
const mcpManager = require('../src/main/mcpManager');
const { buildTemporalAnchor } = require('../src/main/baseSystemPrompt');

const MODEL = 'correctness-model';

async function main() {
  await test('temporal anchor agrees with the local calendar date', () => {
    const anchor = buildTemporalAnchor();
    const now = new Date();
    const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    assert.match(anchor, new RegExp(`\\(${local}\\)`));
    const weekday = now.toLocaleDateString('en-US', { weekday: 'long' });
    assert.match(anchor, new RegExp(`^\\[TEMPORAL CONTEXT\\]\nToday's Date: ${weekday},`));
  });

  await test('disabled MCP servers are not advertised as active capabilities', async () => {
    const { buildSessionSystemPrompt } = require('../src/main/promptBuilder');
    const { saveAppSettings } = require('../src/main/configManager');
    const originalPath = mcpManager.configPath;
    const configPath = path.join(directory, 'mcp_config.json');
    saveAppSettings({ mcpMode: 'auto' });
    try {
      fs.writeFileSync(configPath, JSON.stringify({ mcpServers: {
        on: { command: 'on' },
        off: { command: 'off', disabled: true },
      } }));
      mcpManager.configPath = configPath;
      const id = crypto.randomUUID();
      sessions.getOrCreateSession(id, MODEL);
      const content = buildSessionSystemPrompt({ sessionId: id, modelId: MODEL, userText: '' }).content;
      assert.doesNotMatch(content, /"on"/);
      assert.doesNotMatch(content, /"off"/);
      assert.equal(mcpManager.searchCapabilities({query:'off'}).results[0].disabled, true);
      // A server enabled for this session counts even when config-disabled.
      mcpManager.sessionServers.set(id, new Set(['off']));
      try {
        const withSession = buildSessionSystemPrompt({ sessionId: id, modelId: MODEL, userText: '' }).content;
        assert.doesNotMatch(withSession, /"off"/);
      } finally {
        mcpManager.sessionServers.delete(id);
      }
      // Disabled integrations remain discoverable as inactive.
      fs.writeFileSync(configPath, JSON.stringify({ mcpServers: { off: { command: 'off', disabled: true } } }));
      const none = buildSessionSystemPrompt({ sessionId: id, modelId: MODEL, userText: '' }).content;
      assert.doesNotMatch(none, /"off"/);
      assert.equal(mcpManager.searchCapabilities({query:'off'}).results[0].disabled, true);
    } finally {
      mcpManager.configPath = originalPath;
      saveAppSettings({ mcpMode: 'manual' });
    }
  });

  await test('ask_user hides when Mid-Run Questions is off, shows when on', async () => {
    const { getToolContext } = require('../src/main/promptBuilder');
    const id = crypto.randomUUID();
    sessions.getOrCreateSession(id, MODEL);
    const names = (tools) => tools.map(t => t.function.name);
    // Default off: genuinely unavailable, so hidden when identity resolves.
    assert.ok(!names(getToolContext([], true, id, 'ask_approval', MODEL).tools).includes('ask_user'));
    // Enabled: exposed with its generic description.
    profiles.saveSessionMemorySettings(id, MODEL, { allowMidRunQuestions: true });
    const enabled = getToolContext([], true, id, 'ask_approval', MODEL).tools
      .find(t => t.function.name === 'ask_user').function.description;
    assert.match(enabled, /Available only when Mid-Run Questions is enabled/);
    // Without model identity the setting cannot resolve: fail open (present).
    assert.ok(names(getToolContext([], true, id, 'ask_approval').tools).includes('ask_user'));
  });

  await test('assembled guidance survives local messages and cloud transport without claiming live acceptance', async () => {
    const { buildSessionSystemPrompt, messagesForModel, getToolContext } = require('../src/main/promptBuilder');
    const id = crypto.randomUUID();
    sessions.getOrCreateSession(id, MODEL);
    const project = require('../src/main/projectManager').createProject({name:'Guidance',root_path:directory,permissionMode:'workspace_write'});
    require('../src/main/db').db.prepare('UPDATE sessions SET project_id = ? WHERE id = ?').run(project.id, id);
    const prompt = buildSessionSystemPrompt({ sessionId: id, modelId: MODEL, userText: '' });
    const local = messagesForModel([prompt])[0].content;
    assert.match(local, /code, stage, cause and executionStarted/);
    assert.match(local, /changed setup\/server state/);
    assert.match(local, /availability from invocation/);
    assert.match(local, /screenshot file from an inspected image/);
    assert.match(local, /Automated checks do not establish live Electron/);
    assert.doesNotMatch(local, /retry transient network errors only once|native take_screenshot/);
    const providers = require('../src/main/cloudProviders');
    providers.saveCloudProvider({ id:'step4-fixture', name:'fixture', baseUrl:'https://example.invalid/v1', apiType:'openai', modelId:MODEL, apiKey:'fixture' });
    let body;
    const adapter = providers.createCloudFetch({type:'cloud',provider:'step4-fixture',model:MODEL}, {fetchImpl:async (_, options) => {
      body = JSON.parse(options.body);
      return Response.json({choices:[{message:{role:'assistant',content:'ok'},finish_reason:'stop'}]});
    }});
    await adapter('', {body:JSON.stringify({messages:[{role:'system',content:local},{role:'user',content:'inspect'}],max_tokens:32})});
    assert.ok(body.messages.some(m => m.role === 'system' && m.content.includes('executionStarted')));
    const command = getToolContext([], true, id, 'workspace_write', MODEL).tools.find(t => t.function.name === 'execute_command');
    assert.ok(command, 'managed command guidance is delivered in the actual workspace catalog');
    const schema = command.function;
    for (const flag of ['background:true','survive_run_completion:true','wait_for_completion:false']) assert.ok(schema.description.includes(flag));
    for (const flag of ['background','survive_run_completion','wait_for_completion']) assert.equal(schema.parameters.properties[flag].type,'boolean');
    assert.match(schema.description,/Finite builds, scans and tests retain wait_for_completion:true/);
    assert.match(schema.description,/optional missing files/);
  });

  await test('browser activation and trusted schemas deliver routed capture workflow; children retain capability boundaries', () => {
    const activation = require('../src/main/nativeToolActivation');
    const id = crypto.randomUUID();
    activation.begin(id, 'guidance');
    const response = activation.manage({action:'activate',groups:['mcp']}, id, require('../src/main/tools/agentTools').agentTools, 'guidance');
    const { McpManager } = require('../src/main/mcpManager');
    const manager = new McpManager();
    const server = {name:'playwright-native',definition:require('../src/main/nativePlaywright').nativePlaywrightConfig(directory)};
    const navigation = manager.schema(server,{name:'browser_navigate'},null,'full_access').function.description;
    for (const text of [response.instructions, navigation]) {
      assert.match(text,/no project-local Playwright installation is required/);
      assert.match(text,/logical project URL/);
      assert.match(text,/Custom MCP servers do not automatically/);
      assert.match(text,/localhost:5173 may be Continuum/);
      assert.match(text,/select the requested style through the page UI/);
      assert.match(text,/browser_take_screenshot successfully, then inspect/);
      assert.match(text,/Do not duplicate or restart a healthy server/);
    }
    const custom = manager.schema({name:'custom',definition:{}},{name:'browser_navigate'},null,'full_access').function.description;
    assert.doesNotMatch(custom,/Continuum routes matching/);
    const capture = manager.schema(server,{name:'browser_take_screenshot'},null,'full_access').function.description;
    assert.match(capture,/saved file alone is not inspected evidence/);
    const child = require('../src/main/subagents/agentLoop').CHILD_AGENT_SYSTEM_PROMPT;
    assert.match(child,/Browser tools and commands are unavailable/);
    assert.match(child,/stop on cancellation/);
    assert.match(require('../src/main/subagents/executionManager').SUB_AGENT_SYSTEM_PROMPT,/Do not claim tool invocation or visual inspection/);
    activation.forgetSession(id);
  });

  console.log('Prompt correctness: anchor dates, MCP naming, ask_user accuracy passed.');
}

main().then(() => {
  closeDatabase(); Module._load = originalLoad;
  fs.rmSync(directory, { recursive: true, force: true });
}).catch(error => {
  console.error(error);
  try { closeDatabase(); } catch {}
  Module._load = originalLoad;
  fs.rmSync(directory, { recursive: true, force: true });
  process.exitCode = 1;
});
