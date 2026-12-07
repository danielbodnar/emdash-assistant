import { describe, expect, test } from "bun:test";
import { EXTENSION_LIMITS } from "../types.ts";
import { dedupe, fitToolName, mcpToolName, sanitizeToolPart, shortHash } from "./names.ts";

describe("mcpToolName", () => {
	test("namespaces a tool by server", () => {
		expect(mcpToolName("docs", "search")).toBe("mcp__docs__search");
	});

	test("replaces characters outside A-Z a-z 0-9 _ -", () => {
		expect(mcpToolName("docs", "pages.get/all items")).toBe("mcp__docs__pages_get_all_items");
		expect(sanitizeToolPart("ünïcode✓")).toBe("_n_code_");
	});

	test("keeps names within the provider limit with a hash suffix", () => {
		const long = "a".repeat(100);
		const name = mcpToolName("docs", long);
		expect(name).toHaveLength(EXTENSION_LIMITS.toolNameMax);
		expect(name.startsWith("mcp__docs__aaa")).toBe(true);
		expect(name).toMatch(/_[0-9a-f]{8}$/);
	});

	test("two long names that share a start stay apart", () => {
		const a = mcpToolName("docs", `${"x".repeat(80)}_one`);
		const b = mcpToolName("docs", `${"x".repeat(80)}_two`);
		expect(a).not.toBe(b);
		expect(a).toHaveLength(64);
		expect(b).toHaveLength(64);
	});

	test("a name at the limit isn't changed", () => {
		const tool = "t".repeat(64 - "mcp__docs__".length);
		expect(mcpToolName("docs", tool)).toBe(`mcp__docs__${tool}`);
	});
});

describe("fitToolName and shortHash", () => {
	test("hash is 8 hex digits and stable", () => {
		expect(shortHash("abc")).toMatch(/^[0-9a-f]{8}$/);
		expect(shortHash("abc")).toBe(shortHash("abc"));
		expect(shortHash("abc")).not.toBe(shortHash("abd"));
	});

	test("cuts to the given limit", () => {
		expect(fitToolName("abcdefghijklmnop", "x", 12)).toHaveLength(12);
	});
});

describe("dedupe", () => {
	test("drops every name that collides, keeps order", () => {
		expect(dedupe(["a", "b", "a", "c"])).toEqual(["b", "c"]);
	});

	test("sanitised names that collide are both dropped", () => {
		const names = [mcpToolName("docs", "get.page"), mcpToolName("docs", "get page")];
		expect(dedupe(names)).toEqual([]);
	});
});
