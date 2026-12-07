import { describe, expect, test } from "bun:test";
import { MAX_SECRET_PATHS, describePaths, findSecretKeys, hasUserinfo } from "./secrets-scan.ts";

describe("findSecretKeys", () => {
	test("finds credential keys at any depth and reports paths only", () => {
		const paths = findSecretKeys({
			name: "kit",
			mcpServers: [{ name: "docs", headers: { Authorization: "Bearer abc" } }],
			nested: { deeper: [{ apiKey: "k" }, { client_secret: "s" }] },
		});
		expect(paths).toEqual([
			"mcpServers[0].headers",
			"nested.deeper[0].apiKey",
			"nested.deeper[1].client_secret",
		]);
		expect(JSON.stringify(paths)).not.toContain("abc");
	});

	test("matches the whole key, in any case", () => {
		for (const key of [
			"Header",
			"AUTHORIZATION",
			"auth",
			"token",
			"access-token",
			"accessToken",
			"api_key",
			"apikey",
			"secret",
			"password",
			"passwd",
			"bearer",
			"cookie",
			"credential",
			"credentials",
		]) {
			expect(findSecretKeys({ [key]: "x" })).toEqual([key]);
		}
		expect(findSecretKeys({ authHeader: "Authorization", tokens: 1, secretive: 2 })).toEqual([]);
	});

	test("finds URLs with a username or password", () => {
		expect(
			findSecretKeys({
				mcpServers: [{ url: "https://user:pass@mcp.example.com/mcp" }],
				skills: [{ github: "https://token@github.com/o/r" }],
				fine: "https://example.com/a@b",
			}),
		).toEqual(["mcpServers[0].url", "skills[0].github"]);
		expect(findSecretKeys("https://u:p@example.com")).toEqual(["(root)"]);
	});

	test("replaces odd keys in paths so they never echo free text", () => {
		expect(findSecretKeys({ "some key with spaces": { token: "t" } })).toEqual(["?.token"]);
	});

	test("survives deep nesting", () => {
		let value: unknown = { token: "t" };
		for (let depth = 0; depth < 20_000; depth++) value = [value];
		expect(findSecretKeys(value)).toHaveLength(1);
	});

	test("ignores plain values", () => {
		expect(findSecretKeys({ a: 1, b: null, c: true, d: ["x"] })).toEqual([]);
	});
});

describe("hasUserinfo", () => {
	test("only URLs with userinfo", () => {
		expect(hasUserinfo("https://a:b@example.com")).toBe(true);
		expect(hasUserinfo("https://a@example.com")).toBe(true);
		expect(hasUserinfo("mailto:a@example.com")).toBe(false);
		expect(hasUserinfo("write to a@b: soon")).toBe(false);
	});
});

describe("describePaths", () => {
	test("lists up to the cap and counts the rest", () => {
		const paths = Array.from({ length: MAX_SECRET_PATHS + 2 }, (_, index) => `p${index}`);
		expect(describePaths(paths)).toEndWith("and 2 more");
		expect(describePaths(["a", "b"])).toBe("a, b");
	});
});
