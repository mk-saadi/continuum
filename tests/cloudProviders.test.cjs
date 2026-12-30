const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
let stored = [];
const originalLoad = Module._load;
Module._load = function (name, ...args) {
	if (name === "./db")
		return {
			db: {
				prepare: () => ({
					get: () => ({ value_json: JSON.stringify(stored) }),
					run: (value) => {
						stored = JSON.parse(value);
					},
				}),
			},
		};
	return originalLoad.call(this, name, ...args);
};
const {
	fetchCloudModels,
	getCloudProviders,
	saveCloudProvider,
	deleteCloudProvider,
	createCloudFetch,
	anthropicPayload,
	validateChatProvider,
} = require("../src/main/cloudProviders");

test('agent retry resends only the same cloud inference request and retains its signal', async () => {
  saveCloudProvider({ id: 'retry-fixture', name: 'Retry fixture', baseUrl: 'https://fixture.example/v1', apiKey: 'fixture-key', modelId: 'fixture' });
  const bodies = [], recovery = [];
  const adapter = createCloudFetch({ type: 'cloud', provider: 'retry-fixture', model: 'fixture' }, {
    retry: true, retryOptions: { sleep: async () => {}, random: () => 0.5 }, onRetry: event => recovery.push(event),
    fetchImpl: async (_url, options) => {
      bodies.push(options.body);
      assert.ok(options.signal);
      return bodies.length === 1 ? new Response('', { status: 503 }) : Response.json({ choices: [] });
    },
  });
  const messages = [{ role: 'user', content: 'Continue' }, { role: 'assistant', content: null,
    tool_calls: [{ id: 'done', type: 'function', function: { name: 'execute_command', arguments: '{"command":"fixture"}' } }] },
    { role: 'tool', tool_call_id: 'done', content: 'SAVED_RESULT' }];
  assert.equal((await adapter('cloud:chat', { body: JSON.stringify({ messages }) })).status, 200);
  assert.equal(bodies.length, 2); assert.equal(bodies[0], bodies[1]);
  assert.match(bodies[1], /SAVED_RESULT/);
  assert.deepEqual(recovery.map(e => e.state), ['waiting', 'connected']);
});

for (const provider of ["kimi", "groq", "local-server"])
	test(`${provider} routes to a custom endpoint with credentials and portable parameters`, async () => {
		const baseUrl =
			provider === "local-server" ? "http://localhost:8787/v1" : `https://${provider}.example/v1`;
		saveCloudProvider({
			id: provider,
			name: provider,
			baseUrl: baseUrl + "/",
			modelId: "chosen-model",
			apiKey: "test-key",
		});
		const signal = new AbortController().signal;
		const adapter = createCloudFetch(
			{ type: "cloud", provider, model: "chosen-model" },
			{
				apiKey: "test-key",
				fetchImpl: async (url, options) => {
					assert.equal(url, baseUrl + "/chat/completions");
					assert.equal(options.headers.Authorization, "Bearer test-key");
					assert.equal(options.signal, signal);
					const body = JSON.parse(options.body);
					assert.equal(body.model, "chosen-model");
					assert.equal(body.stream, true);
					for (const key of [
						"cache_prompt",
						"top_k",
						"repeat_penalty",
						"thinking_budget",
						"max_tokens",
					])
						assert.equal(key in body, false);
					assert.equal("tools" in body, false);
					return new Response("data: [DONE]\n\n", {
						headers: { "content-type": "text/event-stream" },
					});
				},
			},
		);
		const response = await adapter("http://localhost:1234", {
			signal,
			body: JSON.stringify({
				model: "/local.gguf",
				messages: [{ role: "user", content: "Hi" }],
				tools: [],
				top_k: 40,
				max_tokens: -1,
				cache_prompt: true,
			}),
		});
		assert.equal(await response.text(), "data: [DONE]\n\n");
	});

