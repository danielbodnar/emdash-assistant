import { describe, expect, test } from "bun:test";
import { providerSettingsSchema, type ProviderSettingsInput } from "../types.ts";
import { chatStatus, effectiveMinRole } from "./status.ts";

const settings = (input: Partial<ProviderSettingsInput> = {}) =>
	providerSettingsSchema.parse({ provider: "anthropic", model: "claude", ...input });

describe("effectiveMinRole", () => {
	test("settings can raise the floor", () => {
		expect(effectiveMinRole("editor", settings({ minRole: "admin" }))).toBe("admin");
	});

	test("settings can't lower the floor", () => {
		expect(effectiveMinRole("editor", settings({ minRole: "contributor" }))).toBe("editor");
	});

	test("no settings keeps the floor", () => {
		expect(effectiveMinRole("author", null)).toBe("author");
	});
});

describe("chatStatus", () => {
	const ready = { hasAiBinding: true, keySet: true, canManage: true };

	test("configured with a key", () => {
		expect(chatStatus({ ...ready, settings: settings() })).toEqual({ configured: true });
	});

	test("no settings", () => {
		expect(chatStatus({ ...ready, settings: null })).toEqual({
			configured: false,
			reason: "no-settings",
		});
	});

	test("no key", () => {
		expect(chatStatus({ ...ready, keySet: false, settings: settings() })).toEqual({
			configured: false,
			reason: "no-key",
		});
	});

	test("workers-ai without the binding", () => {
		const s = settings({ provider: "workers-ai", model: "@cf/x" });
		expect(chatStatus({ ...ready, hasAiBinding: false, keySet: false, settings: s })).toEqual({
			configured: false,
			reason: "no-binding",
		});
	});

	test("workers-ai ignores the key", () => {
		const s = settings({ provider: "workers-ai", model: "@cf/x" });
		expect(chatStatus({ ...ready, keySet: false, settings: s })).toEqual({ configured: true });
	});

	test("hides the reason from people who can't fix it", () => {
		expect(chatStatus({ ...ready, canManage: false, settings: null })).toEqual({
			configured: false,
		});
	});
});
