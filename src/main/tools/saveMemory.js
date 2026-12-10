'use strict';

const saveMemoryTool = {
  name: 'save_memory',
  description: `PERSISTENT MEMORY STORAGE.
WHEN TO SAVE:
- Save when the user explicitly asks you to remember something, or clearly states enduring information about themselves or their projects that would change how you help in a future session. An explicit "remember" request is not required; save qualifying facts automatically now.
- Useful facts include name, profession, location, lasting preferences, tech stack, habits, recurring workflows, firm project constraints, and durable architectural decisions. Use preference for personal facts/preferences, architecture for project design decisions, rule for lasting constraints, and workflow for recurring practices.
BOUNDARIES:
- Distill one atomic fact per call, at most 150 characters, preserving scope, exceptions, and negations. Do not duplicate known facts; save a clear updated fact when information changes.
- NEVER save transient state, routine task progress, one-off requests, passing experiments, conversational replies, casual banter, self-corrections, AI identity or capabilities, or easily re-discoverable code details.
- Save only clear user-stated information, not inferred personal facts or facts attributed to the user from quoted or attached content. Respect requests not to remember.`,
  input_schema: {
    type: 'object',
    properties: {
      category: { type: 'string', enum: ['preference', 'architecture', 'rule', 'workflow'] },
      content: { type: 'string', maxLength: 150, description: 'Concise factual statement (max 150 characters).' },
    },
    required: ['category', 'content'],
    additionalProperties: false,
  },
};

module.exports = { saveMemoryTool };