test("OpenAI-compatible cloud requests map only metadata-advertised reasoning controls", async () => {
	saveCloudProvider({
		id: "budget",
		name: "Budget API",
		baseUrl: "https://budget.example/v1",
		modelId: "reasoner",
		apiKey: "test-key",
	});
	const descriptor = (effective, supportedParameters) => ({
		effective,
		capabilities: { family: "compatible", metadata: { supportedParameters } },
	});
	const bodies = [];
	const adapter = createCloudFetch(
		{ type: "cloud", provider: "budget", model: "reasoner" },
		{
			getMetadata: async () => [{ providerId: "budget", modelId: "reasoner",
				reasoning: { supported: true, supports_max_tokens: true },
				supportedParameters: ["reasoning", "reasoning_effort"] }],
			fetchImpl: async (_url, options) => {
				bodies.push(JSON.parse(options.body));
				return new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
			},
		},
	);
	await adapter("", { body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }],
		reasoning: descriptor({ mode: "budget", effort: null, budget: 2500 }, ["reasoning"]) }) });
	await adapter("", { body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }],
		reasoning: descriptor({ mode: "effort", effort: "high", budget: null }, ["reasoning_effort"]) }) });
	// A provider that advertises nothing never receives an invented field.
	await adapter("", { body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }],
		reasoning: descriptor({ mode: "off", effort: null, budget: null }, []) }) });
	assert.deepEqual(bodies[0].reasoning, { max_tokens: 2500 });
	assert.equal(bodies[1].reasoning_effort, "high");
	assert.equal(Object.hasOwn(bodies[2], "reasoning"), false);
	assert.equal(Object.hasOwn(bodies[2], "reasoning_effort"), false);
	assert.equal(Object.hasOwn(bodies[0], "reasoning_budget"), false);
});

test("Anthropic translates system, tools, multiple tool results and images", () => {
	const payload = anthropicPayload(
		{
			messages: [
				{ role: "system", content: "instructions" },
				{ role: "user", content: "look" },
				{
					role: "assistant",
					content: null,
					tool_calls: [
						{ id: "a", function: { name: "screen", arguments: "{}" } },
						{ id: "b", function: { name: "read", arguments: '{"path":"x"}' } },
					],
				},
				{
					role: "tool",
					tool_call_id: "a",
					content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }],
				},
				{ role: "tool", tool_call_id: "b", content: "hello" },
			],
			tools: [
				{
					type: "function",
					function: { name: "read", description: "Read", parameters: { type: "object" } },
				},
			],
			max_tokens: -1,
		},
		"claude-test",
	);
	assert.equal(payload.system[0].text, "instructions");
	assert.equal(payload.max_tokens, 4096);
	assert.deepEqual(
		payload.messages.map((message) => message.role),
		["user", "assistant", "user"],
	);
	assert.equal(payload.messages[1].content[0].type, "tool_use");
	assert.equal(payload.messages[2].content.length, 2);
	assert.equal(payload.messages[2].content[0].content[0].source.media_type, "image/png");
	assert.deepEqual(payload.tools[0].input_schema, { type: "object" });
	const withThinking = anthropicPayload(
		{ messages: [{ role: "user", content: "Hi" }],
			reasoning: { effective: { mode: "budget", effort: null, budget: 2500 },
				capabilities: { family: "anthropic", metadata: { supportedParameters: [] } } } },
		"claude-test",
	);
	assert.deepEqual(withThinking.thinking, { type: "enabled", budget_tokens: 2500 });
	assert.ok(withThinking.max_tokens > 2500);
	// Adaptive models require thinking.type=adaptive plus output_config.effort.
	const adaptive = anthropicPayload(
		{ messages: [{ role: "user", content: "Hi" }],
			reasoning: { effective: { mode: "effort", effort: "high", budget: null },
				capabilities: { family: "anthropic", metadata: { supportedParameters: [] } } } },
		"claude-opus-4-7",
	);
	assert.deepEqual(adaptive.thinking, { type: "adaptive" });
	assert.deepEqual(adaptive.output_config, { effort: "high" });
	// Off is explicit only where the API accepts a disabled thinking block.
	const adaptiveOff = anthropicPayload(
		{ messages: [{ role: "user", content: "Hi" }],
			reasoning: { effective: { mode: "off", effort: null, budget: null },
				capabilities: { family: "anthropic", metadata: { supportedParameters: [] } } } },
		"claude-opus-4-7",
	);
	assert.deepEqual(adaptiveOff.thinking, { type: "disabled" });
});

