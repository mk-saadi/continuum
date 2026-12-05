// Runtime observations select a bookkeeping opportunity, never completed steps.
// Two forward-only milestones per run; no clock, tool-count threshold or loop
// back from verification to editing. Batch updates satisfy the milestone too.
const FILE_TOOLS = new Set(['write_project_file', 'edit_project_files', 'apply_patch', 'str_replace_editor', 'move_project_file']);
const VERIFY_COMMAND = /(?:^|[;&|\n])\s*(?:(?:npm|pnpm|yarn|bun)\s+(?:(?:run|exec)\s+)?(?:test|build|lint|typecheck|type-check|dev|start|preview)\b|node\s+--test\b|(?:npx\s+)?(?:vitest|jest|pytest|playwright\s+test|tsc|vite)\b)/;
export function createPlanMilestones() {
  let phase = 0, handled = 0, updatedInBatch = false;
  return {
    observe({ name, args = {}, status, result }) {
      if (status !== 'complete') return;
      if (name === 'update_plan' && args.action === 'update' && result?.success === true) updatedInBatch = true;
      if (FILE_TOOLS.has(name)) phase = Math.max(phase, 1);
      if (name === 'run_tests' ||
          name === 'execute_command' && VERIFY_COMMAND.test(args.command ?? '') ||
          phase > 0 && /(?:^|__)browser_(?:navigate|snapshot|take_screenshot|click|evaluate)$/.test(name)) phase = 2;
    },
    finishBatch() {
      const updated = updatedInBatch;
      updatedInBatch = false;
      const milestone = phase > handled && !updated ? (phase === 2 ? 'verification' : 'file work') : null;
      handled = phase;
      return { milestone, updated };
    },
  };
}

// A request to work faster preserves the task. Other steering conservatively
// cancels checkpoint assumptions, especially stop/pause or replacement work.
export function preservesPlanScope(content) {
  return /^(?:can you\s+|could you\s+|please\s+)?(?:wrap (?:this|it) up(?: (?:fast|quickly|soon))?|(?:finish|complete) (?:this|it|the task)(?: (?:fast|quickly|soon))?|(?:work|go) faster|hurry(?: up)?)[.!?\s]*$/i.test(content.trim());
}
