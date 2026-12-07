/**
 * Pure helpers for the skills section: response schemas and what a skill's
 * card says.
 */
import { z } from "zod";
import { skillSummarySchema } from "../../skills/files.ts";
import { formatSkillMd } from "../../skills/frontmatter.ts";
import { skillRecordSchema, type SkillRecord, type SkillSummary } from "../../types.ts";

export const skillsSchema = z.array(skillSummarySchema);
export const importResultSchema = z.object({
	skill: skillRecordSchema,
	skipped: z.array(z.string()),
});
export const deletedSchema = z.object({ deleted: z.boolean() });
export { skillRecordSchema, skillSummarySchema };

/** Pure: "512 bytes", "1.5 KiB". */
export const formatBytes = (bytes: number): string =>
	bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1).replace(/\.0$/, "")} KiB`;

export const sourceLabel = (source: SkillSummary["source"]): string =>
	source.kind === "github"
		? "Imported from GitHub"
		: source.kind === "bundle"
			? "Installed by a bundle"
			: "Pasted";

/** Pure: the source URL to link to, only when it's a github.com https URL. */
export const sourceHref = (source: SkillSummary["source"]): string | null =>
	source.kind === "github" && source.url?.startsWith("https://github.com/") === true
		? source.url
		: null;

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** Pure: what the section says after an import. */
export const importMessage = (name: string, skipped: readonly string[]): string =>
	skipped.length === 0
		? `Imported ${name}.`
		: `Imported ${name}. Skipped ${skipped.length} ${plural(skipped.length, "file", "files")} that ${plural(skipped.length, "isn't", "aren't")} text or ${plural(skipped.length, "is", "are")} nested too deep: ${skipped.join(", ")}.`;

/** Pure: the SKILL.md to put in the editor for a stored skill. */
export const editorText = (record: SkillRecord): string => formatSkillMd(record);

export const SKILL_TEMPLATE = `---
name: newsletter-voice
description: How the newsletter is written. Use when drafting or editing a newsletter.
---

# Newsletter voice

Write warmly and briefly.
`;
