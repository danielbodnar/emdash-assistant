import { describe, expect, test } from "bun:test";
import { textSegments } from "./text.ts";

describe("textSegments", () => {
	test("plain text stays one segment", () => {
		expect(textSegments("Hello there.")).toEqual([{ kind: "text", text: "Hello there." }]);
	});

	test("markdown links to admin paths become internal links", () => {
		expect(textSegments("Saved [the draft](/_emdash/admin/content/posts/1).")).toEqual([
			{ kind: "text", text: "Saved " },
			{
				kind: "link",
				text: "the draft",
				href: "/_emdash/admin/content/posts/1",
				external: false,
			},
			{ kind: "text", text: "." },
		]);
	});

	test("bare URLs become external links without trailing punctuation", () => {
		expect(textSegments("See https://github.com/a/b/pull/3, then merge.")).toEqual([
			{ kind: "text", text: "See " },
			{
				kind: "link",
				text: "https://github.com/a/b/pull/3",
				href: "https://github.com/a/b/pull/3",
				external: true,
			},
			{ kind: "text", text: ", then merge." },
		]);
	});

	test("unsafe markdown links keep their label as text", () => {
		expect(textSegments("Click [here](javascript:void0) now")).toEqual([
			{ kind: "text", text: "Click here now" },
		]);
	});

	test("an empty string has no segments", () => {
		expect(textSegments("")).toEqual([]);
	});
});
