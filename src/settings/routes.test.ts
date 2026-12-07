import { describe, expect, test } from "bun:test";
import {
	PluginRouteError,
	createSettingsAccess,
	resolvePluginEncryptionKeys,
	type OptionsRepository,
	type RouteContext,
} from "emdash";
import { resolveOptions } from "../options.ts";
import { KEY_SECRET_SCHEMA, createSettingsKeyStore } from "../secrets/settings-key.ts";
import { PLUGIN_ID, portError, type SettingsView } from "../types.ts";
import {
	canManageSettings,
	getSettingsView,
	keyErrorMessage,
	saveKey,
	saveSettings,
	settingsRoutes,
	toRouteError,
	validateSettingsInput,
	type SettingsHandlerDeps,
} from "./routes.ts";

const KEY = "sk-test-routes-0123456789";
const options = resolveOptions();
const cfEnv = { CF_ACCOUNT_ID: "acct-1", CF_API_TOKEN: "cf-token" };

const fakeOptions = () => {
	const rows = new Map<string, unknown>();
	const repo = {
		get: async (name: string) => (rows.has(name) ? rows.get(name) : null),
		set: async (name: string, value: unknown) => {
			rows.set(name, structuredClone(value));
		},
	};
	return { rows, repo: repo as unknown as OptionsRepository };
};

const setup = async (env: Record<string, unknown> = {}, fetchFn?: typeof fetch) => {
	const body = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
	const keys = await resolvePluginEncryptionKeys({
		EMDASH_ENCRYPTION_KEY: `emdash_enc_v1_${body}`,
	});
	const { rows, repo } = fakeOptions();
	const settings = createSettingsAccess(repo, PLUGIN_ID, {}, keys);
	const deps: SettingsHandlerDeps = {
		settings,
		env,
		options,
		encryption: { keys },
		...(fetchFn === undefined ? {} : { fetch: fetchFn }),
	};
	const endpointKeys = createSettingsKeyStore(
		createSettingsAccess(repo, PLUGIN_ID, { ...KEY_SECRET_SCHEMA }, keys),
		{ keys },
	);
	return { rows, deps, endpointKeys };
};

const routeErrorOf = async (p: Promise<unknown>): Promise<PluginRouteError> => {
	const err = await p.catch((e: unknown) => e);
	expect(err).toBeInstanceOf(PluginRouteError);
	return err as PluginRouteError;
};

describe("canManageSettings", () => {
	test("admins only (plugins:manage)", () => {
		expect(canManageSettings({ role: 50 })).toBe(true);
		expect(canManageSettings({ role: 40 })).toBe(false);
		expect(canManageSettings(undefined)).toBe(false);
		expect(canManageSettings(null)).toBe(false);
	});
});

