'use strict';

// Recovery is advice, never an automatic mutation or a completion claim.
function planToolFailure(error, currentPlan = null) {
  const code = error.code || (/^(TOOL_[A-Z_]+):/.exec(error.message ?? '')?.[1]) || (error instanceof SyntaxError ? 'INVALID_JSON' : 'INVALID_PLAN');
  const advice = {
    PLAN_REQUIREMENTS_UNVERIFIED: currentPlan?.coverage?.next_action ?? 'Read current_plan.requirements. Keep skipped, blocked and unexercised tests unfinished. Perform the missing workflow or report the gap; do not relabel it as passed.',
    INVALID_REQUIREMENTS: 'Use original requirement IDs from current_plan. Map step_ids to existing steps; only pending, skipped or blocked can be set. Evidence determines verification.',
    INVALID_JSON: 'Send one valid JSON object using double-quoted keys and strings, with no Markdown fences or trailing commas. Preserve the intended plan changes.',
    PLAN_EXISTS: 'Do not create again. Update existing steps using current_plan step IDs; do not use list positions as IDs.',
    PLAN_NOT_FOUND: 'Create a plan with action="create" and nonempty steps containing description and no id.',
    STALE_PLAN: 'Use current_plan.revision as expected_revision, reconcile your intended changes with current_plan, and retry only those changes.',
    UNKNOWN_STEP: 'Use only IDs in current_plan.steps. IDs are not step positions. Omit id only when deliberately adding a new step with description.',
    UNEXPECTED_STEP_ID: 'Remove id from every create step. The successful create result assigns IDs; retain them for updates.',
    BLOCKED_NOTE_REQUIRED: 'Include a nonempty note explaining the blocker on each step set to blocked.',
    EMPTY_UPDATE: 'Supply actual changes: steps, remove_step_ids, requirements, or objective. expected_revision alone is not a change.',
    EMPTY_STEP_UPDATE: 'For an existing step provide id plus status, description, or note. For a new step omit id and provide description.',
    INVALID_STATUS: 'Use exactly pending, in_progress, completed, blocked, or skipped. Only mark completed when supported by actual results.',
    INVALID_TRANSITION: 'Use transition only for an authorized task replacement, with current expected_revision, objective and new steps without IDs; omit removals.',
    UNFINISHED_PLAN: 'Keep unfinished work. Use supersede only if the user authorized replacement; do not mark unfinished steps completed to bypass this check.',
    TOOL_SCHEMA_CHANGED: 'The live tool contract changed. Request refreshed tools before retrying; repeating the same call cannot repair this error.',
    TOOL_NOT_ADVERTISED: 'Refresh available tools and check current permissions. Do not bypass a revoked tool.',
    PLAN_REQUIRES_WORKSPACE: 'This tool requires a Workspace chat. Do not retry in Casual Chat.',
  };
  return {
    success: false, code, error: error.message, changes_saved: false,
    next_action: advice[code] || 'Correct the exact field named in error. Create requires nonempty steps with descriptions and no IDs. Update existing steps with returned IDs and at least one changed field; blocked requires a note. Respect the currently advertised schema.',
    ...(currentPlan ? { current_plan: currentPlan } : {}),
    valid_statuses: ['pending', 'in_progress', 'completed', 'blocked', 'skipped'],
  };
}
module.exports = { planToolFailure };
