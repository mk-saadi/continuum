const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../src/components/RightSidebar.jsx'), 'utf8');
const handler = source.slice(source.indexOf('const handleAgentChange ='), source.indexOf('\n\tconst handleReapply ='));

for (const sessionId of [null, 'existing-chat']) {
  for (const inherited of ['Global instructions', 'Model-specific instructions', '']) {
    test(`Default restores resolved instructions (${sessionId || 'new chat'}, ${inherited || 'empty'})`, async () => {
      let text = 'Persona instructions', saved = text;
      let release;
      const applied = new Promise(resolve => { release = resolve; });
      const reads = [];
      const context = {
        agents: [{ id: 'reviewer', system_prompt: 'Persona instructions' }],
        prompt: text, sessionId, modelId: 'selected-model',
        selectingPersona: { current: false },
        onSelectAgent: async ({ agentId }) => { assert.equal(agentId, null); await applied; return { agent: null, modelId: 'effective-model' }; },
        window: { api: { getEffectiveSettings: async (...args) => { reads.push(args); return { effective: { systemPrompt: inherited } }; } } },
        setPrompt: value => { text = value; }, setSavedPrompt: value => { saved = value; },
        setNotice() {}, setConfirmReapply() {}, setConfirmReset() {}, setSelecting() {}, setEffectiveState() {}, setSettingsRevision() {},
      };
      vm.createContext(context);
      const change = vm.runInContext(`${handler}\nhandleAgentChange`, context);
      const pending = change('default');
      assert.equal(text, 'Persona instructions', 'Keep current text while applying selection');
      assert.equal(context.selectingPersona.current, true);
      release();
      await pending;
      assert.equal(text, inherited);
      assert.equal(saved, inherited, 'Restored prompt must not appear as an unsaved edit');
      assert.deepEqual(reads, [[sessionId, 'effective-model']]);
      assert.equal(context.selectingPersona.current, false);
      context.onSelectAgent = async () => false;
      await change('reviewer');
      assert.equal(saved, inherited, 'Rejected switch preserves saved baseline');
    });
  }
}
