'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { agentTools } = require('../src/main/tools/agentTools');
const { askUserTool } = require('../src/main/engineManager');
const { validate } = require('../src/main/toolSchemaValidation');
const baseline = require('./fixtures/workspaceToolContracts.json');
const tools = [...agentTools, askUserTool];
const get = name => tools.find(t => t.function.name === name);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().filter(k => k !== 'description' || typeof value[k] !== 'string').map(k => [k, canonical(value[k])]));
}
test('compact workspace schemas preserve every argument and validation constraint while reducing bytes', () => {
  const selected = Object.keys(baseline.schemas).map(name => {
    const tool = get(name);
    assert.ok(tool, name);
    const hash = createHash('sha256').update(JSON.stringify(canonical(tool))).digest('hex');
    assert.equal(hash, baseline.schemas[name], `${name}: argument contract changed`);
    require('../src/main/toolSchemaValidation').compile(tool.function.parameters);
    return tool;
  });
  assert.ok(Buffer.byteLength(JSON.stringify(selected)) < baseline.schemaBytesBefore * .83, 'retain at least 17% schema byte reduction');
});
test('first-call examples validate; misspelled arguments, wrong types and invalid limits are rejected', () => {
  const cases = {
    execute_command: [{ command: 'npm test' }, { command: 'npm run dev', background: true, survive_run_completion: true, wait_for_completion: false }],
    read_project_file: [{ relative_path: 'src/app.js', start_line: 1, end_line: 120 }, { attachment_id: 'attachment-1' }, { relative_path: 'long.txt', start_line: 1, end_line: 1, char_start: 0 }],
    update_plan: [{ action: 'create', steps: [{ description: 'Inspect' }] }, { action: 'update', expected_revision: 1, transition: 'new_task', objective: 'Fix', steps: [{ description: 'Test' }] }],
    edit_project_files: [{ edits: [{ relative_path: 'a.js', old_str: 'before', new_str: 'after' }] }],
    write_project_file: [{ relative_path: 'new.txt', content: 'Hello' }],
  };
  for (const [name, calls] of Object.entries(cases)) for (const args of calls) {
    const schema = get(name).function.parameters;
    validate(schema, args);
    assert.throws(() => validate(schema, { ...args, hallucinated_argument: true }), /TOOL_ARGUMENTS_INVALID|EDIT_ARGUMENT_INVALID/);
  }
  for (const [name, args] of [
    ['execute_command', {}], ['execute_command', { command: 'x', timeout_ms: 1 }],
    ['read_project_file', { relative_path: 'a', expected_content_hash: 'made-up' }],
    ['update_plan', { action: 'finish' }], ['edit_project_files', { edits: [] }],
    ['write_project_file', { relative_path: 'a', content: 3 }],
  ]) assert.throws(() => validate(get(name).function.parameters, args), /TOOL_ARGUMENTS_INVALID|EDIT_ARGUMENT_INVALID/);
  assert.match(get('read_project_file').function.description, /exactly one of relative_path or attachment_id/);
  assert.match(get('execute_command').function.parameters.properties.wait_for_completion.description, /background:true and survive_run_completion:true/);
  assert.match(get('update_plan').function.parameters.properties.transition.description, /expected_revision, objective, new steps without IDs/);
});
