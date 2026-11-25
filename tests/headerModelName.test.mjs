import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headerModelName } from '../src/lib/headerModelName.mjs';
test('header shows model identity without provider, path or packaging', () => {
  assert.equal(headerModelName('cloud:openrouter:openrouter/free'), 'Free');
  assert.equal(headerModelName('cloud:openrouter:anthropic/claude-haiku-5.5'), 'Claude Haiku 5.5');
  assert.equal(headerModelName('/models/Qwen3.8-27B-GSQ-RCO-IQ3_S-mtp.gguf'), 'Qwen 3.8 27B');
  assert.equal(headerModelName('C:\\models\\Llama-3.3-70B-Q4_K_M.gguf'), 'Llama 3.3 70B');
  assert.equal(headerModelName(''), 'Select Model');
});
