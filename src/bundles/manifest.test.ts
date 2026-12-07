import { describe, expect, test } from "bun:test";
import { EXTENSION_LIMITS } from "../types.ts";
import { formatPath, parseManifest } from "./manifest.ts";
import { manifestFixture, manifestText } from "./test-fixtures.ts";

const refusal = (text: string): string => {
	const result = parseManifest(text);
	if (result.ok) throw new Error("expected a refusal");
	return result.message;
};

describe("parseManifest", () => {
	test("accepts a valid manifest", () => {
		const result = parseManifest(manifestText());
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.manifest.name).toBe("newsletter-kit");
		expect(result.manifest.mcpServers?.[0]?.authHeader).toBe("Authorization");
		expect(result.manifest.skills).toHaveLength(2);
	});

	test("accepts the smallest manifest", () => {
		expect(parseManifest('{"name":"a","version":"1"}').ok).toBe(true);
	});

	test("refuses unknown keys and names where", () => {
		const message = refusal(manifestText({ homepage: "https://example.com" }));
		expect(message).toContain("unknown key homepage");
		const nested = refusal(
			manifestText({
				presets: [{ command: "a", label: "A", prompt: "p", shortcut: "x" }],
			}),
		);
		expect(nested).toContain("presets[0]: unknown key shortcut");
	});

	test("refuses headers without echoing the value", () => {
		const manifest = manifestFixture();
		const server = { ...manifest.mcpServers[0], headers: { Authorization: "Bearer abc123" } };
		const message = refusal(JSON.stringify({ ...manifest, mcpServers: [server] }));
		expect(message).toStartWith("Manifests can't contain secrets: mcpServers[0].headers");
		expect(message).not.toContain("abc123");
	});

	test("refuses URLs with userinfo without echoing them", () => {
		const manifest = manifestFixture();
		const server = { ...manifest.mcpServers[0], url: "https://me:pw@mcp.example.com/mcp" };
		const message = refusal(JSON.stringify({ ...manifest, mcpServers: [server] }));
		expect(message).toContain("mcpServers[0].url");
		expect(message).not.toContain("pw@");
	});

	test("refuses oversize text and gives the limit", () => {
		const padding = "x".repeat(EXTENSION_LIMITS.bundleManifestBytes);
		const message = refusal(manifestText({ description: padding }));
		expect(message).toContain("900 kB");
	});

	test("counts bytes, not characters", () => {
		const chars = Math.floor(EXTENSION_LIMITS.bundleManifestBytes / 3) + 10;
		expect(refusal(JSON.stringify({ name: "a", version: "1", d: "€".repeat(chars) }))).toContain(
			"too large",
		);
	});

	test("refuses a preset command with spaces, naming the entry", () => {
		const message = refusal(
			manifestText({ presets: [{ command: "draft newsletter", label: "D", prompt: "p" }] }),
		);
		expect(message).toContain("presets[0].command");
	});

	test("refuses invalid JSON", () => {
		expect(refusal("{name:")).toBe("The manifest isn't valid JSON.");
	});

	test("refuses names used twice", () => {
		const preset = { command: "a", label: "A", prompt: "p" };
		expect(refusal(manifestText({ presets: [preset, preset] }))).toContain("presets[1].command");
	});

	test("refuses a skill that is neither inline nor GitHub", () => {
		expect(refusal(manifestText({ skills: [{ path: "x" }] }))).toContain("skills[0]");
	});

	test("refuses an MCP server on a private host", () => {
		const manifest = manifestFixture();
		const server = { ...manifest.mcpServers[0], url: "https://localhost/mcp" };
		expect(refusal(JSON.stringify({ ...manifest, mcpServers: [server] }))).toContain(
			"mcpServers[0].url",
		);
	});
});

describe("formatPath", () => {
	test("joins keys and indexes, hiding odd keys", () => {
		expect(formatPath(["presets", 0, "command"])).toBe("presets[0].command");
		expect(formatPath(["a b", 1])).toBe("?[1]");
		expect(formatPath([])).toBe("");
	});
});
