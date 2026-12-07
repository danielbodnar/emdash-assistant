import { describe, expect, test } from "bun:test";
import { skillFixture } from "../../config/test-fixtures.ts";
import { parseSkillMd } from "../../skills/frontmatter.ts";
import { skillSummary } from "../../skills/files.ts";
import {
	SKILL_TEMPLATE,
	editorText,
	formatBytes,
	importMessage,
	skillsSchema,
	sourceHref,
	sourceLabel,
} from "./view.ts";

describe("skills view", () => {
	test("formats sizes", () => {
		expect(formatBytes(512)).toBe("512 bytes");
		expect(formatBytes(1024)).toBe("1 KiB");
		expect(formatBytes(1536)).toBe("1.5 KiB");
	});

	test("labels sources and links only github.com URLs", () => {
		expect(sourceLabel({ kind: "paste" })).toBe("Pasted");
		expect(sourceLabel({ kind: "bundle" })).toBe("Installed by a bundle");
		const github = { kind: "github" as const, url: "https://github.com/acme/skills/tree/main/x" };
		expect(sourceLabel(github)).toBe("Imported from GitHub");
		expect(sourceHref(github)).toBe(github.url);
		expect(sourceHref({ kind: "github", url: "javascript:alert(1)" })).toBeNull();
		expect(sourceHref({ kind: "paste" })).toBeNull();
	});

	test("says what an import skipped", () => {
		expect(importMessage("voice", [])).toBe("Imported voice.");
		expect(importMessage("voice", ["logo.png"])).toBe(
			"Imported voice. Skipped 1 file that isn't text or is nested too deep: logo.png.",
		);
		expect(importMessage("voice", ["a.png", "b/c"])).toContain("Skipped 2 files that aren't text");
	});

	test("puts a stored skill back into SKILL.md form", () => {
		const record = skillFixture({ allowedTools: ["searchContent"] });
		const parsed = parseSkillMd(editorText(record));
		expect(parsed).toEqual({
			ok: true,
			skill: {
				name: record.name,
				description: record.description,
				allowedTools: ["searchContent"],
				body: record.body,
			},
		});
	});

	test("the template is a valid skill", () => {
		expect(parseSkillMd(SKILL_TEMPLATE).ok).toBe(true);
	});

	test("parses the list route's answer", () => {
		const parsed = skillsSchema.safeParse([skillSummary(skillFixture())]);
		expect(parsed.success).toBe(true);
	});
});
