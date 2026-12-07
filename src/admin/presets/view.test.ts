import { describe, expect, test } from "bun:test";
import { presetFixture } from "../../config/test-fixtures.ts";
import type { PresetSummary } from "../../types.ts";
import {
	EMPTY_PRESET_FORM,
	fieldOfError,
	matchPresetTrigger,
	parseNameList,
	presetBody,
	presetFormFrom,
	presetTriggerItems,
	presetTriggerMatcher,
	promptPreview,
} from "./view.ts";

describe("matchPresetTrigger", () => {
	test("matches a slash at the start of the message", () => {
		expect(matchPresetTrigger("/dra", "/", 4)).toEqual({ query: "dra", offset: 0, endOffset: 4 });
		expect(matchPresetTrigger("/", "/", 1)).toEqual({ query: "", offset: 0, endOffset: 1 });
		expect(matchPresetTrigger("  /dr", "/", 5)).toEqual({ query: "dr", offset: 2, endOffset: 5 });
	});

	test("reads only up to the caret", () => {
		expect(matchPresetTrigger("/draft more", "/", 3)).toEqual({
			query: "dr",
			offset: 0,
			endOffset: 3,
		});
	});

	test("doesn't match mid-message, after a space, or before the slash", () => {
		expect(matchPresetTrigger("Use /draft", "/", 10)).toBeNull();
		expect(matchPresetTrigger("/draft newsletter", "/", 17)).toBeNull();
		expect(matchPresetTrigger("/draft", "/", 0)).toBeNull();
		expect(matchPresetTrigger("", "/", 0)).toBeNull();
		expect(matchPresetTrigger("a/b", "/", 3)).toBeNull();
	});
});

describe("presetTriggerMatcher", () => {
	const matcher = presetTriggerMatcher([
		{
			command: "draft-newsletter",
			label: "Draft newsletter",
			description: "",
			prompt: "p",
			skills: [],
			tools: [],
		},
	]);

	test("opens while a preset matches", () => {
		expect(matcher("/", "/", 1)).toEqual({ query: "", offset: 0, endOffset: 1 });
		expect(matcher("/dra", "/", 4)).toEqual({ query: "dra", offset: 0, endOffset: 4 });
	});

	test("stays closed when none does, so Enter sends", () => {
		expect(matcher("/help", "/", 5)).toBeNull();
		expect(presetTriggerMatcher([])("/", "/", 1)).toBeNull();
	});
});

describe("presetTriggerItems", () => {
	const presets: PresetSummary[] = [
		{
			command: "draft-newsletter",
			label: "Draft newsletter",
			description: "",
			prompt: "p",
			skills: [],
			tools: [],
		},
		{
			command: "digest",
			label: "Weekly digest",
			description: "",
			prompt: "p",
			skills: [],
			tools: [],
		},
	];

	test("lists matches with a slash label and the preset's label", () => {
		expect(presetTriggerItems(presets, "dra")).toEqual([
			{
				id: "draft-newsletter",
				type: "command",
				label: "/draft-newsletter",
				description: "Draft newsletter",
			},
		]);
		expect(presetTriggerItems(presets, "").map((item) => item.id)).toEqual([
			"draft-newsletter",
			"digest",
		]);
	});
});

describe("preset form", () => {
	test("parses name lists with commas and spaces, without repeats", () => {
		expect(parseNameList(" a, b  c,,a ")).toEqual(["a", "b", "c"]);
		expect(parseNameList("")).toEqual([]);
	});

	test("round-trips a record through the form", () => {
		const record = presetFixture({
			skills: ["newsletter-voice"],
			tools: ["searchContent", "getEntry"],
		});
		const form = presetFormFrom(record);
		expect(form.skills).toBe("newsletter-voice");
		expect(form.tools).toBe("searchContent, getEntry");
		expect(presetBody(form, record.id)).toEqual({
			id: record.id,
			command: record.command,
			label: record.label,
			description: "",
			prompt: record.prompt,
			skills: ["newsletter-voice"],
			tools: ["searchContent", "getEntry"],
			enabled: true,
		});
	});

	test("a new preset's body has no id and loses a leading slash", () => {
		const body = presetBody({ ...EMPTY_PRESET_FORM, command: " /digest " }, null);
		expect(body).not.toHaveProperty("id");
		expect(body.command).toBe("digest");
	});

	test("finds the field a route error names", () => {
		expect(fieldOfError("command: A new preset needs a command.")).toEqual({
			field: "command",
			message: "A new preset needs a command.",
		});
		expect(fieldOfError("skills.0: lowercase letters, digits and single dashes")).toEqual({
			field: "skills",
			message: "lowercase letters, digits and single dashes",
		});
		expect(fieldOfError("Another preset already uses /digest.")).toEqual({
			field: null,
			message: "Another preset already uses /digest.",
		});
		expect(fieldOfError("enabled: bad").field).toBeNull();
	});

	test("shortens a prompt for a card", () => {
		expect(promptPreview("a\n\nb")).toBe("a b");
		expect(promptPreview("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
	});
});
