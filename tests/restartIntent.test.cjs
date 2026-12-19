const test = require('node:test');
const assert = require('node:assert/strict');
const { restartIntent } = require('../src/main/restartIntent');
test('restores unfinished planning as intent without claiming execution', () => {
  const result = restartIntent([
    { type: 'tool_call', status: 'complete', toolName: 'list_directory' },
    { type: 'thought', content: 'Now read the linked topic guides.' },
  ]);
  assert.match(result.content, /Now read the linked topic guides/);
  assert.match(result.content, /not proof/);
  assert.equal(restartIntent([
    { type: 'thought', content: 'Read the guide' },
    { type: 'tool_call', status: 'complete' },
  ]), null);
});
