import { describe, expect, test } from "bun:test";
import {
	DEFAULT_PROVIDER,
	MODEL_SUGGESTIONS,
	changeProvider,
	describeKeyStatus,
	effectiveKeyStore,
	firstErrorField,
	formFromView,
	keyError,
	keyStoreChoices,
	roleChoices,
	toSettings,
} from "./settings-form.ts";
import type { FormContext, SettingsFormState } from "./settings-form.ts";
import { DEFAULT_CODE_PATHS, type SettingsView } from "../types.ts";

const withCloudflare: FormContext = { cloudflareConfigured: true, minRoleFloor: "editor" };
const withoutCloudflare: FormContext = { cloudflareConfigured: false, minRoleFloor: "editor" };

const emptyView: SettingsView = {
	settings: null,
	key: { set: false, store: null, updatedAt: null },
	availableKeyStores: ["settings"],
	cloudflareConfigured: true,
	minRoleFloor: "editor",
};

const form = (patch: Partial<SettingsFormState> = {}): SettingsFormState => ({
	provider: "anthropic",
	model: "claude-sonnet-5-5",
	gateway: "",
	baseURL: "",
	keyStore: null,
	systemPrompt: "",
	minRole: "editor",
	codePaths: DEFAULT_CODE_PATHS.join("\n"),
	...patch,
});

describe("formFromView", () => {
	test("no saved settings gives the default provider, its first model and no store choice", () => {
		const f = formFromView(emptyView);
		expect(f.provider).toBe(DEFAULT_PROVIDER);
		expect(f.model).toBe(MODEL_SUGGESTIONS[DEFAULT_PROVIDER][0] ?? "");
		expect(f.minRole).toBe("editor");
		expect(f.keyStore).toBeNull();
	});

	test("the default role is raised to the package floor", () => {
		expect(formFromView({ ...emptyView, minRoleFloor: "admin" }).minRole).toBe("admin");
	});

	test("saved settings fill the form, with empty strings for missing optionals", () => {
		const f = formFromView({
			...emptyView,
			settings: {
				provider: "openai",
				model: "gpt-5.5",
				keyStore: "settings",
				systemPrompt: "Be brief.",
				minRole: "admin",
			},
		});
		expect(f).toEqual({
			provider: "openai",
			model: "gpt-5.5",
			gateway: "",
			baseURL: "",
			keyStore: "settings",
			systemPrompt: "Be brief.",
			minRole: "admin",
			codePaths: "src/**\nseed/**\npublic/**",
		});
	});

	test("saved writable paths fill the field one per line", () => {
		const f = formFromView({
			...emptyView,
			settings: {
				provider: "openai",
				model: "m",
				keyStore: "settings",
				systemPrompt: "",
				minRole: "editor",
				codePaths: ["src/components/**", "docs/*.md"],
			},
		});
		expect(f.codePaths).toBe("src/components/**\ndocs/*.md");
	});

	test("the form state never has a key field", () => {
		expect(Object.keys(formFromView(emptyView))).not.toContain("key");
	});
});

describe("keyStoreChoices", () => {
	test("workers-ai needs no key", () => {
		expect(keyStoreChoices(form({ provider: "workers-ai", gateway: "gw" }), true)).toEqual([]);
	});

	test("Secrets Store is offered once the form has a gateway and Cloudflare is configured", () => {
		expect(keyStoreChoices(form({ gateway: "site-gw" }), true)).toEqual([
			"secrets-store",
			"settings",
		]);
		expect(keyStoreChoices(form({ gateway: "" }), true)).toEqual(["settings"]);
		expect(keyStoreChoices(form({ gateway: "site-gw" }), false)).toEqual(["settings"]);
	});

	test("an OpenAI-compatible endpoint can't use AI Gateway BYOK", () => {
		expect(keyStoreChoices(form({ provider: "openai-compatible", gateway: "gw" }), true)).toEqual([
			"settings",
		]);
	});
});

describe("effectiveKeyStore", () => {
	test("Secrets Store wins until the admin picks", () => {
		expect(effectiveKeyStore(form({ gateway: "gw" }), true)).toBe("secrets-store");
		expect(effectiveKeyStore(form({ gateway: "gw", keyStore: "settings" }), true)).toBe("settings");
		expect(effectiveKeyStore(form({ gateway: "", keyStore: "secrets-store" }), true)).toBe(
			"settings",
		);
		expect(effectiveKeyStore(form({ provider: "workers-ai" }), true)).toBeNull();
	});
});

describe("roleChoices", () => {
	test("only the floor and above", () => {
		expect(roleChoices("editor")).toEqual(["editor", "admin"]);
		expect(roleChoices("subscriber")).toHaveLength(5);
	});
});

describe("changeProvider", () => {
	test("a suggested model is swapped for the new provider's first suggestion", () => {
		const next = changeProvider(form(), "openai");
		expect(next.provider).toBe("openai");
		expect(next.model).toBe(MODEL_SUGGESTIONS.openai[0] ?? "");
	});

	test("a model the user typed is kept", () => {
		expect(changeProvider(form({ model: "my-model" }), "openai").model).toBe("my-model");
	});

	test("a Secrets Store choice the new provider can't use is dropped", () => {
		const next = changeProvider(form({ keyStore: "secrets-store" }), "openai-compatible");
		expect(next.keyStore).toBeNull();
		expect(changeProvider(form({ keyStore: "settings" }), "openai-compatible").keyStore).toBe(
			"settings",
		);
	});
});

