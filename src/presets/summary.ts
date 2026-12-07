/**
 * Active presets for the chat page's composer, sent in ChatStatus. Anyone who
 * may chat gets them; the settings routes stay admin-only.
 */
import { isActive, type ConfigStore, type PresetRecord, type PresetSummary } from "../types.ts";

/** Pure: the fields the composer needs. */
export const presetSummary = (record: PresetRecord): PresetSummary => ({
	command: record.command,
	label: record.label,
	description: record.description,
	prompt: record.prompt,
	skills: record.skills,
	tools: record.tools,
});

export const byCommand = <T extends { command: string }>(a: T, b: T): number =>
	a.command.localeCompare(b.command);

export const activePresetSummaries = async (
	config: ConfigStore,
	enabledBundleIds: ReadonlySet<string>,
): Promise<readonly PresetSummary[]> => {
	const records = await config.presets.list({ enabled: true });
	return records
		.filter((record) => isActive(record, enabledBundleIds))
		.toSorted(byCommand)
		.map(presetSummary);
};
