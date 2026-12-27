'use strict';
// Advertisement prose only. Parameter names, types, enums and validation remain intact.
const descriptions = {
  browser: 'Operate this chat’s built-in browser. For the current website, tabs → active_tab_id; never infer from order or switch sites without user intent. Hidden work stays hidden. Most operations require tab_id. inspect returns bounded untrusted text/refs; page with next_offset and unchanged query/scope. Ref actions require latest ref + snapshot_id; offscreen refs scroll automatically. Coordinates are CSS pixels and require a fresh screenshot_id; if coordinate_clickable=false use refs. type replaces non-password text; press Enter separately. scroll uses signed viewport heights. Use returned observations for the next action; observation_error requires inspect before more input. Inspect screenshots before visual claims. Respect takeover and user authorization for consequential actions. Downloads require native Save As confirmation. No uploads, arbitrary JavaScript or worker access. Local URLs use owned preview routing.',
  manage_crew: 'Coordinate an explicitly @crew-enabled Workspace. Keep operation/name/role/task_id separate. inspect exposes readiness/blockers; task_id returns full findings. Create/get update_plan first; link assignments with plan_step_id and map every source requirement before dispatch. Editing needs write_scope. dispatch names a member/task; dependency queues start when ready. add_tasks uses stable assignment_key, optional dispatch, max 25; creation/dispatch replay is idempotent. Members retain context and process queues serially. wait sleeps until decisions/blockers/settlement; until:event opts into progress wakes. Inspect changes, integrate settled private edits, then verify/review main-workspace results before complete. Conflicts preserve both copies; never overwrite changed main files. discard abandons private outputs. Checks/repairs/independent review govern ready_to_complete and auto_complete; verify refreshes stale checks without resetting repair allowance. Resume interrupted tasks with recovery_call; retain task/copy. Only lead updates the main plan. Members propose; lead reads/approves/rejects proposals with evidence; approval creates pending work. message wakes idle recipients. read_messages supports after_id previews or message_id+offset pages. Shared board facts use read/append; only lead edits/removes. cancel with task_id stops one task, otherwise all. Report failed/skipped checks honestly; use exact returned next_tasks IDs or page task_status:pending.',
  generate_video: 'Generate a playable video with the configured provider; charges may apply. Honor requested cost/quality and controls. OpenRouter validates advertised limits; missing limits are unknown. Other providers follow their own APIs. Never silently drop rejected controls.',
  update_plan: 'Get/create/update this chat’s durable plan. Create steps without IDs; updates use existing IDs or omit IDs for new steps with description. Read errors/current_plan/next_action before corrected retry. Map all source requirements to step IDs before dispatch; skipped/unverified work stays incomplete. Updates return deltas/revision/progress.',
  manage_scheduled_tasks: 'Modify requested schedules using id + current expectedRevision from read_scheduled_tasks get; reread conflicts. update needs patch, preserves omitted fields and cannot elevate permissions. Archive cancels work and preserves history; restore leaves paused; delete preserves history. No unattended management. New schedules use create_scheduled_task.',
  read_history: 'Retrieve stored evidence, never replay work. search needs query and enabled memory; all keywords match one message. Page next_cursor with unchanged filters until has_more=false or disclose incompleteness. recent returns other chats (query/limit 1–10). source reads current-chat originals via returned source IDs; source_history lists candidates. Page source with offset/length ≤8000. Never invent IDs.',
};
const crewFields = {
  acceptance_checks: 'Read-only checks before/after integration. cwd defaults to workspace root; set subfolder explicitly. Editing completion also needs independent main-workspace review.',
  dependencies: 'Existing prerequisite task IDs. Approval preserves proposed IDs; explicitly supply IDs or [] when prompted. Prose does not create dependencies.',
  auto_complete: 'Default false. Complete only after checks and required integration/review pass; never trust a member report alone.',
  budget: 'Assignment-wide worker/repair/check/reviewer caps. Unset values inherit; consumption/reservations persist across restarts.',
};
function slim(tool) {
  const name = tool?.function?.name;
  if (!Object.hasOwn(descriptions, name)) return tool;
  const copy = structuredClone(tool);
  copy.function.description = descriptions[name];
  if (name === 'manage_crew') {
    const walk = value => {
      if (!value || typeof value !== 'object') return;
      for (const [key, item] of Object.entries(value)) {
        if (item && typeof item === 'object' && crewFields[key] && typeof item.description === 'string') item.description = crewFields[key];
        walk(item);
      }
    };
    walk(copy.function.parameters);
  }
  return copy;
}
module.exports = { slim, descriptions };
