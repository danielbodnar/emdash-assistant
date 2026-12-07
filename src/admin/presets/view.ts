/**
 * Pure helpers for the presets section and the composer's preset menu.
 */
import type { TriggerItem, TriggerMatch } from "@assistant-ui/react";
import { presetMatches } from "../../presets/expand.ts";
import type { PresetRecord, PresetSummary } from "../../types.ts";

/**
 * Where a preset command is being typed: a "/" at the start of the message
 * (after any spaces) followed by the caret, with no space in between. Null
 * anywhere else, so a "/" mid-sentence or after Escape opens nothing.
 */
export const matchPresetTrigger = (
	text: string,
	triggerChar: string,
	cursorPosition: number,
): TriggerMatch | null => {
	const before = text.slice(0, cursorPosition);
	const offset = before.length - before.trimStart().length;
	if (!before.startsWith(triggerChar, offset)) return null;
	const query = before.slice(offset + triggerChar.length);
	if (/\s/.test(query)) return null;
	return { query, offset, endOffset: cursorPosition };
};

/**
 * Pure: matchPresetTrigger that also stays closed when no preset matches.
 * An open menu takes Enter, so a message like "/help" with no matching
 * preset must leave it closed to send normally.
 */
export const presetTriggerMatcher =
	(presets: readonly PresetSummary[]) =>
	(text: string, triggerChar: string, cursorPosition: number): TriggerMatch | null => {
		const match = matchPresetTrigger(text, triggerChar, cursorPosition);
		return match !== null && presetMatches(presets, match.query).length > 0 ? match : null;
	};

/** Pure: a menu item for a preset. Its id is the command. */
export const presetTriggerItem = (preset: PresetSummary): TriggerItem => ({
	id: preset.command,
	type: "command",
	label: `/${preset.command}`,
	description: preset.label,
});

/** Pure: the menu's items for what's typed after "/", in presetMatches order. */
export const presetTriggerItems = (
	presets: readonly PresetSummary[],
	query: string,
): readonly TriggerItem[] => presetMatches(presets, query).map(presetTriggerItem);

// ── Settings form ───────────────────────────────────────────────────────────

export interface PresetForm {
	command: string;
	label: string;
	description: string;
	prompt: string;
	/** Skill names, separated by commas or spaces. */
	skills: string;
	/** Tool names, separated by commas or spaces. */
	tools: string;
	enabled: boolean;
}

export const EMPTY_PRESET_FORM: PresetForm = {
	command: "",
	label: "",
	description: "",
	prompt: "",
	skills: "",
	tools: "",
	enabled: true,
};

/** Pure: names from a comma- or space-separated list, without blanks or repeats. */
export const parseNameList = (text: string): string[] => [
	...new Set(text.split(/[\s,]+/).filter((name) => name !== "")),
];

export const presetFormFrom = (record: PresetRecord): PresetForm => ({
	command: record.command,
	label: record.label,
	description: record.description,
	prompt: record.prompt,
	skills: record.skills.join(", "),
	tools: record.tools.join(", "),
	enabled: record.enabled,
});

/** Pure: the presets route body for a form, with the id when editing. */
export const presetBody = (form: PresetForm, id: string | null) => ({
	...(id === null ? {} : { id }),
	command: form.command.trim().replace(/^\//, ""),
	label: form.label.trim(),
	description: form.description.trim(),
	prompt: form.prompt,
	skills: parseNameList(form.skills),
	tools: parseNameList(form.tools),
	enabled: form.enabled,
});

export type PresetField = Exclude<keyof PresetForm, "enabled">;
const FIELDS: readonly PresetField[] = [
	"command",
	"label",
	"description",
	"prompt",
	"skills",
	"tools",
];

/**
 * Pure: a route error as "field: problem" split into the form field it names,
 * or null for an error about the whole preset.
 */
export const fieldOfError = (message: string): { field: PresetField | null; message: string } => {
	const match = /^([a-z]+)(?:\.\d+)?: (.+)$/s.exec(message);
	const field = FIELDS.find((name) => name === match?.[1]) ?? null;
	return field === null || match?.[2] === undefined
		? { field: null, message }
		: { field, message: match[2] };
};

/** Pure: the first lines of a prompt, for a card. */
export const promptPreview = (prompt: string, max = 160): string => {
	const flat = prompt.replace(/\s+/g, " ").trim();
	return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};
