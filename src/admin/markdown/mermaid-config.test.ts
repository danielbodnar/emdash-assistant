import { describe, expect, test } from "bun:test";
import { mermaidConfig } from "./mermaid-config.ts";

describe("mermaidConfig", () => {
	test("strict mode, SVG labels, and no element that loads or links", () => {
		const config = mermaidConfig("light");
		expect(config.securityLevel).toBe("strict");
		expect(config.htmlLabels).toBe(false);
		expect(config.flowchart?.htmlLabels).toBe(false);
		expect(config.dompurifyConfig?.FORBID_TAGS).toEqual(
			expect.arrayContaining(["style", "img", "image", "a", "foreignObject"]),
		);
		expect(config.dompurifyConfig?.FORBID_ATTR).toEqual(
			expect.arrayContaining(["href", "xlink:href", "src"]),
		);
	});

	test("follows the admin theme", () => {
		expect(mermaidConfig("dark").theme).toBe("dark");
		expect(mermaidConfig("light").theme).toBe("default");
	});
});
