import { describe, expect, test } from "bun:test";
import { markMathRegions } from "./math-region.ts";

describe("markMathRegions", () => {
	test("display math becomes a focusable, named region", () => {
		const box = {
			type: "element",
			tagName: "span",
			properties: { className: ["katex-display"] },
			children: [],
		};
		const inline = {
			type: "element",
			tagName: "span",
			properties: { className: ["katex"] },
			children: [],
		};
		markMathRegions({
			type: "root",
			children: [{ type: "element", tagName: "p", children: [box, inline] }],
		});
		expect(box.properties as Record<string, unknown>).toEqual({
			className: ["katex-display"],
			tabIndex: 0,
			role: "region",
			ariaLabel: "Math",
		});
		expect(inline.properties).toEqual({ className: ["katex"] });
	});
});
