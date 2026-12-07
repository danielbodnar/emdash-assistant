import { describe, expect, test } from "bun:test";
import type { PresetSummary } from "../types.ts";
import { expandPreset, joinNames, presetHint, presetMatches, presetQuery } from "./expand.ts";

const preset = (over: Partial<PresetSummary> = {}): PresetSummary => ({
	command: "draft-newsletter",
	label: "Draft newsletter",
	description: "",
	prompt: "Draft this month's newsletter from the latest posts.",
	skills: [],
	tools: [],
	...over,
});

describe("expandPreset", () => {
	test("is the prompt alone without hints", () => {
		expect(expandPreset(preset())).toBe("Draft this month's newsletter from the latest posts.");
	});

	test("ends with a line naming one skill", () => {
		const text = expandPreset(preset({ skills: ["newsletter-voice"] }));
		expect(text.split("\n").at(-1)).toBe("Use the skill newsletter-voice.");
	});

	test("names several skills and tools on one final line", () => {
		const text = expandPreset(
			preset({ skills: ["a", "b"], tools: ["searchContent", "getEntry", "draftEntry"] }),
		);
		expect(text).toBe(
			"Draft this month's newsletter from the latest posts.\n\nUse the skills a and b. Prefer the tools searchContent, getEntry and draftEntry.",
		);
	});

	test("names a single tool", () => {
		expect(presetHint({ skills: [], tools: ["webSearch"] })).toBe("Prefer the tool webSearch.");
		expect(presetHint({ skills: [], tools: [] })).toBeNull();
	});
});

describe("joinNames", () => {
	test("joins with commas and a final and", () => {
		expect(joinNames([])).toBe("");
		expect(joinNames(["a"])).toBe("a");
		expect(joinNames(["a", "b"])).toBe("a and b");
		expect(joinNames(["a", "b", "c"])).toBe("a, b and c");
	});
});

describe("presetMatches", () => {
	const draft = preset();
	const digest = preset({ command: "digest", label: "Weekly digest" });
	const weekly = preset({ command: "summary", label: "Draft a summary" });
	const all = [draft, digest, weekly];

	test("an empty query or a lone slash matches everything in order", () => {
		expect(presetMatches(all, "")).toEqual(all);
		expect(presetMatches(all, "/")).toEqual(all);
	});

	test("matches command prefixes first, then label prefixes", () => {
		expect(presetMatches(all, "/dra")).toEqual([draft, weekly]);
		expect(presetMatches(all, "d")).toEqual([draft, digest, weekly]);
		expect(presetMatches(all, "/DIG")).toEqual([digest]);
		expect(presetMatches(all, "week")).toEqual([digest]);
	});

	test("doesn't match inside a word", () => {
		expect(presetMatches(all, "newsletter")).toEqual([]);
	});

	test("reads the query after a leading slash and spaces", () => {
		expect(presetQuery("  /Draft ")).toBe("draft");
	});
});
