"use strict";
const { createHash, randomUUID } = require("node:crypto");
const fingerprint = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Run-owned, bounded state. No grants are inferred from this manifest: the
// existing permission guard and dispatcher still authorize every operation.
function createManifestStore({ sessionId, runId, epoch, resolve }) {
	const requests = new Map();
	return {
		validateEpoch(request) {
			if (
				!request ||
				request.sessionId !== sessionId ||
				request.runId !== runId ||
				fingerprint(request.epoch) !== fingerprint(epoch())
			)
				throw new Error("TOOL_NOT_ADVERTISED: Request authorization or configuration changed.");
		},
        afterAuthorization(request, policyRevision) {
            // guardTool permits a revision transition only through a trusted
            // saved-approval receipt. Keep configuration and later revocations
            // checked while adopting that one authorized policy revision.
            const authorized = policyRevision == null ? request : {
                ...request, epoch: { ...request.epoch, permission: policyRevision },
            };
            this.validateEpoch(authorized);
            return authorized;
        },
		record(tools, authoritativeTools = tools) {
			const authoritative = new Map(authoritativeTools.map(tool => [tool.function.name, tool.function.parameters]));
			const requestId = randomUUID();
			const names = new Set();
			const entries = new Map(
				tools.map((tool) => {
					if (names.has(tool.function.name))
						throw new Error("TOOL_NAME_CONFLICT: Duplicate advertised tool name.");
					names.add(tool.function.name);
					const identity = resolve(tool.function.name);
					return [
						tool.function.name,
						{ ...identity, schema: fingerprint(authoritative.get(tool.function.name) ?? tool.function.parameters), parameters: structuredClone(tool.function.parameters) },
					];
				}),
			);
			requests.set(requestId, { sessionId, runId, epoch: epoch(), entries });
			// Calls are accepted before the next inference boundary. Pending
			// operations own their accepted execution and never consult this cache.
			if (requests.size > 4) requests.delete(requests.keys().next().value);
			return requestId;
		},
		accept(requestId, name, schema, identity) {
			const request = requests.get(requestId),
				entry = request?.entries.get(name);
			if (!entry || request.sessionId !== sessionId || request.runId !== runId)
				throw new Error("TOOL_NOT_ADVERTISED: Tool does not belong to the originating request.");
			if (fingerprint(request.epoch) !== fingerprint(epoch()))
				throw new Error("TOOL_NOT_ADVERTISED: Request authorization or configuration changed.");
			if (
				entry.schema !== fingerprint(schema) ||
				entry.serverName !== identity.serverName ||
				entry.toolName !== identity.toolName
			)
				throw new Error(
					"TOOL_SCHEMA_CHANGED: Tool identity or schema changed; request refreshed tools.",
				);
			return request;
		},
		validateArguments(request, name, args) {
			// Validate the exact request projection as well as the live schema.
			// A trusted narrowed projection is not a schema/configuration change.
			const entry = request?.entries.get(name);
			if (!entry) throw new Error('TOOL_NOT_ADVERTISED: Missing request tool.');
			require('./toolSchemaValidation').validate(entry.parameters, args);
		},
	};
}
module.exports = { createManifestStore, fingerprint };
