"use strict";

const { normalizeMascotSettings } = require('../lib/mascotSettings.cjs');

const DEFAULT_LOAD_CONFIG = Object.freeze(require('../lib/defaultModelLoadConfig.json'));
const LOAD_MODES = ["auto", "none", "mmap", "mlock", "mmap+mlock", "dio"];
const KV_CACHE_OFFLOAD = ["gpu", "cpu"];
function normalizeLoadConfig(input = {}) {
	if (input?.engine === 'basalt') return require('./basaltEngine').normalizeBasaltConfig(input);
	if (!input || typeof input !== "object" || Array.isArray(input))
		throw new TypeError("Invalid load settings.");
	const config = { ...DEFAULT_LOAD_CONFIG };
	for (const key of Object.keys(config)) if (input[key] !== undefined) config[key] = input[key];
	// Migrate remembered settings from retired config shapes without behavior changes.
	if (input.kvCacheQuantization !== undefined) {
		if (!["f16", "q8_0", "q4_0"].includes(input.kvCacheQuantization))
			throw new Error("Invalid KV cache precision.");
		config.cacheTypeK = input.cacheTypeK ?? input.kvCacheQuantization;
		config.cacheTypeV = input.cacheTypeV ?? input.kvCacheQuantization;
	}
	if (!LOAD_MODES.includes(config.loadMode)) throw new Error("Invalid load mode.");
	// Configs saved when load mode was a one-way mlock alias still imply mlock the same way.
	if (input.loadMode !== undefined && input.mlock === undefined) {
		config.mlock = ["mlock", "mmap+mlock"].includes(config.loadMode);
	}
	if (!KV_CACHE_OFFLOAD.includes(config.kvCacheOffload))
		throw new Error("Invalid KV cache offload setting.");
	if (!Number.isSafeInteger(config.promptCacheMiB) || config.promptCacheMiB < 0 || config.promptCacheMiB > 2147483647)
		throw new Error("Host prompt cache must be a non-negative integer in MiB (0 disables snapshots).");
	if (!Number.isSafeInteger(config.contextCheckpoints) || config.contextCheckpoints < 0 || config.contextCheckpoints > 32)
		throw new Error("Context checkpoints must be an integer from 0 to 32 (0 disables checkpoints).");
	if (config.moeExpertCount === "" || config.moeExpertCount === undefined) config.moeExpertCount = null;
	if (
		config.moeExpertCount !== null &&
		(!Number.isSafeInteger(config.moeExpertCount) ||
			config.moeExpertCount < 1 ||
			config.moeExpertCount > 2147483647)
	) {
		throw new Error("MoE expert count must be empty (auto) or a positive integer.");
	}
	for (const key of ["contextLength", "threads", "evalBatch", "physicalBatch", "parallel"]) {
		if (!Number.isSafeInteger(config[key]) || config[key] < 1 || config[key] > 2147483647)
			throw new Error(`${key} must be a positive integer.`);
	}
	if (
		config.gpuOffload !== "auto" && config.gpuOffload !== "all" &&
		(!Number.isSafeInteger(config.gpuOffload) || config.gpuOffload < 0 || config.gpuOffload > 2147483647)
	)
		throw new Error("GPU offload must be auto, all, or a non-negative integer.");
	if (!Array.isArray(config.gpuDevices) || config.gpuDevices.length > 32 || config.gpuDevices.some(id => typeof id !== "string" || !/^[A-Za-z][\w.-]{0,63}$/.test(id)) || new Set(config.gpuDevices).size !== config.gpuDevices.length)
        throw new Error("Choose distinct valid engine GPU devices.");
    if (!Array.isArray(config.tensorSplit) || config.tensorSplit.length > 32 || config.tensorSplit.some(value => typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 1000000) || (config.tensorSplit.length && (config.gpuDevices.length < 2 || config.tensorSplit.length !== config.gpuDevices.length)))
        throw new Error("GPU proportions must be positive numbers, one per selected GPU (at least two).");
	if (typeof config.mlock !== "boolean") throw new Error("Invalid mlock setting.");
	if (typeof config.mmprojOffload !== "boolean")
		throw new Error("Invalid multimodal projector offload setting.");
	if (!["auto", "on", "off"].includes(config.lazyMode)) throw new Error("Invalid lazy loading mode.");
	if (typeof config.autoFit !== "boolean") throw new Error("Invalid automatic memory fitting setting.");
	if (!["default", "cpu", "partial"].includes(config.moePlacement)) throw new Error("Invalid MoE expert placement.");
	for (const key of ["moeCpuLayers", "moeCacheMiB"]) {
		if (!Number.isSafeInteger(config[key]) || config[key] < 0 || config[key] > 2147483647)
			throw new Error(`${key} must be a non-negative integer.`);
	}
	if (config.moePlacement === "partial" && config.moeCpuLayers < 1) throw new Error("CPU expert layers must be positive.");
	if (typeof config.moeCacheCpuShare !== "number" || !Number.isFinite(config.moeCacheCpuShare) || config.moeCacheCpuShare < 0 || config.moeCacheCpuShare > 1)
		throw new Error("MoE cache CPU share must be between 0 and 1.");
	if (config.mtpDraftMax !== null && (!Number.isSafeInteger(config.mtpDraftMax) || config.mtpDraftMax < 1 || config.mtpDraftMax > 2147483647))
		throw new Error("MTP draft depth must be a positive integer or auto.");
	if (typeof config.mtp !== "boolean") throw new Error("Invalid multi-token prediction setting.");
	if (!["on", "off", "auto"].includes(config.flashAttention))
		throw new Error("Invalid flash attention setting.");
	for (const [key, values] of Object.entries({
		cacheTypeK: ["f16", "q8_0", "q4_0"],
		cacheTypeV: ["f16", "q8_0", "q4_0"],
		chatTemplate: ["auto", "llama3", "chatml", "deepseek", "gemma"],
		reasoningFormat: ["auto", "deepseek", "none"],
	}))
		if (!values.includes(config[key])) throw new Error(`Invalid ${key} setting.`);
	if (config.physicalBatch > config.evalBatch)
		throw new Error("Physical batch cannot exceed evaluation batch.");
	if (config.parallel > config.contextLength)
		throw new Error("Parallel predictions cannot exceed context length.");
	if (input.seed !== undefined && input.seed !== null && input.seed !== "") {
		if (!Number.isInteger(input.seed) || input.seed < -1 || input.seed > 4294967295)
			throw new Error("Seed must be between -1 and 4294967295.");
		config.seed = input.seed;
	}
	return config;
}
function modelKey(modelId) {
	if (typeof modelId !== "string" || !modelId.trim() || modelId.length > 4096)
		throw new Error("Invalid model ID.");
	return modelId;
}
function getLoadConfig(modelId) {
	const { db } = require("./db");
	const row = db
		.prepare("SELECT config_json FROM model_load_configs WHERE model_id = ?")
		.get(modelKey(modelId));
	const projector = db.prepare("SELECT value_json FROM app_settings WHERE key = ?").get(`last-projector:${modelKey(modelId)}`);
	return { config: normalizeLoadConfig({ ...(row ? JSON.parse(row.config_json) : {}), engine: require('./basaltEngine').engineForModel(modelId) }), remembered: !!row,
        ...(projector?.value_json !== undefined ? { projectorPath: JSON.parse(projector.value_json) } : {}) };
}
function saveLoadConfig(modelId, input) {
	const { db } = require("./db");
	const config = normalizeLoadConfig(input);
	db.prepare(
		`INSERT INTO model_load_configs(model_id, config_json) VALUES (?, ?)
    ON CONFLICT(model_id) DO UPDATE SET config_json = excluded.config_json, updated_at = CURRENT_TIMESTAMP`,
	).run(modelKey(modelId), JSON.stringify(config));
	return config;
}
function saveLastProjector(modelId, projectorPath) {
    if (projectorPath !== null && (typeof projectorPath !== 'string' || !require('node:path').isAbsolute(projectorPath) || projectorPath.includes('\0'))) throw new Error('Invalid projector path.');
    require('./db').db.prepare("INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json")
        .run(`last-projector:${modelKey(modelId)}`, JSON.stringify(projectorPath));
}
function forgetLoadConfig(modelId) {
	const { db } = require("./db");
	db.prepare("DELETE FROM model_load_configs WHERE model_id = ?").run(modelKey(modelId));
}
module.exports = {
	DEFAULT_LOAD_CONFIG,
	normalizeLoadConfig,
	getLoadConfig,
	saveLoadConfig,
	forgetLoadConfig,
    saveLastProjector,
};

