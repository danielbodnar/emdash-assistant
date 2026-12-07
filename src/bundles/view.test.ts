import { describe, expect, test } from "bun:test";
import {
	bundleFixture,
	mcpServerFixture,
	presetFixture,
	skillFixture,
} from "../config/test-fixtures.ts";
import { bundleView, bundleViewSchema } from "./view.ts";

describe("bundleView", () => {
	test("names components and lists servers missing a key", () => {
		const view = bundleView(
			bundleFixture(),
			{
				mcpServers: [
					mcpServerFixture({ id: "a", name: "keyed", authHeader: "Authorization" }),
					mcpServerFixture({ id: "b", name: "set", authHeader: "X-Key" }),
					mcpServerFixture({ id: "c", name: "open" }),
				],
				skills: [skillFixture()],
				presets: [presetFixture()],
			},
			(id) => id === "b",
		);
		expect(view.componentNames).toEqual({
			mcpServers: ["keyed", "set", "open"],
			skills: ["newsletter-voice"],
			presets: ["draft-newsletter"],
		});
		expect(view.missingKeys).toEqual(["keyed"]);
		expect(bundleViewSchema.safeParse(view).success).toBe(true);
	});
});
