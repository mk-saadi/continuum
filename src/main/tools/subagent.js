'use strict';

// Every profile uses the durable investigation loop, including explicit file
// and URL targets. Each child owns its context and auto-compaction; workspace
// worker tools use the owning main agent's live execution policy.
const spawnSubagentTool = {
  type: 'function',
  function: {
    name: 'spawn_sub_agent',
    description: 'Delegate isolated work. research (default) reads project/public-web evidence. workspace_worker implements, debugs, edits and tests in the owning workspace using the main agent live permission mode and existing command sandbox. reviewer reads changes and runs verification without native edit tools. Supply task and one URL, target_file, or investigate:true. Workers cannot spawn agents, use shared memory, or modify the parent plan.',
    parameters: {
      type: 'object',
      properties: {
        profile: { type: 'string', enum: ['research', 'workspace_worker', 'reviewer'], description: 'research for read-only investigation; workspace_worker for implementation/debugging/tests; reviewer for investigation and verification commands. Worker/reviewer require a workspace and follow the main agent permission mode.' },
        task: { type: 'string', description: 'Concrete bounded question, paths or sources, exclusions, and acceptance criterion. Avoid overlap with other children.' },
        constraint: { type: 'string', description: 'Optional length and omission rules, such as no raw HTML or boilerplate.' },
        expected_output: { type: 'string', description: 'Research: findings with file/line or URL evidence. Implementation/review: changed paths or actionable findings, actual checks and exit codes, uncertainties and unfinished work.' },
        url: { type: 'string', description: 'Public HTTP or HTTPS URL to analyze. The worker reads this source and continues in its own automatically compacting context. For broader source discovery use investigate: true.' },
        target_file: { type: 'string', description: 'Absolute path to the file to analyze. The worker reads numbered pages, follows pagination, and automatically compacts its own context as needed.' },
        investigate: { type: 'boolean', description: 'Set true to let the worker investigate autonomously or implement/debug/test/review using the selected profile. This is the general autonomous-task mode, not a read-only restriction: workspace_worker also edits and runs commands under main-agent permissions. The child automatically compacts its own context. Cannot be combined with url or target_file.' },
      },
      required: ['task'],
      additionalProperties: false,
    },
  },
};

async function executeSpawnSubagent({ task, constraint = '', expected_output = '', url, target_file, investigate, profile = 'research',
  engine, signal, parentSessionId = null, parentToolCallId = null, rootPath, onSpawn = null, budgetScope, executionContext = null, requestApproval = null }) {
  const workers = require('../subagents/workerContext');
  workers.normalizeProfile(profile);
  if (profile !== 'research') {
    const contexts = require('../lspExecutionContext');
    const project = require('../toolPermissions').sessionProject(parentSessionId);
    if (!contexts.isTrusted(executionContext) || executionContext.childSessionId || executionContext.sessionId !== parentSessionId || !project?.root_path)
      throw new Error('Workspace workers require an authorized parent workspace.');
    // A model-supplied target cannot redirect a worker into another workspace.
    rootPath = project.root_path;
  }
  if (typeof task !== 'string' || !task.trim() || task.length > 2000 || task.includes('\0')) {
    throw new Error('Task must be a non-empty instruction of at most 2,000 characters.');
  }
  for (const [name, value] of Object.entries({ constraint, expected_output })) {
    if (typeof value !== 'string' || value.length > 1000 || value.includes('\0')) {
      throw new Error(`${name} must be a string of at most 1,000 characters.`);
    }
  }
  if (investigate !== undefined && typeof investigate !== 'boolean') {
    throw new Error('investigate must be a boolean.');
  }

  const runWorker = async instruction => {
    const runtime = require('../subagents');
    return runtime.runInvestigation({ task: instruction, rootPath, engine, signal, profile,
      parentSessionId, parentToolCallId, budgetScope, onSpawn: id => {
        const child = require('../subagents/sessionManager').getSession(id);
        require('../lspExecutionContext').authorizeChild(child, executionContext);
        if (profile !== 'research') workers.bind(child, executionContext, requestApproval);
        onSpawn?.(id);
      } });
  };
  const instructionFor = source => [task, source,
    expected_output && `Expected output: ${expected_output}`,
    constraint && `Constraint: ${constraint}`,
    'Work until the requested analysis is complete or a real blocker prevents progress. Use tools to read evidence; do not answer from the task alone. Read remaining source pages when pagination indicates more content. Your context is automatically compacted as needed; retrieve earlier evidence with read_child_history rather than restarting or asking the parent to continue.'
  ].filter(Boolean).join('\n');
  // All source types share the same scheduler, continuation and compaction path.
  if (investigate === true) {
    if (url !== undefined || target_file !== undefined) {
      throw new Error('Choose either investigate or url/target_file, not both.');
    }
    return runWorker(instructionFor(''));
  }

  // --- File analysis path ---
  if (target_file !== undefined) {
    if (typeof target_file !== 'string' || !target_file.trim()) {
      throw new Error('target_file must be a non-empty absolute path.');
    }
    if (!require('node:path').isAbsolute(target_file) || target_file.includes('\0')) {
      throw new Error('target_file must be a non-empty absolute path.');
    }
    if (url !== undefined) throw new Error('Choose either url or target_file, not both.');
    return runWorker(instructionFor(`Source file: ${target_file}. Start with read_project_file using relative_path=${JSON.stringify(require('node:path').relative(rootPath ?? process.cwd(), target_file))}. Use the returned line numbers for citations.`));
  }

  // --- Web URL path ---
  const mentionedUrls = [...new Set((task.match(/https?:\/\/[^\s\])}>"]+/gi) || [])
    .map(found => found.replace(/[.,;!?]+$/, '')))];
  if (url !== undefined && (typeof url !== 'string' || !url.trim())) throw new Error('url must be a web address.');
  const resolvedUrl = url ?? mentionedUrls[0];

  // Require exactly one URL for web research
  if (mentionedUrls.length > 1 || resolvedUrl && mentionedUrls.some(mentioned => mentioned !== resolvedUrl)) {
    throw new Error('Delegate one web URL per sub-agent call.');
  }
  const sourceUrl = resolvedUrl;
  // No URL, no target_file, no investigate: the remaining shape is a research
  // task that expects search/discovery. A URL-only call fetches one page; a
  // worker that should discover URLs itself must run in investigate mode (its
  // read-only allowlist includes the native web_search tool). Fail with
  // guidance the caller can act on instead of a bare parameter complaint.
  if (!sourceUrl) {
    throw Object.assign(new Error('Provide a url or target_file parameter (or set investigate: true). '
      + 'A url call fetches exactly one page; to let the worker discover public sources itself, '
      + 'set investigate: true, or call web_search in the main context and pass the chosen URL. For local analysis put the absolute path in target_file, not just task.'), { code: 'SUBAGENT_TARGET_REQUIRED' });
  }

  return runWorker(instructionFor(`Source URL: ${sourceUrl}. Start by fetching this page with read_web_page operation:read. Keep the analysis scoped to this source; clearly identify unavailable or truncated content.`));
}

module.exports = { spawnSubagentTool, executeSpawnSubagent };