function normalizeAppSettings(input = {}) {
    const automaticToolReview = input.automaticToolReview === undefined ? false : input.automaticToolReview;
    if (typeof automaticToolReview !== 'boolean') throw new Error('Automatic tool review must be a boolean.');
    const approvalReviewTimeoutSeconds = input.approvalReviewTimeoutSeconds === undefined ? 30 : input.approvalReviewTimeoutSeconds;
    if (!Number.isSafeInteger(approvalReviewTimeoutSeconds) || approvalReviewTimeoutSeconds < 5 || approvalReviewTimeoutSeconds > 120)
        throw new Error('Approval review timeout must be from 5 to 120 seconds.');
	const allowAgentGitPush = input.allowAgentGitPush === undefined ? true : input.allowAgentGitPush;
	if (typeof allowAgentGitPush !== 'boolean') throw new Error('Allow agent Git pushes must be a boolean.');
	const apiServerPort = input.apiServerPort === undefined ? 8080 : input.apiServerPort;
	if (
		apiServerPort !== null &&
		(!Number.isInteger(apiServerPort) || apiServerPort < 1 || apiServerPort > 65535)
	) {
		throw new Error(
			"Local API Server Port must be an integer from 1 to 65535, or null for automatic selection.",
		);
	}
	const mcpMode = input.mcpMode === undefined ? "auto" : input.mcpMode;
	if (!["auto", "manual"].includes(mcpMode)) throw new Error("MCP mode must be auto or manual.");
	const rawSearchProvider = input.webSearchProvider ?? null;
	const webSearchProvider = rawSearchProvider === null ? null : { serverName: rawSearchProvider.serverName, ...(rawSearchProvider.toolName ? { toolName: rawSearchProvider.toolName } : {}) };
	if (webSearchProvider !== null && (typeof rawSearchProvider !== 'object' || Array.isArray(rawSearchProvider) ||
		!['serverName'].every(key => typeof webSearchProvider[key] === 'string' && webSearchProvider[key].trim() && webSearchProvider[key].length <= 200) ||
		Object.keys(rawSearchProvider).some(key => !['serverName', 'toolName'].includes(key)) ||
        (rawSearchProvider.toolName !== undefined && (typeof rawSearchProvider.toolName !== 'string' || !rawSearchProvider.toolName.trim() || rawSearchProvider.toolName.length > 200))))
		throw new Error("Select a valid MCP server, or native web search.");
	const maxConsecutiveToolFailures =
		input.maxConsecutiveToolFailures === undefined ? 5 : input.maxConsecutiveToolFailures;
	const maxTotalToolFailures = input.maxTotalToolFailures === undefined ? 10 : input.maxTotalToolFailures;
	if (
		!Number.isSafeInteger(maxConsecutiveToolFailures) ||
		maxConsecutiveToolFailures < 1
	)
		throw new Error("Max Consecutive Tool Failures must be a positive whole number.");
	if (!Number.isSafeInteger(maxTotalToolFailures) || maxTotalToolFailures < 1)
		throw new Error("Max Total Tool Failures must be a positive whole number.");
	const notificationsEnabled = input.notificationsEnabled === undefined ? true : input.notificationsEnabled;
	const notifyOnlyWhenBackgrounded =
		input.notifyOnlyWhenBackgrounded === undefined ? true : input.notifyOnlyWhenBackgrounded;
	if (typeof notificationsEnabled !== "boolean" || typeof notifyOnlyWhenBackgrounded !== "boolean")
		throw new Error("Invalid desktop notification preference.");
	const defaultEvents = { completion: true, error: true, contextOverflow: true, action_required: true };
	if (
		input.notificationEvents !== undefined &&
		(!input.notificationEvents ||
			typeof input.notificationEvents !== "object" ||
			Array.isArray(input.notificationEvents))
	)
		throw new Error("Invalid notification events.");
	const notificationEvents = { ...defaultEvents, ...input.notificationEvents };
	if (
		Object.keys(notificationEvents).some((key) => !Object.hasOwn(defaultEvents, key)) ||
		Object.values(notificationEvents).some((value) => typeof value !== "boolean")
	)
		throw new Error("Invalid notification events.");
	const notificationSounds = { enabled: true, volume: 25, completed: true, interrupted: true, inputRequired: true, ...input.notificationSounds };
    if (input.notificationSounds !== undefined && (!input.notificationSounds || typeof input.notificationSounds !== 'object' || Array.isArray(input.notificationSounds))) throw new Error('Invalid notification sounds.');
    if (Object.keys(notificationSounds).some(key => !['enabled', 'volume', 'completed', 'interrupted', 'inputRequired'].includes(key)) ||
        !Number.isFinite(notificationSounds.volume) || notificationSounds.volume < 0 || notificationSounds.volume > 100 ||
        ['enabled', 'completed', 'interrupted', 'inputRequired'].some(key => typeof notificationSounds[key] !== 'boolean')) throw new Error('Invalid notification sounds.');
	const disabledSkills = input.disabledSkills ?? [];
	if (
		!Array.isArray(disabledSkills) ||
		disabledSkills.some((id) => typeof id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))
	)
		throw new Error("Invalid disabledSkills.");
	const browserConcurrency = input.browserConcurrency ?? 3;
    const childTabLimit = input.childTabLimit ?? 3;
    if (![browserConcurrency,childTabLimit].every(value => Number.isInteger(value) && value >= 1 && value <= 12))
        throw new Error("Browser limits must be whole numbers between 1 and 12.");
    const recoveryRetentionDays =
		input.recoveryRetentionDays === undefined ? 30 : input.recoveryRetentionDays;
	if (!Number.isInteger(recoveryRetentionDays) || recoveryRetentionDays < 1 || recoveryRetentionDays > 365)
		throw new Error("Recovery retention must be an integer from 1 to 365 days.");
	const recoveryStorageCapMB =
		input.recoveryStorageCapMB === undefined ? 512 : input.recoveryStorageCapMB;
	if (!Number.isInteger(recoveryStorageCapMB) || recoveryStorageCapMB < 64 || recoveryStorageCapMB > 8192)
		throw new Error("Recovery storage cap must be an integer from 64 to 8192 MB.");
	return {
		mascot: normalizeMascotSettings(input.mascot),
        automaticToolReview, approvalReviewTimeoutSeconds,
        allowAgentGitPush,
		apiServerPort,
		mcpMode,
		webSearchProvider,
		maxConsecutiveToolFailures,
		maxTotalToolFailures,
		notificationsEnabled,
		notifyOnlyWhenBackgrounded,
		notificationEvents,
        notificationSounds,
		disabledSkills: [...new Set(disabledSkills)],
		browserConcurrency, childTabLimit,
        recoveryRetentionDays,
		recoveryStorageCapMB,
	};
}
function getAppSettings() {
	const { db } = require("./db");
	const rows = db
		.prepare(
			"SELECT key, value_json FROM app_settings WHERE key IN ('mascot', 'automaticToolReview', 'approvalReviewTimeoutSeconds', 'allowAgentGitPush', 'apiServerPort', 'mcpMode', 'webSearchProvider', 'maxConsecutiveToolFailures', 'maxTotalToolFailures', 'notificationsEnabled', 'notifyOnlyWhenBackgrounded', 'notificationEvents', 'notificationSounds', 'disabledSkills', 'recoveryRetentionDays', 'recoveryStorageCapMB', 'browserConcurrency', 'childTabLimit')",
		)
		.all();
	return normalizeAppSettings(Object.fromEntries(rows.map((row) => [row.key, JSON.parse(row.value_json)])));
}
function saveAppSettings(input) {
	if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid app settings.");
	const settings = normalizeAppSettings({ ...getAppSettings(), ...input });
	const { db } = require("./db");
	const save = db.prepare(
		"INSERT INTO app_settings(key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
	);
	db.transaction(() => {
        save.run('browserConcurrency', JSON.stringify(settings.browserConcurrency));
        save.run('childTabLimit', JSON.stringify(settings.childTabLimit));
        save.run('automaticToolReview', JSON.stringify(settings.automaticToolReview));
        save.run('approvalReviewTimeoutSeconds', JSON.stringify(settings.approvalReviewTimeoutSeconds));
        save.run('allowAgentGitPush', JSON.stringify(settings.allowAgentGitPush));
		save.run("mascot", JSON.stringify(settings.mascot));
		save.run("apiServerPort", JSON.stringify(settings.apiServerPort));
		save.run("mcpMode", JSON.stringify(settings.mcpMode));
		save.run("webSearchProvider", JSON.stringify(settings.webSearchProvider));
		save.run("maxConsecutiveToolFailures", JSON.stringify(settings.maxConsecutiveToolFailures));
		save.run("maxTotalToolFailures", JSON.stringify(settings.maxTotalToolFailures));
		save.run("notificationsEnabled", JSON.stringify(settings.notificationsEnabled));
		save.run("notifyOnlyWhenBackgrounded", JSON.stringify(settings.notifyOnlyWhenBackgrounded));
		save.run("notificationEvents", JSON.stringify(settings.notificationEvents));
        save.run("notificationSounds", JSON.stringify(settings.notificationSounds));
		save.run("disabledSkills", JSON.stringify(settings.disabledSkills));
		save.run("recoveryRetentionDays", JSON.stringify(settings.recoveryRetentionDays));
		save.run("recoveryStorageCapMB", JSON.stringify(settings.recoveryStorageCapMB));
	})();
	require("./recoveryStore").scheduleRecoveryMaintenance();
	return settings;
}
Object.assign(module.exports, { normalizeAppSettings, getAppSettings, saveAppSettings });

