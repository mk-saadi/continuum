# Workspace Workers

`spawn_sub_agent` selects a child profile while retaining the existing session, scheduler, model routing, budget, compaction, persistence and continuation runtime.

| Profile | Tools |
| --- | --- |
| `research` (default) | Existing read-only file/search/Git/LSP/public-web investigation tools and own-history retrieval. |
| `workspace_worker` | Research tools plus write, edit, patch, move, delete, commands, tests and project skill loading. |
| `reviewer` | Research tools plus commands, tests and project skill loading; no native file mutation tools. |

The parent can delegate implementation with:

```json
{
  "task": "Reproduce the reported parser failure, fix the parser and add a focused regression check. Preserve unrelated changes.",
  "profile": "workspace_worker",
  "investigate": true,
  "expected_output": "Changed paths, actual verification results, and any unfinished work."
}
```

Profiles are tool choices, not permission modes. Workspace Workers and Reviewers require a trusted owning workspace. They use the main agent's current Read Only, Ask for Approval, Workspace Write or Full Access mode. Commands use the same executor and workspace sandbox/profile as main commands; there is no additional child sandbox. Full Access therefore carries the same host authority as the main agent. Reviewer commands can write test/build outputs and technically have the same command authority; the reviewer role is not an OS-enforced no-write environment.

Native operations retain existing containment, single-use command approvals, remembered rules, recovery checkpoints, file revision/conflict checks and live permission revocation. Child tools cannot mint permission grants. The child has its own execution context and cancellation signal while the owning chat identity scopes authorization and recovery. Command capability observations use the child's execution ID.

Approvals use the normal owning-chat approval UI, identify the delegated worker, and bind replies to the requesting renderer. Pending approval requests have independent IDs and cancellation. Continue and recovery reattach the approval router without persisting callbacks or grants. A child cannot be continued by another known renderer owner. Cold recovery checks the original workspace and defaults to Read Only when the parent has no live policy; it never restores serialized Full Access.

Commands run to completion through the foreground executor. Background/persistent command options are absent from the child schema and rejected at execution. The existing foreground process-tree cleanup and revocation monitor apply. Failed test results preserve exit codes, diagnostics and bounded output in child evidence. A model's final answer is not independent proof of test success.

Workers/reviewers receive project custom instructions, root AGENTS.md or PROJECT.md, and an index of active project skills. They can load skill instructions with `use_skill` and are instructed to read applicable nested repository guidelines. They do not inherit the parent's full conversation or memory. No profile exposes recursive spawning, shared-plan/memory mutation, scheduling or outbound messaging tools. Native MCP/browser access remains unchanged and is not added by these profiles.

Give concurrent workers separate files/areas and have the parent review combined changes. Assignment exclusions remain model instructions, not additional per-path capabilities. Existing native file conflict checks and workspace/Git coordination remain authoritative.

The activity modal identifies the profile. Profile names persist in continuation options and survive explicit recovery; original model routing and consumed budgets remain with the child. Existing Research callers need no new arguments.

## Guidance sent to the parent model

The capability descriptions are in the model-facing tool schema, not just the README. Workspace system prompts explicitly teach profile selection, suitable implementation/debugging/test/review assignments, when to keep work in the parent, non-overlapping ownership, a schema-valid implementation example, and verification of returned changes/results. Reviews are optional. Explicit no-delegation and analyze-only instructions take precedence.

Compact mode includes a short activation hint before delegation is active. Activating `spawn_sub_agent` returns the Workspace-specific protocol; refreshed main-agent prompts re-evaluate current tool availability so the protocol survives later requests and context rebuilding. Casual activation instead teaches Research and the Workspace requirement. `tests/subagentDelegationGuidance.test.cjs` checks full, compact, Casual and Read Only prompt paths, including validating the embedded example against the actual tool schema. These checks establish prompt delivery and compatibility, not live model adherence.

## Verification

`tests/workspaceWorker.test.cjs` uses scripted model responses with the real runtime, temporary SQLite/workspaces and actual native file/command execution. It covers implementation and failed-test evidence, project guidance, continuation/recovery, workspace mismatch, cold permission fallback, Read Only denial, Workspace Write grant identity, Full Access execution, live revocation, pending approval invalidation, reviewer/research tool boundaries, forged identity, command cancellation/sibling isolation, and chat approval routing with cross-renderer rejection.

The Workspace Write grant test consumes a genuine existing native sandbox grant while observing dispatch; it does not claim a live network/sandbox process acceptance run. Live model-driven and Electron visual acceptance require restarting Continuum and exercising a loaded model.

### Recorded checks (2026-12-03)

- All nine new worker integration cases passed. They use scripted model responses, not a live model.
- Fourteen focused test-file entries passed: workspaceWorker, spawnSubagent, subagentContinuation, permissionIsolationReliability, toolPermissions, toolApprovalPolicy, subagentRuntime, subagentRetention, subagentCompactionHardening, nativePermissions, subagentTimeouts, subagentBudgets, subagentLongHorizonBudgets and subagentTranscriptDisplay.
- Production Vite build passed with the existing chunk-size warning. Changed backend modules passed syntax checks; `git diff --check` passed.
- Additional checks still failed in subagentCompletionReliability (web-answer clipping expectation), subagentModelSelection (three existing model/lane cases), subagentSession (loopback end-to-end fixture), subagentDispatchConcurrency (interrupt/resume without initialized settings), childAgentLoop (missing database setup and restricted loopback), and subagentTranscript (two existing activity expectations). The same assertion identities were reproduced by loading the checkpoint versions of changed backend modules through a temporary module loader; the working tree was never reset. The changed parent-protocol expectation in subagentModelSelection was updated to assert the new profile contract, leaving its three baseline failures unchanged.
- No Continuum restart, loaded-model run, live sandbox/network acceptance, or Electron visual acceptance was performed. No commit or push was made for this implementation.
