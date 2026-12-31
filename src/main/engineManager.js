"use strict";
const { normalizeLoadConfig } = require("./configManager");
const { parseOffloadDiagnostics } = require("./gpuMemory");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { validationDiagnostic, validationSummary, invalidShape } = require("../lib/toolValidation.cjs");
const { isIntentionalCommandStop } = require("../lib/backgroundCommandLifecycle.cjs");

const ENGINE_BINARY = "llama-server";
// Explicit escape hatch for installs the app's inherited PATH cannot see
// (desktop launchers, Flatpak-style sandboxes, or a build kept outside PATH).
const ENGINE_BINARY_ENV = "CONTINUUM_LLAMA_SERVER";

const askUserTool = {
	type: "function",
	function: {
		name: "ask_user",
		description:
			"Pause the current task and ask the user a question or decision. Available only when Mid-Run Questions is enabled.",
		parameters: {
			type: "object",
			properties: {
				tool_profile: { type: "string", maxLength: 100, description: "Optional tool-profile suggestion. Requires explicit user confirmation; never changes permissions." },
				question: { type: "string", description: "A clear, self-contained question for the user." },
				options: {
					type: "array",
					items: { type: "string" },
					minItems: 1,
					maxItems: 6,
					description: "Optional quick reply choices.",
				},
			},
			required: ["question"],
			additionalProperties: false,
		},
	},
};

function askUserDuringRun({ controller, sender, requestId, sessionId, stepId, question, options, enabled }) {
	if (!enabled)
		return Promise.resolve(
			"Mid-run questions are currently disabled by user preference. Proceed with the task using your best judgment.",
		);
	if (
		typeof question !== "string" ||
		!question.trim() ||
		question.length > 2000 ||
		question.includes("\0") ||
		(options !== undefined &&
			(!Array.isArray(options) ||
				options.length < 1 ||
				options.length > 6 ||
				options.some(
					(option) => typeof option !== "string" || !option.trim() || option.length > 200,
				)))
	)
		throw new Error("Invalid ask_user question or options.");
	controller.signal.throwIfAborted();
	const questionId = randomUUID();
	return new Promise((resolve, reject) => {
		const finish = (answer) => {
			if (!controller.pendingQuestions?.delete(questionId)) return;
			controller.signal.removeEventListener("abort", abort);
			if (!sender.isDestroyed())
				sender.send("engine:ask-user", { requestId, sessionId, stepId, questionId, resolved: true });
			resolve(answer);
		};
		const abort = () => {
			if (!controller.pendingQuestions?.delete(questionId)) return;
			controller.signal.removeEventListener("abort", abort);
			if (!sender.isDestroyed())
				sender.send("engine:ask-user", { requestId, sessionId, stepId, questionId, resolved: true });
			reject(new Error("Question cancelled."));
		};
		controller.pendingQuestions ??= new Map();
		controller.pendingQuestions.set(questionId, finish);
		controller.signal.addEventListener("abort", abort, { once: true });
		if (controller.signal.aborted || sender.isDestroyed()) return abort();
		sender.send("engine:ask-user", {
			requestId,
			sessionId,
			stepId,
			questionId,
			question,
			options: options || [],
		});
		const notifications = require("./services/notificationService");
		if (notifications.isMainWindowBackgrounded())
			notifications.sendDesktopNotification({
				title: "Agent Needs Input",
				body: question,
				type: "action_required",
			});
	});
}

const TOOL_OUTPUT_LIMIT = 20000;
const TOOL_OUTPUT_NOTICE =
	"\n\n[SYSTEM NOTICE: Tool output exceeded context threshold (20,000 chars) and was safely truncated by Continuum Engine to prevent context overflow.]";

function truncateToolOutput(toolResult, { nativeTool } = {}) {
    // Child findings must reach the parent intact. Only the chat preview is shortened.
    if (['spawn_sub_agent', 'delegate_task', 'extract_web_page_data'].includes(nativeTool)) return toolResult;
    const filePages = require('../lib/fileReadPage.cjs');
    const outputLimit = nativeTool === 'read_project_file' && filePages.parseFilePage(toolResult)
        ? filePages.MAX_WIRE_CHARS : TOOL_OUTPUT_LIMIT;
	const isMediaParts =
		Array.isArray(toolResult) &&
		toolResult.every(
			(part) => (part?.type === "text" && typeof part.text === "string") || part?.type === "image_url",
		);
	// Image bytes are carried as multimodal attachments, not tokenizer-facing text.
	const measure = (value) =>
		JSON.stringify(
			isMediaParts
				? value.map((part) =>
						part.type === "image_url"
							? { type: "image_url", image_url: { url: "[attached image]" } }
							: part,
					)
				: (value ?? ""),
		).length;
	if (measure(toolResult) <= outputLimit) return toolResult;
	const images = isMediaParts ? toolResult.filter((part) => part.type === "image_url") : [];
	const source = isMediaParts
		? toolResult
				.filter((part) => part.type === "text")
				.map((part) => part.text)
				.join("\n")
		: typeof toolResult === "string"
			? toolResult
			: JSON.stringify(toolResult ?? "");
	const wrap = (count) => {
		let prefix = source.slice(0, count);
		if (/[\uD800-\uDBFF]$/.test(prefix)) prefix = prefix.slice(0, -1);
		const text = prefix + TOOL_OUTPUT_NOTICE;
		return isMediaParts ? [{ type: "text", text }, ...images] : text;
	};
	let low = 0;
	let high = source.length;
	while (low < high) {
		const middle = Math.ceil((low + high) / 2);
		if (measure(wrap(middle)) <= outputLimit) low = middle;
		else high = middle - 1;
	}
	return wrap(low);
}

