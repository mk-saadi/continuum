'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { templateReasoningEfforts } = require('../src/main/templateReasoningEfforts');

test('extracts equality checks and literal tuple/list memberships, deduplicating values', () => {
  assert.deepEqual(templateReasoningEfforts(`
    reasoning_effort == 'low'
    reasoning_effort in ["low", "high",]
    reasoning_effort not in (
      'xhigh', 'high', 'off'
    )`), ['low', 'high', 'xhigh', 'off']);
});

test('ignores unrelated variables and nonliteral membership expressions', () => {
  assert.deepEqual(templateReasoningEfforts(`other_reasoning_effort == 'high'
    effort in ['low']
    reasoning_effort in [lookup('high')]
    reasoning_effort in [dynamic, 'low']`), []);
  assert.deepEqual(templateReasoningEfforts(''), []);
});
