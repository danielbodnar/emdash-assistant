import { Role } from "@emdash-cms/auth";
import { describe, expect, test } from "bun:test";
import {
	APPROVAL_REQUIRED,
	ROLE_LEVEL,
	ROLE_NAMES,
	SECRET_NAME_PATTERN,
	TOOL_NAMES,
	bundleManifestSchema,
	emptyContribution,
	isActive,
	isPortError,
	mcpSecretName,
	mcpServerConfigSchema,
	mcpToolPolicySchema,
	pluginToolAccessSchema,
	pluginToolsPathFor,
	portError,
	providerSettingsSchema,
	searchSecretName,
	skillFileSchema,
	webSearchSettingsSchema,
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

describe("extension contract", () => {
	test("isActive needs the record and its bundle enabled", () => {
		const bundles = new Set(["b1"]);
		expect(isActive({ enabled: true, bundleId: null }, bundles)).toBe(true);
		expect(isActive({ enabled: false, bundleId: null }, bundles)).toBe(false);
		expect(isActive({ enabled: true, bundleId: "b1" }, bundles)).toBe(true);
		expect(isActive({ enabled: true, bundleId: "b2" }, bundles)).toBe(false);
	});

	test("MCP server URLs must be public https", () => {
		const base = {
			id: "s",
			name: "docs",
			transport: "http",
			createdAt: "t",
			updatedAt: "t",
		};
		expect(
			mcpServerConfigSchema.safeParse({ ...base, url: "https://mcp.example.com/mcp" }).success,
		).toBe(true);
		for (const url of [
			"http://mcp.example.com",
			"https://127.0.0.1/mcp",
			"https://localhost/mcp",
		]) {
			expect(mcpServerConfigSchema.safeParse({ ...base, url }).success).toBe(false);
		}
		expect(
			mcpServerConfigSchema.safeParse({ ...base, url: "https://a.example", transport: "stdio" })
				.success,
		).toBe(false);
	});

	test("new MCP servers start disabled with no tools allowed", () => {
		const server = mcpServerConfigSchema.parse({
			id: "s",
			name: "docs",
			url: "https://mcp.example.com/mcp",
			transport: "sse",
			createdAt: "t",
			updatedAt: "t",
		});
		expect(server.enabled).toBe(false);
		expect(server.tools).toEqual({});
		expect(mcpToolPolicySchema.parse({})).toEqual({ allowed: false, readOnly: false });
	});

	test("bundle manifests refuse unknown keys such as headers", () => {
		const manifest = {
			name: "kit",
			version: "1.0.0",
			mcpServers: [
				{
					name: "docs",
					url: "https://mcp.example.com/mcp",
					transport: "http",
					headers: { Authorization: "Bearer abc" },
				},
			],
		};
		expect(bundleManifestSchema.safeParse(manifest).success).toBe(false);
		expect(bundleManifestSchema.safeParse({ name: "kit", version: "1", token: "x" }).success).toBe(
			false,
		);
	});

	test("skill file paths stay inside the skill", () => {
		for (const path of ["../x.md", "/etc/passwd", "a/../b", "a\\b", "a//b"]) {
			expect(skillFileSchema.safeParse({ path, content: "" }).success).toBe(false);
		}
		expect(skillFileSchema.safeParse({ path: "references/style.md", content: "" }).success).toBe(
			true,
		);
	});

	test("defaults: web search off, plugin access empty", () => {
		expect(webSearchSettingsSchema.parse({}).enabled).toBe(false);
		expect(pluginToolAccessSchema.parse({})).toEqual({ plugins: {} });
	});

	test("secret names", () => {
		expect(SECRET_NAME_PATTERN.test(mcpSecretName("srv-1"))).toBe(true);
		expect(SECRET_NAME_PATTERN.test(searchSecretName("tavily"))).toBe(true);
		expect(SECRET_NAME_PATTERN.test("providerKey.anthropic")).toBe(false);
		expect(SECRET_NAME_PATTERN.test("search.google")).toBe(false);
	});

	test("plugin tool catalog path and empty contributions", async () => {
		expect(pluginToolsPathFor("/_emdash-assistant/chat")).toBe(
			"/_emdash-assistant/chat/plugin-tools",
		);
		const empty = emptyContribution("web", ["Web search is off."]);
		expect(empty.tools).toEqual({});
		expect(empty.approval.size).toBe(0);
		await empty.close();
	});
});