test("Anthropic normalizes replies and usage for the existing tool loop", async () => {
	saveCloudProvider({
		id: "anthropic",
		name: "Claude",
		modelId: "claude-test",
		apiKey: "test-key",
		baseUrl: "https://api.anthropic.com/v1",
		apiType: "anthropic",
	});
	const adapter = createCloudFetch(
		{ type: "cloud", provider: "anthropic", model: "claude-test" },
		{
			apiKey: "test-key",
			fetchImpl: async (url, options) => {
				assert.equal(url, "https://api.anthropic.com/v1/messages");
				assert.equal(options.headers["x-api-key"], "test-key");
				assert.equal(options.headers["anthropic-version"], "2023-06-01");
				return Response.json({
					content: [
						{ type: "text", text: "Checking" },
						{ type: "tool_use", id: "tool1", name: "read", input: { path: "x" } },
					],
					usage: { input_tokens: 12, output_tokens: 3 },
				});
			},
		},
	);
	const response = await adapter("", {
		body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }] }),
	});
	const data = await response.json();
	assert.equal(data.choices[0].message.content, "Checking");
	assert.equal(data.choices[0].message.tool_calls[0].function.arguments, '{"path":"x"}');
	assert.deepEqual(data.usage, { prompt_tokens: 12, completion_tokens: 3 });
});

test("Anthropic cache reads and writes survive normalization without double counting", async () => {
	saveCloudProvider({
		id: "anthropic", name: "Claude", modelId: "claude-test", apiKey: "test-key",
		baseUrl: "https://api.anthropic.com/v1", apiType: "anthropic",
	});
	const adapter = createCloudFetch(
		{ type: "cloud", provider: "anthropic", model: "claude-test" },
		{ apiKey: "test-key", fetchImpl: async () => Response.json({
			content: [{ type: "text", text: "Cached answer" }],
			usage: { input_tokens: 500, output_tokens: 20,
				cache_read_input_tokens: 400, cache_creation_input_tokens: 100 },
		}) },
	);
	const data = await (await adapter("", { body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }] }) })).json();
	assert.equal(data.usage.prompt_tokens, 1000, 'gross = uncached + read + created');
	assert.equal(data.usage.completion_tokens, 20);
	assert.equal(data.usage.cache_read_input_tokens, 400);
	assert.equal(data.usage.cache_creation_input_tokens, 100);
	const { phaseStats } = require('../src/lib/completionStats.mjs');
	const normalized = phaseStats({ usage: data.usage, startTime: 0, endTime: 1 });
	assert.equal(normalized.cachedTokens, 400);
	assert.equal(normalized.cacheCreationTokens, 100);
	assert.equal(normalized.uncachedInputTokens, 500);
	assert.equal(normalized.totalTokens, 1020);
});

test("invalid providers fail closed and remote errors never expose credentials", async () => {
	assert.throws(() => validateChatProvider({ type: "cloud", provider: "evil", model: "x" }), /Invalid/);
	assert.deepEqual(validateChatProvider(), { type: "local" });
	saveCloudProvider({ id: "openai", name: "OpenAI", modelId: "x", apiKey: "secret" });
	const adapter = createCloudFetch(
		{ type: "cloud", provider: "openai", model: "x" },
		{ apiKey: "secret", fetchImpl: async () => new Response("secret", { status: 401 }) },
	);
	await assert.rejects(
		adapter("", { body: '{"messages":[]}' }),
		(error) => error.message.includes("HTTP 401") && !error.message.includes("secret"),
	);
});

test("cancellation propagates to the provider request", async () => {
	saveCloudProvider({ id: "anthropic", name: "Claude", modelId: "x", apiKey: "key", apiType: "anthropic" });
	const controller = new AbortController();
	const adapter = createCloudFetch(
		{ type: "cloud", provider: "anthropic", model: "x" },
		{
			apiKey: "key",
			fetchImpl: async (_url, { signal }) => {
				controller.abort();
				signal.throwIfAborted();
			},
		},
	);
	await assert.rejects(adapter("", { signal: controller.signal, body: '{"messages":[]}' }), {
		name: "AbortError",
	});
});

