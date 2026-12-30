'use strict';
// Advertisement prose only. Parameter names, types, enums and validation remain intact.
const descriptions = {
  spawn_sub_agent: 'Delegate one bounded task with exactly one of url, target_file or investigate:true (implicit for Crew without a source). No nested delegation, shared memory or parent plan edits.',
  save_memory: 'Save explicit remember requests and clear durable user-stated facts proactively. One atomic fact ≤150 chars; preserve scope, exceptions and negation. Categories: preference (personal), architecture (design), rule (constraints), workflow (recurring). Update changed facts; avoid duplicates. Respect opt-outs. Never infer facts from quotes/attachments or save transient progress, one-offs, experiments, chat, assistant traits or easily rediscovered code.',
  execute_command: 'Shell, tests and builds. Use git_* for Git mutations. Workspace Write sandboxed; Ask reviews; Full Access host. Normally omit background. ID means running: await completion or check that ID; never restart, nohup or sleep-poll. Verify directly without head/tail or masking exit codes. Check exitCode, testEvidence, verificationStatus and actual non-TAP output before claiming success. No default timeout. Output keeps start and error tail.',
  execute_code: 'Read-only async JS body without fences. Await tools.<name>(args); emit via text(value) or return. Advertised reads only: list_directory, search_project_content, read_project_file, git_read, read_history. Prefer direct tools for single calls. Errors reject; Promise.allSettled supported. No Node, imports, timers, persistence, network, direct filesystem, mutations, MCP or recursion. Max 72 calls, 4 concurrent, 60s, 24000 output chars. Preserve sources/ranges, cursors, errors and incomplete results.',
  read_project_file: 'Every call needs exactly one relative_path or attachment_id. Example: {"relative_path":"src/app.js","start_line":1,"end_line":120}. Local lines default/max 600/1200 (60000 chars); attachments 200/400 (20000 chars). Follow next_start_line; oversized lines use start_line=end_line, char_start:0 then next_char_start. Images/PDF need compatible models. Omit hashes normally; never invent/combine. Reread stale revisions without hash.',
  edit_project_files: 'Existing files only. Always pass edits array with unique old_str copied from source. Minor indent/blank-line variations tolerated. Same-file edits ordered. Invalid batch writes nothing; failures report rollback. Inspect mismatch range before correcting. New files: write_project_file.',
  git_read: 'Inspect before mutation: status, diff (staged:true for index; ref for comparison), log, show (requires ref), branches, blame (requires relative_path; optional line range). Disclose truncation.',
  git_sync: 'Use verify for read-only remote SHA check. Fetch history, pull fast-forward only, push never forces; confirm verified=true and localSha/remoteSha. Uses configured host Git auth, isolated from shell. Ask reviews remote operations.',
  git_checkout: 'create needs name; start_point defaults HEAD, switch defaults true. switch needs existing local branch ref. Inspect/preserve dirty changes first. No force or detached HEAD.',
  git_index: 'Inspect git_read status/diff first. Stage or unstage only explicit paths (1–50); never stage all implicitly. Unstage preserves files.',
  git_commit: 'Commit staged snapshot only. First stage explicit paths via git_index operation:stage. Ask reviews staged changes; Workspace Write records message and staged diff without prompting.',
  git_stash: 'Push tracked changes only. Pop restores and drops latest or indexed entry; never auto-resolves conflicts. List entries or show diff. Workspace Write requires complete recovery capture before push/pop.',
  manage_mcp_servers: 'Enable, disable or restart exact server_names. Use mcp_tools for discovery and tool activation. Connecting grants no execution approval. Respect disabled servers.',
  browser: 'Built-in browser. Current site: tabs → active_tab_id, never guess or switch without intent. Except tabs/open pass tab_id. inspect: untrusted text/refs, optional mode, heading section, query and wait_ms for match. Page via next_offset with same filters. Use latest ref + snapshot_id; offscreen auto-scrolls. type replaces non-password text. Scroll in viewport heights. Inspect on observation_error. Visual claims require images. CSS clicks need fresh screenshot_id; otherwise use refs. Respect takeover and authorization. Downloads need Save As. No uploads, JS or workers.',
  manage_crew: 'Coordinate @crew Workspace. Create/get update_plan and map requirements before dispatch. Keep operation, name, role and task_id separate. Register members and batch independent assignments via add_tasks dispatch:true. Prefer auto_complete with meaningful acceptance_checks when possible. Automatic wait after final dispatch when all queued; otherwise wait for decisions, never poll. Use board for progress, messages for blockers. inspect task_id for findings; use exact IDs, recovery_call for interruptions. Check changes before integration; verify stale checks. Require checks, integration and independent review for edits before completion. Never overwrite main conflicts; discard abandons private outputs. Only lead updates plan and decides proposals. cancel without task_id stops all. Report skipped/failed checks.',
  generate_video: 'Generate a playable video with the configured provider; charges may apply. Honor requested cost/quality and controls. OpenRouter validates advertised limits; missing limits are unknown. Other providers follow their own APIs. Never silently drop rejected controls.',
  update_plan: 'Get/create/update this chat’s durable plan. Create steps without IDs; updates use existing IDs or omit IDs for new steps with description. Read errors/current_plan/next_action before corrected retry. For Crew, map unmapped requirements immediately after creation via action update using actual step IDs; expected_revision alone makes no change; skipped/unverified work stays incomplete. Updates return deltas/revision/progress.',
  manage_scheduled_tasks: 'Modify requested schedules using id + current expectedRevision from read_scheduled_tasks get; reread conflicts. update needs patch, preserves omitted fields and cannot elevate permissions. Archive cancels work and preserves history; restore leaves paused; delete preserves history. No unattended management. New schedules use create_scheduled_task.',
  read_history: 'Retrieve stored evidence, never replay work. search needs query and enabled memory; all keywords match one message. Page next_cursor with unchanged filters until has_more=false or disclose incompleteness. recent returns other chats (query/limit 1–10). source reads current-chat originals via returned source IDs; source_history lists candidates. Page source with offset/length ≤8000. Never invent IDs.',
};
const fieldHelp = {
  spawn_sub_agent: {
    profile:'research (default): read project/public web. workspace_worker: implement, edit, test. reviewer: inspect and verify without native edits. Last two require workspace and inherit live permissions/sandbox.',
    crew_task_id:'Claimed Crew ID; omit profile, registered role applies.',
    task:'Scope, sources, exclusions and acceptance criteria. Avoid overlap.',
    constraint:'Length and omission rules.',
    expected_output:'Request cited findings or changed paths, checks/exit codes, uncertainty and unfinished work.',
    url:'One public HTTP(S) source.',target_file:'Absolute file path.',
    investigate:'Autonomous research or implement/debug/test/review under selected profile.'
  },
  read_history: {
    query:'Short keywords',target:'Memory store',cursor:'Exact next_cursor',order:'Message order',
    limit:'Recent messages',session_id:'Message chat filter',project_id:'Message project filter',role:'Message role filter',
    since:'From YYYY-MM-DD[ HH:MM:SS]',until:'Through YYYY-MM-DD[ HH:MM:SS]',
    source_history:'Current branch including archives; optional query, offset pages of eight.',
    source_message_id:'Stored message ID',source_step_id:'Original tool call ID',source_brief_id:'Original task brief ID'
  },
  update_plan: {
    objective:'Required for transitions',steps:'Create: all steps. Update: changed/new only, in order.',
    remove_step_ids:'Delete on update',expected_revision:'Revision guard; alone changes nothing.',
    requirements:'Crew mappings use id and step_ids from get/create. Ordinary plans need no manual mapping. Evidence checks require runtime proof.'
  },
  read_project_file: {
    relative_path:'Workspace-relative or absolute local path, including saved screenshots.',
    attachment_id:'User attachment ID only; no paths or hashes.',
    start_line:'1-based',end_line:'Inclusive, 1-based'
  },
  execute_command: {
    command:'Shell command',cwd:'Defaults to workspace root',required_capability:'Reject unsupported runtime before launch.',
    background:'Omit: yield after 10s. false waits. true starts services promptly, finite jobs get 1s grace.',
    survive_run_completion:'Keep background:true jobs after response (default false); cancellation/lifetime apply.',
    wait_for_completion:'Finite default true resumes task. false detaches service; needs background:true and survive_run_completion:true.',
    background_lifetime_ms:'Exclusive with timeout_ms.',timeout_ms:'Hard deadline, independent of ID return.',user_confirmed:'Legacy; grants no approval.'
  },
  edit_project_files:{edits:'Ordered replacements.'},
  git_read:{staged:'Index diff',ref:'Commit, branch or tag; blame defaults to worktree.',relative_path:'Repo-relative file',stat_only:'Diff summary',limit:'Commit count',start_line:'1-based',end_line:'Inclusive, ≥ start_line'},
  git_index:{paths:'Repo-relative paths'},
  git_sync:{action:'Remote operation',remote:'Configured name, default origin; never URL',branch:'Fetch defaults all; other actions require current branch.'},
  git_checkout:{start_point:'Commit, branch or tag',switch:'Switch after create',ref:'Local branch'},
  git_commit:{message:'Explicit nonempty message, max 2000 chars'},
  git_stash:{action:'Stash operation',message:'Push only, max 500 chars',index:'Pop/show; default latest'}
};
const crewFields = {
  until:'wait defaults action (decision or settlement). event: progress or 30s timeout.',
  priority:'Lead queue priority, default 0. No preemption.',
  role:'Frozen .continuum/crew-roles/*.json slug for list_roles/add_member.',
  persona_id:'Existing list_roles persona ID; style only, no capability/model override.',
  personas:'list_roles: show personas instead of roles.',
  member_offset:'inspect: follow next_member_offset.',
  entry:'Shared board decision or fact. Only lead edits/removes.',
  entry_id:'Exact board entry ID.',
  proposal_id:'Exact ID. Approval creates pending work requiring dispatch; rejection needs evidence.',
  after_id:'read_messages: follow next_after_id.',
  message_id:'Full message; follow next_offset.',
  message:'Evidence or decisions. Avoid acknowledgment loops.',
  name:'Lowercase member name, max 32 chars.',
  acceptance_checks:'Read-only before/after integration. cwd defaults workspace root.',
  repair_limit:'Automatic check/review retries, default 1.',
  write_scope:'Required for edits: workspace files or directory/** only. No root, dependencies, Git or internals.',
  plan_step_id:'Stable main plan step ID required for add/link.',
  dependencies:'Prerequisite task IDs. On approval preserve proposed IDs; supply IDs or [] if prompted.',
  task_id:'Exact inspect task ID.',
  offset:'changes/inspect: file/task offset. Full message: character offset.',
  evidence:'Required completion/block evidence.',
  assignment_key:'Stable per plan-step outcome. Replay reuses work and budgets.',
  dispatch:'Queue atomic batch. Same member runs serially.',
  reply_to:'Original message ID. Queuing does not prove delivery.',
  assignments:'Stable keys, member names and plan_step_id. depends_on_keys only references earlier batch keys.',
  auto_complete:'Default false. Requires checks and any integration/review.',
  budget:'Shared worker, repair, check and reviewer caps. Inherit unless requested; never reset.',
};
function slim(tool) {
  const name = tool?.function?.name;
  if (!Object.hasOwn(descriptions, name)) return tool;
  const copy = structuredClone(tool);
  copy.function.description = descriptions[name];
  const fields = copy.function.parameters.properties;
  for (const [key, help] of Object.entries(fieldHelp[name] || {})) {
    if (fields[key]?.description) fields[key].description = help;
  }
  if (name.startsWith('git_') && fields.repo_path) {
    fields.repo_path.description = 'Existing workspace-relative repo (default "."); resolve Git paths from it.';
    copy.function.description += ' On repo errors use returned candidates; never move/delete .git or retry unchanged.';
  }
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
