import { describe, expect, test } from "bun:test";

const css = await Bun.file(new URL("./assistant.css", import.meta.url)).text();

describe("assistant.css", () => {
	test("primary button text is white on the brand blue, in light and dark", () => {
		expect(css).toMatch(/--eda-on-brand:\s*white;/);
		expect(css).not.toContain("--text-color-kumo-inverse");
	});

	test("no px breakpoints and no page max-width", () => {
		expect(css).not.toMatch(/@media[^{]*\d+px/);
		expect(css).not.toMatch(/\.eda-page\s*\{[^}]*max-width/);
	});
});