test("provider CRUD keeps secrets private, preserves blank keys and allows any provider model", () => {
	stored = [];
	assert.deepEqual(getCloudProviders(), []);
	const input = {
		id: "custom-1",
		name: " My Server ",
		baseUrl: "http://localhost:9000/v1/",
		modelId: " model-x ",
		apiKey: " secret ",
	};
	const rows = saveCloudProvider(input);
	assert.equal(rows[0].name, "My Server");
	assert.equal(rows[0].baseUrl, "http://localhost:9000/v1");
	assert.equal(rows[0].configured, true);
	assert.ok(!JSON.stringify(rows).includes("secret"));
	saveCloudProvider({ ...input, apiKey: "", modelId: "model-y" });
	assert.equal(stored[0].apiKey, "secret");
	// A text provider serves every model it lists; the chosen model is not
	// pinned to the one saved last.
	assert.deepEqual(
		validateChatProvider({ type: "cloud", provider: input.id, model: "model-x" }),
		{ type: "cloud", provider: input.id, model: "model-x" },
	);
	assert.deepEqual(
		validateChatProvider({ type: "cloud", provider: input.id, model: "model-y" }),
		{ type: "cloud", provider: input.id, model: "model-y" },
	);
	// Text providers can be saved before choosing a model at all.
	const noModel = saveCloudProvider({
		id: "no-model",
		name: "No Model",
		baseUrl: "https://example.com/v1",
		apiKey: "key",
	});
	assert.equal(noModel.find((row) => row.id === "no-model")?.modelId, "");
	assert.deepEqual(
		validateChatProvider({ type: "cloud", provider: "no-model", model: "any-listed-model" }),
		{ type: "cloud", provider: "no-model", model: "any-listed-model" },
	);
	assert.deepEqual(deleteCloudProvider(input.id), noModel.filter((row) => row.id !== input.id));
	assert.throws(() => createCloudFetch({ type: "cloud", provider: input.id, model: "model-y" }), /Invalid/);
	for (const baseUrl of [
		"file:///tmp/key",
		"https://user:secret@example.com",
		"https://example.com?key=secret",
	]) {
		assert.throws(() => saveCloudProvider({ ...input, baseUrl }));
	}
	assert.throws(() => saveCloudProvider({ ...input, baseUrl: "https://remote.example/v1", apiKey: "  " }), /API key/);
	// Local loopback servers (LM Studio, Ollama) are keyless: empty key saves and stays configured.
	const localRows = saveCloudProvider({ ...input, id: "local-nokey", baseUrl: "http://127.0.0.1:1234/v1", apiKey: "", modelId: "local-model" });
	assert.equal(localRows.find(row => row.id === "local-nokey")?.configured, true);
});

test("legacy migration includes only stored providers and keeps Anthropic API selection", () => {
	stored = { anthropic: { model: "claude-test", apiKey: "old-secret" } };
	const rows = getCloudProviders();
	assert.equal(rows.length, 1);
	assert.equal(rows[0].apiType, "anthropic");
	saveCloudProvider({ ...rows[0], name: "Renamed" });
	assert.ok(Array.isArray(stored));
	assert.equal(stored[0].apiKey, "old-secret");
});

test("a provider named Anthropic still defaults to OpenAI-compatible requests", async () => {
	saveCloudProvider({
		id: "anthropic",
		name: "Anthropic",
		modelId: "custom-model",
		apiKey: "key",
		baseUrl: "https://proxy.example/v1",
	});
	const adapter = createCloudFetch(
		{ type: "cloud", provider: "anthropic", model: "custom-model" },
		{
			fetchImpl: async (url, options) => {
				assert.equal(url, "https://proxy.example/v1/chat/completions");
				assert.equal(options.headers.Authorization, "Bearer key");
				const body = JSON.parse(options.body);
				assert.equal(body.max_tokens, 20);
				assert.equal(body.tools[0].function.name, "read");
				return Response.json({ choices: [] });
			},
		},
	);
	await adapter("", {
		body: JSON.stringify({
			messages: [],
			max_tokens: 20,
			tools: [{ type: "function", function: { name: "read", parameters: {} } }],
		}),
	});
});

