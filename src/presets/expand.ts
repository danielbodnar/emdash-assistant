/**
 * Pure: the composer text for a preset, and which presets match what's typed.
 *
 * A preset that names skills or tools ends with one line naming them, so the
 * model loads the skills and prefers the tools. The line is a hint only: a
 * tool the person can't use stays unavailable.
 */
import type { PresetSummary } from "../types.ts";

/** Pure: "a", "a and b", "a, b and c". */
export const joinNames = (names: readonly string[]): string =>
	names.length <= 1
		? (names[0] ?? "")
		: `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

/** Pure: the hint line for a preset's skills and tools, or null without either. */
export const presetHint = (preset: Pick<PresetSummary, "skills" | "tools">): string | null => {
	const parts: string[] = [];
	if (preset.skills.length > 0) {
		const noun = preset.skills.length === 1 ? "skill" : "skills";
		parts.push(`Use the ${noun} ${joinNames(preset.skills)}.`);
	}
	if (preset.tools.length > 0) {
		const noun = preset.tools.length === 1 ? "tool" : "tools";
		parts.push(`Prefer the ${noun} ${joinNames(preset.tools)}.`);
	}
	return parts.length === 0 ? null : parts.join(" ");
};

export const expandPreset = (preset: PresetSummary): string => {
	const prompt = preset.prompt.trim();
	const hint = presetHint(preset);
	return hint === null ? prompt : `${prompt}\n\n${hint}`;
};

/** Pure: what's typed after an optional leading "/", lowercased. */
export const presetQuery = (typed: string): string =>
	typed.trimStart().replace(/^\//, "").trim().toLowerCase();

/**
 * Presets whose command starts with what's typed, then those whose label
 * does, case-insensitively. An empty query matches every preset, in order.
 */
export const presetMatches = (
	presets: readonly PresetSummary[],
	typed: string,
): readonly PresetSummary[] => {
	const query = presetQuery(typed);
	if (query === "") return presets;
	const byCommand = presets.filter((preset) => preset.command.toLowerCase().startsWith(query));
	const byLabel = presets.filter(
		(preset) => !byCommand.includes(preset) && preset.label.trim().toLowerCase().startsWith(query),
	);
	return [...byCommand, ...byLabel];
};
