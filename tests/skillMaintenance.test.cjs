'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-maintenance-'));
const originalHome = process.env.HOME;
process.env.HOME = home;
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  if (name === 'electron') return { app: { isReady: () => true, getPath: () => home } };
  return originalLoad.call(this, name, ...args);
};
const database = require('../src/main/db');
database.initDatabase(path.join(home, 'data'));
const skills = require('../src/main/skillsManager');
const projects = require('../src/main/projectManager');
const sessions = require('../src/main/sessionManager');
const tools = require('../src/main/tools/agentTools');
const builder = require('../src/main/promptBuilder');
const policy = require('../src/main/toolApprovalPolicy');
const permissions = require('../src/main/toolPermissions');
Module._load = originalLoad;
const workspace = path.join(home, 'workspace');
fs.mkdirSync(workspace);
const project = projects.createProject({ name: 'Skills', root_path: workspace, permissionMode: 'workspace_write' });
sessions.getOrCreateSession('skill-maintenance', 'model', project.id);
const context = () => builder.getToolContext([], false, 'skill-maintenance', 'workspace_write', 'model').tools.map(t => t.function.name);
const execute = (name, args, extra = {}) => tools.executeAgentTool({ name, arguments: JSON.stringify(args), sessionId: 'skill-maintenance', permissionMode: 'workspace_write', ...extra });
test.after(() => {
  database.closeDatabase();
  if (originalHome === undefined) delete process.env.HOME; else process.env.HOME = originalHome;
  fs.rmSync(home, { recursive: true, force: true });
});
test('project skill availability, edits and confirmed deletion', async () => {
  assert.ok(!context().includes('use_skill'));
  skills.saveSkill({ name: 'review', description: 'Review', instructions: 'Read the diff.', projectId: project.id });
  assert.ok(context().includes('use_skill'), 'available without activation');
  assert.ok(!context().includes('edit_skill'), 'maintenance stays lazy');
  const config = require('../src/main/configManager');
  config.saveAppSettings({ disabledSkills: ['review'] });
  assert.ok(!context().includes('use_skill'), 'globally disabled skills do not advertise the loader');
  config.saveAppSettings({ disabledSkills: [] });
  projects.updateProject(project.id, { enabledSkills: [] });
  assert.ok(!context().includes('use_skill'), 'unselected global skills do not advertise the loader');
  projects.updateProject(project.id, { enabledSkills: ['review'] });
  assert.ok(context().includes('use_skill'));
  const fullNames = builder.getToolContext([], false, 'skill-maintenance', 'workspace_write', 'model', { fullCatalog: true }).tools.map(t => t.function.name);
  assert.ok(fullNames.includes('edit_skill') && fullNames.includes('delete_skill'));

  assert.match((await execute('use_skill', { name: 'review' })).instructions, /Read the diff/);
  const edited = await execute('edit_skill', { name: 'review', old_string: 'Read the diff.', new_string: 'Read the diff and test.' });
  assert.equal(edited.edited, true);
  assert.match(skills.readSkillFile('review', 'SKILL.md'), /diff and test/);
  assert.throws(() => skills.editSkill({ name: 'review', old_string: 'missing', new_string: 'x' }), /exactly once/);
  assert.throws(() => skills.editSkill({ name: 'review', file: '../outside', old_string: 'x', new_string: 'y' }), /escapes/);
  fs.writeFileSync(path.join(skills.skillsRoot(), 'review', 'notes.txt'), 'Notes');
  assert.equal(skills.editSkill({ name: 'review', file: 'notes.txt', old_string: 'Notes', new_string: 'Updated' }).edited, true);
  fs.symlinkSync(path.join(home, 'outside'), path.join(skills.skillsRoot(), 'review', 'linked.txt'));
  assert.throws(() => skills.editSkill({ name: 'review', file: 'linked.txt', old_string: 'x', new_string: 'y' }), /Linked/);
  skills.saveSkill({ name: 'other', instructions: 'Other project' });
  const denied = await execute('edit_skill', { name: 'other', old_string: 'Other', new_string: 'Changed' });
  assert.match(JSON.stringify(denied), /not active/);
  for (const mode of ['workspace_write', 'ask_approval', 'full_access']) {
    const decision = policy.decideToolApproval({ tool: 'delete_skill', mode, native: true, workspaceRoot: workspace,
      remembered: [{ scope: 'chat', rule_key: policy.chatApprovalDetails({ tool: 'delete_skill' }).chatRememberKey }] });
    assert.equal(decision.decision, 'ask');
    assert.equal(decision.rememberable, false);
    assert.equal(policy.decideToolApproval({ tool: 'edit_skill', mode, native: true, workspaceRoot: workspace }).decision, 'allow');
  }
  assert.equal(policy.decideToolApproval({ tool: 'edit_skill', mode: 'read_only', native: true, workspaceRoot: workspace }).decision, 'block');
  await execute('delete_skill', { name: 'review' });
  assert.ok(skills.listSkills().some(s => s.id === 'review'), 'unapproved deletion cannot mutate');
  await assert.rejects(() => permissions.guardTool({ name: 'delete_skill', args: { name: 'review' }, permissionMode: 'full_access',
    project: permissions.sessionProject('skill-maintenance'), sessionId: 'skill-maintenance', requestApproval: async () => false }), /denied/);
  assert.ok(skills.listSkills().some(s => s.id === 'review'));
  let approvals = 0;
  const approval = await permissions.guardTool({ name: 'delete_skill', args: { name: 'review' }, permissionMode: 'workspace_write',
    project: permissions.sessionProject('skill-maintenance'), sessionId: 'skill-maintenance',
    requestApproval: async payload => { approvals++; assert.equal(payload.policy.rememberable, false); return true; } });
  assert.equal(approvals, 1);
  assert.equal(approval.approved, true);
  const deleted = await execute('delete_skill', { name: 'review' }, { permissionGranted: true, approval });
  assert.equal(deleted.deleted, true);
  assert.ok(!context().includes('use_skill'), 'disappears after last active skill is deleted');
});