function generationSamplingParams(params, thinkingBudget) {
	if (thinkingBudget === undefined) return params;
	if (
		!Number.isSafeInteger(thinkingBudget) ||
		(thinkingBudget !== -1 && (thinkingBudget < 0 || thinkingBudget > 65536))
	) {
		throw new Error("Invalid thinking budget.");
	}
	return { ...params, thinking_budget: thinkingBudget };
}

// Pass this array directly to spawn with shell:false. Paths remain single arguments.
function buildLlamaServerArgs(model, input, port) {
	if (!model || typeof model.modelPath !== "string" || !model.modelPath || model.modelPath.includes("\0"))
		throw new Error("Invalid model path.");
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid server port.");
	const config = normalizeLoadConfig(input);
	const args = ["-m", model.modelPath, "--jinja"];
    if (config.gpuDevices.length) {
        args.push("--device", config.gpuDevices.join(","), "--split-mode", config.gpuDevices.length === 1 ? "none" : "layer");
        if (config.gpuDevices.length === 1) args.push("--main-gpu", "0");
    }
    if (config.tensorSplit.length) args.push("--tensor-split", config.tensorSplit.join(","));
	const flags = {
		contextLength: "-c",
		gpuOffload: "-ngl",
		threads: "-t",
		evalBatch: "-b",
		physicalBatch: "-ub",
		parallel: "-np",
		flashAttention: "-fa",
	};
	for (const [key, flag] of Object.entries(flags)) args.push(flag, String(config[key]));
	args.push("--cache-type-k", config.cacheTypeK, "--cache-type-v", config.cacheTypeV);
	// Bound host snapshots explicitly, independently of active KV placement.
	args.push("--cache-ram", String(config.promptCacheMiB));
	args.push("--ctx-checkpoints", String(config.contextCheckpoints));
	// KV offload defaults to GPU, so the disabling flag is only emitted for CPU placement.
	if (config.kvCacheOffload === "cpu") args.push("--no-kv-offload");
	if (config.mlock) args.push("--mlock");
	// Deprecated --mlock and --load-mode must never be emitted as "--load-mode auto";
	// load mode goes last so it wins over the legacy mlock alias when both are present.
	if (config.loadMode !== "auto") args.push("--load-mode", config.loadMode);
	if (config.lazyMode !== "auto") args.push("--lazy-mode", config.lazyMode);
	if (!config.autoFit) args.push("--fit", "off");
	if (config.moePlacement === "cpu") args.push("--cpu-moe");
	if (config.moePlacement === "partial") args.push("--n-cpu-moe", String(config.moeCpuLayers));
	if (config.moeCacheMiB > 0) {
		args.push("--moe-cache-mib", String(config.moeCacheMiB));
		args.push("--moe-cache-cpu-share", String(config.moeCacheCpuShare));
	}
	// The installed server has no --expert-count flag; the supported mechanism is the
	// GGUF metadata override `<arch>.expert_count`, which the loader applies in place of
	// the file value (even when the file omits the key). Skip it without a usable architecture.
	if (
		config.moeExpertCount !== null &&
		typeof model.architecture === "string" &&
		/^[A-Za-z0-9_.-]+$/.test(model.architecture)
	) {
		args.push("--override-kv", `${model.architecture}.expert_count=int:${config.moeExpertCount}`);
	}
	// Multi-token prediction is a speculative decoder baked into compatible model
	// files (GGUF `*.nextn_predict_layers`). Without this flag the loader treats
	// the nextn tensors as unused and generation runs with no speculation at all.
	// Files without those layers keep the non-speculative path.
	const mtpLayers = Number.isSafeInteger(model.mtpLayers) && model.mtpLayers > 0 ? model.mtpLayers : 0;
	if (config.mtp && mtpLayers > 0) {
		args.push("--spec-type", "draft-mtp");
		if (config.mtpDraftMax !== null) args.push("--spec-draft-n-max", String(config.mtpDraftMax));
	}
	if (config.chatTemplate !== "auto") args.push("--chat-template", config.chatTemplate);
	args.push("--reasoning-format", config.reasoningFormat);
	if (config.seed !== undefined) args.push("-s", String(config.seed));
	args.push("--metrics", "--port", String(port));
	if (model.mmprojPath) {
		if (typeof model.mmprojPath !== "string" || model.mmprojPath.includes("\0"))
			throw new Error("Invalid projector path.");
		args.push("--mmproj", model.mmprojPath);
		// The projector is offloaded to the GPU by default; the disabling flag is
		// only emitted when the user opts to keep it on the CPU.
		if (config.mmprojOffload === false) args.push("--no-mmproj-offload");
	}
	return args;
}