test("model discovery supports unsaved providers and normalizes model IDs", async () => {
	const result = await fetchCloudModels(
		{ id: "new", baseUrl: "https://custom.example/v1/", apiKey: " new-key " },
		{
			fetchImpl: async (url, options) => {
				assert.equal(url, "https://custom.example/v1/models");
				assert.equal(options.method, "GET");
				assert.equal(options.headers.Authorization, "Bearer new-key");
				assert.equal(options.redirect, "error");
				assert.ok(options.signal);
				return Response.json({
					data: [{ id: "z" }, { id: "a" }, { id: "z" }, {}, null, { id: 3 }, { id: " " }],
				});
			},
		},
	);
	assert.deepEqual(result, { models: ["a", "z"] });
});

test("model discovery uses saved keys without requiring a model selection", async () => {
	saveCloudProvider({ id: "saved", name: "Saved", modelId: "existing", apiKey: "saved-secret" });
	const result = await fetchCloudModels(
		{ id: "saved", baseUrl: "http://localhost:9999/v1", apiKey: "" },
		{
			fetchImpl: async (_url, options) => {
				assert.equal(options.headers.Authorization, "Bearer saved-secret");
				return Response.json({ data: [] });
			},
		},
	);
	assert.deepEqual(result, { models: [] });
});

test("model discovery failures are safe and keep manual entry available", async () => {
	const input = { baseUrl: "https://custom.example", apiKey: "secret" };
	for (const fetchImpl of [
		async () => new Response("secret", { status: 401 }),
		async () => Response.json({ wrong: [] }),
		async () => new Response("invalid json"),
		async () => {
			throw new Error("secret");
		},
	]) {
		const result = await fetchCloudModels(input, { fetchImpl });
		assert.match(result.error, /Failed to fetch models/);
		assert.ok(!result.error.includes("secret"));
	}
	await assert.rejects(fetchCloudModels({ ...input, apiKey: "" }), /API key/);
});

test("cloud chat POST survives a GET-only global.fetch override (sub-agent shim)", async () => {
	const http = require("node:http");
	const server = http.createServer((req, res) => {
		assert.equal(req.method, "POST");
		res.writeHead(200, { "content-type": "application/json" });
		res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }));
	});
	server.listen(0, "127.0.0.1");
	await new Promise(resolve => server.once("listening", resolve));
	const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;

	saveCloudProvider({ id: "shim-guard", name: "Shim Guard", modelId: "m", apiKey: "k", baseUrl });
	// Reproduce the production collision: subAgentRunner installs a GET-only global.fetch.
	const originalGlobalFetch = globalThis.fetch;
	globalThis.fetch = (url, options) => {
		if (options?.method && String(options.method).toUpperCase() !== "GET") {
			return Promise.reject(new TypeError("Sub-agent fetch only supports GET requests."));
		}
		return originalGlobalFetch(url, options);
	};
	try {
		const adapter = createCloudFetch({ type: "cloud", provider: "shim-guard", model: "m" });
		const response = await adapter("", { body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
		assert.equal(response.status, 200);
		const data = await response.json();
		assert.equal(data.choices[0].message.content, "ok");
	} finally {
		globalThis.fetch = originalGlobalFetch;
		server.close();
	}
});

test('model metadata is preserved on request and Anthropic discovery follows pagination', async () => {
  let calls = 0;
  const result = await fetchCloudModels({ baseUrl: 'https://api.anthropic.com/v1', apiType: 'anthropic', apiKey: 'private-key', includeMetadata: true }, { fetchImpl: async (url, options) => {
    assert.equal(options.headers['x-api-key'], 'private-key');
    assert.equal(options.headers['anthropic-version'], '2023-06-01');
    assert.equal(options.headers.Authorization, undefined);
    calls++;
    if (calls === 1) return Response.json({ data: [{ id: 'claude-a', max_input_tokens: 200000, capabilities: { thinking: { supported: true } } }], has_more: true, last_id: 'claude-a' });
    assert.match(url, /after_id=claude-a/);
    return Response.json({ data: [{ id: 'claude-b', max_tokens: 64000, capabilities: { image_input: { supported: true } } }], has_more: false });
  } });
  assert.deepEqual(result.models, ['claude-a', 'claude-b']);
  assert.equal(result.metadata[0].capabilities.reasoning, true);
  assert.equal(result.metadata[1].capabilities.image, true);
  assert.equal(JSON.stringify(result).includes('private-key'), false);
});

