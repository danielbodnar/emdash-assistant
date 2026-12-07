import { describe, expect, test } from "bun:test";
import { isInternalReference, scrubCss } from "./svg-scrub.ts";

describe("scrubCss", () => {
	test("removes outside url() and @import, keeps references inside the SVG", () => {
		expect(scrubCss("fill:url(https://collector.example/?d=1);stroke:red")).toBe(
			"fill:none;stroke:red",
		);
		expect(scrubCss("background: url( 'http://x.example/a.png' )")).toBe("background: none");
		expect(scrubCss('@import url("https://x.example/a.css"); .a{fill:red}')).toBe(" .a{fill:red}");
		expect(scrubCss("marker-end:url(#arrowhead)")).toBe("marker-end:url(#arrowhead)");
		expect(scrubCss("fill:url('#grad')")).toBe("fill:url('#grad')");
	});
});

describe("isInternalReference", () => {
	test("only fragment references count", () => {
		expect(isInternalReference("#arrow")).toBe(true);
		expect(isInternalReference(" #arrow")).toBe(true);
		expect(isInternalReference("https://x.example/#arrow")).toBe(false);
		expect(isInternalReference("//x.example")).toBe(false);
	});
});
