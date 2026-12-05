import test from 'node:test';
import assert from 'node:assert/strict';
import { providerModelSelection } from '../src/lib/providerModelSelection.mjs';
test('explicit loaded local selection wins over the last-loaded model in both directions', () => {
  assert.equal(providerModelSelection({type:'local',modelPath:'/a.gguf'},'/b.gguf'),'/a.gguf');
  assert.equal(providerModelSelection({type:'local',modelPath:'/b.gguf'},'/a.gguf'),'/b.gguf');
});
test('provider-only fallback and cloud model IDs retain their behavior', () => {
  assert.equal(providerModelSelection({type:'local'},'/b.gguf'),'/b.gguf');
  assert.equal(providerModelSelection({type:'cloud',provider:'router',model:'vendor/model:version'},'/b.gguf'),'cloud:router:vendor/model:version');
});
