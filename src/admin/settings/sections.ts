/**
 * The settings page's sections and how the URL hash selects one.
 * Pure; the shell page reads and writes `location.hash` with these.
 */

export const SETTINGS_SECTIONS = [
	{ id: "general", label: "General" },
	{ id: "mcp-servers", label: "MCP servers" },
	{ id: "skills", label: "Skills" },
	{ id: "presets", label: "Presets" },
	{ id: "bundles", label: "Bundles" },
	{ id: "plugin-tools", label: "Plugin tools" },
	{ id: "web-search", label: "Web search" },
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

const IDS: readonly string[] = SETTINGS_SECTIONS.map((section) => section.id);

/** Pure: the section a hash names, or General. */
export const sectionFromHash = (hash: string): SettingsSectionId => {
	const id = hash.replace(/^#/, "");
	return IDS.includes(id) ? (id as SettingsSectionId) : "general";
};

/** Pure: the hash for a section. */
export const hashFor = (id: SettingsSectionId): string => `#${id}`;

/**
 * Props every section component gets. `headingId` is the id the section's
 * top heading must carry, so the shell can label the region with it.
 */
export interface SettingsSectionProps {
	headingId: string;
}

/** Pure: a section's label, which names the settings panel even while the section loads or fails. */
export const sectionLabel = (id: SettingsSectionId): string =>
	SETTINGS_SECTIONS.find((section) => section.id === id)?.label ?? "Settings";
