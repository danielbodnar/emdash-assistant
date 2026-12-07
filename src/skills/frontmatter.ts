/**
 * Pure: parse a SKILL.md (YAML front matter plus body) into skill fields, and
 * write one back for editing.
 *
 * The front matter is read as data only: the YAML core schema, no explicit
 * tags (`!!js/function`, `!!binary`, even `!!str`), at most a few alias
 * expansions, unique keys, and a mapping at the top. `name` must be a slug of
 * 1 to 64 characters and `description` 1 to 1024 characters. `allowed-tools`
 * is a space-separated string or a list of strings. Other keys are ignored.
 */
import { isNode, parseDocument, stringify, visit } from "yaml";
import { EXTENSION_LIMITS, skillNameSchema } from "../types.ts";

export interface ParsedSkill {
	name: string;
	description: string;
	allowedTools: readonly string[];
	/** Everything after the closing front matter fence. */
	body: string;
}

export type ParseSkillResult = { ok: true; skill: ParsedSkill } | { ok: false; message: string };

const MAX_DESCRIPTION = 1024;
const MAX_ALLOWED_TOOLS = 64;
const MAX_TOOL_NAME = 128;
const MAX_ALIASES = 10;

const fail = (message: string): ParseSkillResult => ({ ok: false, message });

/** Pure: UTF-8 length of a string. */
export const utf8Bytes = (text: string): number => new TextEncoder().encode(text).byteLength;

interface Split {
	frontMatter: string;
	body: string;
}

/** Pure: the front matter between the opening and closing `---` lines, and the rest. */
const splitFrontMatter = (text: string): Split | null => {
	const lines = text.split("\n");
	if (lines[0]?.trimEnd() !== "---") return null;
	const close = lines.findIndex((line, index) => index > 0 && line.trimEnd() === "---");
	if (close === -1) return null;
	return {
		frontMatter: lines.slice(1, close).join("\n"),
		body: lines.slice(close + 1).join("\n"),
	};
};

/** Whether any node in the document carries an explicit tag. */
const hasExplicitTag = (doc: ReturnType<typeof parseDocument>): boolean => {
	let found = false;
	visit(doc, {
		Node(_key, node) {
			if (isNode(node) && node.tag !== undefined) {
				found = true;
				return visit.BREAK;
			}
			return undefined;
		},
	});
	return found;
};

const readAllowedTools = (value: unknown): readonly string[] | string => {
	if (value === undefined || value === null) return [];
	const list =
		typeof value === "string"
			? value.split(/\s+/).filter((part) => part !== "")
			: Array.isArray(value)
				? value
				: null;
	if (list === null || !list.every((item) => typeof item === "string")) {
		return "allowed-tools must be a space-separated list of tool names.";
	}
	const names = list.map((item) => item.trim()).filter((item) => item !== "");
	if (names.length > MAX_ALLOWED_TOOLS) {
		return `allowed-tools can list at most ${MAX_ALLOWED_TOOLS} tools.`;
	}
	if (names.some((name) => name.length > MAX_TOOL_NAME)) {
		return `Each name in allowed-tools must be at most ${MAX_TOOL_NAME} characters.`;
	}
	return names;
};

export const parseSkillMd = (input: string): ParseSkillResult => {
	if (utf8Bytes(input) > EXTENSION_LIMITS.skillFileBytes) {
		return fail(`SKILL.md must be at most ${EXTENSION_LIMITS.skillFileBytes / 1024} KiB.`);
	}
	const text = input.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
	const split = splitFrontMatter(text);
	if (split === null) {
		return fail("SKILL.md must start with front matter between two --- lines.");
	}

	const doc = parseDocument(split.frontMatter, {
		schema: "core",
		customTags: [],
		uniqueKeys: true,
		strict: true,
		prettyErrors: false,
	});
	if (doc.errors.length > 0 || doc.warnings.length > 0) {
		return fail("The front matter isn't valid YAML.");
	}
	if (hasExplicitTag(doc)) {
		return fail("The front matter can't use YAML tags.");
	}
	let data: unknown;
	try {
		data = doc.toJS({ maxAliasCount: MAX_ALIASES });
	} catch {
		return fail("The front matter uses too many aliases.");
	}
	if (data === null || typeof data !== "object" || Array.isArray(data)) {
		return fail("The front matter must be a mapping of keys to values.");
	}
	const fields = data as Record<string, unknown>;

	if (fields["name"] === undefined) return fail("The front matter is missing name.");
	const name = skillNameSchema.safeParse(fields["name"]);
	if (!name.success) {
		return fail(
			"name must be 1 to 64 lowercase letters, digits and single dashes, not starting or ending with a dash.",
		);
	}

	const rawDescription = fields["description"];
	if (rawDescription === undefined) return fail("The front matter is missing description.");
	if (typeof rawDescription !== "string") return fail("description must be text.");
	const description = rawDescription.trim();
	if (description === "" || description.length > MAX_DESCRIPTION) {
		return fail(`description must be 1 to ${MAX_DESCRIPTION} characters.`);
	}

	const allowedTools = readAllowedTools(fields["allowed-tools"]);
	if (typeof allowedTools === "string") return fail(allowedTools);

	return {
		ok: true,
		skill: { name: name.data, description, allowedTools, body: split.body.trim() },
	};
};

/** Pure: a SKILL.md for the fields, which parseSkillMd reads back unchanged. */
export const formatSkillMd = (skill: ParsedSkill): string => {
	const frontMatter: Record<string, string> = {
		name: skill.name,
		description: skill.description,
	};
	if (skill.allowedTools.length > 0) frontMatter["allowed-tools"] = skill.allowedTools.join(" ");
	const yaml = stringify(frontMatter, { lineWidth: 0 }).trimEnd();
	return `---\n${yaml}\n---\n\n${skill.body}\n`;
};
