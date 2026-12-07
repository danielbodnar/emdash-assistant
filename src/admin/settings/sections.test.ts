import { describe, expect, test } from "bun:test";
import { SETTINGS_SECTIONS, hashFor, sectionFromHash, sectionLabel } from "./sections.ts";

describe("sectionFromHash", () => {
	test("a hash names its section", () => {
		expect(sectionFromHash("#web-search")).toBe("web-search");
		expect(sectionFromHash("#mcp-servers")).toBe("mcp-servers");
		expect(sectionFromHash("skills")).toBe("skills");
	});

	test("an empty or unknown hash opens General", () => {
		expect(sectionFromHash("")).toBe("general");
		expect(sectionFromHash("#")).toBe("general");
		expect(sectionFromHash("#nope")).toBe("general");
		expect(sectionFromHash("#Web-Search")).toBe("general");
		expect(sectionFromHash("#web-search/extra")).toBe("general");
	});

	test("every section round-trips through its hash", () => {
		for (const section of SETTINGS_SECTIONS) {
			expect(hashFor(section.id)).toBe(`#${section.id}`);
			expect(sectionFromHash(hashFor(section.id))).toBe(section.id);
		}
	});
});

describe("SETTINGS_SECTIONS", () => {
	test("lists the seven sections in order, General first", () => {
		expect(SETTINGS_SECTIONS.map((section) => section.id)).toEqual([
			"general",
			"mcp-servers",
			"skills",
			"presets",
			"bundles",
			"plugin-tools",
			"web-search",
		]);
	});
});

describe("sectionLabel", () => {
	test("names every section, for the panel region's label", () => {
		expect(sectionLabel("web-search")).toBe("Web search");
		expect(SETTINGS_SECTIONS.every((section) => sectionLabel(section.id) === section.label)).toBe(
			true,
		);
	});
});
