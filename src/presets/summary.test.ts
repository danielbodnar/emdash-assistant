import { describe, expect, test } from "bun:test";
import { memoryConfigStore, presetFixture } from "../config/test-fixtures.ts";
import { activePresetSummaries } from "./summary.ts";

describe("activePresetSummaries", () => {
	test("returns enabled presets of active bundles, by command, without record fields", async () => {
		const config = memoryConfigStore({
			presets: [
				presetFixture({ id: "1", command: "zeta", label: "Z" }),
				presetFixture({ id: "2", command: "alpha", label: "A", skills: ["newsletter-voice"] }),
				presetFixture({ id: "3", command: "off", label: "Off", enabled: false }),
				presetFixture({ id: "4", command: "kit", label: "Kit", bundleId: "bundle-1" }),
				presetFixture({ id: "5", command: "gone", label: "Gone", bundleId: "bundle-2" }),
			],
		});
		const summaries = await activePresetSummaries(config, new Set(["bundle-1"]));
		expect(summaries.map((preset) => preset.command)).toEqual(["alpha", "kit", "zeta"]);
		expect(summaries[0]).toEqual({
			command: "alpha",
			label: "A",
			description: "",
			prompt: "Draft this month's newsletter from the latest posts.",
			skills: ["newsletter-voice"],
			tools: [],
		});
	});

	test("is empty without presets", async () => {
		expect(await activePresetSummaries(memoryConfigStore(), new Set())).toEqual([]);
	});
});
