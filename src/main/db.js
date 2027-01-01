'use strict';

const { app } = require('electron');
const Database = require('better-sqlite3');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const { searchMessages } = require('./messageSearch');
const { searchMemoryDatabase } = require('./memorySearchCore');

let database = null;

const PLAN_STEPS_SCHEMA = `
  CREATE TABLE IF NOT EXISTS workspace_plan_steps (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    position INTEGER NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'blocked', 'skipped')),
    note TEXT NOT NULL DEFAULT '',
    crew_task_ids TEXT NOT NULL DEFAULT 'null',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_plan_steps_session ON workspace_plan_steps(session_id, position, id);
`;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS tool_approval_requests (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    payload TEXT NOT NULL, status TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS tool_approval_session ON tool_approval_requests(session_id, status);
  CREATE TABLE IF NOT EXISTS crews (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
    objective TEXT NOT NULL, coordination_revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS crew_runs (
    id TEXT PRIMARY KEY, crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
    status TEXT NOT NULL, tool_calls INTEGER NOT NULL DEFAULT 0, max_tool_calls INTEGER
  );
  CREATE TABLE IF NOT EXISTS crew_board_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT, crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
    author TEXT NOT NULL, body TEXT NOT NULL, edited_by_lead INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS crew_task_proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT, crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
    author TEXT NOT NULL, description TEXT NOT NULL, plan_step_id INTEGER,
    dependencies TEXT NOT NULL DEFAULT '[]', write_scope TEXT NOT NULL DEFAULT '[]',
    checks TEXT NOT NULL DEFAULT '[]', repair_limit INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending', task_id TEXT, note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS crew_board_by_crew ON crew_board_entries(crew_id,id);
  CREATE INDEX IF NOT EXISTS crew_proposals_by_crew ON crew_task_proposals(crew_id,id);
  CREATE TABLE IF NOT EXISTS crew_member_sessions (
    crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE, name TEXT NOT NULL,
    child_session_id TEXT NOT NULL, PRIMARY KEY(crew_id,name)
  );
  CREATE TABLE IF NOT EXISTS crew_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL, sender TEXT NOT NULL, recipient TEXT NOT NULL, body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued', result TEXT, reply_to INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS crew_dispatches (
    task_id TEXT PRIMARY KEY REFERENCES crew_tasks(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL, member TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued'
  );
  CREATE TABLE IF NOT EXISTS crew_assignment_outcomes (
    task_id TEXT PRIMARY KEY REFERENCES crew_tasks(id) ON DELETE CASCADE,
    outcome TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS workspace_plan_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, task_id TEXT, detail TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS plan_events_by_session ON workspace_plan_events(session_id,id);
  CREATE TABLE IF NOT EXISTS crew_members (
    crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE, name TEXT NOT NULL,
    profile TEXT NOT NULL, role_config TEXT, retired INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(crew_id,name)
  );
  CREATE TABLE IF NOT EXISTS crew_tasks (
    id TEXT PRIMARY KEY, crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
    description TEXT NOT NULL, dependencies TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','blocked','completed')),
    owner TEXT, child_session_id TEXT, result TEXT, evidence TEXT NOT NULL DEFAULT '',
    plan_step_id INTEGER, member_status TEXT, member_note TEXT NOT NULL DEFAULT '',
    write_scope TEXT NOT NULL DEFAULT '[]', auto_complete INTEGER NOT NULL DEFAULT 0,
    budget TEXT NOT NULL DEFAULT '{}', budget_usage TEXT NOT NULL DEFAULT '{}', priority INTEGER NOT NULL DEFAULT 0, assignment_key TEXT,
    FOREIGN KEY(crew_id,owner) REFERENCES crew_members(crew_id,name)
  );
  CREATE TABLE IF NOT EXISTS crew_workspaces (
    task_id TEXT PRIMARY KEY REFERENCES crew_tasks(id) ON DELETE CASCADE,
    source_root TEXT NOT NULL, root_path TEXT NOT NULL, manifest TEXT NOT NULL,
    dependencies TEXT NOT NULL DEFAULT '[]', warnings TEXT NOT NULL DEFAULT '[]',
    state TEXT NOT NULL, byte_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS crew_checkpoints (
    id INTEGER PRIMARY KEY AUTOINCREMENT, crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL, task_id TEXT NOT NULL, checkpoint_id INTEGER NOT NULL UNIQUE,
    root TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'prepared', post_state TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS crew_checkpoints_run ON crew_checkpoints(crew_id,run_id,id);
  CREATE TABLE IF NOT EXISTS crew_restore_points (
    crew_id TEXT NOT NULL REFERENCES crews(id) ON DELETE CASCADE, run_id TEXT NOT NULL,
    checkpoint_id INTEGER NOT NULL, signature TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'available',
    PRIMARY KEY(crew_id,run_id)
  );
  CREATE TABLE IF NOT EXISTS crew_quality (
    task_id TEXT PRIMARY KEY REFERENCES crew_tasks(id) ON DELETE CASCADE,
    checks TEXT NOT NULL DEFAULT '[]', retry_limit INTEGER NOT NULL DEFAULT 1,
    attempt INTEGER NOT NULL DEFAULT 0, review_required INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL, run_id TEXT, handoff TEXT, review TEXT, feedback TEXT, fingerprint TEXT,
    records TEXT NOT NULL DEFAULT '[]', changed_paths TEXT NOT NULL DEFAULT '[]',
    diff TEXT NOT NULL DEFAULT '', reviewer_child_id TEXT, check_child_id TEXT
  );
  -- Content-free deletion markers prevent stale renderer requests from reusing an ID.
  CREATE TABLE IF NOT EXISTS deleted_sessions (id TEXT PRIMARY KEY NOT NULL);
  CREATE TABLE IF NOT EXISTS background_commands (command_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, workspace TEXT NOT NULL, record TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS project_rules (
    id TEXT PRIMARY KEY NOT NULL,
    category TEXT NOT NULL,
    content TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS permanent_memories (
    id INTEGER PRIMARY KEY,
    category TEXT NOT NULL,
    content TEXT NOT NULL,
    scope TEXT NOT NULL DEFAULT 'global',
    always_inject INTEGER NOT NULL DEFAULT 0 CHECK (always_inject IN (0, 1)),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    superseded_by INTEGER REFERENCES permanent_memories(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS memory_origins (
    memory_id INTEGER NOT NULL REFERENCES permanent_memories(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
    PRIMARY KEY(memory_id, session_id, message_id)
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
    content, category, content='permanent_memories', content_rowid='id'
  );

  CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON permanent_memories BEGIN
    INSERT INTO memory_fts(rowid, content, category)
    VALUES (new.id, new.content, new.category);
  END;

  CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON permanent_memories BEGIN
    INSERT INTO memory_fts(memory_fts, rowid, content, category)
    VALUES ('delete', old.id, old.content, old.category);
  END;

  CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON permanent_memories BEGIN
    INSERT INTO memory_fts(memory_fts, rowid, content, category)
    VALUES ('delete', old.id, old.content, old.category);
    INSERT INTO memory_fts(rowid, content, category)
    VALUES (new.id, new.content, new.category);
  END;

  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    system_prompt TEXT NOT NULL,
    avatar_url TEXT,
    model_id TEXT,
    sampling_params TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT,
    description TEXT,
    custom_instructions TEXT,
    root_path TEXT UNIQUE,
    enabled_skills TEXT NOT NULL DEFAULT '[]',
    is_pinned INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS project_files (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    file_path TEXT,
    file_name TEXT,
    content TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_project_files_project ON project_files(project_id);

  CREATE TABLE IF NOT EXISTS chat_tool_selections (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    selections_json TEXT NOT NULL,
    PRIMARY KEY(session_id, kind)
  );
  CREATE TABLE IF NOT EXISTS chat_tool_rules (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    project_id TEXT,
    tool TEXT NOT NULL,
    rule_key TEXT NOT NULL,
    label TEXT NOT NULL,
    use_count INTEGER NOT NULL DEFAULT 0,
    last_used_at TEXT,
    UNIQUE(session_id, rule_key)
  );
  CREATE TRIGGER IF NOT EXISTS chat_tool_rules_cap BEFORE INSERT ON chat_tool_rules
    WHEN (SELECT COUNT(*) FROM chat_tool_rules WHERE session_id = NEW.session_id) >= 200
    AND NOT EXISTS (SELECT 1 FROM chat_tool_rules WHERE session_id = NEW.session_id AND rule_key = NEW.rule_key)
    BEGIN SELECT RAISE(ABORT, 'Chat tool rule limit (200) reached.'); END;
  CREATE TABLE IF NOT EXISTS project_tool_rules (
    id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    tool TEXT NOT NULL,
    rule_key TEXT NOT NULL,
    label TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at TEXT,
    use_count INTEGER NOT NULL DEFAULT 0,
    created_by_session TEXT,
    UNIQUE(project_id, rule_key)
  );
  CREATE TRIGGER IF NOT EXISTS project_tool_rules_cap BEFORE INSERT ON project_tool_rules
    WHEN (SELECT COUNT(*) FROM project_tool_rules WHERE project_id = NEW.project_id) >= 200
    BEGIN SELECT RAISE(ABORT, 'Project tool rule limit (200) reached.'); END;
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT,
    model_id TEXT,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    sampling_params TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_active_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    is_compressing INTEGER NOT NULL DEFAULT 0 CHECK (is_compressing IN (0, 1))
  );

  CREATE TABLE IF NOT EXISTS signed_image_links (
    id TEXT NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    ciphertext BLOB NOT NULL,
    PRIMARY KEY(id, session_id)
  );
  CREATE INDEX IF NOT EXISTS signed_image_owner ON signed_image_links(session_id);

  CREATE TRIGGER IF NOT EXISTS sessions_no_resurrection BEFORE INSERT ON sessions
    WHEN EXISTS (SELECT 1 FROM deleted_sessions WHERE id = NEW.id)
    BEGIN SELECT RAISE(ABORT, 'Conversation was permanently deleted.'); END;
  CREATE TABLE IF NOT EXISTS conversation_compactions (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    state_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS compaction_generations (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    estimated_input_tokens INTEGER NOT NULL,
    reserved_output_tokens INTEGER NOT NULL,
    usage_json TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS token_usage (
    turn_id TEXT PRIMARY KEY,
    chat_id TEXT,
    project_id TEXT,
    timestamp TEXT NOT NULL,
    prompt_tokens INTEGER NOT NULL CHECK(prompt_tokens >= 0),
    completion_tokens INTEGER NOT NULL CHECK(completion_tokens >= 0),
    -- Nullable cache/derived counters: NULL means the provider did not report
    -- the field. A measured zero is stored as 0 and is distinct from NULL.
    uncached_input_tokens INTEGER CHECK(uncached_input_tokens IS NULL OR uncached_input_tokens >= 0),
    cache_read_tokens INTEGER CHECK(cache_read_tokens IS NULL OR cache_read_tokens >= 0),
    cache_creation_tokens INTEGER CHECK(cache_creation_tokens IS NULL OR cache_creation_tokens >= 0),
    reasoning_tokens INTEGER CHECK(reasoning_tokens IS NULL OR reasoning_tokens >= 0),
    visible_output_tokens INTEGER CHECK(visible_output_tokens IS NULL OR visible_output_tokens >= 0),
    input_source TEXT,
    cache_read_source TEXT,
    cache_write_source TEXT,
    cache_read_coverage TEXT,
    cache_write_coverage TEXT,
    usage_coverage TEXT,
    model_id TEXT,
    provider TEXT,
    -- Phase 2.0C-3 cost evidence. Every column is nullable: NULL means the
    -- turn's cost is unknown, never a fabricated zero. cost_completeness
    -- distinguishes a fully measured estimate from a subtotal, an unknown
    -- price, and a local model's "not applicable" (no cloud charge exists).
    cost_total REAL, cost_currency TEXT, cost_status TEXT, cost_completeness TEXT,
    cost_source TEXT, cost_version TEXT, cost_timestamp TEXT,
    cost_uncached_input REAL, cost_cache_read REAL, cost_cache_write REAL,
    cost_cache_write_1h REAL, cost_output REAL, cost_reasoning REAL,
    cost_cache_savings REAL, cost_provider_reported REAL, cost_breakdown TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_token_usage_time ON token_usage(timestamp);
  CREATE INDEX IF NOT EXISTS idx_token_usage_project_time ON token_usage(project_id, timestamp);

  -- Sub-agent run history: one row per spawned child, upserted at every
  -- terminal settlement (complete/fail/cancel/interrupt), so resumed turns
  -- update the same row. Observability only: inputs, bounded outputs,
  -- thoughts, tools used, and run metadata. Never read back by inference.
  CREATE TABLE IF NOT EXISTS subagent_runs (
    child_session_id TEXT PRIMARY KEY,
    parent_session_id TEXT,
    parent_tool_call_id TEXT,
    kind TEXT,
    agent_name TEXT,
    model TEXT,
    provider TEXT,
    provider_id TEXT,
    status TEXT NOT NULL,
    stop_reason TEXT,
    cost_total REAL, cost_currency TEXT, cost_status TEXT, cost_completeness TEXT,
    cost_source TEXT, cost_version TEXT, cost_timestamp TEXT,
    cost_uncached_input REAL, cost_cache_read REAL, cost_cache_write REAL,
    cost_cache_write_1h REAL, cost_output REAL, cost_reasoning REAL,
    cost_cache_savings REAL, cost_provider_reported REAL, cost_breakdown TEXT,
    accounting_json TEXT,
    raw_turns_json TEXT,
    context_json TEXT,
    compaction_json TEXT,
    budget_json TEXT,
    continuation_json TEXT,
    attempt_count INTEGER,
    task_text TEXT,
    output_text TEXT,
    error_text TEXT,
    thoughts_text TEXT,
    tools_json TEXT NOT NULL DEFAULT '[]',
    turns_json TEXT NOT NULL DEFAULT '[]',
    total_tokens INTEGER,
    duration_ms INTEGER,
    created_at TEXT,
    started_at TEXT,
    completed_at TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_subagent_runs_parent ON subagent_runs(parent_session_id);
  CREATE INDEX IF NOT EXISTS idx_subagent_runs_status ON subagent_runs(status);

  CREATE TABLE IF NOT EXISTS chat_folders (
    name TEXT PRIMARY KEY NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    parent_id INTEGER REFERENCES messages(id),
    variant_index INTEGER NOT NULL DEFAULT 0,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'completed',
    stop_reason TEXT,
    estimated_tokens INTEGER NOT NULL DEFAULT 0,
    stats TEXT,
    tool_calls TEXT,
    thinking_text TEXT,
    thinking_duration REAL,
    model_name TEXT,
    model_id TEXT,
    agent_name TEXT,
    -- Phase 2.1: the main-agent run that produced this reply. Steering rows
    -- share this id, so delivered instructions can be shown with the reply
    -- without ever inserting them into the conversation transcript.
    run_id TEXT,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    is_summarized BOOLEAN NOT NULL DEFAULT 0 CHECK (is_summarized IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  -- Rewinds affect only the prompt assembled for inference. These rows record
  -- when that happened; messages.execution_steps retains every original step.
  CREATE TABLE IF NOT EXISTS context_rewinds (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    start_turn_index INTEGER NOT NULL,
    end_turn_index INTEGER NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_context_rewinds_session ON context_rewinds(session_id, id);

  -- Phase 2.1 live agent steering: one row per instruction targeting one
  -- active main-agent run. Deliberately separate from the messages table so a
  -- steering instruction can never be mistaken for a new conversation turn,
  -- inserted into the active branch, or replayed by ordinary prompt construction.
  -- claimed is an additive state: the row was selected for a request whose
  -- transport has not confirmed acceptance yet. Startup reconciliation turns
  -- any surviving queued/claimed row into undelivered (ambiguous, never lost).
  CREATE TABLE IF NOT EXISTS run_steering_messages (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    run_id TEXT NOT NULL,
    content TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('queued', 'claimed', 'delivered', 'undelivered', 'cancelled')),
    idempotency_key TEXT,
    created_at TEXT NOT NULL,
    claimed_at TEXT,
    delivered_at TEXT,
    delivery_request_id TEXT,
    failure_reason TEXT,
    UNIQUE(session_id, idempotency_key)
  );
  CREATE INDEX IF NOT EXISTS idx_steering_session ON run_steering_messages(session_id);
  CREATE INDEX IF NOT EXISTS idx_steering_run_state ON run_steering_messages(session_id, run_id, state);

  CREATE TABLE IF NOT EXISTS message_attachments (
    id INTEGER PRIMARY KEY,
    message_id INTEGER NOT NULL REFERENCES messages(id),
    file_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    estimated_tokens INTEGER NOT NULL DEFAULT 0
  );
  -- Covers per-message attachment reads (loadSession, transcript loads);
  -- without it every message pays a full table scan.
  CREATE INDEX IF NOT EXISTS idx_message_attachments_message
    ON message_attachments(message_id, id);

  -- Opaque read references have the lifetime of one attachment row. Cascading
  -- deletion prevents SQLite row-ID reuse from resurrecting a detached grant.
  CREATE TABLE IF NOT EXISTS attachment_read_refs (
    attachment_id INTEGER PRIMARY KEY REFERENCES message_attachments(id) ON DELETE CASCADE,
    reference TEXT NOT NULL UNIQUE
  );

  DROP TABLE IF EXISTS checklist_state;

  CREATE TABLE IF NOT EXISTS session_summaries (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    summary_text TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  -- Workspace task briefs: verbatim copies of Workspace user requirements,
  -- independent of the source message rows and the rolling summary. Rows are
  -- append-only; edits insert a revision row that supersedes (never updates)
  -- the prior row. Explicit message deletion removes dependent briefs before
  -- deleting the source, including on databases with legacy SET NULL keys.
  CREATE TABLE IF NOT EXISTS workspace_task_briefs (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'instruction' CHECK (kind IN ('original', 'instruction', 'revision')),
    content_text TEXT NOT NULL,
    attachments_json TEXT NOT NULL DEFAULT '[]',
    supersedes_id INTEGER REFERENCES workspace_task_briefs(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_task_briefs_session ON workspace_task_briefs(session_id, id);
  CREATE INDEX IF NOT EXISTS idx_task_briefs_message ON workspace_task_briefs(message_id);

  -- C6-B host-authored lifecycle facts; never written by model classification.
  CREATE TABLE IF NOT EXISTS workspace_brief_lifecycle (
    brief_id INTEGER PRIMARY KEY REFERENCES workspace_task_briefs(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK (state IN ('active','persistent','completed','superseded')),
    source_message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    dependencies_json TEXT NOT NULL DEFAULT '[]'
  );
  CREATE INDEX IF NOT EXISTS idx_brief_lifecycle_session ON workspace_brief_lifecycle(session_id);

  -- Workspace turn digests: small deterministic work records built from a
  -- turn's persisted tool events (see src/main/turnDigest.js), attached to
  -- the user request that triggered the turn. digest_json carries the full
  -- versioned structured digest (source of truth; rendered text is derived).
  -- Rows are append-only per turn; rebuilding a turn upserts by
  -- (session_id, assistant_message_id), never duplicating. brief_id may be
  -- null for turns without an applicable brief. Assistant-message deletion
  -- cascades via the messages_digest_cascade trigger below; session
  -- deletion via the sessions trigger.
  CREATE TABLE IF NOT EXISTS workspace_turn_digests (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    assistant_message_id INTEGER NOT NULL REFERENCES messages(id),
    user_message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    brief_id INTEGER REFERENCES workspace_task_briefs(id) ON DELETE SET NULL,
    turn_seq INTEGER NOT NULL,
    partial INTEGER NOT NULL DEFAULT 0 CHECK (partial IN (0, 1)),
    digest_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(session_id, assistant_message_id)
  );
  CREATE INDEX IF NOT EXISTS idx_turn_digests_session ON workspace_turn_digests(session_id, id);
  CREATE INDEX IF NOT EXISTS idx_turn_digests_brief ON workspace_turn_digests(brief_id);

  -- Workspace checkpoints: versioned, evidence-bound task state for resuming
  -- long coding tasks after compression. One row per compression that
  -- archived Workspace history; only the latest row per session has status
  -- 'current' (prior rows are 'superseded' but retained as audit history).
  -- Each row binds the history snapshot it was built from (active leaf,
  -- archived message ids, evidence fingerprint), the applicable task-brief
  -- identity, and the summary version/content it complements. Staleness is
  -- derived at read time by comparing these bindings to live state.
  CREATE TABLE IF NOT EXISTS workspace_checkpoints (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id),
    status TEXT NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'superseded')),
    model_id TEXT,
    checkpoint_json TEXT NOT NULL,
    summary_id INTEGER REFERENCES session_summaries(id) ON DELETE SET NULL,
    summary_text TEXT NOT NULL DEFAULT '',
    brief_identity TEXT NOT NULL DEFAULT '',
    active_leaf_id INTEGER,
    archived_ids_json TEXT NOT NULL DEFAULT '[]',
    evidence_fingerprint TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_checkpoints_session ON workspace_checkpoints(session_id, status, id);

  -- Workspace plans: one durable, session-owned plan per Workspace task, with
  -- ordered steps whose ids stay stable for the life of the plan. The plan
  -- records intended work and reported progress only; it is never evidence
  -- that a step succeeded. Every step write is scoped by session_id, so two
  -- tasks can never collide even if a model reuses a local step number.
  -- Compaction reads this state but never writes it.
  CREATE TABLE IF NOT EXISTS workspace_plans (
    session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(id),
    objective TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS workspace_plan_step_ids (id INTEGER PRIMARY KEY AUTOINCREMENT);

  CREATE TABLE IF NOT EXISTS workspace_plan_history (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    snapshot TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (session_id, revision)
  );

  ${PLAN_STEPS_SCHEMA}

  CREATE TABLE IF NOT EXISTS document_chunks (
    id INTEGER PRIMARY KEY,
    file_name TEXT NOT NULL,
    file_path TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    embedding_model TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    chunk_text TEXT NOT NULL,
    embedding_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(file_path, embedding_model, chunk_index)
  );
  CREATE INDEX IF NOT EXISTS idx_document_chunks_scope ON document_chunks(file_path, embedding_model);

  CREATE TABLE IF NOT EXISTS calendar_entries (
    id TEXT PRIMARY KEY NOT NULL,
    data TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS model_load_configs (
    model_id TEXT PRIMARY KEY NOT NULL,
    config_json TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS model_configs (
    model_id TEXT PRIMARY KEY NOT NULL,
    context_window INTEGER NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_messages_session
    ON messages(session_id, created_at);

  -- Background scheduled tasks. Definitions are the durable source of truth;
  -- recurrence, model policy and catch-up policy are JSON so v1 can grow
  -- without a table rebuild. next_run_at is a UTC epoch millisecond value and
  -- is nullable because a fired one-time task has no next occurrence.
  CREATE TABLE IF NOT EXISTS scheduled_tasks (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    schedule_json TEXT NOT NULL,
    timezone TEXT NOT NULL,
    model_json TEXT NOT NULL,
    fallback_json TEXT,
    missed_policy_json TEXT NOT NULL,
    permission_mode TEXT NOT NULL DEFAULT 'read_only',
    budget_json TEXT,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    archived_at INTEGER,
    revision INTEGER NOT NULL DEFAULT 1,
    creation_key TEXT,
    snoozed_for INTEGER,
    next_run_at INTEGER,
    last_run_at INTEGER,
    last_status TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_next
    ON scheduled_tasks(enabled, next_run_at);

  -- One row per attempted occurrence. task_id deliberately has no foreign key
  -- cascade: deleting a task must never erase its execution history. The
  -- unique (task_id, scheduled_for) key is the idempotency guard for an
  -- occurrence; a manual run reserves a unique synthetic slot.
  CREATE TABLE IF NOT EXISTS scheduled_task_runs (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL,
    session_id TEXT,
    scheduled_for INTEGER NOT NULL,
    trigger TEXT NOT NULL DEFAULT 'schedule',
    status TEXT NOT NULL,
    claimed_at INTEGER,
    started_at INTEGER,
    finished_at INTEGER,
    failure_reason TEXT,
    model_json TEXT,
    fallback_used INTEGER NOT NULL DEFAULT 0 CHECK (fallback_used IN (0, 1)),
    usage_json TEXT,
    deferred_until INTEGER,
    task_snapshot_json TEXT,
    source_run_id TEXT,
    context_json TEXT,
    retry_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(task_id, scheduled_for)
  );
  CREATE INDEX IF NOT EXISTS idx_scheduled_runs_task
    ON scheduled_task_runs(task_id, scheduled_for DESC);
  CREATE INDEX IF NOT EXISTS idx_scheduled_runs_status
    ON scheduled_task_runs(status, scheduled_for);
  CREATE INDEX IF NOT EXISTS idx_scheduled_runs_session
    ON scheduled_task_runs(session_id);
`;

/** Initialize after app.whenReady(); returns the shared database connection. */
function initDatabase(directory = require("./configStore").getConfig().appDataDirectory) {
  if (database?.open) return database;
  if (!app.isReady()) {
    throw new Error('initDatabase() must be called after app.whenReady().');
  }

  mkdirSync(directory, { recursive: true });
  const connection = new Database(path.join(directory, 'memory_palace.db'));

  try {
    connection.pragma('journal_mode = WAL');
    connection.pragma('synchronous = FULL');
    connection.pragma('secure_delete = ON');
    connection.pragma('foreign_keys = ON');
    connection.pragma('busy_timeout = 5000');
    connection.transaction(() => {
      connection.exec(SCHEMA);
      if (!connection.pragma('table_info(crew_messages)').some(column => column.name === 'reply_to'))
        connection.exec('ALTER TABLE crew_messages ADD COLUMN reply_to INTEGER');
      if (!connection.pragma('table_info(crew_tasks)').some(column => column.name === 'assignment_key'))
        connection.exec('ALTER TABLE crew_tasks ADD COLUMN assignment_key TEXT');
      if (!connection.pragma('table_info(workspace_plans)').some(column => column.name === 'requirement_state'))
        connection.exec("ALTER TABLE workspace_plans ADD COLUMN requirement_state TEXT NOT NULL DEFAULT '{}' ");
      if (!connection.pragma('table_info(workspace_plan_steps)').some(column => column.name === 'crew_task_ids'))
        connection.exec("ALTER TABLE workspace_plan_steps ADD COLUMN crew_task_ids TEXT NOT NULL DEFAULT 'null'");
      // SQLite requires rebuilding the table to widen the status CHECK.
      const stepSchema = connection.prepare("SELECT sql FROM sqlite_master WHERE name='workspace_plan_steps'").get();
      if (!stepSchema.sql.includes("'skipped'")) {
        const columns = 'id, session_id, position, description, status, note, crew_task_ids, created_at, updated_at';
        connection.exec(`
          CREATE TEMP TABLE saved_plan_steps AS SELECT ${columns} FROM workspace_plan_steps;
          DROP TABLE workspace_plan_steps;
          ${PLAN_STEPS_SCHEMA}
          INSERT INTO workspace_plan_steps (${columns}) SELECT ${columns} FROM saved_plan_steps;
          DROP TABLE temp.saved_plan_steps;
        `);
      }
      for (const [column, type] of Object.entries({ plan_step_id: 'INTEGER', member_status: 'TEXT', member_note: "TEXT NOT NULL DEFAULT ''", write_scope: "TEXT NOT NULL DEFAULT '[]'", auto_complete: 'INTEGER NOT NULL DEFAULT 0',budget:"TEXT NOT NULL DEFAULT '{}'",budget_usage:"TEXT NOT NULL DEFAULT '{}'",priority:'INTEGER NOT NULL DEFAULT 0' })) {
        if (!connection.pragma('table_info(crew_tasks)').some(entry => entry.name === column))
          connection.exec(`ALTER TABLE crew_tasks ADD COLUMN ${column} ${type}`);
      }
      if (!connection.pragma('table_info(crews)').some(entry => entry.name === 'coordination_revision')) connection.exec('ALTER TABLE crews ADD COLUMN coordination_revision INTEGER NOT NULL DEFAULT 0');
      for(const [column,type] of Object.entries({role_config:'TEXT',retired:'INTEGER NOT NULL DEFAULT 0'}))if(!connection.pragma('table_info(crew_members)').some(entry=>entry.name===column))connection.exec(`ALTER TABLE crew_members ADD COLUMN ${column} ${type}`);
      if (!connection.pragma('table_info(crew_quality)').some(entry => entry.name === 'run_id')) connection.exec('ALTER TABLE crew_quality ADD COLUMN run_id TEXT');
      connection.exec("INSERT OR IGNORE INTO crew_quality(task_id,review_required,state) SELECT t.id,1,'stale' FROM crew_tasks t JOIN crew_members m ON m.crew_id=t.crew_id AND m.name=t.owner WHERE m.profile='workspace_worker' AND t.status<>'completed'");
      if (!connection.pragma('table_info(crew_workspaces)').some(entry => entry.name === 'byte_count')) connection.exec('ALTER TABLE crew_workspaces ADD COLUMN byte_count INTEGER NOT NULL DEFAULT 0');
      // Remove only the retired chat search index. Message and permanent-memory
      // tables, the permanent-memory FTS index, and all other triggers remain.
      connection.exec(`DROP TRIGGER IF EXISTS messages_ai;
        DROP TRIGGER IF EXISTS messages_ad;
        DROP TRIGGER IF EXISTS messages_au;
        DROP TABLE IF EXISTS chat_fts;`);
      for (const column of ['stop_reason', 'accounting_json', 'raw_turns_json', 'context_json', 'compaction_json', 'budget_json', 'continuation_json']) {
        if (!connection.pragma('table_info(subagent_runs)').some(entry => entry.name === column)) {
          connection.exec(`ALTER TABLE subagent_runs ADD COLUMN ${column} TEXT`);
        }
      }
      if (!connection.pragma('table_info(subagent_runs)').some(entry => entry.name === 'attempt_count')) {
        connection.exec('ALTER TABLE subagent_runs ADD COLUMN attempt_count INTEGER');
      }
      // Cache-aware token history (Phase 2.0C-1). Additive only: legacy rows
      // keep NULL cache fields, which the history query labels unavailable
      // instead of backfilling a measured zero. No table rebuild or rewrite.
      const tokenUsageColumns = new Set(connection.pragma('table_info(token_usage)').map(column => column.name));
      for (const [name, type] of Object.entries({
        uncached_input_tokens: 'INTEGER', cache_read_tokens: 'INTEGER', cache_creation_tokens: 'INTEGER',
        reasoning_tokens: 'INTEGER', visible_output_tokens: 'INTEGER',
        input_source: 'TEXT', cache_read_source: 'TEXT', cache_write_source: 'TEXT',
        cache_read_coverage: 'TEXT', cache_write_coverage: 'TEXT', usage_coverage: 'TEXT',
        model_id: 'TEXT', provider: 'TEXT',
      })) {
        if (!tokenUsageColumns.has(name)) connection.exec(`ALTER TABLE token_usage ADD COLUMN ${name} ${type}`);
      }
      connection.exec('CREATE INDEX IF NOT EXISTS idx_token_usage_model_time ON token_usage(model_id, timestamp)');
      // Phase 2.0D dashboard filters: provider/workspace filters are additive
      // read paths over the same table. Indexes only; no rows are rewritten.
      connection.exec('CREATE INDEX IF NOT EXISTS idx_token_usage_provider_time ON token_usage(provider, timestamp)');
      connection.exec('CREATE INDEX IF NOT EXISTS idx_token_usage_chat_time ON token_usage(chat_id, timestamp)');
      // Phase 2.0C-3 cloud cost evidence. Additive only: legacy rows keep NULL
      // cost columns, which the history labels unknown/unavailable instead of a
      // fabricated zero. Existing rows are never rewritten or recalculated.
      for (const [name, type] of Object.entries({
        cost_total: 'REAL', cost_currency: 'TEXT', cost_status: 'TEXT', cost_completeness: 'TEXT',
        cost_source: 'TEXT', cost_version: 'TEXT', cost_timestamp: 'TEXT',
        cost_uncached_input: 'REAL', cost_cache_read: 'REAL', cost_cache_write: 'REAL',
        cost_cache_write_1h: 'REAL', cost_output: 'REAL', cost_reasoning: 'REAL',
        cost_cache_savings: 'REAL', cost_provider_reported: 'REAL', cost_breakdown: 'TEXT',
      })) {
        if (!tokenUsageColumns.has(name)) connection.exec(`ALTER TABLE token_usage ADD COLUMN ${name} ${type}`);
      }
      const subagentColumns = new Set(connection.pragma('table_info(subagent_runs)').map(column => column.name));
      for (const [name, type] of Object.entries({
        provider_id: 'TEXT', cost_total: 'REAL', cost_currency: 'TEXT', cost_status: 'TEXT',
        cost_completeness: 'TEXT', cost_source: 'TEXT', cost_version: 'TEXT', cost_timestamp: 'TEXT',
        cost_uncached_input: 'REAL', cost_cache_read: 'REAL', cost_cache_write: 'REAL',
        cost_cache_write_1h: 'REAL', cost_output: 'REAL', cost_reasoning: 'REAL',
        cost_cache_savings: 'REAL', cost_provider_reported: 'REAL', cost_breakdown: 'TEXT',
      })) {
        if (!subagentColumns.has(name)) connection.exec(`ALTER TABLE subagent_runs ADD COLUMN ${name} ${type}`);
      }
      require('./sessionCosts').install(connection);
      connection.exec('CREATE INDEX IF NOT EXISTS idx_subagent_runs_parent_time ON subagent_runs(parent_session_id, completed_at)');
      connection.exec('CREATE INDEX IF NOT EXISTS idx_subagent_runs_completed_at ON subagent_runs(completed_at)');
      // Scheduled-task tables are new, but keep this migration additive so a
      // database created by an earlier draft of the feature still opens.
      const scheduledTaskColumns = new Set(connection.pragma('table_info(scheduled_tasks)').map(column => column.name));
      for (const [name, type] of Object.entries({
        schedule_json: 'TEXT', timezone: 'TEXT', model_json: 'TEXT', fallback_json: 'TEXT',
        missed_policy_json: 'TEXT', permission_mode: "TEXT NOT NULL DEFAULT 'read_only'", budget_json: 'TEXT',
        enabled: 'INTEGER NOT NULL DEFAULT 1', next_run_at: 'INTEGER', last_run_at: 'INTEGER',
        last_status: 'TEXT', created_at: 'INTEGER', updated_at: 'INTEGER',
        show_chat_date: "INTEGER NOT NULL DEFAULT 0", chat_mode: "TEXT NOT NULL DEFAULT 'new'", shared_session_id: 'TEXT', file_checkpoint_json: 'TEXT', completion_count: 'INTEGER NOT NULL DEFAULT 0', archived_at: 'INTEGER', revision: 'INTEGER NOT NULL DEFAULT 1', creation_key: 'TEXT', snoozed_for: 'INTEGER',
      })) {
        if (!scheduledTaskColumns.has(name)) connection.exec(`ALTER TABLE scheduled_tasks ADD COLUMN ${name} ${type}`);
      }
      const scheduledRunColumns = new Set(connection.pragma('table_info(scheduled_task_runs)').map(column => column.name));
      for (const [name, type] of Object.entries({
        trigger: "TEXT NOT NULL DEFAULT 'schedule'", status: 'TEXT', claimed_at: 'INTEGER',
        started_at: 'INTEGER', finished_at: 'INTEGER', failure_reason: 'TEXT', model_json: 'TEXT',
        fallback_used: 'INTEGER NOT NULL DEFAULT 0', usage_json: 'TEXT', deferred_until: 'INTEGER',
        created_at: 'INTEGER', updated_at: 'INTEGER', session_id: 'TEXT',
        task_snapshot_json: 'TEXT', source_run_id: 'TEXT', context_json: 'TEXT', retry_count: 'INTEGER NOT NULL DEFAULT 0',
      })) {
        if (!scheduledRunColumns.has(name)) connection.exec(`ALTER TABLE scheduled_task_runs ADD COLUMN ${name} ${type}`);
      }
      connection.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_creation_key ON scheduled_tasks(creation_key) WHERE creation_key IS NOT NULL');
      connection.exec('CREATE TABLE IF NOT EXISTS scheduled_task_changes (id INTEGER PRIMARY KEY, task_id TEXT NOT NULL, action TEXT NOT NULL, source TEXT NOT NULL, before_json TEXT, after_json TEXT, created_at INTEGER NOT NULL)');
      connection.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_runs_source ON scheduled_task_runs(task_id, source_run_id) WHERE source_run_id IS NOT NULL');
      // Adopt latest-only recovery for existing automatic catch-up tasks. Keep
      // an explicit skip preference. This migration runs once per database.
      connection.exec('CREATE TABLE IF NOT EXISTS scheduler_migrations (id TEXT PRIMARY KEY)');
      if (!connection.prepare('SELECT 1 FROM scheduler_migrations WHERE id = ?').get('latest-recovery-v1')) {
        connection.transaction(() => {
          const rows = connection.prepare('SELECT id, missed_policy_json FROM scheduled_tasks').all();
          for (const row of rows) {
            try {
              const policy = JSON.parse(row.missed_policy_json);
              if (policy.policy !== 'skip') {
                policy.policy = 'until_next';
                connection.prepare('UPDATE scheduled_tasks SET missed_policy_json = ? WHERE id = ?').run(JSON.stringify(policy), row.id);
              }
            } catch { /* preserve malformed legacy values for validation */ }
          }
          connection.prepare('INSERT INTO scheduler_migrations(id) VALUES (?)').run('latest-recovery-v1');
        })();
      }
      connection.exec('CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_next ON scheduled_tasks(enabled, next_run_at)');
      connection.exec('CREATE INDEX IF NOT EXISTS idx_scheduled_runs_task ON scheduled_task_runs(task_id, scheduled_for DESC)');
      connection.exec('CREATE INDEX IF NOT EXISTS idx_scheduled_runs_status ON scheduled_task_runs(status, scheduled_for)');
      connection.exec('CREATE INDEX IF NOT EXISTS idx_scheduled_runs_session ON scheduled_task_runs(session_id)');
      if (!connection.pragma('table_info(projects)').some(column => column.name === 'permission_mode')) {
        connection.exec("ALTER TABLE projects ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'workspace_write' CHECK (permission_mode IN ('read_only', 'workspace_write', 'ask_approval', 'full_access'))");
      }
      if (!connection.pragma('table_info(projects)').some(column => column.name === 'enabled_skills')) {
        connection.exec("ALTER TABLE projects ADD COLUMN enabled_skills TEXT NOT NULL DEFAULT '[]'");
      }
      if (!connection.pragma('table_info(sessions)').some(column => column.name === 'project_id')) {
        connection.exec('ALTER TABLE sessions ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL');
      }
      if (!connection.pragma('table_info(sessions)').some(column => column.name === 'title_generation_state')) {
        connection.transaction(() => {
          connection.exec("ALTER TABLE sessions ADD COLUMN title_generation_state TEXT NOT NULL DEFAULT 'pending'");
          // Existing conversations must never be renamed by a later prompt.
          connection.exec("UPDATE sessions SET title_generation_state = 'locked' WHERE title IS NOT NULL OR EXISTS (SELECT 1 FROM messages WHERE session_id = sessions.id)");
        })();
      }
      connection.exec('CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id)');
      if (!connection.pragma('table_info(sessions)').some(column => column.name === 'agent_profile')) {
        connection.exec('ALTER TABLE sessions ADD COLUMN agent_profile TEXT');
      }
      if (!connection.pragma('table_info(sessions)').some(column => column.name === 'memory_settings')) {
        connection.exec('ALTER TABLE sessions ADD COLUMN memory_settings TEXT');
      }
      if (!connection.pragma('table_info(agents)').some(column => column.name === 'characteristics')) {
        connection.exec("ALTER TABLE agents ADD COLUMN characteristics TEXT NOT NULL DEFAULT '{}'");
      }
      // Seed once, so edited or deleted built-ins stay edited/deleted after restart.
      if (!connection.prepare("SELECT key FROM app_settings WHERE key = 'agents_seeded'").get()) {
        const insertAgent = connection.prepare('INSERT INTO agents(id, name, description, system_prompt, sampling_params) VALUES (?, ?, ?, ?, ?)');
        for (const agent of require('./agentDefaults')) {
          insertAgent.run(require('node:crypto').randomUUID(), agent.name, agent.description, agent.system_prompt,
            JSON.stringify({ temperature: agent.temperature, top_p: 0.9, top_k: 40, repeat_penalty: 1.1, max_tokens: -1 }));
        }
        connection.prepare("INSERT INTO app_settings(key, value_json) VALUES ('agents_seeded', 'true')").run();
      }
      const messageColumns = new Set(connection.pragma('table_info(messages)').map(column => column.name));
      if (!messageColumns.has('parent_id')) {
        connection.exec('ALTER TABLE messages ADD COLUMN parent_id INTEGER REFERENCES messages(id)');
        const previous = new Map();
        const link = connection.prepare('UPDATE messages SET parent_id = ? WHERE id = ?');
        for (const row of connection.prepare('SELECT id, session_id FROM messages ORDER BY id').all()) {
          link.run(previous.get(row.session_id) ?? null, row.id);
          previous.set(row.session_id, row.id);
        }
      }
      if (!messageColumns.has('variant_index')) connection.exec('ALTER TABLE messages ADD COLUMN variant_index INTEGER NOT NULL DEFAULT 0');
      if (!connection.pragma('table_info(sessions)').some(column => column.name === 'active_leaf_id'))
        connection.exec('ALTER TABLE sessions ADD COLUMN active_leaf_id INTEGER');
      connection.exec(`UPDATE sessions SET active_leaf_id =
        (SELECT MAX(id) FROM messages WHERE session_id = sessions.id)
        WHERE active_leaf_id IS NULL`);
      connection.exec('CREATE INDEX IF NOT EXISTS idx_messages_parent ON messages(session_id, parent_id, id)');
      if (!messageColumns.has('is_summarized')) {
        connection.exec('ALTER TABLE messages ADD COLUMN is_summarized BOOLEAN NOT NULL DEFAULT 0 CHECK (is_summarized IN (0, 1))');
        connection.exec('UPDATE messages SET is_summarized = 1 WHERE archived = 1');
      }
      // A process interruption must not leave a durable background-work lock.
      connection.exec('UPDATE sessions SET is_compressing = 0 WHERE is_compressing = 1');
      // Phase 2.1: no main-agent run survives a process restart. Pending
      // steering is retained for inspection but can never be attached to a
      // later, unrelated run, and an in-flight request is reported as
      // undelivered rather than falsely applied. The reason is intentionally
      // explicit about the ambiguity.
      connection.exec(`UPDATE run_steering_messages
        SET state = 'undelivered',
            failure_reason = 'The application closed before delivery could be confirmed.'
        WHERE state IN ('queued', 'claimed')`);
      for (const [name, type] of Object.entries({ execution_steps: 'TEXT', stats: 'TEXT', tool_calls: 'TEXT', thinking_text: 'TEXT', thinking_duration: 'REAL' })) {
        if (!messageColumns.has(name)) connection.exec(`ALTER TABLE messages ADD COLUMN ${name} ${type}`);
      }
      // Additive association for Phase 2.1 follow-up: old replies simply have no
      // run id and therefore no additional-prompts footer.
      if (!messageColumns.has('run_id')) connection.exec('ALTER TABLE messages ADD COLUMN run_id TEXT');
      if (!messageColumns.has('variants')) connection.exec('ALTER TABLE messages ADD COLUMN variants TEXT');
      if (!messageColumns.has('active_variant_index')) connection.exec('ALTER TABLE messages ADD COLUMN active_variant_index INTEGER DEFAULT 0');
      // Legacy origins are unknown; never backfill them from the current model/agent.
      for (const name of ['model_name', 'model_id', 'agent_name', 'display_name', 'agent_avatar_url']) {
        if (!messageColumns.has(name)) connection.exec(`ALTER TABLE messages ADD COLUMN ${name} TEXT`);
      }
      if (!messageColumns.has('status')) connection.exec("ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'completed'");
      if (!messageColumns.has('stop_reason')) connection.exec('ALTER TABLE messages ADD COLUMN stop_reason TEXT');
      const interruptedIds = connection.prepare("SELECT id FROM messages WHERE status = 'in_progress'").all().map(row => row.id);
      connection.exec(`UPDATE messages SET status = 'interrupted', stop_reason = 'application-restarted',
        content = content || '\n\n*[Response interrupted by application restart]*'
        WHERE status = 'in_progress'`);
      const { parseVariants, variantFromRow } = require('./messageVariants');
      const migrateVariants = connection.prepare('UPDATE messages SET variants = ?, active_variant_index = ? WHERE id = ?');
      for (const row of connection.prepare('SELECT * FROM messages').all()) {
        const variants = parseVariants(row);
        const index = Number.isSafeInteger(row.active_variant_index) && row.active_variant_index >= 0 && row.active_variant_index < variants.length ? row.active_variant_index : 0;
        if (interruptedIds.includes(row.id)) {
          const steps = require('./executionSteps').readExecutionSteps(row).map(step =>
            step.type === 'tool_call' && ['preparing', 'pending', 'running'].includes(step.status)
              ? { ...step, status: 'error', error: 'Execution interrupted by application restart.' } : step);
          row.execution_steps = JSON.stringify(steps);
          connection.prepare('UPDATE messages SET execution_steps = ? WHERE id = ?').run(row.execution_steps, row.id);
          variants[index] = variantFromRow(row);
        }
        const json = JSON.stringify(variants);
        if (json !== row.variants || index !== row.active_variant_index) migrateVariants.run(json, index, row.id);
      }
      if (!connection.pragma('table_info(sessions)').some(column => column.name === 'sampling_params')) {
        connection.exec('ALTER TABLE sessions ADD COLUMN sampling_params TEXT');
      }
      if (!connection.pragma('table_info(sessions)').some((column) => column.name === 'folder_name')) {
        connection.exec("ALTER TABLE sessions ADD COLUMN folder_name TEXT NOT NULL DEFAULT 'Uncategorized'");
      }
      if (!connection.pragma('table_info(sessions)').some(column => column.name === 'is_pinned')) {
        connection.exec('ALTER TABLE sessions ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0');
      }
      connection.exec(`INSERT OR IGNORE INTO chat_folders(name)
        SELECT DISTINCT folder_name FROM sessions WHERE folder_name <> 'Uncategorized'`);
      // Triggers also support existing databases whose foreign keys lack ON DELETE CASCADE.
      // The sessions trigger is rebuilt (not IF-NOT-EXISTS-kept) so existing
      // databases pick up task-brief cleanup on session deletion.
      connection.exec(`DROP TRIGGER IF EXISTS sessions_cascade;`);
      connection.exec(`
        CREATE TRIGGER IF NOT EXISTS sessions_cascade BEFORE DELETE ON sessions BEGIN
          INSERT OR IGNORE INTO deleted_sessions(id) VALUES (OLD.id);
          DELETE FROM background_commands WHERE session_id = OLD.id;
          DELETE FROM subagent_runs WHERE parent_session_id = OLD.id;
          DELETE FROM token_usage WHERE chat_id = OLD.id;
          DELETE FROM messages WHERE session_id = OLD.id;
          DELETE FROM session_summaries WHERE session_id = OLD.id;
          DELETE FROM workspace_task_briefs WHERE session_id = OLD.id;
          DELETE FROM workspace_checkpoints WHERE session_id = OLD.id;
          DELETE FROM workspace_turn_digests WHERE session_id = OLD.id;
          DELETE FROM workspace_plan_history WHERE session_id = OLD.id;
          DELETE FROM workspace_plan_steps WHERE session_id = OLD.id;
          DELETE FROM workspace_plans WHERE session_id = OLD.id;
          DELETE FROM run_steering_messages WHERE session_id = OLD.id;
        END;
        CREATE TRIGGER IF NOT EXISTS background_no_deleted_insert BEFORE INSERT ON background_commands
          WHEN EXISTS (SELECT 1 FROM deleted_sessions WHERE id = NEW.session_id)
          BEGIN SELECT RAISE(ABORT, 'Conversation was permanently deleted.'); END;
        CREATE TRIGGER IF NOT EXISTS child_no_deleted_insert BEFORE INSERT ON subagent_runs
          WHEN EXISTS (SELECT 1 FROM deleted_sessions WHERE id = NEW.parent_session_id)
          BEGIN SELECT RAISE(ABORT, 'Conversation was permanently deleted.'); END;
        CREATE TRIGGER IF NOT EXISTS child_no_deleted_update BEFORE UPDATE ON subagent_runs
          WHEN EXISTS (SELECT 1 FROM deleted_sessions WHERE id = NEW.parent_session_id)
          BEGIN SELECT RAISE(ABORT, 'Conversation was permanently deleted.'); END;
        CREATE TRIGGER IF NOT EXISTS usage_no_deleted_insert BEFORE INSERT ON token_usage
          WHEN EXISTS (SELECT 1 FROM deleted_sessions WHERE id = NEW.chat_id)
          BEGIN SELECT RAISE(ABORT, 'Conversation was permanently deleted.'); END;
        CREATE TRIGGER IF NOT EXISTS attachments_cascade BEFORE DELETE ON messages BEGIN
          DELETE FROM message_attachments WHERE message_id = OLD.id;
        END;
        -- Digest rows describe deleted turns: cascade them with the message
        -- so dead history can never inject into later prompts. Created
        -- unconditionally (like the triggers above) so existing databases
        -- pick it up on next open without a table rebuild. Rebuilt (not
        -- IF-NOT-EXISTS-kept) for the same reason as sessions_cascade.
        DROP TRIGGER IF EXISTS messages_digest_cascade;
        CREATE TRIGGER messages_digest_cascade BEFORE DELETE ON messages BEGIN
          DELETE FROM workspace_turn_digests WHERE assistant_message_id = OLD.id;
        END;
        CREATE INDEX IF NOT EXISTS idx_sessions_folder ON sessions(folder_name, last_active_at DESC);
      `);
    })();
    require('./legacyDataMigration').repairLegacyAttachmentPaths(connection, directory);
    require('./workspaceCompactionActivity').install(connection);
    require('./attachmentStore').install(connection);
    require('./attachmentCleanup').install(connection);
    require('./browserScreenshotFiles').migrate(connection, directory);
    require('./browserScreenshotRetention').cleanup(connection);
    require('./browserScreenshotFiles').cleanup(directory);
    require('./signedImages').clearLegacyCache(directory).catch(() => {});
    try { require('./commandOutputStore').store(directory); }
    catch (error) { console.warn('Command output retention unavailable',error.code); }
    database = connection;
    require('./backgroundCommands').restore(connection);
    return database;
  } catch (error) {
    connection.close();
    throw error;
  }
}

// Run after the outer deletion transaction commits. VACUUM reclaims free pages;
// truncating WAL on both sides removes older page images from the live files.
function compactAfterDeletion() {
  const connection = getConnection();
  if (connection.inTransaction) return;
  const truncate = () => {
    const result = connection.pragma('wal_checkpoint(TRUNCATE)')[0];
    if (result?.busy) throw new Error('Deletion committed, but database cleanup is busy. Retry cleanup after other database readers finish.');
  };
  // Rebuild FTS segments so deleted saved-memory terms cannot survive in its index.
  connection.exec("INSERT INTO memory_fts(memory_fts) VALUES('rebuild')");
  truncate();
  connection.exec('VACUUM');
  truncate();
}

function syncSystemDate(db) {
  const todayStr = `System Date: ${new Date().toISOString().split('T')[0]}`;
  db.prepare(`
    INSERT INTO project_rules (id, category, content, updated_at)
    VALUES ('system_date_anchor', 'temporal', ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET content = excluded.content, updated_at = datetime('now')
  `).run(todayStr);
}

/** Close even if checkpointing fails; repeated calls are safe. */
function closeDatabase() {
  require('./signedImages').forget();
  require('./commandOutputStore').close();
  if (!database?.open) {
    database = null;
    return;
  }

  const connection = database;
  try {
    connection.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    connection.close();
    database = null;
  }
}

// Stable facade supports destructured imports before initialization and reopening.
function getConnection() {
  if (!database?.open) {
    throw new Error('Call initDatabase() before accessing the database.');
  }
  return database;
}

const db = Object.freeze({
  prepare(sql) {
    return getConnection().prepare(sql);
  },
  transaction(callback) {
    return getConnection().transaction(callback);
  },
});

function searchChatHistory(searchQuery) {
  return searchMessages(db, searchQuery).matches.map(({ id, session_id, role, excerpt }) =>
    ({ id, session_id, role, excerpt }));
}

function searchMemory(query, modelId, target = 'all', projectId = null) {
  return searchMemoryDatabase(db, { query, modelId, target, projectId }).text;
}

function getDatabasePath() {
  return getConnection().name;
}

function recordContextRewind({ sessionId, messageId, startTurnIndex, endTurnIndex, summary }) {
  if (typeof sessionId !== 'string' || !sessionId || !Number.isSafeInteger(messageId) ||
      !Number.isInteger(startTurnIndex) || startTurnIndex < 0 ||
      !Number.isInteger(endTurnIndex) || endTurnIndex <= startTurnIndex ||
      typeof summary !== 'string' || !summary.startsWith('[CONTEXT REWOUND]:')) {
    throw new TypeError('Invalid context rewind record.');
  }
  return db.prepare(`INSERT INTO context_rewinds
    (session_id, message_id, start_turn_index, end_turn_index, summary)
    VALUES (?, ?, ?, ?, ?)`).run(sessionId, messageId, startTurnIndex, endTurnIndex, summary).lastInsertRowid;
}

function branchUserMessage({ messageId, newContent }) {
  if (!Number.isSafeInteger(messageId) || messageId <= 0 || typeof newContent !== 'string' ||
      !newContent.trim() || newContent.includes('\0')) throw new TypeError('Invalid message edit.');
  return db.transaction(() => {
    const target = db.prepare("SELECT * FROM messages WHERE id = ? AND role = 'user'").get(messageId);
    if (!target) throw new Error('User message not found.');
    const session = db.prepare('SELECT id, is_compressing FROM sessions WHERE id = ?').get(target.session_id);
    if (!session) throw new Error('Session not found.');
    if (session.is_compressing) throw new Error('History is being summarized. Please retry shortly.');
    const variantIndex = db.prepare(`SELECT COUNT(*) AS count FROM messages WHERE session_id = ?
      AND role = 'user' AND parent_id IS ?`).get(target.session_id, target.parent_id).count;
    const result = db.prepare(`INSERT INTO messages
      (session_id, parent_id, role, content, variant_index, estimated_tokens)
      VALUES (?, ?, 'user', ?, ?, ?)`).run(target.session_id, target.parent_id, newContent, variantIndex, Math.ceil(newContent.length / 4));
    const userMessageId = Number(result.lastInsertRowid);
    db.prepare(`INSERT INTO message_attachments(message_id, file_path, mime_type, estimated_tokens, asset_id, version_id, omitted)
      SELECT ?, file_path, mime_type, estimated_tokens, asset_id, version_id, omitted FROM message_attachments WHERE message_id = ?`)
      .run(userMessageId, messageId);
    db.prepare('UPDATE sessions SET active_leaf_id = ?, last_active_at = CURRENT_TIMESTAMP WHERE id = ?')
      .run(userMessageId, target.session_id);
    return { userMessageId, sessionId: target.session_id };
  }).immediate();
}

module.exports = { compactAfterDeletion, isInitialized: () => Boolean(database?.open), db, initDatabase, syncSystemDate, closeDatabase, getDatabasePath, searchChatHistory, searchMemory, recordContextRewind, branchUserMessage };
