import { describe, expect, test } from "bun:test";
import { bundleFixture } from "../../config/test-fixtures.ts";
import type { BundleView, PlanSummary } from "../../bundles/view.ts";
import {
	blockers,
	canInstall,
	componentSummary,
	missingKeyText,
	nameGroups,
	previewHeadline,
	serverLines,
	sourceBody,
	sourceText,
} from "./view.ts";

const empty = { mcpServers: [], skills: [], presets: [] };

const summary = (over: Partial<PlanSummary> = {}): PlanSummary => ({
	name: "kit",
	version: "1.1.0",
	description: "",
	hasSystemPrompt: false,
	systemPrompt: "",
	previousVersion: null,
	creates: empty,
	replaces: empty,
	removes: empty,
	servers: [],
	clashes: [],
	problems: [],
	keysNeeded: [],
	digest: "0".repeat(64),
	...over,
});

describe("sourceBody", () => {
	test("a URL must be a public https URL", () => {
		expect(sourceBody("url", " ", "")).toEqual({
			ok: false,
			field: "url",
			message: "Enter the manifest URL.",
		});
		expect(sourceBody("url", "http://example.com/a.json", "").ok).toBe(false);
		expect(sourceBody("url", " https://example.com/a.json ", "")).toEqual({
			ok: true,
			body: { url: "https://example.com/a.json" },
		});
	});

	test("pasted JSON is sent as text", () => {
		expect(sourceBody("paste", "", "  ").ok).toBe(false);
		expect(sourceBody("paste", "ignored", '{"name":"a"}')).toEqual({
			ok: true,
			body: { manifest: '{"name":"a"}' },
		});
	});
});

describe("names", () => {
	test("groups skip empty kinds and show presets as commands", () => {
		expect(nameGroups({ mcpServers: [], skills: ["a"], presets: ["go"] })).toEqual([
			{ label: "Skills", names: ["a"] },
			{ label: "Presets", names: ["/go"] },
		]);
	});

	test("component summary counts each kind", () => {
		expect(componentSummary({ mcpServers: ["a"], skills: ["b", "c"], presets: ["d"] })).toBe(
			"1 MCP server, 2 skills, 1 preset",
		);
		expect(componentSummary(empty)).toBe("No components");
	});
});

describe("preview", () => {
	test("headline says install, reinstall or update", () => {
		expect(previewHeadline(summary())).toBe("Install kit 1.1.0");
		expect(previewHeadline(summary({ previousVersion: "1.1.0" }))).toBe("Reinstall kit 1.1.0");
		expect(previewHeadline(summary({ previousVersion: "1.0.0" }))).toBe(
			"Update kit from 1.0.0 to 1.1.0",
		);
	});

	test("clashes and problems block the install", () => {
		expect(canInstall(summary())).toBe(true);
		const blocked = summary({
			clashes: [{ kind: "skills", name: "voice", reason: "taken" }],
			problems: ["skills[0].name: bad"],
		});
		expect(canInstall(blocked)).toBe(false);
		expect(blockers(blocked)).toEqual([
			"Skill voice already exists outside this bundle. Rename or delete it first.",
			"skills[0].name: bad",
		]);
	});
});

describe("bundle list text", () => {
	test("missing keys name the servers", () => {
		expect(missingKeyText(["mailer"])).toBe(
			"mailer needs a key. It stays off until the key is entered.",
		);
		expect(missingKeyText(["a", "b", "c"])).toBe(
			"a, b and c need a key. They stay off until the key is entered.",
		);
	});

	test("source shows the URL or says pasted", () => {
		const base: BundleView = { ...bundleFixture(), componentNames: empty, missingKeys: [] };
		expect(sourceText(base)).toBe("Pasted manifest");
		expect(sourceText({ ...base, source: { kind: "url", url: "https://e.com/b.json" } })).toBe(
			"https://e.com/b.json",
		);
	});
});

describe("serverLines", () => {
	const server = {
		name: "mailer",
		url: "https://mcp.mailer.example.com/mcp",
		previousUrl: null,
		authHeader: null,
		enabled: true,
		allowedTools: ["send", "list"],
		readOnlyTools: [],
		keyDropped: false,
	};

	test("says each allowed tool needs approval", () => {
		expect(serverLines(server)).toEqual([
			"No key.",
			"Allows send and list. Each call needs your approval.",
		]);
	});

	test("shows a move, a dropped key and the admin's read-only marks", () => {
		expect(
			serverLines({
				...server,
				previousUrl: "https://old.example/mcp",
				authHeader: "Authorization",
				keyDropped: true,
				enabled: false,
				readOnlyTools: ["list"],
			}),
		).toEqual([
			"Moves from https://old.example/mcp.",
			"The key entered for it before is deleted. Enter it again.",
			"Its key is sent in the Authorization header.",
			"Allows send. Each call needs your approval.",
			"Runs list without approval, as you marked before.",
			"Installed off.",
		]);
	});
});
