/**
 * Pure: a skill's reference files and its list view.
 *
 * File lookup is an exact match against the stored paths. A path the skill
 * doesn't store, `../other/SKILL.md` among them, finds nothing, so no other
 * skill's file can be reached through it.
 */
import { z } from "zod";
import {
	skillRecordSchema,
	type SkillFile,
	type SkillRecord,
	type SkillSummary,
} from "../types.ts";
import { utf8Bytes } from "./frontmatter.ts";

export const findSkillFile = (record: Pick<SkillRecord, "files">, path: string): SkillFile | null =>
	record.files.find((file) => file.path === path) ?? null;

/** UTF-8 size of a skill's body and files together. */
export const skillBytes = (record: Pick<SkillRecord, "body" | "files">): number =>
	record.files.reduce((total, file) => total + utf8Bytes(file.content), utf8Bytes(record.body));

export const skillSummary = ({ body, files, ...rest }: SkillRecord): SkillSummary => ({
	...rest,
	filePaths: files.map((file) => file.path),
	bytes: skillBytes({ body, files }),
});

/** Parses what the skills list route returns. */
export const skillSummarySchema = skillRecordSchema.omit({ body: true, files: true }).extend({
	filePaths: z.array(z.string()),
	bytes: z.number().int().nonnegative(),
});

export const bySkillName = <T extends { name: string }>(a: T, b: T): number =>
	a.name.localeCompare(b.name);