describe("toSettings", () => {
	test("valid input passes with empty optionals dropped and no keyStore when none was picked", () => {
		const result = toSettings(form({ gateway: "  " }), withoutCloudflare);
		expect(result).toEqual({
			ok: true,
			value: {
				provider: "anthropic",
				model: "claude-sonnet-5-5",
				systemPrompt: "",
				minRole: "editor",
			},
		});
	});

	test("first save with a gateway and Cloudflare configured leaves the store to the server", () => {
		const first = formFromView(emptyView);
		const result = toSettings(
			{ ...changeProvider(first, "anthropic"), gateway: "site-gw" },
			withCloudflare,
		);
		expect(result.ok).toBe(true);
		expect(result.ok && "keyStore" in result.value).toBe(false);
	});

	test("an explicit choice the form offers is sent", () => {
		const r = toSettings(form({ gateway: "gw", keyStore: "settings" }), withCloudflare);
		expect(r.ok && r.value.keyStore).toBe("settings");
		const s = toSettings(form({ gateway: "gw", keyStore: "secrets-store" }), withCloudflare);
		expect(s.ok && s.value.keyStore).toBe("secrets-store");
	});

	test("base URL is sent only for an OpenAI-compatible provider", () => {
		const r = toSettings(form({ baseURL: "https://api.example.com/v1" }), withoutCloudflare);
		expect(r.ok && "baseURL" in r.value).toBe(false);
		const compat = toSettings(
			form({ provider: "openai-compatible", baseURL: "https://api.example.com/v1" }),
			withoutCloudflare,
		);
		expect(compat.ok && compat.value.baseURL).toBe("https://api.example.com/v1");
	});

	test("an OpenAI-compatible provider needs a base URL", () => {
		const r = toSettings(form({ provider: "openai-compatible" }), withoutCloudflare);
		expect(r.ok).toBe(false);
		expect(!r.ok && r.errors.baseURL).toBeTruthy();
	});

	test("a plain-http base URL is refused", () => {
		const r = toSettings(
			form({ provider: "openai-compatible", baseURL: "http://api.example.com" }),
			withoutCloudflare,
		);
		expect(!r.ok && r.errors.baseURL).toBe("Enter an https:// URL.");
	});

	test("a Secrets Store choice needs a gateway", () => {
		const r = toSettings(form({ keyStore: "secrets-store" }), withCloudflare);
		expect(!r.ok && r.errors.gateway).toBeTruthy();
	});

	test("a role below the package floor is refused", () => {
		const r = toSettings(form({ minRole: "author" }), withCloudflare);
		expect(!r.ok && r.errors.minRole).toBe("Choose Editor or a higher role.");
		const lowFloor = toSettings(form({ minRole: "author" }), {
			...withCloudflare,
			minRoleFloor: "author",
		});
		expect(lowFloor.ok).toBe(true);
	});

	test("bad gateway IDs and empty models are reported per field", () => {
		const r = toSettings(form({ model: " ", gateway: "Bad Gateway" }), withoutCloudflare);
		expect(r.ok).toBe(false);
		expect(!r.ok && r.errors).toEqual({
			model: "Enter a model ID.",
			gateway: "Use lowercase letters, digits and dashes.",
		});
	});
});

describe("firstErrorField", () => {
	test("follows the form's order", () => {
		expect(firstErrorField({ systemPrompt: "x", model: "y" })).toBe("model");
		expect(firstErrorField({ key: "x", minRole: "y" })).toBe("key");
		expect(firstErrorField({})).toBeNull();
	});
});

describe("keyError", () => {
	test("short keys are refused, normal ones pass", () => {
		expect(keyError("short")).not.toBeNull();
		expect(keyError("sk-test-0123456789")).toBeNull();
	});
});

describe("describeKeyStatus", () => {
	test("a set key shows its store and update time", () => {
		expect(
			describeKeyStatus({ set: true, store: "secrets-store", updatedAt: "2026-12-06T18:00:00Z" }),
		).toEqual({
			label: "Key set",
			store: "Cloudflare Secrets Store, through AI Gateway",
			updatedAt: "2026-12-06T18:00:00Z",
		});
	});

	test("no key shows nothing else", () => {
		expect(describeKeyStatus({ set: false, store: "settings", updatedAt: "x" })).toEqual({
			label: "No key set",
			store: null,
			updatedAt: null,
		});
	});
});

describe("writable paths", () => {
	test("the defaults aren't stored, so the package default applies", () => {
		const result = toSettings(form(), withoutCloudflare);
		expect(result.ok && "codePaths" in result.value).toBe(false);
	});

	test("custom lines are trimmed, blank lines dropped, and sent", () => {
		const result = toSettings(form({ codePaths: " src/** \n\n docs/** \n" }), withoutCloudflare);
		expect(result.ok && result.value.codePaths).toEqual(["src/**", "docs/**"]);
	});

	test("a pattern with odd characters or leaving the repo is refused on its field", () => {
		for (const codePaths of ["src/**\n../x", "/etc/**", "src/$(x)"]) {
			const result = toSettings(form({ codePaths }), withoutCloudflare);
			expect(!result.ok && result.errors.codePaths).toContain("one pattern per line");
		}
	});

	test("an empty field allows no paths", () => {
		const result = toSettings(form({ codePaths: "" }), withoutCloudflare);
		expect(result.ok && result.value.codePaths).toEqual([]);
	});
});
