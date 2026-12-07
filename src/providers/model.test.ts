import { describe, expect, test } from "bun:test";
import { generateText } from "ai";
import { isPortError, providerSettingsSchema, type ProviderSettingsInput } from "../types.ts";
import { PLACEHOLDER_KEY, resolveModel } from "./model.ts";

const KEY = "sk-model-test-0123456789";
const settings = (input: ProviderSettingsInput) => providerSettingsSchema.parse(input);

interface Recorded {
	url: string;
	headers: Record<string, string>;
	body: unknown;
}

/** A minimal Anthropic Messages answer. */
const anthropicReply = () =>
	Response.json({
		id: "msg_1",
		type: "message",
		role: "assistant",
		model: "claude-test",
		content: [{ type: "text", text: "hello" }],
		stop_reason: "end_turn",
		stop_sequence: null,
		usage: { input_tokens: 1, output_tokens: 1 },
	});

/** Records fetches; answers with `reply`. */
const recordingFetch = (reply: () => Response) => {
	const calls: Recorded[] = [];
	const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
		calls.push({
			url: String(input),
			headers: Object.fromEntries(new Headers(init?.headers).entries()),
			body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body,
		});
		return reply();
	}) as typeof fetch;
	return { calls, fetch: fetchFn };
};

/** A fake Workers AI binding: provider-native calls go to fetch, Workers AI ids to run. */
const fakeBinding = (reply: () => Response) => {
	const rec = recordingFetch(reply);
	const runs: Array<{ model: string; options: Record<string, unknown> }> = [];
	const binding = {
		fetch: rec.fetch,
		run: async (model: string, _input: unknown, opts: Record<string, unknown>) => {
			runs.push({ model, options: opts });
			return Response.json({
				result: { response: "hi", usage: { prompt_tokens: 1, completion_tokens: 1 } },
			});
		},
		aiGatewayLogId: null,
	};
	return { ...rec, runs, ai: binding as unknown as Ai };
};

const ask = (model: ReturnType<typeof resolveModel>) =>
	generateText({ model, prompt: "hi", maxRetries: 0, maxOutputTokens: 64 });

const portCode = (fn: () => unknown): string | undefined => {
	try {
		fn();
	} catch (error) {
		return isPortError(error) ? error.code : "not-a-port-error";
	}
	return undefined;
};

describe("anthropic", () => {
	test("gateway BYOK: through the binding with the alias, no vendor key sent", async () => {
		const { calls, ai } = fakeBinding(anthropicReply);
		const model = resolveModel(
			settings({ provider: "anthropic", model: "claude-test", gateway: "site-gw" }),
			{ kind: "gateway-byok", gateway: "site-gw", alias: "default" },
			{ ai },
		);
		const result = await ask(model);

		expect(result.text).toBe("hello");
		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe(
			"https://workers-binding.ai/ai-gateway/gateways/site-gw/anthropic/v1/messages",
		);
		expect(calls[0]?.headers["cf-aig-byok-alias"]).toBe("default");
		expect(calls[0]?.headers).not.toHaveProperty("x-api-key");
		expect(calls[0]?.headers).not.toHaveProperty("authorization");
		expect(JSON.stringify(calls)).not.toContain(PLACEHOLDER_KEY);
	});

	test("api key with a gateway: through the binding, key forwarded", async () => {
		const { calls, ai } = fakeBinding(anthropicReply);
		const model = resolveModel(
			settings({ provider: "anthropic", model: "claude-test", gateway: "site-gw" }),
			{ kind: "api-key", apiKey: KEY },
			{ ai },
		);
		await ask(model);
		expect(calls[0]?.url).toContain("/ai-gateway/gateways/site-gw/anthropic/");
		expect(calls[0]?.headers["x-api-key"]).toBe(KEY);
		expect(calls[0]?.headers).not.toHaveProperty("cf-aig-byok-alias");
	});

	test("api key without a gateway: straight to the vendor", async () => {
		const { calls, fetch } = recordingFetch(anthropicReply);
		const model = resolveModel(
			settings({ provider: "anthropic", model: "claude-test" }),
			{ kind: "api-key", apiKey: KEY },
			{ fetch },
		);
		expect((await ask(model)).text).toBe("hello");
		expect(calls[0]?.url).toBe("https://api.anthropic.com/v1/messages");
		expect(calls[0]?.headers["x-api-key"]).toBe(KEY);
		expect(calls[0]?.body).toMatchObject({ model: "claude-test" });
	});
});