describe("validateSettingsInput", () => {
	test("openai-compatible needs a base URL", () => {
		const r = validateSettingsInput({ provider: "openai-compatible", model: "m" }, {}, options);
		expect(r.ok).toBe(false);
	});

	test("defaults to Secrets Store when available", () => {
		const r = validateSettingsInput(
			{ provider: "anthropic", model: "m", gateway: "gw" },
			cfEnv,
			options,
		);
		expect(r.ok && r.settings.keyStore).toBe("secrets-store");
	});

	test("defaults to encrypted settings without a Cloudflare token", () => {
		const r = validateSettingsInput(
			{ provider: "anthropic", model: "m", gateway: "gw" },
			{},
			options,
		);
		expect(r.ok && r.settings.keyStore).toBe("settings");
	});

	test("admin may choose settings when both are available", () => {
		const r = validateSettingsInput(
			{ provider: "anthropic", model: "m", gateway: "gw", keyStore: "settings" },
			cfEnv,
			options,
		);
		expect(r.ok && r.settings.keyStore).toBe("settings");
	});

	test("refuses Secrets Store when unavailable", () => {
		const r = validateSettingsInput(
			{ provider: "anthropic", model: "m", keyStore: "secrets-store" },
			cfEnv,
			options,
		);
		expect(r.ok).toBe(false);
	});

	test("reports schema issues by path, as a record EmDash forwards", () => {
		const r = validateSettingsInput({ provider: "anthropic", model: "" }, {}, options);
		expect(!r.ok && r.details).toEqual({
			issues: [{ path: "model", message: expect.any(String) }],
		});
		expect(!r.ok && r.message).toStartWith("Invalid settings: model: ");
	});

	test("refuses a minimum role below the package floor, naming the floor", () => {
		const r = validateSettingsInput(
			{ provider: "anthropic", model: "m", minRole: "contributor" },
			{},
			options,
		);
		expect(r.ok).toBe(false);
		expect(!r.ok && r.message).toContain("editor");
		const raised = validateSettingsInput(
			{ provider: "anthropic", model: "m", minRole: "admin" },
			{},
			options,
		);
		expect(raised.ok).toBe(true);
	});

	test("a lower package floor allows lower roles", () => {
		const r = validateSettingsInput(
			{ provider: "anthropic", model: "m", minRole: "author" },
			{},
			resolveOptions({ minRole: "author" }),
		);
		expect(r.ok).toBe(true);
	});
});

describe("settings handlers", () => {
	test("empty view before anything is saved", async () => {
		const { deps } = await setup();
		expect(await getSettingsView(deps)).toEqual({
			settings: null,
			key: { set: false, store: null, updatedAt: null },
			availableKeyStores: ["settings"],
			cloudflareConfigured: false,
			minRoleFloor: "editor",
		});
	});

	test("the view says when Cloudflare credentials are set, before any gateway is saved", async () => {
		const { deps } = await setup(cfEnv);
		const view = await getSettingsView(deps);
		expect(view.cloudflareConfigured).toBe(true);
		expect(view.availableKeyStores).toEqual(["settings"]);
	});

	test("a minimum role below the floor is a 400", async () => {
		const { deps } = await setup();
		const err = await routeErrorOf(
			saveSettings(deps, { provider: "openai", model: "m", minRole: "author" }),
		);
		expect(err.status).toBe(400);
		expect(err.message).toContain("editor");
	});

	test("save settings, then the view shows them", async () => {
		const { deps } = await setup();
		const view = await saveSettings(deps, { provider: "openai", model: "gpt-5.5" });
		expect(view.settings?.model).toBe("gpt-5.5");
		expect(view.settings?.keyStore).toBe("settings");
	});

	test("switching provider and model takes effect on the next read", async () => {
		const { deps } = await setup();
		await saveSettings(deps, { provider: "openai", model: "gpt-5.5" });
		await saveSettings(deps, { provider: "workers-ai", model: "@cf/meta/llama" });
		const view = await getSettingsView(deps);
		expect(view.settings?.provider).toBe("workers-ai");
		expect(view.settings?.model).toBe("@cf/meta/llama");
	});

	test("invalid settings are a 400", async () => {
		const { deps } = await setup();
		const err = await routeErrorOf(saveSettings(deps, { provider: "x" }));
		expect(err.status).toBe(400);
	});
});

