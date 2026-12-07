import { describe, expect, test } from "bun:test";
import { EXTENSION_LIMITS } from "../types.ts";
import { pluginToolKey, shortHash } from "./names.ts";

describe("pluginToolKey", () => {
	test("prefixes the EmDash MCP name", () => {
		expect(pluginToolKey("forms__list_submissions")).toBe("plugin__forms__list_submissions");
	});

	test("replaces characters providers reject", () => {
		expect(pluginToolKey("acme.forms__list submissions")).toBe(
			"plugin__acme_forms__list_submissions",
		);
	});

	test("keeps short names unchanged apart from the prefix", () => {
		const name = "a".repeat(EXTENSION_LIMITS.toolNameMax - "plugin__".length);
		expect(pluginToolKey(name)).toBe(`plugin__${name}`);
		expect(pluginToolKey(name)).toHaveLength(EXTENSION_LIMITS.toolNameMax);
	});

	test("cuts long names to the limit with a hash suffix", () => {
		const long = `${"x".repeat(80)}__first`;
		const other = `${"x".repeat(80)}__second`;
		const key = pluginToolKey(long);
		expect(key).toHaveLength(EXTENSION_LIMITS.toolNameMax);
		expect(key.startsWith("plugin__xxx")).toBe(true);
		expect(key.endsWith(`_${shortHash(long)}`)).toBe(true);
		expect(pluginToolKey(other)).not.toBe(key);
	});

	test("the hash is stable", () => {
		expect(shortHash("forms__list_submissions")).toBe(shortHash("forms__list_submissions"));
		expect(shortHash("")).toBe("811c9dc5");
	});
});
