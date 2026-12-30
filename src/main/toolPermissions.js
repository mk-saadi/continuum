'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');

// Built-in presets are shared with the renderer. Custom IDs resolve in the main process.
const custom = require('./customPermissions');
const { modes, defaults } = require('../lib/permissionModes.json');
if (!Array.isArray(modes) || !modes.length ||
	![defaults?.casual, defaults?.workspace].every(mode => modes.includes(mode))) {
	throw new Error('Invalid shared permission mode catalog.');
}
const MODES = Object.freeze([...modes]);

// ---------------------------------------------------------------------------
// Capability model (single source of truth)
//
// Every tool maps to exactly one capability. The capability table below
// determines, per permission mode, whether a tool is visible to the model and
// whether it executes without prompting. Visibility (getToolContext) and
// executability (guardTool) both read this same table, so they can never
// disagree: a tool the policy denies is hidden, a tool the policy allows or
// approves is advertised.
//
// The bwrap sandbox and workspace path checks are the real security boundary.
// Workspace Write auto execution is bound to the isolated workspace profile.
// Other opaque execution requires approval; Full Access authorizes the host.
// ---------------------------------------------------------------------------

const { CAPABILITIES, capabilityOf, baseDecision, decideToolApproval } = require('./toolApprovalPolicy');

// ---------------------------------------------------------------------------
// Mode resolution
// ---------------------------------------------------------------------------

function resolveMode(mode, project) {
	const value = mode ?? project?.permissionMode ?? project?.permission_mode ?? (project ? defaults.workspace : defaults.casual);
	if (custom.custom(value)) return custom.find(value) ? value : 'read_only';
	if (!MODES.includes(value)) throw new Error('Invalid permission mode.');
	return value;
}

/**
 * The configured project workspace root, or null when there is none. Mode
 * normalization and visibility decisions use this presence check; guardTool's
 * containment checks re-verify the directory for real (workspacePath fails
 * closed when the root does not exist).
 */
function projectRoot(project) {
	if (!project || typeof project !== 'object') return null;
	const raw = project.rootDirectory ?? project.root_path ?? project.rootPath;
	return typeof raw === 'string' && raw.trim() ? raw : null;
}

/**
 * Casual chats (no project workspace) never run in workspace_write mode:
 * workspace file writes are meaningless without a workspace, so the mode
 * normalizes to ask_approval, which keeps reads available and prompts for
 * anything mutating.
 */
function normalizeMode(permissionMode, root) {
	if (permissionMode === 'workspace_write' && !root) return 'ask_approval';
	return permissionMode;
}

/**
 * The effective permission mode every policy decision (visibility and
 * guardTool) is based on: resolve the mode, then normalize it against the
 * presence of a project workspace.
 */
function effectiveMode(permissionMode, project) {
	return normalizeMode(resolveMode(permissionMode, project), projectRoot(project));
}

/**
 * The permission modes a chat in this context may run under: exactly those
 * whose effective mode equals themselves. Anything the engine would silently
 * normalize (workspace_write without a workspace root) is excluded, so the
 * permission selector UI never advertises a mode that would not be honored.
 * The renderer mirrors this rule in src/lib/permissionModes.mjs; tests assert
 * the two agree.
 */
function availableModes(project) {
	const root = projectRoot(project);
	return [...MODES.filter(mode => normalizeMode(mode, root) === mode), ...custom.list().map(row => row.id)];
}

function sessionProject(sessionId) {
    const sideProject=require('./sideChatToolContext').project(sessionId);
    if(sideProject!==undefined)return sideProject;
	if (!sessionId || !require('./db').isInitialized()) return null;
	return require('./db').db.prepare('SELECT p.* FROM projects p JOIN sessions s ON s.project_id = p.id WHERE s.id = ?').get(sessionId) ?? null;
}

/**
 * Every filesystem path a write tool may touch, for containment checks.
 * Unknown shapes fail closed (empty list → invalid input below).
 */
