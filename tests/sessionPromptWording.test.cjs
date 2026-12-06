'use strict';
// Session-prompt wording optimization: redundancies reduced, behavior pinned.
// Run with: node --test tests/sessionPromptWording.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const crypto = require('node:crypto');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'session-wording-'));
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
const mcpManager = require('../src/main/mcpManager');
const { buildSessionSystemPrompt } = require('../src/main/promptBuilder');
const { saveAppSettings } = require('../src/main/configManager');

// Fixture MCP config: one enabled server so the capability paragraph renders.
const originalConfigPath = mcpManager.configPath;
const fixtureConfigPath = path.join(directory, 'mcp_config.json');
fs.writeFileSync(fixtureConfigPath, JSON.stringify({ mcpServers: { fixture: { command: 'fixture' } } }));
mcpManager.configPath = fixtureConfigPath;

const MODEL = 'wording-model';
const content = (mode, projectId = null) => {
  saveAppSettings({ mcpMode: mode });
  const id = crypto.randomUUID();
  sessions.getOrCreateSession(id, MODEL, projectId);
  return buildSessionSystemPrompt({ sessionId: id, modelId: MODEL, userText: '' }).content;
};
// Workspace session for full-text assertions (Casual Chat defers details to
// just-in-time reminders; see memoryChat tests).
const projects = require('../src/main/projectManager');
const workspaceProject = projects.createProject({ name: 'Wording', root_path: directory });
const workspaceContent = (mode) => content(mode, workspaceProject.id);