test('OpenRouter media is capability-gated and videos use the correct request format', async () => {
 saveCloudProvider({id:'media-input',name:'OpenRouter',baseUrl:'https://openrouter.ai/api/v1',apiKey:'private',modelId:'video-model'});
 const target={type:'cloud',provider:'media-input',model:'video-model'};
 let allowed=true, requests=0, body;
 const adapter=createCloudFetch(target,{getMetadata:async()=>[{providerId:target.provider,modelId:target.model,providerName:'OpenRouter',capabilities:{image:true,audio:true,video:allowed}}],fetchImpl:async(_url,options)=>{requests++;body=JSON.parse(options.body);return Response.json({choices:[]});}});
 const messages=[{role:'user',content:[{type:'input_video',input_video:{data:'AAAA',format:'video/mp4'}},{type:'input_audio',input_audio:{data:'BBBB',format:'wav'}}]}];
 await adapter('https://unused',{body:JSON.stringify({messages})});
 assert.equal(body.messages[0].content[0].type,'video_url');
 assert.equal(body.messages[0].content[0].video_url.url,'data:video/mp4;base64,AAAA');
 assert.equal(body.messages[0].content[1].type,'input_audio');
 allowed=false;await assert.rejects(adapter('https://unused',{body:JSON.stringify({messages})}),/does not support video/);assert.equal(requests,1);
});