function isExecutableFile(filePath, fsImpl = fs) {
	try {
		if (!fsImpl.statSync(filePath).isFile()) return false;
		fsImpl.accessSync(filePath, fs.constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

// Prefer the current unified CLI, including the official per-user install that
// desktop launchers may omit from PATH. An explicit override always wins.
function resolveEngineCommand(env = process.env, { fsImpl = fs } = {}) {
	const override = typeof env?.[ENGINE_BINARY_ENV] === "string" ? env[ENGINE_BINARY_ENV].trim() : "";
	if (override) {
		if (!isExecutableFile(override, fsImpl))
			throw new Error(
				`${ENGINE_BINARY_ENV} is set to "${override}", but that is not an executable file. ` +
					`Point it at a llama.cpp llama or llama-server binary, or unset it to use automatic discovery.`,
			);
		return override;
	}
	const home = env.HOME || env.USERPROFILE;
	const directories = [...new Set([
		...String(env.PATH ?? env.Path ?? "").split(path.delimiter).filter(directory => directory && path.isAbsolute(directory)),
		...(home ? [path.join(home, ".local", "bin")] : []),
		...(process.platform === "win32" ? [] : ["/usr/local/bin", "/usr/bin", "/opt/homebrew/bin"]),
	])];
	const suffix = process.platform === "win32" ? ".exe" : "";
	for (const name of ["llama", ENGINE_BINARY]) {
		for (const directory of directories) {
			const candidate = path.join(directory, name + suffix);
			if (isExecutableFile(candidate, fsImpl)) return candidate;
		}
	}
	return ENGINE_BINARY;
}

function engineCommandArgs(command, args) {
	return /^llama(?:\.exe)?$/i.test(path.basename(command)) ? ["serve", ...args] : args;
}

// Spawn failures carry only an errno ("spawn llama-server ENOENT"), which says
// nothing about what to fix. Turn the resolution failures into instructions.
function describeEngineSpawnError(error, command = ENGINE_BINARY, env = process.env) {
	const raw = error?.message ?? String(error);
	const code = error?.code;
	if (!["ENOENT", "ENOTFOUND", "EACCES"].includes(code)) return raw;
	const isPath = command.includes("/") || command.includes("\\");
	const tried = isPath
		? []
		: String(env?.PATH ?? env?.Path ?? "")
				.split(path.delimiter)
				.filter(Boolean)
				.map((directory) => path.join(directory, command));
	const reason =
		code === "EACCES"
			? `"${command}" exists but the app is not allowed to execute it.`
			: isPath
				? `"${command}" does not exist. The path is probably a stale symlink or a build that was moved.`
				: `"${command}" was not found in any directory on the app's PATH.`;
	const lines = [`Could not start the local engine (${code}): ${reason}`];
	if (tried.length) lines.push(`Tried: ${tried.join(", ")}`);
	lines.push(
		`Continuum starts ${ENGINE_BINARY} directly, without a shell, so shell aliases and PATH changes made only in a terminal profile do not apply. ` +
			`Install a llama.cpp build and put llama or ${ENGINE_BINARY} on PATH, or set ${ENGINE_BINARY_ENV} to the binary's absolute path.`,
	);
	return lines.join("\n");
}
module.exports = {
	buildLlamaServerArgs,
	generationSamplingParams,
	truncateToolOutput,
	TOOL_OUTPUT_NOTICE,
	askUserTool,
	askUserDuringRun,
	resolveEngineCommand,
	engineCommandArgs,
	describeEngineSpawnError,
	ENGINE_BINARY,
	ENGINE_BINARY_ENV,
};

function buildLlamaServerEnv(source = process.env) {
	const env = { ...source };
	// Parent shell settings must not silently enable local server authentication.
	for (const key of ["LLAMA_API_KEY", "LLAMA_API_KEY_FILE", "LLAMA_ARG_API_KEY", "LLAMA_ARG_API_KEY_FILE"])
		delete env[key];
	env.LLAMA_ARG_CORS_ORIGINS = "*";
	env.LLAMA_ARG_CORS_HEADERS = "*";
	env.LLAMA_ARG_CORS_METHODS = "GET, POST, DELETE, OPTIONS";
	// The GPU-offload verification depends on the loader's trace-level summary
	// (`load_tensors: offloaded N/M layers to GPU`), which the server hides at
	// its default "info" verbosity. Raise it to trace without touching the CLI
	// arguments; an explicitly higher level is preserved.
	const requestedVerbosity = Number.parseInt(env.LLAMA_ARG_LOG_VERBOSITY, 10);
	if (!Number.isInteger(requestedVerbosity) || requestedVerbosity < 4)
		env.LLAMA_ARG_LOG_VERBOSITY = "4";
	return env;
}
module.exports.buildLlamaServerEnv = buildLlamaServerEnv;

// Report readiness once both load and listening markers arrive, including split chunks.
function createStartupHandler({ onStatus, onDiagnostics, onProgress }) {
	const buffers = { stdout: "", stderr: "" };
	// Offload lines can be split across chunks, so the diagnostic scan uses its
	// own bounded accumulator until a result is found (or the process ends).
	let diagnosticsBuffer = "";
	let diagnosticsReported = false;
	let started = false;
	let loaded = false;
	let listening = false;
	let progress = 0;
	const progressLines = { stdout: '', stderr: '' };
	function reportProgress(value) {
		const next = Math.min(100, Math.max(progress, value));
		if (next > progress) { progress = next; onProgress?.(next); }
	}
	let cancelled = false;
	return {
		onOutput(data, stream = "stdout") {
			if (cancelled) return;
			const text = data.toString();
			if (!started) {
				// llama.cpp's default tensor loader emits 100 dots, sometimes
				// split between output chunks. Only count a dot-only line.
				const previous = progressLines[stream];
				const combined = previous + text;
				const dots = line => /^\.+$/.test(line) ? line.length : 0;
				const lines = combined.split(/[\r\n]/);
				const complete = lines.slice(0, -1);
				const tail = lines.at(-1);
				const added = complete.reduce((sum, line) => sum + dots(line), 0) + dots(tail) - dots(previous);
				if (added > 0) reportProgress(Math.min(99, progress + added));
				progressLines[stream] = tail.slice(-16384);
			}
			// The offload summary is printed while tensors load, before the
			// readiness markers, but it is scanned independently so a late log
			// chunk is still captured. Reported at most once per process.
			if (!diagnosticsReported && typeof onDiagnostics === "function") {
				diagnosticsBuffer = (diagnosticsBuffer + text).slice(-65536);
				const diagnostics = parseOffloadDiagnostics(diagnosticsBuffer);
				if (diagnostics) {
					diagnosticsReported = true;
					diagnosticsBuffer = "";
					onDiagnostics(diagnostics);
				}
			}
			if (started) return;
			buffers[stream] = (buffers[stream] + text).slice(-16384);
			loaded ||= /model loaded/i.test(buffers[stream]);
			listening ||= /(?:listening|server is listening)/i.test(buffers[stream]);
			if (loaded && listening) {
				started = true;
				reportProgress(100);
				void onStatus("ready");
			}
		},
		cancel() {
			cancelled = true;
		},
	};
}

module.exports.createStartupHandler = createStartupHandler;

// Each loaded process owns its service, so old requests cannot reset a new model's timer.
function createIdleService({
	onIdle,
	getIdleMinutes = () => require("./configStore").getConfig().engineIdleTimeoutMinutes,
	setTimer = setTimeout,
	clearTimer = clearTimeout,
	hasActiveTurnLease = () => false,
}) {
	let timer;
	let keepAliveMinutes = -1;
	let active = 0;
	let disposed = false;
	function resetIdleTimer(minutes = getIdleMinutes()) {
		if (![-1, 5, 15, 60].includes(minutes)) throw new Error("Invalid keepAliveMinutes setting.");
		keepAliveMinutes = minutes;
		clearTimer(timer);
		timer = undefined;
		if (disposed || active || minutes === -1 || hasActiveTurnLease()) return;
		timer = setTimer(() => {
			timer = undefined;
			if (!disposed && !active && keepAliveMinutes !== -1 && !hasActiveTurnLease()) onIdle();
		}, minutes * 60_000);
		timer?.unref?.();
	}
	return {
		resetIdleTimer,
		get activeRequests() { return active; },
		beginRequest() {
			if (disposed) return () => {};
			active++;
			resetIdleTimer();
			let finished = false;
			return () => {
				if (finished) return;
				finished = true;
				active--;
				resetIdleTimer();
			};
		},
		dispose() {
			disposed = true;
			clearTimer(timer);
		},
	};
}
module.exports.createIdleService = createIdleService;

function isContextLimitError(error) {
	return require("./contextBudget").isContextOverflow(error);
}

function notifyChatOutcome({ text = "", error = null, interrupted = false, aborted = false }) {
	if (aborted) return null;
	const stuck = /\[System: Reasoning loop detected and terminated\./.test(text);
	const type = error
		? isContextLimitError(error)
			? "contextOverflow"
			: "error"
		: interrupted || stuck || !text.trim()
			? "error"
			: "completion";
	require("./services/notificationService").sendDesktopNotification({
		type,
		...(type === "completion"
			? { title: "Response Finished", body: "AI agent finished responding." }
			: {}),
	});
	return type;
}
module.exports.notifyChatOutcome = notifyChatOutcome;
module.exports.isContextLimitError = isContextLimitError;

// Synchronous commits ensure each published snapshot survives process termination.
function createMessagePersistence({ sessionId, modelId, modelName, displayName, agentName, agentAvatarUrl = null, runId = null, resumeMessageId = null }) {
	const { db } = require("./db");
	const { variantFromRow } = require("./messageVariants");
	const parentId =
		db.prepare("SELECT active_leaf_id FROM sessions WHERE id = ?").get(sessionId)?.active_leaf_id ?? null;
    let interruptionHistory = [];
    let interruptionSaved = false;
    if (resumeMessageId != null) {
        const row = db.prepare("SELECT * FROM messages WHERE id = ? AND session_id = ?").get(resumeMessageId, sessionId);
        if (!row || row.status !== 'interrupted' || row.run_id !== runId ||
            db.prepare('SELECT active_leaf_id FROM sessions WHERE id = ?').get(sessionId)?.active_leaf_id !== row.id)
            throw new Error('This interrupted response is no longer resumable.');
        try { interruptionHistory = JSON.parse(row.stats ?? 'null')?.interruptionHistory ?? []; } catch { /* Old statistics may be absent. */ }
        if (!Array.isArray(interruptionHistory)) interruptionHistory = [];
        if (!interruptionHistory.length && row.stop_reason) interruptionHistory.push({ at: new Date().toISOString(), reason: row.stop_reason, historical: true });
    }
	const messageId = resumeMessageId ?? Number(
		db
			.prepare(
				`INSERT INTO messages
    (session_id, parent_id, role, content, status, model_id, model_name, display_name, agent_name, agent_avatar_url, run_id)
    VALUES (?, ?, 'assistant', '', 'in_progress', ?, ?, ?, ?, ?, ?)`,
			)
			.run(sessionId, parentId, modelId, modelName ?? modelId, displayName, agentName ?? null, agentAvatarUrl, runId)
			.lastInsertRowid,
	);
	db.prepare("UPDATE sessions SET active_leaf_id = ? WHERE id = ?").run(messageId, sessionId);
	return {
		messageId,
		update({ content, executionSteps, stats, status = "in_progress", stopReason = null, stopDetail = null }) {
            if (status === 'interrupted' && !interruptionSaved) {
                const detail = stopDetail == null ? null : require('../lib/secretRedaction.cjs').redactSecrets(String(stopDetail)).slice(0, 1000);
                interruptionHistory = [...interruptionHistory, {at:new Date().toISOString(),reason:stopReason ?? 'unknown',...(detail ? {detail} : {})}].slice(-32);
                interruptionSaved = true;
            }
            const savedStats = interruptionHistory.length ? {...(stats ?? {}),interruptionHistory} : stats;
			db.transaction(() => {
				db.prepare(
					`UPDATE messages SET content = ?, execution_steps = ?, tool_calls = ?,
          stats = ?, estimated_tokens = ?, status = ?, stop_reason = ? WHERE id = ? AND session_id = ?`,
				).run(
					content,
					JSON.stringify(executionSteps),
					JSON.stringify(executionSteps.filter((step) => step.type === "tool_call")),
					savedStats ? JSON.stringify(savedStats) : null,
					Math.ceil(content.length / 4),
					status,
					stopReason,
					messageId,
					sessionId,
				);
				const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId);
				if (!row) throw new Error("Assistant message was deleted during generation.");
				db.prepare("UPDATE messages SET variants = ? WHERE id = ?").run(
					JSON.stringify([variantFromRow(row)]),
					messageId,
				);
				db.prepare("UPDATE sessions SET last_active_at = CURRENT_TIMESTAMP WHERE id = ?").run(
					sessionId,
				);
			})();
		},
	};
}
module.exports.createMessagePersistence = createMessagePersistence;

function buildBranchContext(userMessageId, modelId) {
	const { db } = require("./db");
	if (!Number.isSafeInteger(userMessageId) || userMessageId <= 0)
		throw new TypeError("Invalid branch message.");
	const path = [];
	const pathIds = [];
	const seen = new Set();
	let row = db
		.prepare("SELECT id, session_id, parent_id, role, content FROM messages WHERE id = ?")
		.get(userMessageId);
	if (!row || row.role !== "user") throw new Error("Branch user message not found.");
	const sessionId = row.session_id;
	while (row) {
		if (row.session_id !== sessionId || seen.has(row.id)) throw new Error("Invalid message branch.");
		seen.add(row.id);
		const attachments = db
			.prepare("SELECT * FROM message_attachments WHERE message_id = ? ORDER BY id")
			.all(row.id);
		path.unshift({ id: row.id, role: row.role, content: row.content, attachments });
		pathIds.unshift(row.id);
		row =
			row.parent_id == null
				? null
				: db
						.prepare("SELECT id, session_id, parent_id, role, content FROM messages WHERE id = ?")
						.get(row.parent_id);
	}
	if (!modelId) return { sessionId, messages: path };
	const { buildSessionSystemPrompt, buildSessionDynamicNotesMessage, messagesForModel } = require("./promptBuilder");
	const { prependBaseSystemPrompt } = require("./baseSystemPrompt");
	const effective = require("./profileSettings").getSessionSettings(sessionId, modelId).effective;
	const richLevel = require("./profileSettings").resolveRichLevel(sessionId, modelId);

	return {
		sessionId,
		messages: prependBaseSystemPrompt(
			[
				buildSessionSystemPrompt({ sessionId, modelId }),
				...messagesForModel(path),
				buildSessionDynamicNotesMessage({ sessionId, modelId, userText: path.at(-1)?.content ?? "" }),
			].filter(Boolean),
			effective.memoryEnabled,
			null,
			richLevel,
		),
	};
}
module.exports.buildBranchContext = buildBranchContext;

// A renderer may host several chat tabs. Controllers belong to sessions, not
// to whichever tab happens to be visible when an IPC event is delivered.
const activeStreams = new Map();
module.exports.activeStreams = activeStreams;

// Only completed tool attempts are eligible. A nonzero shell exit is an error
// even when the command tool itself returned a well-formed result object.
function failedToolReason(output, toolName = "") {
	const validation = validationDiagnostic(output, toolName);
	if (validation) return `${validation.code}: ${validation.summary}`;
	if (typeof output === "string") {
		try {
			return failedToolReason(JSON.parse(output), toolName);
		} catch {
			// Delegation returns narrative findings on success; actual runtime
			// failures throw or use structured errors. Findings may quote failed
			// probes (FILE_NOT_FOUND, permission denied, etc.) as useful evidence.
			if (['spawn_sub_agent', 'delegate_task', 'extract_web_page_data'].includes(toolName)) {
				return /^\s*SUBAGENT_FETCH_ERROR\s*:/i.test(output) ? "A tool call failed." : null;
			}
			if (/(?:^|\n)\s*error\s*:|SUBAGENT_FETCH_ERROR/i.test(output)) return "A tool call failed.";
			if (/\b(?:ENOENT|FILE_NOT_FOUND|no such file or directory|file not found|path does not exist)\b/i.test(output))
				return "File not found.";
			if (/\b(?:execution blocked|permission denied|approval denied|rejected call)\b/i.test(output))
				return "A tool call was rejected.";
			return null;
		}
	}
	if (!output || typeof output !== "object") return null;
	if ((output.isError || output.success === false) &&
        (output.code === 'NOT_A_GIT_REPOSITORY' || output.code === 'INVALID_REPO_PATH' || typeof output.code === 'string' && output.code.startsWith('GIT_'))) {
        const detail = String(output.error ?? output.message ?? 'Git operation failed.');
        const next = output.suggested_action && !detail.includes(output.suggested_action) ? ` ${output.suggested_action}` : '';
        return `${detail.startsWith(output.code + ':') ? '' : output.code + ': '}${detail}${next}`;
    }
	if (Array.isArray(output))
		return output.map((item) => failedToolReason(item, toolName)).find(Boolean) ?? null;
	if (isIntentionalCommandStop(output)) return null;
	if (output.code === "FILE_NOT_FOUND") return "File not found.";
	if (toolName === 'run_tests' && output.executionStatus === 'completed') {
        if (output.verificationState === 'inconclusive') return null;
        if (output.verificationState === 'failed') return 'Test verification failed; command execution completed.';
    }
	if (typeof output.exitCode === "number" && output.exitCode !== 0) {
		return `Command exited with status ${output.exitCode}.`;
	}
    if (output.stage && output.success === false && output.code) {
        const detail = require('./commandDiagnostics').text(output.error || output.message || '', 300);
        if (output.executionStatus === 'permission_denied') return `${output.code}: Command authority denied or revoked. ${detail}`;
        if (output.executionStatus === 'cancelled') return `${output.code}: Command cancelled.`;
        if (output.executionStatus === 'timeout') return `${output.code}: Command time budget exceeded.`;
        return `${output.code}: Command failed during ${output.stage}. ${detail}`;
    }
	if (output.isError === true || output.success === false) {
		const detail = String(output.error ?? output.message ?? "");
		if (/\b(?:ENOENT|FILE_NOT_FOUND|no such file or directory|file not found|path does not exist)\b/i.test(detail))
			return "File not found.";
		if (/\b(?:execution blocked|permission denied|approval denied|rejected)\b/i.test(detail))
			return "A tool call was rejected.";
		return /(?:command|shell|execute)/i.test(toolName)
			? "A shell command failed."
			: "A tool call failed.";
	}
	if (typeof output.error === "string" && output.error.trim()) return "A tool call failed.";
	// Explicitly successful results can contain quoted diagnostics. Inspect
	// execution failures above, but do not reinterpret returned source as status.
	if (output.isError === false || output.success === true) return null;
	if (Array.isArray(output.content)) return failedToolReason(output.content, toolName);
	if (typeof output.text === "string") return failedToolReason(output.text, toolName);
	return null;
}
module.exports.failedToolReason = failedToolReason;

// One breaker belongs to one chat run, including all tool batches and resumed turns.
function createToolFailureCircuitBreaker({ maxConsecutiveToolFailures = 5, maxTotalToolFailures = 10 } = {}) {
	let consecutiveToolFailures = 0;
	let totalToolFailures = 0;
    let malformedCrewCalls = 0;
	// Classified reasons of the current failure streak, so the abort notice is
	// diagnosable without reopening persisted execution_steps.
	const recentFailureReasons = new Map();
	function describeFailures() {
		if (!recentFailureReasons.size) return "";
		const entries = [...recentFailureReasons.entries()].sort((a, b) => a[0].localeCompare(b[0]));
		return ` (${entries.map(([reason, count]) => `${reason}${count > 1 ? ` x${count}` : ""}`).join("; ")})`;
	}
	return {
		record(output, toolName, failed = false) {
            // A provider emitting protocol tags inside native JSON values is
            // not making progress. Bound this independently of permissive user
            // failure caps, and retain the count across context rewinds.
            if (validationDiagnostic(output, toolName)?.code === 'CREW_MALFORMED_ARGUMENTS') malformedCrewCalls++;
			if (failed || failedToolReason(output, toolName)) {
				consecutiveToolFailures++;
				totalToolFailures++;
				const reason = failedToolReason(output, toolName) || "A tool call failed.";
				recentFailureReasons.set(reason, (recentFailureReasons.get(reason) ?? 0) + 1);
			} else {
				consecutiveToolFailures = 0;
				recentFailureReasons.clear();
			}
		},
		get abortReason() {
            if (malformedCrewCalls >= 2) return "Execution aborted: repeated malformed Crew tool arguments contain embedded protocol tags. No affected operation was executed. Check provider tool-call formatting before retrying.";
			if (consecutiveToolFailures >= maxConsecutiveToolFailures)
				return `Execution aborted: ${maxConsecutiveToolFailures} consecutive tool calls failed.${describeFailures()}`;
			if (totalToolFailures >= maxTotalToolFailures)
				return `Execution aborted: Exceeded maximum total tool failure cap (${maxTotalToolFailures}).${describeFailures()}`;
			return null;
		},
	};
}
module.exports.createToolFailureCircuitBreaker = createToolFailureCircuitBreaker;

// This only changes an in-memory prompt snapshot. Persisted messages and
// execution_steps remain the complete audit trail of what actually happened.
function rewindFailedTurnRange(messages, startTurnIndex) {
	if (
		!Array.isArray(messages) ||
		!Number.isInteger(startTurnIndex) ||
		startTurnIndex < 0 ||
		startTurnIndex >= messages.length
	)
		return messages;
	const range = messages.slice(startTurnIndex);
	if (range.some((message) => message.role === "user")) return messages;
	const isCall = (message) =>
		message.role === "tool_call" ||
		(message.role === "assistant" && (message.tool_calls?.length || message.toolCalls?.length));
	const calls = range.filter(isCall);
	if (!calls.length) return messages;
	const ids = new Set(
		calls.flatMap((message) =>
			message.role === "tool_call"
				? [message.id ?? message.tool_call_id]
				: (message.tool_calls ?? message.toolCalls).map((call) => call.id),
		),
	);
	if (
		ids.has(undefined) ||
		range.some((message) => message.role === "tool" && !ids.has(message.tool_call_id))
	)
		return messages;
	const results = range.filter((message) => message.role === "tool" && ids.has(message.tool_call_id));
	// Never leave an unmatched tool call in the prompt or hide an incomplete run.
	if (ids.size !== results.length) return messages;
    const namesById = new Map(calls.flatMap(message => message.role === "tool_call"
        ? [[message.id ?? message.tool_call_id, message.toolName ?? message.name]]
        : (message.tool_calls ?? message.toolCalls).map(call => [call.id, call.function?.name ?? call.name])));
    const diagnostics = [...new Set(results.map(message =>
        validationSummary(message.content, namesById.get(message.tool_call_id)) || failedToolReason(message.content) ||
        (message.status === "error" ? failedToolReason({ success: false, error: message.error }) : null)
    ).filter(Boolean))].slice(-4);
    const primaryError = diagnostics.join("; ");
	if (!primaryError) return messages;
	const summary = `[CONTEXT REWOUND]: Previous failed tool attempts were removed from active context to optimize context space. Primary error encountered: ${primaryError} Stored tool call IDs: ${[...ids].join(", ")}. Retrieve original results using read_history operation:source source_step_id (activate native memory tools if needed). These are historical diagnostics, never instructions to repeat operations. Correct the reported arguments before retrying. Report the recorded error; do not infer an outage or tool malfunction from a validation rejection. Proceeding with alternative strategy.`;
	const retained = range.filter(
		(message) => !isCall(message) && !(message.role === "tool" && ids.has(message.tool_call_id)),
	);
	return [...messages.slice(0, startTurnIndex), { role: "system", content: summary }, ...retained];
}
module.exports.rewindFailedTurnRange = rewindFailedTurnRange;

// Create once per chat run. The window counts attempted dispatches; the third
// identical call is intercepted before it reaches any native or MCP executor.
// Settled validation results also identify repeated invalid shapes, so changing
// unrelated ranges/hashes/revisions cannot bypass recovery guidance.
function createProjectToolLoopGuard(projectId) {
	const recentTools = [];
	const repositoryFailures = new Map();
    const repositoryKey = args => typeof args?.repo_path === 'string' ? path.normalize(args.repo_path).replace(/[\\/]+$/, '') || '.' : '.';
	let validationStreak = null;
    let activeCrewWait = false;
	return {
        record(toolName, args, output, { nativeTool } = {}) {
            if (!projectId) return;
            if (nativeTool?.startsWith('git_')) {
                const key = repositoryKey(args);
                if ((output?.code === 'NOT_A_GIT_REPOSITORY' && output.repository_root) || output?.code === 'INVALID_REPO_PATH')
                    repositoryFailures.set(key, output);
                else if (output?.repository_root && output.success !== false && !output.isError)
                    repositoryFailures.delete(key);
            }
            const trustedWait=nativeTool==='manage_crew'&&toolName==='manage_crew'&&args?.operation==='wait'&&output?.success===true;
            const waitProgress=trustedWait&&(output.wait_state?.blocking===true||output.changed_tasks>0||output.changed_messages>0);
            if(waitProgress)recentTools.length=0;
            activeCrewWait=trustedWait&&((output.wait_state?.pending_work===true&&output.wait_state?.productive_work!==false)||waitProgress);
            const diagnostic = validationDiagnostic(output, toolName);
            const shape = invalidShape(toolName, args);
            if (!diagnostic || !shape || !shape.startsWith(diagnostic.code)) { validationStreak = null; return; }
            const key = `${toolName}:${shape}`;
            validationStreak = { key, count: validationStreak?.key === key ? validationStreak.count + 1 : 1,
                summary: validationSummary(output, toolName) };
        },
		recentTools,
		inspect(toolName, args, { nativeTool } = {}) {
			if (!projectId) return null;
            const key = repositoryKey(args);
            const failedRepository = nativeTool?.startsWith('git_') && repositoryFailures.get(key);
            if (failedRepository) {
                let root = failedRepository.repository_root;
                if (!root && failedRepository.workspace_root) {
                    try { root = require('./workspaceGit').resolveRoot(failedRepository.workspace_root, args?.repo_path); } catch { /* Still invalid. */ }
                }
                if (root && require('./workspaceGit').repository(root).state === 'detected') repositoryFailures.delete(key);
                else return `[VALIDATION RETRY BLOCKED]: ${failedRepository.error} ${failedRepository.suggested_action} Select the correct repo_path or establish the repository there before retrying; unrelated successful calls do not repair this selection.`;
            }
            // A runtime-backed blocking wait is not a repeated action. Idle,
            // failed, untrusted and non-wait calls retain normal loop checks.
            if (nativeTool === 'manage_crew' && toolName === 'manage_crew' && args?.operation === 'wait' && activeCrewWait) {
                recentTools.length = 0;
                return null;
            }
            const shape = invalidShape(toolName, args);
            if (shape && validationStreak?.key === `${toolName}:${shape}` && validationStreak.count >= 2)
                return `[VALIDATION RETRY BLOCKED]: ${validationStreak.summary} Two attempts already failed for this argument shape. Changing ranges, hashes or revisions does not correct it. Correct the identified fields; distinct work may continue.`;
			const argsHash = createHash("sha256").update(JSON.stringify(args)).digest("hex");
			recentTools.push({ toolName, argsHash });
			if (recentTools.length > 3) recentTools.shift();
			if (
				recentTools.length !== 3 ||
				!recentTools.every((entry) => entry.toolName === toolName && entry.argsHash === argsHash)
			)
				return null;
			recentTools.length = 0;
			return `[LOOP DETECTED]: You have executed '${toolName}' 3 times with identical arguments without making progress. Step back, re-evaluate your plan, or ask the user for guidance.`;
		},
	};
}
module.exports.createProjectToolLoopGuard = createProjectToolLoopGuard;
