import { Role } from "@emdash-cms/auth";
import { describe, expect, test } from "bun:test";
import {
	APPROVAL_REQUIRED,
	ROLE_LEVEL,
	ROLE_NAMES,
	TOOL_NAMES,
	isPortError,
	portError,
	providerSettingsSchema,
} from "./types.ts";

describe("ROLE_LEVEL", () => {
	test("matches @emdash-cms/auth Role", () => {
		for (const name of ROLE_NAMES) {
			const upper = name.toUpperCase() as keyof typeof Role;
			expect(ROLE_LEVEL[name]).toBe(Role[upper]);
		}
		expect(Object.keys(Role)).toHaveLength(ROLE_NAMES.length);
	});
});

describe("providerSettingsSchema", () => {
	test("fills defaults", () => {
		const s = providerSettingsSchema.parse({ provider: "anthropic", model: "claude-sonnet-5" });
		expect(s).toEqual({
			provider: "anthropic",
			model: "claude-sonnet-5",
			keyStore: "settings",
			systemPrompt: "",
			minRole: "editor",
		});
	});

	test("rejects a non-https base URL and a bad gateway id", () => {
		expect(
			providerSettingsSchema.safeParse({
				provider: "openai-compatible",
				model: "m",
				baseURL: "http://example.test/v1",
			}).success,
		).toBe(false);
		expect(
			providerSettingsSchema.safeParse({ provider: "openai", model: "m", gateway: "Bad Id" })
				.success,
		).toBe(false);
	});

	test("has no field that could hold a key", () => {
		expect(Object.keys(providerSettingsSchema.shape)).not.toContain("apiKey");
		expect(Object.keys(providerSettingsSchema.shape)).not.toContain("key");
	});
});

describe("tools", () => {
	test("every approval-gated tool is a known tool", () => {
		for (const name of APPROVAL_REQUIRED) expect(TOOL_NAMES).toContain(name);
	});
});

describe("portError", () => {
	test("is recognised and carries its code", () => {
		const e = portError("forbidden", "Not allowed");
		expect(isPortError(e)).toBe(true);
		expect(e.code).toBe("forbidden");
		expect(isPortError(new Error("x"))).toBe(false);
	});
});