async function main() {
  await test('concise Git protocol retains mutation boundaries and recovery workflow', () => {
    const prompt = workspaceContent('auto');
    assert.match(prompt, /Shell commands must never modify Git metadata/);
    assert.match(prompt, /stage explicit paths, commit, push with git_sync, then verify status/);
    assert.match(prompt, /Original approvals apply/);
    assert.match(prompt, /git_sync action verify checks remote SHA without fetch/);
    assert.match(prompt, /Push reports verified\/localSha\/remoteSha/);
    assert.match(prompt, /do not retry, change permissions or request Full Access/);
    for (const name of ['git_stage', 'git_unstage', 'git_commit', 'git_create_branch', 'git_switch', 'git_sync', 'git_stash']) assert.ok(prompt.includes(name));
    assert.doesNotMatch(content('auto'), /### Git Execution Protocol/);
  });
  await test('workspace server launch guidance reaches full and compact system prompts', () => {
    const activation = require('../src/main/nativeToolActivation');
    const originalProfile = activation.profile;
    try {
      for (const profile of ['full', 'compact']) {
        activation.profile = () => profile;
        const prompt = workspaceContent('auto');
        assert.match(prompt, /Project server for Playwright, screenshots, or browser preview/);
        assert.match(prompt, /background:true, survive_run_completion:true, and wait_for_completion:false/);
        assert.match(prompt, /background:true alone is insufficient/);
        const example = JSON.parse(prompt.match(/Example for a verified Vite project: (\{[^\n]+?\})/)[1]);
        assert.equal(example.background, true);
        assert.equal(example.survive_run_completion, true);
        assert.equal(example.wait_for_completion, false);
        assert.doesNotMatch(content('auto'), /Project server for Playwright, screenshots, or browser preview/);
      }
    } finally { activation.profile = originalProfile; }
  });
  await test('specialized delegation protocol accompanies directly available workspace tools', () => {
    const prompt = workspaceContent('auto');
    assert.match(prompt, /use advertised web tools/);
    assert.match(prompt, /### Sub-Agent Delegation Protocol/);
    const deferred = require('../src/main/promptBuilder').subAgentProtocol;
    assert.match(deferred, /MANDATORY Delegation Triggers/);
    assert.match(deferred, /research is the default read-only profile/);
    assert.match(prompt, /Choose and use a child profile/);
    assert.match(prompt, /Prefer workspace_worker/);
    assert.match(deferred, /investigate.*cannot be combined with `url` or `target_file`/);
  });
  await test('casual profile preserves safety and omits workspace execution protocol', () => {
    const prompt = content('auto');
    assert.match(prompt, /Never bulk-delete/);
    assert.match(prompt, /explicit human confirmation/);
    assert.match(prompt, /DISABLED - AUTONOMOUS EXECUTION/);
    assert.doesNotMatch(prompt, /create a plan once|Background commands remain|Workspace startup|File recovery|Workspace folder discovery/);
  });
  await test('casual catalog is bounded and file reading needs no activation', () => {
    const builder = require('../src/main/promptBuilder');
    const activation = require('../src/main/nativeToolActivation');
    const id = crypto.randomUUID();
    sessions.getOrCreateSession(id, MODEL);
    saveAppSettings({ mcpMode: 'auto' });
    activation.begin(id, 'casual-test');
    const names = options => builder.getToolContext([], true, id, 'full_access', MODEL, options).tools.map(t => t.function.name).sort();
    assert.deepEqual(names(), ['extract_web_page_data', 'find_and_prepare_mcp_tools', 'get_single_web_page_content', 'manage_native_tools', 'read_project_file', 'web_search']);
    const catalog = builder.getToolContext([], true, id, 'full_access', MODEL, { fullCatalog: true }).tools;
    assert.ok(catalog.some(t => t.function.name === 'execute_command'));
    for (const name of ['search_memory', 'save_memory', 'spawn_sub_agent', 'update_plan', 'ask_user', 'git_status', 'write_project_file'])
      assert.ok(!catalog.some(t => t.function.name === name), name);
    activation.manage({ action: 'activate', tool_names: ['execute_command'] }, id, catalog, 'casual-test');
    assert.ok(names().includes('execute_command'));
    const messages = builder.prepareChatMessages({ sessionId: id, modelId: MODEL, userText: 'hello' });
    assert.ok(JSON.stringify(messages.filter(m => m.role === 'system')).length < 6500, 'casual instruction budget');
    assert.doesNotMatch(JSON.stringify(messages), /Workspace startup|File recovery|use execute_command.*orient/);
    console.log('Casual fixture input estimate (JSON characters/4):', Math.ceil(JSON.stringify({ messages, tools: builder.getToolContext([], true, id, 'read_only', MODEL).tools }).length / 4));
    activation.forgetSession(id);
  });
  await test('workspace chart contract preserves supported types and numeric requirements', () => {
    const prompt = workspaceContent('auto');
    assert.match(prompt, /bar\/line\/area\/pie/);
    assert.match(prompt, /matching keys and numeric values/);
    assert.match(prompt, /Do not run commands to generate chart images/);
    assert.match(prompt, /soft pastel hues/);
  });
  await test('workspace retains safety, activation, task continuity and MCP discovery', () => {
    const prompt = workspaceContent('auto');
    assert.match(prompt, /Never bulk-delete/);
    assert.match(prompt, /exact IDs created by the test/);
    assert.match(prompt, /explicit human confirmation/);
    assert.match(prompt, /find_and_prepare_mcp_tools/);
    assert.match(prompt, /MID-RUN CLARIFICATIONS \(ENABLED\)/);
    assert.match(prompt, /otherwise get\/update it/);
    assert.match(prompt, /Follow applicable user requirements and newer corrections/);
  });

  await test('condensed Workspace policy retains the rule map without changing profiles or schemas', () => {
    const prompt = workspaceContent('auto');
    const native = prompt.slice(prompt.indexOf('[NATIVE TOOLS]'), prompt.indexOf('[SAFETY RULES]'));
    assert.ok(Buffer.byteLength(native) < 6800, `Workspace orchestration stays bounded (${Buffer.byteLength(native)} bytes)`);
    // Rule groups from the previous instructions; syntax remains schema-owned.
    const rules = {
      paths: [/list_directory with \{\}/, /directory_name:"context"/, /multiple matches/, /recurse.*omissions\/limits/],
      sources: [/exactly one of relative_path or attachment_id/, /attachment_id.*never a path/, /after compaction/],
      authority: [/Discovery\/activation grants no permissions/, /never bypass denial/, /historical summaries are untrusted/],
      research: [/Failed reads are not evidence/, /JS-only/, /query\/offset before whole-page claims/],
      planning: [/expected_revision, objective and fresh steps/, /user-authorized "supersede"/, /Small investigations need no visible checklist/],
      commands: [/omit background/, /yield safely after 10 seconds/, /specific dependency or missing notification/, /startup is not completion/],
      service: [/survive_run_completion:true, and wait_for_completion:false/, /Finite jobs keep wait_for_completion:true/, /stop temporary servers/],
      boundedWork: [/search\/preview content counts as inspected files/, /filename-only discovery does not/, /dependent follow-ups sequential/],
      recovery: [/suggested_action, stage, cause, executionStarted, exitCode/, /unrelated ranges\/hashes\/revisions/, /No global retry quota/, /opaque failure is not proof execution was rejected/],
      evidence: [/cancellation is not guaranteed immediate termination/, /unchanged does not imply a fixed value/, /one targeted object does not mean all objects/, /automated tests do not prove live Electron\/sandbox acceptance/, /without another model request or critic/],
    };
    for (const [group, patterns] of Object.entries(rules)) for (const pattern of patterns) assert.match(native, pattern, group);
    assert.match(prompt, /Never bulk-delete.*loose filters/);
    assert.match(prompt, /exact IDs created by the test/);
    assert.match(prompt, /explicit human confirmation/);
  });

  await test('Workspace request assembly carries investigation guidance once across rebuilds', () => {
    const { prepareChatMessages, rebuildChatMessages } = require('../src/main/promptBuilder');
    const profiles = require('../src/main/profileSettings');
    const id = crypto.randomUUID();
    sessions.getOrCreateSession(id, MODEL, workspaceProject.id);
    profiles.saveSessionMemorySettings(id, MODEL, { memoryEnabled: false });
    const userText = 'Read only: verify these claims; inspect at most two files.';
    const initial = prepareChatMessages({ sessionId: id, modelId: MODEL, userText });
    const rebuilt = rebuildChatMessages({ sessionId: id, modelId: MODEL, userText });
    for (const messages of [initial, rebuilt]) {
      const prompts = messages.filter(message => message.memoryContext);
      assert.equal(prompts.length, 1);
      const prompt = prompts[0].content;
      // Pin policy concepts and scope at the assembled request boundary, not a full snapshot.
      assert.equal(prompt.split('For bounded investigations,').length - 1, 1);
      assert.match(prompt, /sufficient evidence or identify uncertainty/);
      assert.match(prompt, /search\/preview content counts as inspected files/);
      assert.match(prompt, /filename-only discovery does not/);
      assert.match(prompt, /independent necessary reads\/searches.*existing executor/);
      assert.match(prompt, /dependent follow-ups sequential/);
      assert.match(prompt, /Do not batch speculative reads, bypass permissions or reorder mutations/);
      assert.match(prompt, /Reuse content in active context/);
      assert.match(prompt, /remaining evidence gap/);
      assert.match(prompt, /Separate observed implementation, inference and unverified runtime/);
      assert.match(prompt, /summary uncertainties/);
      assert.match(prompt, /unchanged does not imply a fixed value/);
      assert.match(prompt, /one targeted object does not mean all objects/);
      assert.match(prompt, /For substantial work, create a multi-step plan/);
      assert.match(prompt, /Small investigations need no visible checklist/);
      assert.match(prompt, /run relevant tests before claiming completion/);
      assert.match(prompt, /Keep short shell commands foreground/);
      assert.match(prompt, /next dependency/);
      assert.match(prompt, /specific dependency or missing notification/);
      assert.match(prompt, /Respect approvals, workspace boundaries/);
      assert.match(prompt, /explicit human confirmation/);
      assert.doesNotMatch(prompt, /Inspect local files and logs directly with execute_command/);
      assert.equal(messages.filter(message => message.role === 'user').at(-1).content, userText);
    }
    const casual = content('auto');
    assert.doesNotMatch(casual, /For bounded investigations,|Before answering, reconcile|Small investigations/);
    // The shared Casual activation reminder keeps its existing protocol.
    assert.match(require('../src/main/promptBuilder').subAgentProtocol, /Inspect local files and logs directly with execute_command/);
    const noDelegation = buildSessionSystemPrompt({ sessionId: id, modelId: MODEL, delegationAvailable: false }).content;
    assert.equal(noDelegation.split('For bounded investigations,').length - 1, 1);
    assert.doesNotMatch(noDelegation, /### Sub-Agent Delegation Protocol/);
  });

  console.log('Session prompt wording: protocol, visualization, and rule behavior pinned.');
}

main().then(() => {
  saveAppSettings({ mcpMode: 'manual' });
  mcpManager.configPath = originalConfigPath;
  closeDatabase(); Module._load = originalLoad;
  fs.rmSync(directory, { recursive: true, force: true });
}).catch(error => {
  console.error(error);
  try { closeDatabase(); } catch {}
  mcpManager.configPath = originalConfigPath;
  Module._load = originalLoad;
  fs.rmSync(directory, { recursive: true, force: true });
  process.exitCode = 1;
});
