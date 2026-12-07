import { describe, expect, test } from "bun:test";
import { formatSkillMd, parseSkillMd } from "./frontmatter.ts";

const valid = `---
name: newsletter-voice
description: How the newsletter is written.
allowed-tools: searchContent getEntry
---

# Newsletter voice

Write warmly and briefly.
`;

const expectFailure = (text: string, pattern: RegExp) => {
	const result = parseSkillMd(text);
	expect(result.ok).toBe(false);
	if (!result.ok) expect(result.message).toMatch(pattern);
};

describe("parseSkillMd", () => {
	test("reads name, description, allowed-tools and the body", () => {
		const result = parseSkillMd(valid);
		expect(result).toEqual({
			ok: true,
			skill: {
				name: "newsletter-voice",
				description: "How the newsletter is written.",
				allowedTools: ["searchContent", "getEntry"],
				body: "# Newsletter voice\n\nWrite warmly and briefly.",
			},
		});
	});

	test("accepts allowed-tools as a list and ignores other keys", () => {
		const result = parseSkillMd(
			"---\nname: a\ndescription: b\nallowed-tools: [x, y]\nlicense: MIT\nmetadata:\n  k: v\n---\nBody",
		);
		expect(result.ok && result.skill.allowedTools).toEqual(["x", "y"]);
		expect(result.ok && result.skill.body).toBe("Body");
	});

	test("reads CRLF line endings and a byte-order mark", () => {
		const result = parseSkillMd(`﻿${valid.replaceAll("\n", "\r\n")}`);
		expect(result.ok && result.skill.name).toBe("newsletter-voice");
		expect(result.ok && result.skill.body).toBe("# Newsletter voice\n\nWrite warmly and briefly.");
	});

	test("names the missing description", () => {
		expectFailure("---\nname: newsletter-voice\n---\nBody", /missing description/);
	});

	test("names the missing name", () => {
		expectFailure("---\ndescription: x\n---\nBody", /missing name/);
	});

	test("refuses a name that isn't a slug", () => {
		expectFailure("---\nname: Newsletter Voice\ndescription: x\n---\n", /^name must be/);
		expectFailure("---\nname: -voice\ndescription: x\n---\n", /^name must be/);
		expectFailure(`---\nname: ${"a".repeat(65)}\ndescription: x\n---\n`, /^name must be/);
	});

	test("refuses an empty or long description", () => {
		expectFailure("---\nname: a\ndescription: '  '\n---\n", /description must be 1 to 1024/);
		expectFailure(
			`---\nname: a\ndescription: ${"d".repeat(1025)}\n---\n`,
			/description must be 1 to 1024/,
		);
		expectFailure("---\nname: a\ndescription: 12\n---\n", /description must be text/);
	});

	test("refuses YAML tags", () => {
		expectFailure(
			"---\nname: a\ndescription: !!js/function 'function () {}'\n---\n",
			/(tags|valid YAML)/,
		);
		expectFailure("---\nname: a\ndescription: !!str text\n---\n", /tags/);
		expectFailure("---\nname: a\ndescription: x\nother: !custom 1\n---\n", /(tags|valid YAML)/);
	});

	test("refuses an alias bomb", () => {
		const bomb = [
			"---",
			"a: &a [x, x, x, x, x, x, x, x, x]",
			"b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a]",
			"c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b]",
			"name: a",
			"description: x",
			"---",
		].join("\n");
		expectFailure(bomb, /aliases/);
	});

	test("refuses front matter that isn't a mapping", () => {
		expectFailure("---\n- name\n- description\n---\n", /mapping/);
		expectFailure("---\njust text\n---\n", /mapping/);
		expectFailure("---\n---\nBody", /mapping/);
	});

	test("refuses duplicate keys and invalid YAML", () => {
		expectFailure("---\nname: a\nname: b\ndescription: x\n---\n", /valid YAML/);
		expectFailure("---\nname: [a\ndescription: x\n---\n", /valid YAML/);
	});

	test("refuses text without front matter", () => {
		expectFailure("# Just markdown", /front matter/);
		expectFailure("---\nname: a\ndescription: x\n", /front matter/);
	});

	test("refuses a SKILL.md over 64 KiB", () => {
		expectFailure(`${valid}${"x".repeat(65_536)}`, /64 KiB/);
	});

	test("refuses allowed-tools that aren't names", () => {
		expectFailure("---\nname: a\ndescription: x\nallowed-tools: [1, 2]\n---\n", /allowed-tools/);
		expectFailure("---\nname: a\ndescription: x\nallowed-tools: {a: b}\n---\n", /allowed-tools/);
	});
});

describe("formatSkillMd", () => {
	test("round-trips through parseSkillMd", () => {
		const skill = {
			name: "newsletter-voice",
			description: "Use for: newsletters # and 'quotes'",
			allowedTools: ["searchContent"],
			body: "---\nA body with a fence line.",
		};
		expect(parseSkillMd(formatSkillMd(skill))).toEqual({ ok: true, skill });
	});

	test("leaves out allowed-tools when empty", () => {
		const text = formatSkillMd({ name: "a", description: "b", allowedTools: [], body: "c" });
		expect(text).not.toContain("allowed-tools");
	});
});