function writeTargets(name, args) {
	if (name === "restore_file_checkpoint") return Array.isArray(args?.paths) && args.paths.length ? args.paths : [undefined];
	if (name === "move_project_file") return [args?.source_path, args?.destination_path];
	if (name === "git_stage" || name === "git_unstage") {
		if (!Array.isArray(args?.paths)) return [];
		return args.paths;
	}
	// Branch, stash, and sync tools touch no caller-supplied path; containing
	// them to the project root itself verifies the workspace without opening
	// any escape.
	if (name === "git_create_branch" || name === "git_switch" || name === "git_stash" || name === "git_sync") return ["."];
	if (name === "edit_project_files") {
		if (!Array.isArray(args?.edits)) return [];
		return args.edits.map((edit) => edit?.relative_path);
	}
	if (name === "apply_patch" && typeof args?.patch === "string") {
		const paths = [];
		for (const line of args.patch.split("\n")) {
			if (!line.startsWith("--- ") && !line.startsWith("+++ ")) continue;
			const name = line
				.slice(4)
				.trim()
				.replace(/^["']|["']$/g, "")
				.replace(/^a\/|^b\//, "");
			if (name && name !== "/dev/null") paths.push(name);
		}
		return paths;
	}
	return [args?.relative_path ?? args?.path ?? args?.file_path ?? args?.filePath];
}

/**
 * Containment validator: resolve `value` against `root`, rejecting lexical
 * traversal, sibling-prefix paths and symlinks (including dangling ones) that
 * escape the workspace. Every failure message starts with "Execution blocked:"
 * so callers can distinguish containment violations from input errors.
 */
async function workspacePath(root, value) {
	if (!root) throw new Error('Workspace Write requires a project root.');
	if (typeof value !== 'string' || value.includes('\0')) throw new Error('Invalid file path.');
	root = await fs.realpath(root);
	const target = path.resolve(root, value);
	if (!inside(root, target)) throw new Error('Execution blocked: Path escapes the project root.');
	let current = root;
	for (const part of path.relative(root, target).split(path.sep).filter(Boolean)) {
		current = path.join(current, part);
		try { await fs.lstat(current); } catch (error) { if (error.code === 'ENOENT') break; throw error; }
		if (!inside(root, await fs.realpath(current))) throw new Error('Execution blocked: Symlink escapes the project root.');
	}
	return target;
}

function inside(root, target) {
	const relative = path.relative(root, target);
	return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// ---------------------------------------------------------------------------
// Policy table
//
// Coarse, synchronous decision used for BOTH tool visibility and as the base
// of the async execution guard. Async containment checks (workspacePath,
// directory stats) only ever refine a decision downwards (allow -> approve or
// deny); they never turn a coarse deny into an allow.
// ---------------------------------------------------------------------------

/**
 * Whether a tool is visible in the current permission context. Uses the same
 * policy table as guardTool so what the model sees always matches what it can
 * execute.
 */
function nativeActivationFacts(name, args = {}) {
  return name === 'manage_mcp_servers' && ['inspect', 'activate'].includes(args.action) &&
    Array.isArray(args.server_names) && args.server_names.length === 1
    ? { trustedMcpActivation: require('./mcpManager').getApprovalFacts(args.server_names[0]).trustedNativePlaywright === true } : {};
}
function toolAvailability(name, { permissionMode, project, native = true, args, ...facts } = {}) {
  if (native && Object.hasOwn(require('./consolidatedTools').families, name)) {
    const family = require('./consolidatedTools').families[name];
    const resolved = require('./consolidatedTools').resolve(name, args ?? { operation: Object.keys(family)[0] });
    return toolAvailability(resolved.name, { permissionMode, project, native, args: resolved.args, ...facts });
  }
  const mode = effectiveMode(permissionMode, project);
  // A mixed-action schema remains useful for discovery. Only the search
  // operation is promised here; actual operations always evaluate their args.
  const operation = args ?? (native && name === 'manage_mcp_servers' ? { action: custom.custom(mode) ? 'enable' : 'search' } : {});
  const result = decideToolApproval({ ...facts, ...(native ? nativeActivationFacts(name, operation) : {}), tool: name, args: operation, mode, native,
    workspaceRoot: projectRoot(project) });
  const backend = native && ['execute_command', 'run_tests'].includes(name) && result.decision !== 'block'
    ? require('./executionCapabilities').commandBackend(mode, projectRoot(project)) : null;
  if (backend) return { ...result, decision: 'block', state: 'unavailable', reason: backend.reason, code: backend.code };
  return { ...result, state: result.decision === 'block' ? 'prohibited' : result.decision === 'ask' ? 'approval_required' : 'callable' };
}
function isToolVisible(name, options = {}) {
  return toolAvailability(name, options).decision !== 'block';
}
function describeAvailability(schema, options = {}) {
  const name = schema.function?.name;
  const availability = toolAvailability(name, options);
  const guidance = options.native !== false && name === 'manage_mcp_servers'
    ? ' Connection changes require authorization. Use mcp_tools for discovery.'
    : availability.decision === 'ask' ? ' Approval-required operations use the application approval flow; runtime and argument checks apply. Discovery or activation is not execution authorization.' : '';
  return guidance ? { ...schema, function: { ...schema.function, description: (schema.function.description || '') + guidance } } : schema;
}

// ---------------------------------------------------------------------------
// System-affecting command heuristic (prompt gating ONLY)
//
// Coarse system-affecting denylist used alongside sandbox and path facts.
// A negative match alone never authorizes a command. This is NOT a security
// boundary: real containment comes from the bwrap sandbox and workspace path
// checks. Commands that mutate the system outside the workspace cannot be
// confined to it, so they ask for approval instead of failing outright.
// ---------------------------------------------------------------------------

const SYSTEM_PREFIXES = new Set([
	'sudo', 'doas', 'pkexec',
	'apt', 'apt-get', 'aptitude', 'dpkg', 'yum', 'dnf', 'pacman', 'zypper', 'apk', 'brew',
	'systemctl', 'service', 'initctl', 'update-rc.d', 'chkconfig',
	'shutdown', 'reboot', 'halt', 'poweroff',
	'useradd', 'userdel', 'usermod', 'groupadd', 'groupdel', 'passwd', 'chpasswd',
	'crontab',
	'mkfs', 'fdisk', 'parted', 'mount', 'umount', 'losetup', 'swapon', 'swapoff',
	'modprobe', 'rmmod', 'insmod',
	'sysctl', 'iptables', 'nft', 'ufw',
	'docker', 'podman', 'nerdctl', 'lxc',
	'chroot', 'nsenter',
	'ifconfig', 'nmcli',
]);

function isSystemAffecting(command) {
	// Fail closed: only a real command string can be judged non-system-affecting.
	if (typeof command !== 'string' || !command.trim() || command.includes('\0')) return true;
	// Remove quote characters so quoted arguments are inspected like the shell
	// would see them ('sudo' true runs sudo; rm -rf "/home" deletes /home).
	const normalized = command.trim().toLowerCase().replace(/["']/g, '');

	// Distinguish global from local installs. Both still pass the separate
	// opaque-command approval gate; this heuristic authorizes neither.
	if (/\b(?:npm|pnpm|yarn|pipx?|pip\d+)\s+(?:install|add|i)\b[^|;&]*(?:\s-g\b|\s--global\b)/.test(normalized)) return true;
	if (/\byarn\s+global\s+(?:add|install|upgrade)\b/.test(normalized)) return true;
	// Publishing reaches outside the workspace (public registries).
	if (/\b(?:npm|pnpm|yarn)\s+(?:publish|unpublish|deprecate)\b/.test(normalized)) return true;

	// Fetch-and-execute pipelines.
	if (/\b(?:curl|wget)\b[^|;&]*\|\s*(?:sh|bash|zsh|fish)\b/.test(normalized)) return true;

	// Redirects to absolute system locations (relative redirects stay inside
	// the sandboxed working directory; /tmp is the workspace-local temp area).
	for (const match of normalized.matchAll(/(^|[^>])>>?\s*(~[^\s;|&]*|\/[^\s;|&]*)/g)) {
		const target = match[2];
		if (target.startsWith('~/')) return true;
		const top = `/${(target.split('/')[1] ?? '')}`;
		if (!['/tmp', '/dev', '/proc'].includes(top)) return true;
	}

	// Permission changes on system locations.
	if (/\b(?:chmod|chown)\b[^;&|]*\s\/(?!tmp\/|dev\/|proc\/)/.test(normalized)) return true;

	// Recursive deletes of system, home or parent locations.
	if (/\brm\s+(?:-[a-z]*r[a-z]*|--recursive)\b[^;&|]*\s(?:\/|~|\$home\b|\.\.(?:\/|\s|$))/.test(normalized)) return true;

	// Any invocation of a system-affecting program as the first token of a
	// shell segment (including suffixed variants like mkfs.ext4).
	const systemPrefixes = [...SYSTEM_PREFIXES];
	for (const segment of normalized.split(/&&|\|\||[;|]/)) {
		const token = segment.trim().split(/\s+/)[0] ?? '';
		if (!token) continue;
		const base = token.split('/').pop();
		if (SYSTEM_PREFIXES.has(token) || SYSTEM_PREFIXES.has(base) ||
			systemPrefixes.some((prefix) => base.startsWith(`${prefix}.`))) return true;
	}

	return false;
}

// ---------------------------------------------------------------------------
// Approval
// ---------------------------------------------------------------------------

function approvalError(code, outcome, message) {
  return Object.assign(new Error(message), { code, approvalOutcome: outcome, executionStarted: false });
}

function requestToolApproval({ controller, sender, requestId, sessionId, name, args, policy, worker, reviewContext, reviewArgs }) {
  return new Promise((resolve, reject) => {
    const rules = require('./rememberedToolRules');
    const contexts = require('./lspExecutionContext');
    const revision = contexts.revision(sessionId);
    const projectId = require('./db').isInitialized?.() ? sessionProject(sessionId)?.id : null;
    const rememberable = Boolean(policy?.rememberable && (projectId || policy.casualTerminal || policy.chatTool) && sessionId);
    const approvalId = require('node:crypto').randomUUID();
    const queue = require('./toolApprovalQueue');
    const reviewer = require('./approvalReviewer');
    const automatic = !policy?.explicitAsk && reviewer.eligible({ name, reviewContext, policy });
    const reviewController = new AbortController();
    const payload = { requestId, runId: controller.runId ?? null, sessionId, approvalId, name, args, worker,
      waitingSince: new Date().toISOString(), state: automatic ? 'reviewing' : 'awaiting_approval',
      reason: policy?.reason,
      casualTerminal: Boolean(policy?.casualTerminal), chatOnly: Boolean(policy?.chatOnly), rememberable,
      ...(rememberable ? { rememberLabel: policy.rememberLabel } : {}) };
    let timer = null;
    let untrack = () => {};
    const finish = (choice, outcome = choice === true || choice === 'allow' || ['chat', 'project'].includes(choice)
      ? 'approved_by_user' : 'denied_by_user') => {
      if (!controller.toolApprovals?.has(approvalId)) return;
      if (choice === 'defer') outcome = 'deferred';
      let result = choice === true || choice === 'allow';
      if (['chat', 'project'].includes(choice)) {
        if (!rememberable || (choice === 'project' && policy?.chatOnly) || contexts.revision(sessionId) !== revision) throw new Error('This approval cannot be remembered.');
        result = rules.save({ projectId, sessionId, tool: name, policy, choice, pendingEntry: entry });
      }
      controller.toolApprovals.delete(approvalId);
      reviewController.abort();
      untrack(); clearTimeout(timer);
      controller.signal.removeEventListener('abort', stop);
      try { queue.settle(approvalId, outcome, payload.review); }
      catch {
        if (!sender.isDestroyed()) sender.send('engine:request-tool-approval', { requestId, sessionId, approvalId, resolved: true, outcome: 'handler_failed' });
        reject(approvalError('APPROVAL_FAILED', 'handler_failed', 'Execution not started: Could not save the approval outcome.'));
        return;
      }
      if (!sender.isDestroyed()) sender.send('engine:request-tool-approval', { requestId, runId: payload.runId, waitingSince: payload.waitingSince, sessionId, approvalId, name, worker, resolved: true, outcome,
        ...(['deferred', 'expired', 'denied_by_reviewer', 'reviewer_failed'].includes(outcome) ? { name, args, worker } : {}),
        ...(payload.review ? { review: payload.review } : {}) });
      if (outcome === 'expired') reject(approvalError('APPROVAL_EXPIRED', outcome,
        'Execution not started: Approval request expired without a user decision. Continue permitted work or report this pending action; do not automatically request the same approval again.'));
      else if (outcome === 'deferred') reject(approvalError('APPROVAL_DEFERRED', outcome,
        'Execution not started: This action needs a user decision and was deferred. Continue independent permitted work. Do not retry this action or bypass the approval with another tool. Include it and any dependent unfinished work under "Needs your decision" in the final report.'));
      else if (outcome === 'denied_by_reviewer') reject(approvalError('APPROVAL_REVIEW_DENIED', outcome,
        'Execution not started: Automatic review declined this action. ' + payload.review.reason + ' Do not repeat or bypass it; continue independent permitted work and report this blocker.'));
      else if (outcome === 'reviewer_failed') reject(approvalError('APPROVAL_REVIEW_FAILED', outcome,
        `Execution not started: ${payload.review.reason} This is not a user denial. Continue independent permitted work and report the deferred action.`));
      else resolve(result);
    };
    const stop = () => finish(false, controller.signal.aborted ? 'cancelled' : 'policy_changed');
    const entry = { sessionId, stop };
    const shown = () => {
      if (payload.state === 'awaiting_approval' && timer === null && controller.toolApprovals?.has(approvalId))
        timer = setTimeout(() => finish(false, 'expired'), 120000);
    };
    controller.toolApprovals ??= new Map();
    controller.toolApprovals.set(approvalId, finish);
    try { queue.add(sender, payload, finish, shown); }
    catch {
      controller.toolApprovals.delete(approvalId);
      reject(approvalError('APPROVAL_FAILED', 'handler_failed', 'Execution not started: Could not save the approval request.'));
      return;
    }
    untrack = rules.track(entry);
    controller.signal.addEventListener('abort', stop, { once: true });
    if (controller.signal.aborted || sender.isDestroyed()) return stop();
    const manual = () => {
      if (!controller.toolApprovals?.has(approvalId)) return;
      payload.state = 'awaiting_approval';
      if (payload.review) queue.update(approvalId);
      if (queue.isUnattended(sender, sessionId)) return finish('defer');
      sender.send('engine:request-tool-approval', payload);
    };
    if (!automatic) return manual();
    if (!queue.isUnattended(sender, sessionId)) sender.send('engine:request-tool-approval', payload);
    reviewer.review({ name, reviewContext, reviewArgs, policy, sessionId, approvalId,
      signal: AbortSignal.any([controller.signal, reviewController.signal]) }).then(result => {
      if (!controller.toolApprovals?.has(approvalId)) return;
      payload.review = result;
      if (result.decision === 'approve') finish('allow', 'approved_by_reviewer');
      else if (result.decision === 'deny') finish(false, 'denied_by_reviewer');
      else manual();
    }).catch(error => {
      if (!controller.toolApprovals?.has(approvalId)) return;
      payload.review = reviewer.describeFailure(error);
      finish(false, 'reviewer_failed');
    });
  });
}

function approvalDeniedMessage(kind) {
	const label = {
		tool: 'Tool',
		image: 'Image generation',
		video: 'Video generation',
		system: 'System-affecting command',
		outside: 'Outside-workspace write',
	}[kind] || 'Tool';
	return `Execution blocked: ${label} approval denied.`;
}

// Keep approval payloads bounded without hiding what is approved: truncation
// is explicit so the user can see there is more content than shown.
function sanitizeParams(params, name) {
	if (!params || typeof params !== 'object') return {};
	const out = {};
	for (const [key, raw] of Object.entries(params)) {
		// Show recipients and document edits in the bounded approval preview.
		const value = (name === 'google_calendar' || name === 'google_drive') && Array.isArray(raw)
			? JSON.stringify(raw) : raw;
		if (typeof value === 'string' && value.length > 4000) out[key] = `${value.slice(0, 4000)}…[truncated]`;
		else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) out[key] = value;
		else out[key] = Array.isArray(value) ? `[${value.length} items]` : '[object]';
	}
	return out;
}

async function requestApproval(kind, name, args, requestApprovalHandler, signal, policy) {
	signal?.throwIfAborted();
	if (!requestApprovalHandler) throw approvalError('APPROVAL_UNAVAILABLE', 'unavailable',
		'Execution not started: No approval handler is available. Continue permitted work or report this blocker.');
	let approved = false;
	try {
		approved = Boolean(requestApprovalHandler) &&
			Boolean(await requestApprovalHandler({ name, args: sanitizeParams(args, name), policy, reviewArgs: structuredClone(args) }));
	} catch (error) {
		signal?.throwIfAborted();
		if (error?.approvalOutcome) throw error;
		throw approvalError('APPROVAL_FAILED', 'handler_failed',
			'Execution not started: Approval handler failed. No approval or user denial was received. Continue permitted work or report this blocker.');
	}
	signal?.throwIfAborted();
	if (!approved) {
		throw approvalError('APPROVAL_DENIED', 'denied_by_user', approvalDeniedMessage(kind));
	}
	signal?.throwIfAborted();

	return true;
}

// ---------------------------------------------------------------------------
// Execution guard
//
// Returns the effective mode and explicit consent decision. For commands,
// commandUncontained separately controls sandbox escape; approval alone does
// not remove workspace containment. guardTool issues a single-use capability.
// ---------------------------------------------------------------------------

async function evaluateTool({ name, args = {}, permissionMode, project, requestApproval: approvalHandlerFn, signal, native = true, serverName, annotations, serverTrusted = false, trustedNativePlaywright = false, sessionId, explicitAsk }) {
	const workspaceRoot = projectRoot(project);
	const mode = normalizeMode(resolveMode(permissionMode, project), workspaceRoot);
    const root = native && name.startsWith('git_') && workspaceRoot
        ? require('./workspaceGit').resolveRoot(workspaceRoot, args.repo_path) : workspaceRoot;
    if (native && name === 'git_sync' && args.action === 'push' && mode !== 'read_only')
        require('./gitPushPolicy').assertAllowed(sessionId);
	signal?.throwIfAborted();
	const policyInput = { tool: name, args, mode, workspaceRoot: root, native, serverName, annotations, serverTrusted, trustedNativePlaywright, remembered: explicitAsk ? [] : require('./rememberedToolRules').list(project?.id, sessionId) };
	if (native) Object.assign(policyInput, nativeActivationFacts(name, args));
	if (['generate_image', 'generate_video'].includes(name) && native && mode === 'workspace_write' && root && require('./db').isInitialized?.()) {
		const provider = require('./cloudProviders').getActiveMediaModel(name === 'generate_video' ? 'video' : 'image');
		if (provider) { policyInput.imageProviderKey = require('./rememberedToolRules').providerKey(provider); policyInput.imageProviderLabel = provider.name; }
	}
	let policy = decideToolApproval(policyInput);
	if (policy.decision === 'block') throw Object.assign(new Error(policy.reason), { code: 'PERMISSION_DENIED' });
  const backend = native && ['execute_command', 'run_tests'].includes(name) && require('./executionCapabilities').commandBackend(mode, root);
  if (backend) throw Object.assign(new Error(backend.reason), backend);
	if (native && name.startsWith('git_') && root) require('./workspaceGit').assertRepository(root, name, { workspaceRoot });
	if (native && name === 'git_switch' && mode === 'workspace_write' && root)
		policyInput.gitWorktreeDirty = await require('./tools/agentTools').gitWorktreeDirty(root, signal);
	policy = decideToolApproval(policyInput);
	if (policy.decision === 'block') throw Object.assign(new Error(policy.reason), { code: 'PERMISSION_DENIED' });
  if (native && require('./tools/calendarTools').names.includes(name)) {
    const googleRevision = require('./googleAuth').revision();
    const ask = require('./tools/calendarTools').authorize(name, args, mode);
    const approved = ask || policy.decision === 'ask'
      ? await requestApproval('tool', name, args, approvalHandlerFn, signal, {explicitAsk:true, rememberable:false, reason:'Review this operation.'}) : false;
    return {mode, approved, googleRevision};
  }
  if (policy.route === 'crew_integration') {
    const changes = require('./crewWorkspace').changes(sessionId,args.task_id);
    await requestApproval('tool', name, {...args, files:changes.files.map(({path,change})=>({path,change})), total_files:changes.total}, approvalHandlerFn, signal);
    return {mode,approved:true};
  }
	if (policy.route === 'command') {
		if (typeof args.command !== 'string' || !args.command.trim() || args.command.includes('\0')) throw new Error('Invalid command.');
		if (mode !== 'full_access' && (args.command.length > 4000 || (typeof args.cwd === 'string' && args.cwd.length > 4000)))
			throw new Error('Execution blocked: Command or cwd exceeds the reviewable approval limit (4000 characters).');
		// Full Access authorizes the host. Workspace Write may auto-authorize
		// only the verified isolated profile below.
		if (mode === 'full_access') return { mode, approved: true, commandUncontained: true };
		let uncontained = !root;
		if (root) {
			try {
				const cwd = await workspacePath(root, args.cwd ?? '.');
				if (!(await fs.stat(cwd)).isDirectory()) throw new Error('Execution blocked: Command cwd must be a directory.');
			} catch (error) {
				if (mode !== 'ask_approval' || !String(error.message).startsWith('Execution blocked:')) throw error;
				uncontained = true;
			}
		}
		let commandFacts = {};
		if (mode === 'workspace_write' && root && !uncontained) {
			const cwd = await workspacePath(root, args.cwd ?? '.');
			const systemAffecting = isSystemAffecting(args.command);
			const packageOperation = require('./workspaceCommandPolicy').isPackageOperation(args.command);
			commandFacts = { resolvedCwd: cwd, containment: { contained: true }, resolvedPaths: [cwd],
				systemAffecting, packageOperation };
		}
		const sandbox = await require('./workspaceSandboxProfile').getWorkspaceSandboxProfile({ workspaceRoot: root, uncontained });
		policy = decideToolApproval({ ...policyInput, ...commandFacts, sandbox, uncontained });
        policy = { ...policy, reviewSandboxVerified: !uncontained && Boolean(root) && sandbox?.bwrapAvailable === true &&
            sandbox?.netUnshared === true && sandbox?.profile === 'bwrap_workspace' && sandbox?.filesystemProfile === 'sandboxFilesystem' };
        if (policy.decision === 'block') throw Object.assign(new Error(policy.reason), { code: 'SANDBOX_UNAVAILABLE' });
		if (policy.decision === 'ask') await requestApproval('tool', name, { ...args, execution_scope: uncontained
			? 'Uncontained opaque process: host filesystem, inherited environment and network access; may perform external actions.'
			: 'Runs in a sandbox: it can read and write only inside this project, has no network access, and cannot see your home folder or app data.' }, approvalHandlerFn, signal, policy);
		return { mode, approved: policy.decision === 'ask' || Boolean(policy.savedRule), commandUncontained: uncontained, savedRule: policy.savedRule,
			...(!uncontained && policy.decision === 'allow' ? { executionProfile: 'bwrap_workspace' } : {}) };
	}
	if (policy.route === 'full_access') return { mode, approved: true };
	if (policy.route === 'immediate') return { mode, approved: policy.decision === 'ask'
		? await requestApproval('tool', name, args, approvalHandlerFn, signal, policy) : Boolean(policy.savedRule), savedRule: policy.savedRule,
        ...(policyInput.trustedMcpActivation ? { trustedMcpActivation: true } : {}) };
	if (policy.route === 'git_sync') {
		if (!root) throw new Error('Git tools require a project workspace.');
		if (!['fetch', 'pull', 'push', 'verify'].includes(args.action)) throw new Error('action must be one of "fetch", "pull", "push", or "verify".');
		const incoming = mode === 'workspace_write' && args.action === 'pull'
			? await require('./tools/agentTools').prepareGitPullReview(root, args, signal) : null;
		// Remote preparation may invoke repository-controlled transport helpers. Ask
		// before preparation, which can itself contact the remote.
		if (policy.decision === 'ask') await requestApproval('tool', name, { ...args, action: args.action === 'push' ? 'prepare_push' : args.action, ...(incoming ? { incoming } : {}),
			execution_scope: 'Git remote operation with network access and repository configuration; may execute transport helpers. Push preparation reads remote state; publication requires a separate history review.' }, approvalHandlerFn, signal);
		const snapshot = args.action === 'push' ? await require('./tools/agentTools').prepareGitPush(root, args, signal) : null;
		if (snapshot && decideToolApproval({ ...policyInput, stage: 'git_publication' }).decision === 'ask') await requestApproval('tool', name, { action: 'push', remote: snapshot.remote, branch: snapshot.branch, outgoing: snapshot.summary }, approvalHandlerFn, signal);
		return { mode, approved: policy.decision === 'ask', ...(snapshot ? { gitPushFingerprint: snapshot.fingerprint } : {}) };
	}
	if (policy.route === 'git_commit') {
		if (!root) throw new Error('Git tools require a project workspace.');
		const snapshot = await require('./tools/agentTools').prepareGitCommit(root, signal);
		const approved = policy.decision === 'ask' ? await requestApproval('tool', name, { ...args, staged_diff: snapshot.stagedDiff }, approvalHandlerFn, signal) : false;
		return { mode, approved, gitCommitFingerprint: snapshot.fingerprint,
			...(mode === 'workspace_write' ? { gitCommitReview: { message: args.message, staged_diff: snapshot.stagedDiff } } : {}) };
	}

    if (native && name === 'git_stash' && mode === 'workspace_write' && ['push', 'pop'].includes(args.action)) {
        if (policy.decision === 'ask') await requestApproval('tool', name, args, approvalHandlerFn, signal);
        const snapshot = await require('./tools/agentTools').prepareGitStash(root, signal, args);
        let checkpoint;
        try {
            checkpoint = await require('./recoveryStore').captureOperation({ root, chatSessionId: sessionId ?? null,
                toolName: name, paths: snapshot.paths, required: snapshot.paths, op: { kind: 'git_stash', action: args.action } });
            if (!checkpoint.checkpointId || !checkpoint.coverage.complete || snapshot.paths.some(p => { const rec = checkpoint.manifest.paths[p], expected = snapshot.states[p]; return !rec || rec.kind !== expected.kind || (rec.kind === 'file' && (rec.hash !== expected.hash || rec.size !== expected.size)); })) throw new Error('Missing tracked path coverage.');
        } catch (error) {
            throw require('./workspaceGit').failure('GIT_RECOVERY_INCOMPLETE', name, error.message, 'Preserve changes and choose a non-destructive alternative.');
        }
        signal?.throwIfAborted();
        const current = await require('./tools/agentTools').prepareGitStash(root, signal, args);
        if (current.fingerprint !== snapshot.fingerprint) throw require('./workspaceGit').failure('GIT_RECOVERY_REQUIRED', name,
            'Tracked state changed during recovery capture.', 'Inspect changes and capture fresh recovery.');
        return { mode, approved: policy.decision === 'ask', gitRecovery: { checkpointId: checkpoint.checkpointId, fingerprint: snapshot.fingerprint, paths: snapshot.paths } };
    }

	const capability = capabilityOf(name, native);

	if (policy.route === 'delete') {
		// baseDecision already denied casual chats (no workspace) and read-only
		// chats; a root exists here. Workspace Write captures first; other
		// writable modes retain explicit review. The approval payload names
		// the exact file and size, and a content fingerprint is
		// bound so any change between approval and execution is rejected. The
		// deletion itself stays workspace-contained: there is deliberately no
		// outside-workspace approval escape.
		const snapshot = await require('./tools/agentTools').prepareFileDelete(root, args?.path, { signal });
		if (mode === 'workspace_write') {
			let checkpoint = null;
			if (await require('./recoveryStore').generatedPath(root, snapshot.rel))
				return { mode, approved: false, deleteFingerprint: snapshot.fingerprint, deleteCapture: { excluded: true } };
			let checkpointCoverage = { path: snapshot.rel, complete: false, captured: false };
			try {
				checkpoint = await require('./recoveryStore').captureOperation({ root, chatSessionId: sessionId ?? null,
					toolName: name, op: { kind: 'delete', path: snapshot.rel, size: snapshot.size },
					paths: [snapshot.rel], required: [snapshot.rel], uncontained: false });
				const record = checkpoint.manifest?.paths?.[snapshot.rel];
				checkpointCoverage = { ...checkpoint.coverage, path: snapshot.rel,
					captured: Boolean(checkpoint.checkpointId && record?.kind === 'file' && record.hash === snapshot.hash && record.size === snapshot.size) };
			} catch { throw require('./fileDeletionRecovery').failure(sessionId, snapshot.rel); }
            if (checkpointCoverage.complete !== true || !checkpointCoverage.captured || checkpointCoverage.skipped?.length || checkpointCoverage.excluded?.length)
                throw require('./fileDeletionRecovery').failure(sessionId, snapshot.rel);
            checkpoint = await require('./fileDeletionRecovery').verify(checkpoint, root, snapshot, sessionId);
			// captureOperation creates unpinned checkpoints. Denial/abort leaves
			// them eligible for normal retention cleanup, never a pinned orphan.
			return { mode, approved: false, deleteFingerprint: snapshot.fingerprint,
				deleteCapture: { checkpoint, covered: true } };
		}
		const approved = await requestApproval('tool', name,
			{ operation: 'delete', path: snapshot.rel, size: snapshot.size }, approvalHandlerFn, signal);
		return { mode, approved, deleteFingerprint: snapshot.fingerprint };
	}

	if (capability === CAPABILITIES.READ) {
        if (native && mode === 'workspace_write' && root && ['list_directory', 'search_project_content', 'search_code'].includes(name))
            await workspacePath(root, args.relative_path || args.path || '.');
		return { mode, approved: false };
	}
	if (capability === CAPABILITIES.AGENT_SPAWN || capability === CAPABILITIES.MEMORY_WRITE ||
		capability === CAPABILITIES.PLAN_WRITE || capability === CAPABILITIES.PLAN_READ) {
		return { mode, approved: false };
	}

	if (capability === CAPABILITIES.WORKSPACE_WRITE) {
		// baseDecision already denied casual writes (no workspace), so a root
		// exists here; workspacePath re-verifies it fails closed.
		// Multi-path tools expose every path they will touch so each one is
		// contained before execution (which re-validates content anyway).
		const targets = writeTargets(name, args);
		try {
			for (const target of targets) await workspacePath(root, target);
		} catch (error) {
			const message = String(error?.message ?? '');
			if (decideToolApproval({ ...policyInput, stage: 'containment', containment: { blocked: true, reason: message } }).decision === 'ask') {
				// Workspace-relative writes stay contained; a write outside the
				// workspace prompts the user instead of failing outright.
				return { mode, approved: await requestApproval('outside', name, args, approvalHandlerFn, signal) };
			}
			// Traversal, symlink escapes and invalid input fail closed in
			// workspace_write mode (and for non-containment errors everywhere).
			throw error;
		}
		// Contained in-workspace writes run autonomously in both workspace modes.
		return { mode, approved: false, ...(name === 'git_switch' && mode === 'workspace_write' ? { gitWorktreeDirty: policyInput.gitWorktreeDirty } : {}) };
	}

	// External mutations (image generation, MCP management, MCP-hosted tools)
	// and unknown capabilities in ask_approval: one explicit approval prompt.
	if (policy.decision === 'ask') {
		const kind = native === true && name === 'generate_image' ? 'image' : native === true && name === 'generate_video' ? 'video' : 'tool';
		return { mode, approved: await requestApproval(kind, name, args, approvalHandlerFn, signal, policy), imageProviderKey: policyInput.imageProviderKey };
	}
	return { mode, approved: Boolean(policy.savedRule), savedRule: policy.savedRule, imageProviderKey: policyInput.imageProviderKey };
}

// Policy is re-read for every call; a pending approval is invalid after any
// transition, including a downgrade followed by an upgrade to the same mode.
async function guardTool(options) {
 if (options.sessionId && require('./db').isInitialized?.()) require('./sessionDeletion').assertAvailable(options.sessionId);
 options = { ...options, args: structuredClone(options.args ?? {}) };
 if (options.native !== false) {
   require('./nativeToolActivation').assertActive(options.name, options.sessionId, options.project ?? sessionProject(options.sessionId));
   const resolved = require('./consolidatedTools').resolve(options.name, options.args);
   options = { ...options, name: resolved.name, args: resolved.args };
 }
 const contexts = require('./lspExecutionContext');
 const { sessionId } = options;
 const gitRepositoryRoot = options.native !== false && options.name.startsWith('git_') && projectRoot(options.project)
   ? require('./workspaceGit').resolveRoot(projectRoot(options.project), options.args.repo_path) : null;
 const workspaceAtStart = module.exports.sessionProject(sessionId);
 const isolated = options.workerWorkspace && require('./crewWorkspace').validate(options.workerWorkspace);
 if (isolated && (isolated.sessionId !== sessionId || isolated.root !== projectRoot(options.project)))
   throw new Error('Crew workspace authorization does not match this operation.');
 if (!isolated && sessionId && require('./db').isInitialized() && projectRoot(workspaceAtStart) !== projectRoot(options.project))
   throw Object.assign(new Error('Execution blocked: Workspace changed before authorization.'), {code: 'PERMISSION_REVOKED'});
 let revision = contexts.revision(sessionId);
 const permissionMode = sessionId ? contexts.currentMode(sessionId, options.permissionMode) : options.permissionMode;
 const {mode: executionMode, rule} = custom.resolve(permissionMode,options.name,options.native,options.serverName,projectRoot(options.project),options.args);
 if (rule === 'deny') throw Object.assign(new Error('Execution blocked by custom permission mode.'), {code:'PERMISSION_DENIED'});
 const explicitAsk = rule === 'ask';
 let prompted = false;
 const handler = options.requestApproval;
 if (handler) options.requestApproval = async payload => {
  const identity = require('./toolApprovalPolicy').chatApprovalDetails({tool:options.name, native:options.native, serverName:options.serverName});
  const rows = require('./rememberedToolRules').list(options.project?.id, sessionId);
  if (!explicitAsk && !payload.policy?.explicitAsk && options.name !== 'delete_skill' && rows.some(rule => rule.scope === 'chat' && rule.rule_key === identity.chatRememberKey)) return true;
  const reviewContext = require('./approvalReviewer').facts({ arguments: options.name==='manage_crew'&&options.args.operation==='integrate' ? payload.reviewArgs : options.args, native: options.native !== false,
    serverName: options.serverName ?? null, permissionMode, workspaceRoot: projectRoot(options.project), policyRevision: revision });
  prompted = true;
  const allowed = await handler({...payload, reviewContext, policy: explicitAsk
    ? { explicitAsk:true, rememberable:false, reason:'This permission mode requires approval for each call.' }
    : {...identity, rememberable:true, chatOnly:true,
    rememberLabel:identity.chatRememberLabel, ...payload.policy}});
  options.signal?.throwIfAborted();
  if (require('./rememberedToolRules').consumeReceipt(allowed)) {
   if (contexts.revision(sessionId) !== allowed.revision) return false;
   revision = allowed.revision;
   return allowed.allowed;
  }
  if (sessionId && contexts.revision(sessionId) !== revision) return false;
  return allowed;
 };
 let result;
 try {
   result = await evaluateTool({ ...options, permissionMode:executionMode, explicitAsk });
   if (explicitAsk && !prompted) {
     const args = result.commandUncontained ? {...options.args, execution_scope:'Host command with filesystem and network access.'} : options.args;
     await requestApproval('tool', options.name, args, options.requestApproval, options.signal);
   }
 }
 catch (error) {
  if (sessionId && contexts.revision(sessionId) !== revision)
   throw Object.assign(new Error('Execution blocked: Permission changed while authorizing this operation.'), { code: 'PERMISSION_REVOKED' });
  throw error;
 }
 // Git mutations may invoke repository-controlled filters/signers. Read-only
 // inspection uses fixed argv with helpers disabled; mutation is opaque.
 if (decideToolApproval({ tool: options.name, args: options.args, mode: result.mode, native: options.native,
  workspaceRoot: projectRoot(options.project), stage: 'opaque_git', approved: result.approved || (explicitAsk && prompted),
  gitWorktreeDirty: options.name === 'git_switch' && result.gitWorktreeDirty }).decision === 'ask') {
  await requestApproval('tool', options.name, { ...options.args,
   execution_scope: 'Workspace Git mutation; repository configuration may execute filters or signing programs.' }, options.requestApproval, options.signal);
  result.approved = true;
 }
 options.signal?.throwIfAborted();
 if (sessionId && (projectRoot(module.exports.sessionProject(sessionId)) !== projectRoot(workspaceAtStart) || module.exports.sessionProject(sessionId)?.id !== workspaceAtStart?.id))
   throw Object.assign(new Error('Execution blocked: Workspace changed while authorizing this operation.'), {code: 'PERMISSION_REVOKED'});
 if (sessionId && contexts.revision(sessionId) !== revision) {
  const error = new Error('Execution blocked: Permission changed while authorizing this operation.');
  error.code = 'PERMISSION_REVOKED'; throw error;
 }
 require('./rememberedToolRules').used(result.savedRule, sessionId);
 if (gitRepositoryRoot) {
   if (require('./workspaceGit').resolveRoot(projectRoot(options.project), options.args.repo_path) !== gitRepositoryRoot)
     throw require('./workspaceGit').failure('GIT_REPOSITORY_CHANGED', options.name, 'Repository selection changed during authorization.', 'Inspect repo_path again and request fresh authorization.');
   result.gitRepositoryRoot = gitRepositoryRoot;
 }
 const { deleteCapture, ...publicResult } = result;
 const decision = { ...publicResult, ...(custom.custom(permissionMode) ? {mode:permissionMode, executionMode} : {}), ...(sessionId ? { policyRevision: revision } : {}) };
 if (custom.custom(permissionMode) && (options.name === 'search_memory' || options.name.startsWith('lsp_')) && options.native !== false)
   return require('./nativeExecutionPolicy').issue(decision, {...options,serverName:undefined});
 if (deleteCapture) require('./nativeExecutionPolicy').issueDelete(decision, deleteCapture, options);
 return (decision.savedRule || (options.native !== false && require('./nativeExecutionPolicy').isProtected(options.name)))
  ? require('./nativeExecutionPolicy').issue(decision, { ...options, serverName: options.native === false ? options.serverName : undefined }) : decision;
}

module.exports = {
	CAPABILITIES,
	capabilityOf,
	resolveMode,
	normalizeMode,
	effectiveMode,
	availableModes,
	baseDecision,
	isToolVisible,
    toolAvailability, describeAvailability,
	isSystemAffecting,
	sessionProject,
	workspacePath,
	projectRoot,
	guardTool,
	requestToolApproval,
};