describe("key handler, encrypted settings", () => {
	test("saves the key write-only; reload shows only that it's set", async () => {
		const { deps, rows, endpointKeys } = await setup();
		await saveSettings(deps, { provider: "anthropic", model: "claude" });
		const status = await saveKey(deps, { key: KEY });
		expect(status).toEqual({ set: true, store: "settings", updatedAt: expect.any(String) });

		const view: SettingsView = await getSettingsView(deps);
		expect(view.key.set).toBe(true);
		expect(view.key.store).toBe("settings");
		expect(JSON.stringify(view)).not.toContain(KEY);
		expect(JSON.stringify(status)).not.toContain(KEY);
		// Not in D1 as plain text.
		expect(JSON.stringify([...rows])).not.toContain(KEY);
		// The endpoint can still use it.
		expect(await endpointKeys.resolve({ provider: "anthropic" })).toEqual({
			kind: "api-key",
			apiKey: KEY,
		});
	});

	test("changing an openai-compatible base URL drops the key until it's saved again", async () => {
		const { deps, endpointKeys } = await setup();
		const first = { provider: "openai-compatible", model: "m", baseURL: "https://llm.example/v1" };
		await saveSettings(deps, first);
		await saveKey(deps, { key: KEY });
		expect((await getSettingsView(deps)).key.set).toBe(true);

		const moved = await saveSettings(deps, { ...first, baseURL: "https://other.example/v1" });
		expect(moved.key.set).toBe(false);
		expect(
			await endpointKeys.resolve({
				provider: "openai-compatible",
				endpoint: "https://other.example",
			}),
		).toEqual({ kind: "none" });
	});

	test("refuses a key before a keyed provider is saved", async () => {
		const { deps } = await setup();
		expect((await routeErrorOf(saveKey(deps, { key: KEY }))).status).toBe(400);
		await saveSettings(deps, { provider: "workers-ai", model: "@cf/m" });
		expect((await routeErrorOf(saveKey(deps, { key: KEY }))).status).toBe(400);
	});

	test("a bad key is a 400 that doesn't quote it", async () => {
		const { deps } = await setup();
		await saveSettings(deps, { provider: "anthropic", model: "claude" });
		const err = await routeErrorOf(saveKey(deps, { key: "short" }));
		expect(err.status).toBe(400);
		expect(err.details).toBeUndefined();
		expect(err.message).not.toContain("short");
	});
});

describe("key handler, Secrets Store", () => {
	test("writes to AI Gateway, not to settings", async () => {
		const calls: Array<{ url: string; method: string }> = [];
		const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
			calls.push({ url: String(input), method: init?.method ?? "GET" });
			const result =
				init?.method === "POST"
					? {
							id: "cfg-1",
							provider_slug: "anthropic",
							alias: "default",
							modified_at: "2026-12-06T10:00:00.000Z",
							secret_preview: "sk-...6789",
						}
					: [];
			return Response.json({ success: true, result });
		}) as typeof fetch;
		const { deps, rows } = await setup(cfEnv, fetchFn);
		await saveSettings(deps, { provider: "anthropic", model: "claude", gateway: "site-gw" });
		// Saving settings reads the key status once.
		calls.length = 0;

		const status = await saveKey(deps, { key: KEY });
		expect(status).toEqual({
			set: true,
			store: "secrets-store",
			updatedAt: "2026-12-06T10:00:00.000Z",
		});
		expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);
		expect(calls[1]?.url).toContain(
			"/accounts/acct-1/ai-gateway/gateways/site-gw/provider_configs",
		);
		expect(JSON.stringify([...rows])).not.toContain(KEY);
		expect(JSON.stringify(status)).not.toContain("sk-...6789");
	});

	test("first save without a store choice puts the key on the gateway, never in D1", async () => {
		const methods: string[] = [];
		const fetchFn = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			methods.push(init?.method ?? "GET");
			const result =
				init?.method === "POST"
					? {
							id: "cfg-1",
							provider_slug: "anthropic",
							alias: "default",
							modified_at: "2026-12-06T10:00:00.000Z",
						}
					: [];
			return Response.json({ success: true, result });
		}) as typeof fetch;
		const { deps, rows } = await setup(cfEnv, fetchFn);
		// What the settings page sends on a first save: no keyStore.
		const view = await saveSettings(deps, {
			provider: "anthropic",
			model: "claude",
			gateway: "site-gw",
			systemPrompt: "",
			minRole: "editor",
		});
		expect(view.settings?.keyStore).toBe("secrets-store");
		const status = await saveKey(deps, { key: KEY });
		expect(status.store).toBe("secrets-store");
		expect(methods).toContain("POST");
		const names = [...rows.keys()];
		expect(names.some((n) => n.includes("providerKey.anthropic"))).toBe(false);
		expect(names.some((n) => n.includes("providerKeyMeta.anthropic"))).toBe(false);
		expect(JSON.stringify([...rows])).not.toContain(KEY);
	});

	test("a gateway failure maps to a safe route error", async () => {
		const fetchFn = (async () =>
			new Response("denied sk-leak", { status: 403 })) as unknown as typeof fetch;
		const { deps } = await setup(cfEnv, fetchFn);
		await saveSettings(deps, { provider: "anthropic", model: "claude", gateway: "site-gw" });
		const err = await routeErrorOf(saveKey(deps, { key: KEY }));
		expect(err.status).toBe(403);
		expect(err.message).not.toContain("sk-leak");
		// The view still loads, with the key shown as not set.
		expect((await getSettingsView(deps)).key.set).toBe(false);
	});
});

