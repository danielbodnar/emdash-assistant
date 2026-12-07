import { describe, expect, test } from "bun:test";
import { resolveOptions } from "../options.ts";
import { providerSettingsSchema, type ProviderSettingsInput } from "../types.ts";
import {
	availableKeyStores,
	chooseKeyStore,
	cloudflareCredentials,
	envString,
	gatewaySlug,
	keyTarget,
} from "./available.ts";

const options = resolveOptions();
const settings = (input: ProviderSettingsInput) => providerSettingsSchema.parse(input);
const cfEnv = { CF_ACCOUNT_ID: "acct", CF_API_TOKEN: "token" };

describe("envString", () => {
	test("trims, and treats empty and non-strings as missing", () => {
		expect(envString({ A: " x " }, "A")).toBe("x");
		expect(envString({ A: "  " }, "A")).toBeNull();
		expect(envString({ A: 1 }, "A")).toBeNull();
		expect(envString({}, "A")).toBeNull();
	});
});

describe("gatewaySlug", () => {
	test("maps the providers AI Gateway can hold keys for", () => {
		expect(gatewaySlug("anthropic")).toBe("anthropic");
		expect(gatewaySlug("openai")).toBe("openai");
		expect(gatewaySlug("google")).toBe("google-ai-studio");
		expect(gatewaySlug("workers-ai")).toBeNull();
		expect(gatewaySlug("openai-compatible")).toBeNull();
	});
});

describe("availableKeyStores", () => {
	const withGateway = settings({ provider: "anthropic", model: "m", gateway: "gw" });

	test("settings only, without settings", () => {
		expect(availableKeyStores(cfEnv, options, null)).toEqual(["settings"]);
	});

	test("secrets-store with credentials, a gateway and a gateway provider", () => {
		expect(availableKeyStores(cfEnv, options, withGateway)).toEqual(["secrets-store", "settings"]);
	});

	test("no secrets-store without a token or account", () => {
		expect(availableKeyStores({ CF_ACCOUNT_ID: "acct" }, options, withGateway)).toEqual([
			"settings",
		]);
		expect(availableKeyStores({ CF_API_TOKEN: "t" }, options, withGateway)).toEqual(["settings"]);
	});

	test("no secrets-store without a gateway", () => {
		const s = settings({ provider: "anthropic", model: "m" });
		expect(availableKeyStores(cfEnv, options, s)).toEqual(["settings"]);
	});

	test("no secrets-store for openai-compatible", () => {
		const s = settings({
			provider: "openai-compatible",
			model: "m",
			gateway: "gw",
			baseURL: "https://llm.example/v1",
		});
		expect(availableKeyStores(cfEnv, options, s)).toEqual(["settings"]);
	});

	test("reads the env var names from the options", () => {
		const custom = resolveOptions({ cloudflare: { accountIdEnv: "ACC", apiTokenEnv: "TOK" } });
		expect(availableKeyStores(cfEnv, custom, withGateway)).toEqual(["settings"]);
		expect(availableKeyStores({ ACC: "a", TOK: "t" }, custom, withGateway)).toEqual([
			"secrets-store",
			"settings",
		]);
		expect(cloudflareCredentials({ ACC: "a", TOK: "t" }, custom)).toEqual({
			accountId: "a",
			apiToken: "t",
		});
	});
});

describe("chooseKeyStore", () => {
	test("prefers secrets-store when nothing was requested", () => {
		expect(chooseKeyStore(undefined, ["secrets-store", "settings"])).toEqual({
			ok: true,
			store: "secrets-store",
		});
		expect(chooseKeyStore(undefined, ["settings"])).toEqual({ ok: true, store: "settings" });
	});

	test("lets the admin choose settings when both are available", () => {
		expect(chooseKeyStore("settings", ["secrets-store", "settings"])).toEqual({
			ok: true,
			store: "settings",
		});
	});

	test("refuses an unavailable request", () => {
		expect(chooseKeyStore("secrets-store", ["settings"])).toEqual({
			ok: false,
			requested: "secrets-store",
		});
	});
});

describe("keyTarget", () => {
	test("keyed providers, with the gateway when set", () => {
		expect(keyTarget(settings({ provider: "openai", model: "m" }))).toEqual({ provider: "openai" });
		expect(keyTarget(settings({ provider: "openai", model: "m", gateway: "gw" }))).toEqual({
			provider: "openai",
			gateway: "gw",
		});
	});

	test("none for workers-ai", () => {
		expect(keyTarget(settings({ provider: "workers-ai", model: "@cf/m" }))).toBeNull();
	});

	test("openai-compatible carries the base URL's origin", () => {
		expect(
			keyTarget(
				settings({
					provider: "openai-compatible",
					model: "m",
					baseURL: "https://llm.example.com/v1",
				}),
			),
		).toEqual({ provider: "openai-compatible", endpoint: "https://llm.example.com" });
	});
});
