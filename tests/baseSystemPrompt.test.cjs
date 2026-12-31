'use strict';
// Base-prompt consolidation: behavior preserved while duplicated memory and
// media instructions were folded. Run with: node --test tests/baseSystemPrompt.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'base-prompt-'));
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
test.after(() => { closeDatabase(); Module._load = originalLoad; fs.rmSync(directory, { recursive: true, force: true }); });
const {
  BASE_SYSTEM_PROMPT_WITH_TOOLS,
  MEDIA_GENERATION_RULES,
  buildTemporalAnchor,
  prependBaseSystemPrompt,
} = require('../src/main/baseSystemPrompt');
const { searchMemoryTool } = require('../src/main/tools/searchMemory');

test('memory-enabled variant keeps every required memory behavior', () => {
  const prompt = BASE_SYSTEM_PROMPT_WITH_TOOLS;
  // Search before answering recall tasks (rules 3).
  assert.match(prompt, /call the `read_history` tool with operation:"search".*before answering/);
  // Explicit requests and automatic durable facts both qualify (rule 4).
  assert.match(prompt, /user explicitly asks you to remember something, or states clear, enduring information/);
  assert.match(prompt, /Would knowing this change how I help this user in a future session/);
  assert.match(prompt, /Do not wait for the words/);
  const { saveMemoryTool } = require('../src/main/tools/saveMemory');
  assert.match(saveMemoryTool.description, /An explicit "remember" request is not required/);
  assert.doesNotMatch(saveMemoryTool.description, /did not explicitly ask|fundamentally change how you write code/);
  assert.equal(saveMemoryTool.input_schema.properties.content.maxLength, 150);
  assert.match(prompt, /atomic fact per call/);
  assert.match(prompt, /Prefers TypeScript over JavaScript/);
  // Durable user/project scope and temporary-content exclusions (rule 5).
  assert.match(prompt, /ONLY SAVE ENDURING USER INFORMATION/);
  assert.match(prompt, /temporary task state/);
  assert.match(prompt, /Respect requests not to remember/);
  // Identity/banter/correction ban with example (merged rule 6).
  assert.match(prompt, /NEVER SAVE NON-USER CONTENT/);
  assert.match(prompt, /you are not Gemma 4/);
  // Natural tone phrases (rule 7).
  assert.match(prompt, /According to my memory palace/);
  // No automatic cross-session context (rule 8).
  assert.match(prompt, /do NOT have raw context from other past chat threads/);
  // Removed duplicates are covered elsewhere: continuation lives in the
  // always-present search_memory schema; past-conversation recall in rule 3.
  assert.match(searchMemoryTool.description, /repeat with next_cursor as cursor/);
  assert.doesNotMatch(prompt, /NEVER SAVE BANTER OR CORRECTIONS/);
});

test('memory-disabled variant discloses no memory capability', () => {
  const prompt = prependBaseSystemPrompt([], false)[0].content;
  assert.match(prompt, /Memory Palace is disabled/);
  assert.match(prompt, /Memory search and saving are unavailable/);
  assert.doesNotMatch(prompt, /search_memory|save_memory/);
});

test('media rendering and failure handling are preserved', () => {
  assert.match(MEDIA_GENERATION_RULES, /!\[alt text\]/);
  assert.match(MEDIA_GENERATION_RULES, /!\[video\]/);
  assert.match(MEDIA_GENERATION_RULES, /Never claim to have inspected pixels/);
  assert.match(MEDIA_GENERATION_RULES, /BLIND RENDERING/);
  assert.match(MEDIA_GENERATION_RULES, /UNLESS the user explicitly asks you to describe, analyze, or verify/);
  assert.match(MEDIA_GENERATION_RULES, /convert files just to render them/);
  assert.match(MEDIA_GENERATION_RULES, /Downloads folder/);
  assert.match(MEDIA_GENERATION_RULES, /broken player/);
  assert.match(BASE_SYSTEM_PROMPT_WITH_TOOLS, /STRICT TOKEN CONSERVATION/);
  assert.match(BASE_SYSTEM_PROMPT_WITH_TOOLS, /respond with text only/);
});

test('generation instructions ride only with a generation backend', () => {
  const {
    MEDIA_GENERATION_TOOL_RULE,
    prependBaseSystemPrompt: prepend,
  } = require('../src/main/baseSystemPrompt');
  // Unconfigured test env: no media model, so the invocation bullet is out
  // while rendering and failure handling stay.
  const lean = prepend([], false)[0].content;
  assert.doesNotMatch(lean, /call the available media generation tool directly/);
  assert.match(lean, /Never claim to have inspected pixels/);
  assert.match(lean, /BLIND RENDERING/);
  // Explicitly enabled: byte-identical to the previous always-on text.
  const full = prepend([], false, true)[0].content;
  assert.match(full, /call the available media generation tool directly/);
  assert.ok(full.includes(MEDIA_GENERATION_TOOL_RULE));
});

test('temporal anchor is present and rebuilding never duplicates the base', () => {
  const anchor = buildTemporalAnchor();
  assert.match(anchor, /^\[TEMPORAL CONTEXT\]/);
  assert.match(anchor, /^Current Local Hour: (?:[1-9]|1[0-2]) (?:AM|PM)$/m);
  assert.doesNotMatch(anchor, /Current Local Hour: .*:/);
  // The session date must be framed as factual ground truth (not roleplay),
  // with older web timestamps treated as historical data.
  assert.match(anchor, /factual ground truth for this session — not fictional or roleplay/);
  assert.match(anchor, /treat those as historical data, not evidence that this date is wrong/);
  assert.match(anchor, /Only deviate from this date when the user explicitly asks for historical or old data/);
  const once = prependBaseSystemPrompt([{ role: 'user', content: 'hi' }], true);
  assert.equal(once.filter(m => m.role === 'system' && !m.temporalContext).length, 1);
  const twice = prependBaseSystemPrompt(once, true);
  assert.equal(twice.filter(m => m.role === 'system' && !m.temporalContext).length, 1);
  assert.equal(twice.filter(m => m.role === 'user').length, 1);
  // A stale anchor date on an otherwise current base is still recognized.
  const stale = [{
    role: 'system',
    content: `[TEMPORAL CONTEXT]\nToday's Date: Old Date (2000-01-01)\nUser Timezone Offset: 0 mins\n` +
      BASE_SYSTEM_PROMPT_WITH_TOOLS,
  }, { role: 'user', content: 'hi' }];
  const rebuilt = prependBaseSystemPrompt(stale, true);
  assert.equal(rebuilt.filter(m => m.role === 'system' && !m.temporalContext).length, 1);
  assert.doesNotMatch(rebuilt[0].content, /\[TEMPORAL CONTEXT\]/);
  assert.match(rebuilt.at(-1).content, /^\[TEMPORAL CONTEXT\]/);
  assert.equal(rebuilt.at(-1).temporalContext, true);
});

test('a quote in tool output cannot alter the base system instructions', () => {
  const initial = prependBaseSystemPrompt([], true, false, "full")[0].content;
  assert.equal(prependBaseSystemPrompt([{ role: 'tool', content: 'soft pastel hues' }], true, false, "full")[0].content, initial);
});

test('late document markers cannot change the base prompt or rich formatting', () => {
  const rows = [{ role: 'system', content: '[NATIVE TOOLS]' }, { role: 'user', content: 'read files' }];
  const base = () => prependBaseSystemPrompt(rows, true, false, 'full')[0].content;
  const original = base();
  rows.push({ role: 'system', content: '[CASUAL CHAT] soft pastel hues' });
  assert.equal(base(), original);
});