describe("toRouteError", () => {
	test("maps port errors and hides others", () => {
		expect(toRouteError(portError("not-found", "x")).status).toBe(404);
		expect(toRouteError(portError("unavailable", "x")).status).toBe(503);
		const hidden = toRouteError(new Error("db exploded with sk-secret"));
		expect(hidden.status).toBe(500);
		expect(hidden.message).not.toContain("sk-secret");
	});
});

/** A RouteContext with the fields the settings routes read. */
const routeCtx = async (method: string, input: unknown, role: number) => {
	const { deps } = await setup();
	return {
		settings: deps.settings,
		input,
		request: new Request("https://site.test/_emdash/api/plugins/emdash-assistant/settings", {
			method,
		}),
		user: { id: "u1", email: "a@site.test", name: null, role, createdAt: "2026-01-01" },
	} as unknown as RouteContext;
};

describe("settingsRoutes", () => {
	const routes = settingsRoutes({ options, env: async () => ({}) });
	const ctx = routeCtx;

	test("declares plugins:manage and methods", () => {
		expect(routes.settings.permission).toBe("plugins:manage");
		expect(routes.key.permission).toBe("plugins:manage");
		expect(routes.settings.methods).toEqual(["GET", "POST"]);
		expect(routes.key.methods).toEqual(["POST"]);
	});

	test("an editor is refused", async () => {
		const err = await routeErrorOf(routes.settings.handler(await ctx("GET", {}, 40)));
		expect(err.status).toBe(403);
	});

	test("GET reads, POST saves", async () => {
		const c = await ctx("POST", { provider: "openai", model: "gpt-5.5" }, 50);
		const saved = (await routes.settings.handler(c)) as SettingsView;
		expect(saved.settings?.model).toBe("gpt-5.5");
		const read = (await routes.settings.handler({
			...c,
			request: new Request("https://site.test/x", { method: "GET" }),
		} as RouteContext)) as SettingsView;
		expect(read.settings?.model).toBe("gpt-5.5");
	});
});

describe("key status failures", () => {
	test("the view still loads, with a safe reason, when the gateway refuses the token", async () => {
		const refused = (async () =>
			new Response(JSON.stringify({ errors: [{ message: "bad token cf-token" }] }), {
				status: 401,
			})) as unknown as typeof fetch;
		const { deps } = await setup(cfEnv, refused);
		const view = await saveSettings(deps, { provider: "anthropic", model: "m", gateway: "gw" });
		expect(view.settings?.keyStore).toBe("secrets-store");
		expect(view.key).toEqual({ set: false, store: null, updatedAt: null });
		expect(typeof view.keyError).toBe("string");
		expect(view.keyError).not.toContain("cf-token");
		expect(view.keyError).not.toContain("bad token");
	});

	test("errors that aren't port errors get a fixed message", () => {
		expect(keyErrorMessage(new Error("raw upstream body"))).toBe(
			"The key status couldn't be read.",
		);
		expect(keyErrorMessage(portError("unavailable", "Gateway gone."))).toBe("Gateway gone.");
	});
});
