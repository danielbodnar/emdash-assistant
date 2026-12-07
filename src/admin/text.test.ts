import { describe, expect, test } from "bun:test";
import { textSegments } from "./text.ts";

describe("textSegments", () => {
	test("plain text stays one segment", () => {
		expect(textSegments("Hello there.")).toEqual([{ kind: "text", text: "Hello there." }]);
	});

	test("markdown links stay as typed, so a label can't hide its target", () => {
		expect(textSegments("Open [the admin](/_emdash/admin/x) or [docs](javascript:void0)")).toEqual([
			{ kind: "text", text: "Open [the admin](/_emdash/admin/x) or [docs](javascript:void0)" },
		]);
	});

	test("a markdown link's URL is linked as itself, not under its label", () => {
		expect(textSegments("[Your bank](https://phish.example/login)")).toEqual([
			{ kind: "text", text: "[Your bank](" },
			{
				kind: "link",
				text: "https://phish.example/login",
				href: "https://phish.example/login",
				external: true,
			},
			{ kind: "text", text: ")" },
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

	test("html stays text", () => {
		expect(textSegments('<img src="https://x.example/a.png">')).toEqual([
			{ kind: "text", text: '<img src="' },
			{
				kind: "link",
				text: "https://x.example/a.png",
				href: "https://x.example/a.png",
				external: true,
			},
			{ kind: "text", text: '">' },
		]);
	});

	test("an empty string has no segments", () => {
		expect(textSegments("")).toEqual([]);
	});
});