test('optional cost rates round-trip and malformed rates are refused', () => {
  saveCloudProvider({ id: 'priced', name: 'Priced', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-5', apiKey: 'secret', pricing: { input: 1.5, output: 6, cacheRead: 0.15 } });
  const row = getCloudProviders('text').find(entry => entry.id === 'priced');
  assert.deepEqual(row.pricing, { input: 1.5, output: 6, cacheRead: 0.15, cacheWrite: null });
  assert.equal(JSON.stringify(row).includes('secret'), false, 'rates never leak the key');
  assert.throws(() => saveCloudProvider({ id: 'priced-bad', name: 'Bad', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-5', apiKey: 'k', pricing: { input: -1, output: 2 } }), /non-negative/);
  assert.throws(() => saveCloudProvider({ id: 'priced-bad2', name: 'Bad', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-5', apiKey: 'k', pricing: { input: 1 } }), /both an input and an output/);
  // Blank rates clear an override back to catalog/provider evidence.
  saveCloudProvider({ id: 'priced', name: 'Priced', baseUrl: 'https://api.openai.com/v1', modelId: 'gpt-5', pricing: { input: '', output: '' } });
  assert.equal(getCloudProviders('text').find(entry => entry.id === 'priced').pricing, null);
});

test('metadata exposes every model a provider offers, without a saved model', async () => {
  stored = [];
  saveCloudProvider({ id: 'multi', name: 'Multi Cloud', baseUrl: 'https://multi.example/v1', apiKey: 'key', apiType: 'openai' });
  const { getCloudModelMetadata } = require('../src/main/cloudProviders');
  const rows = await getCloudModelMetadata({
    fetchImpl: async () => Response.json({ data: [{ id: 'model-one' }, { id: 'model-two' }] }),
  });
  assert.deepEqual(rows.map(row => row.modelId), ['model-one', 'model-two']);
  assert.ok(rows.every(row => row.providerId === 'multi' && !row.error));
});


test('video provider discovery uses the dedicated OpenRouter model catalog', async () => {
  const result = await fetchCloudModels({ baseUrl: 'https://openrouter.ai/api/v1', apiType: 'openrouter', mediaType: 'video', apiKey: 'fixture' }, {
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://openrouter.ai/api/v1/videos/models');
      assert.equal(options.headers.Authorization, 'Bearer fixture');
      return Response.json({ data: [{ id: 'video-model' }] });
    },
  });
  assert.deepEqual(result.models, ['video-model']);
});


test('video providers accept the video API and reject incompatible image APIs', () => {
  const provider = { id: 'video-output', name: 'Video output', baseUrl: 'https://video.example/v1', modelId: 'video-model', apiKey: 'fixture', category: 'media', mediaType: 'video' };
  assert.doesNotThrow(() => saveCloudProvider({ ...provider, apiType: 'video-api' }));
  assert.throws(() => saveCloudProvider({ ...provider, apiType: 'stable-diffusion' }), /video API type/);
  assert.throws(() => saveCloudProvider({ ...provider, mediaType: 'image', apiType: 'video-api' }), /image API type/);
});

for (const stream of [true, false]) {
  for (const choice of [{ type: 'function', function: { name: 'update_plan' } }, 'none', 'required', undefined]) {
    test(`OpenAI-compatible transport preserves plan tool choice ${JSON.stringify(choice)} (stream=${stream})`, async () => {
      saveCloudProvider({ id: 'plan-choice', name: 'Plan choice fixture', baseUrl: 'https://fixture.invalid/v1', modelId: 'fixture', apiKey: 'test-key' });
      const tools = [{ type: 'function', function: { name: 'update_plan', parameters: { type: 'object' } } }];
      let sent;
      const fetch = createCloudFetch({ type: 'cloud', provider: 'plan-choice', model: 'fixture' }, { stream,
        fetchImpl: async (_url, options) => { sent = JSON.parse(options.body); return new Response(JSON.stringify({ choices: [{ message: { content: 'done' } }] }), { headers: { 'content-type': 'application/json' } }); },
      });
      await fetch('cloud:fixture', { body: JSON.stringify({ messages: [{ role: 'user', content: 'Update the plan.' }], tools, tool_choice: choice }) });
      assert.deepEqual(sent.tools, tools);
      assert.deepEqual(sent.tool_choice, choice ?? 'auto');
      assert.equal(sent.stream, stream);
    });
  }
}

test('cutoff follow-up checks cloud context before dispatch and does not retry a failed request', async () => {
  const provider = 'cutoff-fixture';
  const model = 'fixture';
  saveCloudProvider({ id: provider, name: 'Cutoff fixture', baseUrl: 'https://fixture.example/v1',
    apiKey: 'fixture-key', modelId: model });
  const bodies = [];
  const adapter = createCloudFetch({ type: 'cloud', provider, model }, {
    retry: true, retryOptions: { sleep: async () => {} },
    getMetadata: async () => [{ providerId: provider, modelId: model, contextLength: 4096, maxOutputTokens: 2048 }],
    fetchImpl: async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return new Response('', { status: 503 });
    },
  });
  const body = JSON.stringify({ messages: [{ role: 'user', content: 'Answer now.' }], max_tokens: 4096 });
  await assert.rejects(adapter('cloud:chat', { body, cutoffRecovery: { promptFloor: 4000 } }), /insufficient/);
  assert.equal(bodies.length, 0);
  await assert.rejects(adapter('cloud:chat', { body, cutoffRecovery: { promptFloor: 3000 } }), /503/);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].max_tokens, 968);
});

test('direct Claude preserves thinking and reports cutoff before tool-use precedence', async () => {
  const provider = 'claude-cutoff-fixture';
  const model = 'claude-fixture';
  saveCloudProvider({ id: provider, name: 'Claude fixture', baseUrl: 'https://api.anthropic.com/v1',
    apiType: 'anthropic', apiKey: 'fixture-key', modelId: model });
  const adapter = createCloudFetch({ type: 'cloud', provider, model }, {
    fetchImpl: async () => Response.json({ stop_reason: 'max_tokens', content: [
      { type: 'thinking', thinking: 'A visible reasoning summary.' },
      { type: 'tool_use', id: 'truncated', name: 'inspect', input: {} },
    ] }),
  });
  const response = await adapter('cloud:chat', { body: JSON.stringify({ messages: [{ role: 'user', content: 'Check.' }] }) });
  const [choice] = (await response.json()).choices;
  assert.equal(choice.finish_reason, 'length');
  assert.equal(choice.message.reasoning_content, 'A visible reasoning summary.');
  assert.equal(choice.message.tool_calls[0].id, 'truncated');
});

test('Anthropic compaction suppresses callable tools when tool choice is none', () => {
  const request = { messages: [{role:'user',content:'Summarize'}], tools: [{type:'function',function:{name:'read',parameters:{type:'object', properties:{}}}}] };
  assert.equal(anthropicPayload({...request,tool_choice:'none'}, 'test').tools, undefined);
  assert.equal(anthropicPayload(request, 'test').tools.length, 1);
});
