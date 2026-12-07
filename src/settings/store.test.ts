import { describe, expect, test } from "bun:test";
import { createSettingsAccess, type OptionsRepository } from "emdash";
import { KEY_SECRET_SCHEMA } from "../secrets/settings-key.ts";
import { PLUGIN_ID } from "../types.ts";
import { SETTINGS_KEY, createSettingsPort, parseStoredSettings } from "./store.ts";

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

describe("parseStoredSettings", () => {
	test("valid settings, with defaults filled", () => {
		expect(parseStoredSettings({ provider: "openai", model: "gpt-5.5" })).toEqual({
			provider: "openai",
			model: "gpt-5.5",
			keyStore: "settings",
			systemPrompt: "",
			minRole: "editor",
		});
	});

	test("null when missing or invalid", () => {
		expect(parseStoredSettings(null)).toBeNull();
		expect(parseStoredSettings(undefined)).toBeNull();
		expect(parseStoredSettings({ provider: "nope", model: "m" })).toBeNull();
		expect(parseStoredSettings("anthropic")).toBeNull();
	});

	test("drops unknown fields, so a stray key field never comes back", () => {
		const parsed = parseStoredSettings({ provider: "openai", model: "m", apiKey: "sk-x" });
		expect(parsed).not.toHaveProperty("apiKey");
	});
});

describe("createSettingsPort", () => {
	test("round-trips through EmDash's settings accessor", async () => {
		const { repo } = fakeOptions();
		const port = createSettingsPort(createSettingsAccess(repo, PLUGIN_ID));
		expect(await port.get()).toBeNull();
		await port.set(parseStoredSettings({ provider: "anthropic", model: "claude" })!);
		expect((await port.get())?.model).toBe("claude");
	});

	test("route and endpoint accessors share one namespace", async () => {
		const { rows, repo } = fakeOptions();
		// ctx.settings in plugin routes: createSettingsAccess(repo, plugin.id, settingsSchema).
		const route = createSettingsPort(createSettingsAccess(repo, PLUGIN_ID, {}));
		// pluginSettingsAccess(db) in the endpoint: same function, plus the key schema.
		const endpoint = createSettingsPort(
			createSettingsAccess(repo, PLUGIN_ID, { ...KEY_SECRET_SCHEMA }),
		);
		await route.set(parseStoredSettings({ provider: "google", model: "gemini" })!);

		expect((await endpoint.get())?.provider).toBe("google");
		// getPluginSetting(PLUGIN_ID, key) reads `plugin:<id>:settings:<key>` (EmDash 1.7 docs).
		expect([...rows.keys()]).toEqual([`plugin:emdash-assistant:settings:${SETTINGS_KEY}`]);
	});
});