function saveNotificationPrefs(patch) {
	if (
		!patch ||
		typeof patch !== "object" ||
		Array.isArray(patch) ||
		Object.keys(patch).some(
			(key) =>
				!["notificationsEnabled", "notifyOnlyWhenBackgrounded", "notificationEvents", "notificationSounds"].includes(key),
		)
	)
		throw new Error("Invalid notification preferences.");
	if (
		patch.notificationEvents !== undefined &&
		(!patch.notificationEvents ||
			typeof patch.notificationEvents !== "object" ||
			Array.isArray(patch.notificationEvents))
	)
		throw new Error("Invalid notification events.");
	if (patch.notificationSounds !== undefined && (!patch.notificationSounds || typeof patch.notificationSounds !== 'object' || Array.isArray(patch.notificationSounds))) throw new Error('Invalid notification sounds.');
	const current = getAppSettings();
	return saveAppSettings({
		...current,
		...patch,
		notificationEvents: { ...current.notificationEvents, ...patch.notificationEvents },
        notificationSounds: patch.notificationSounds === undefined ? current.notificationSounds : { ...current.notificationSounds, ...patch.notificationSounds },
	});
}
module.exports.saveNotificationPrefs = saveNotificationPrefs;

function getRagSettings() {
	const { db } = require("./db");
	const row = db.prepare("SELECT value_json FROM app_settings WHERE key = 'rag'").get();
	return row
		? JSON.parse(row.value_json)
		: { embeddingPort: 8081, embeddingModel: "", embeddingApiKey: "" };
}
function saveRagSettings(input) {
	if (
		!input ||
		!Number.isInteger(input.embeddingPort) ||
		input.embeddingPort < 1 ||
		input.embeddingPort > 65535 ||
		typeof input.embeddingModel !== "string" ||
		typeof input.embeddingApiKey !== "string"
	)
		throw new Error("Invalid local embedding settings.");
	const settings = {
		embeddingPort: input.embeddingPort,
		embeddingModel: input.embeddingModel.trim(),
		embeddingApiKey: input.embeddingApiKey,
	};
	const { db } = require("./db");
	db.prepare(
		"INSERT INTO app_settings(key, value_json) VALUES ('rag', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
	).run(JSON.stringify(settings));
	return settings;
}
Object.assign(module.exports, { getRagSettings, saveRagSettings });