describe("openai and google over gateway BYOK", () => {
	test.each([
		["openai", "gpt-test", "/ai-gateway/gateways/gw/openai/", "authorization"],
		["google", "gemini-test", "/ai-gateway/gateways/gw/google-ai-studio/", "x-goog-api-key"],
	] as const)("%s routes to its gateway slug without a key", async (provider, id, path, header) => {
		const { calls, ai } = fakeBinding(() => new Response("{}", { status: 500 }));
		const model = resolveModel(
			settings({ provider, model: id, gateway: "gw" }),
			{ kind: "gateway-byok", gateway: "gw", alias: "default" },
			{ ai },
		);
		// The fake answers 500; only the request matters here.
		await ask(model).catch(() => undefined);
		expect(calls[0]?.url).toContain(path);
		expect(calls[0]?.headers["cf-aig-byok-alias"]).toBe("default");
		expect(calls[0]?.headers).not.toHaveProperty(header);
	});
});

describe("workers-ai", () => {
	test("runs the model id on the binding, through the configured gateway", async () => {
		const { runs, ai } = fakeBinding(anthropicReply);
		const model = resolveModel(
			settings({ provider: "workers-ai", model: "@cf/meta/llama-test", gateway: "site-gw" }),
			{ kind: "binding" },
			{ ai },
		);
		await ask(model).catch(() => undefined);
		expect(runs[0]?.model).toBe("@cf/meta/llama-test");
		expect(runs[0]?.options).toMatchObject({ gateway: { id: "site-gw" } });
	});

	test("needs the binding", () => {
		expect(
			portCode(() =>
				resolveModel(settings({ provider: "workers-ai", model: "@cf/m" }), { kind: "binding" }, {}),
			),
		).toBe("unavailable");
	});
});

describe("openai-compatible", () => {
	test("calls the base URL with the key, never the gateway", async () => {
		const { calls, fetch } = recordingFetch(() =>
			Response.json({
				id: "c1",
				object: "chat.completion",
				created: 1,
				model: "local",
				choices: [
					{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" },
				],
				usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
			}),
		);
		const model = resolveModel(
			settings({
				provider: "openai-compatible",
				model: "local",
				baseURL: "https://llm.example/v1",
				gateway: "ignored",
			}),
			{ kind: "api-key", apiKey: KEY },
			{ fetch },
		);
		expect((await ask(model)).text).toBe("ok");
		expect(calls[0]?.url).toBe("https://llm.example/v1/chat/completions");
		expect(calls[0]?.headers["authorization"]).toBe(`Bearer ${KEY}`);
	});

	test("needs a base URL", () => {
		expect(
			portCode(() =>
				resolveModel(
					settings({ provider: "openai-compatible", model: "m" }),
					{ kind: "api-key", apiKey: KEY },
					{},
				),
			),
		).toBe("invalid");
	});
});

describe("refusals", () => {
	test("a keyed provider with no key", () => {
		for (const kind of ["none", "binding"] as const) {
			expect(
				portCode(() => resolveModel(settings({ provider: "openai", model: "m" }), { kind }, {})),
			).toBe("unavailable");
		}
	});

	test("gateway BYOK and gateway routing need the binding", () => {
		expect(
			portCode(() =>
				resolveModel(
					settings({ provider: "anthropic", model: "m", gateway: "gw" }),
					{ kind: "gateway-byok", gateway: "gw", alias: "default" },
					{},
				),
			),
		).toBe("unavailable");
		expect(
			portCode(() =>
				resolveModel(
					settings({ provider: "anthropic", model: "m", gateway: "gw" }),
					{ kind: "api-key", apiKey: KEY },
					{},
				),
			),
		).toBe("unavailable");
	});

	test("error messages never carry the key", () => {
		try {
			resolveModel(
				settings({ provider: "anthropic", model: "m", gateway: "gw" }),
				{ kind: "api-key", apiKey: KEY },
				{},
			);
		} catch (error) {
			expect(String(error)).not.toContain(KEY);
		}
	});
});
