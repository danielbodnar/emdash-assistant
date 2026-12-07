import { describe, expect, test } from "bun:test";
import { memoryConfigStore, memorySecretPort } from "../config/test-fixtures.ts";
import { resolveOptions } from "../options.ts";
import {
	EXTENSION_ROUTES,
	isPortError,
	providerSettingsSchema,
	searchSecretName,
	type ExtensionRouteDeps,
	type ExtensionRouteMethod,
	type ProviderSettings,
} from "../types.ts";
import { webSearchRoutes } from "./routes.ts";
import { serialized } from "./test-fetch.ts";

const KEY = "fixture-brave-key-abcdef";
const options = resolveOptions();

const makeDeps = (
	over: { provider?: ProviderSettings | null; env?: Record<string, unknown> } = {},
): ExtensionRouteDeps & { secrets: ReturnType<typeof memorySecretPort> } => ({
	config: memoryConfigStore(),
	secrets: memorySecretPort(),
	env: over.env ?? {},
	options,
	provider:
		over.provider === undefined
			? providerSettingsSchema.parse({ provider: "anthropic", model: "claude-opus-5-5" })
			: over.provider,
	fetch: (() => {
		throw new Error("no network in route tests");
	}) as unknown as typeof fetch,
	now: () => new Date("2026-12-06T00:00:00.000Z"),
	newId: () => "id-1",
	log: { warn: () => undefined },
});

const call = async (
	deps: ExtensionRouteDeps,
	route: typeof EXTENSION_ROUTES.webSearch | typeof EXTENSION_ROUTES.webSearchKey,
	method: ExtensionRouteMethod,
	input: unknown = {},
) => {
	const handler = webSearchRoutes[route];
	if (handler === undefined) throw new Error(`no route ${route}`);
	expect(handler.methods).toContain(method);
	return handler.handler(deps, input, method);
};

describe("web-search", () => {
	test("GET returns defaults: off, auto, Brave, no keys", async () => {
		const view = await call(makeDeps(), EXTENSION_ROUTES.webSearch, "GET");
		expect(view).toEqual({
			settings: {
				enabled: false,
				mode: "auto",
				api: "brave",
				maxResults: 5,
				maxCallsPerRequest: 5,
				readPage: true,
			},
			keys: {
				brave: { set: false, updatedAt: null },
				tavily: { set: false, updatedAt: null },
				exa: { set: false, updatedAt: null },
			},
			nativeAvailable: true,
			browserRendering: false,
		});
	});

	test("nativeAvailable follows the provider", async () => {
		const workersAi = providerSettingsSchema.parse({
			provider: "workers-ai",
			model: "@cf/openai/gpt-oss-120b",
		});
		expect(
			await call(makeDeps({ provider: workersAi }), EXTENSION_ROUTES.webSearch, "GET"),
		).toMatchObject({ nativeAvailable: false });
		expect(
			await call(makeDeps({ provider: null }), EXTENSION_ROUTES.webSearch, "GET"),
		).toMatchObject({ nativeAvailable: false });
	});

	test("browserRendering follows the Worker env", async () => {
		const env = {
			[options.cloudflare.accountIdEnv]: "0123456789abcdef0123456789abcdef",
			[options.cloudflare.apiTokenEnv]: "cf-fixture-token-xyz",
		};
		const view = await call(makeDeps({ env }), EXTENSION_ROUTES.webSearch, "GET");
		expect(view).toMatchObject({ browserRendering: true });
		expect(serialized(view)).not.toContain("cf-fixture-token-xyz");
	});

	test("POST saves settings and answers the view", async () => {
		const deps = makeDeps();
		const body = {
			enabled: true,
			mode: "api",
			api: "tavily",
			maxResults: 3,
			maxCallsPerRequest: 2,
			readPage: false,
		} as const;
		expect(await call(deps, EXTENSION_ROUTES.webSearch, "POST", body)).toMatchObject({
			settings: body,
		});
		expect(await deps.config.webSearch.get()).toEqual(body);
	});

	test("POST refuses invalid settings", async () => {
		const error = await call(makeDeps(), EXTENSION_ROUTES.webSearch, "POST", {
			enabled: true,
			maxResults: 11,
		}).catch((e: unknown) => e);
		expect(isPortError(error) && error.code).toBe("invalid");
	});
});

describe("web-search/key", () => {
	test("saving a key answers its status and the key never appears in a response", async () => {
		const deps = makeDeps();
		const status = await call(deps, EXTENSION_ROUTES.webSearchKey, "POST", {
			api: "brave",
			value: `  ${KEY}  `,
		});
		expect(status).toEqual({ set: true, updatedAt: "2026-12-06T00:00:00.000Z" });
		expect(deps.secrets.values.get(searchSecretName("brave"))?.value).toBe(KEY);

		const view = await call(deps, EXTENSION_ROUTES.webSearch, "GET");
		expect(view).toMatchObject({ keys: { brave: { set: true } } });
		for (const response of [status, view]) expect(serialized(response)).not.toContain(KEY);
	});

	test("an empty value deletes the key", async () => {
		const deps = makeDeps();
		await call(deps, EXTENSION_ROUTES.webSearchKey, "POST", { api: "exa", value: KEY });
		expect(
			await call(deps, EXTENSION_ROUTES.webSearchKey, "POST", { api: "exa", value: " " }),
		).toEqual({ set: false, updatedAt: null });
		expect(deps.secrets.values.has(searchSecretName("exa"))).toBe(false);
	});

	test("refuses an unknown API", async () => {
		const error = await call(makeDeps(), EXTENSION_ROUTES.webSearchKey, "POST", {
			api: "bing",
			value: KEY,
		}).catch((e: unknown) => e);
		expect(isPortError(error) && error.code).toBe("invalid");
		expect(serialized(error)).not.toContain(KEY);
	});

	test("refuses GET", () => {
		expect(webSearchRoutes[EXTENSION_ROUTES.webSearchKey]?.methods).toEqual(["POST"]);
	});
});
