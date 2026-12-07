/**
 * View model for the Plugin tools section: the catalog grouped by plugin,
 * each tool with its current switches, and the schema of the catalog answer.
 *
 * Pure. Only plugins in the catalog are shown, so a plugin whose MCP tools
 * are off in EmDash disappears here even if its access is still stored.
 */
import { z } from "zod";
import { toolAccess } from "../../plugin-tools/access.ts";
import {
	PLUGIN_ID,
	type PluginToolAccess,
	type PluginToolCatalog,
	type PluginToolCatalogEntry,
} from "../../types.ts";

export const pluginToolCatalogSchema: z.ZodType<PluginToolCatalog> = z.object({
	tools: z
		.array(
			z.object({
				pluginId: z.string().min(1).max(128),
				name: z.string().min(1).max(128),
				mcpName: z.string().min(1).max(256),
				description: z.string().max(4000),
				destructive: z.boolean(),
				permission: z.string().max(128).nullable(),
			}),
		)
		.max(1000),
});

export interface ToolRow {
	entry: PluginToolCatalogEntry;
	/** The tool's own switch, whatever the plugin switch says. */
	enabled: boolean;
	approval: boolean;
}

export interface PluginGroup {
	pluginId: string;
	enabled: boolean;
	tools: readonly ToolRow[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** Pure: catalog tools grouped by plugin, sorted, with their stored switches. */
export const groupByPlugin = (
	catalog: PluginToolCatalog,
	access: PluginToolAccess,
): PluginGroup[] => {
	const groups = new Map<string, PluginToolCatalogEntry[]>();
	for (const entry of catalog.tools) {
		if (entry.pluginId === PLUGIN_ID) continue;
		groups.set(entry.pluginId, [...(groups.get(entry.pluginId) ?? []), entry]);
	}
	return [...groups.entries()]
		.toSorted(([a], [b]) => a.localeCompare(b))
		.map(([pluginId, entries]) => {
			const plugin = access.plugins[pluginId];
			return {
				pluginId,
				enabled: plugin?.enabled ?? false,
				tools: entries.toSorted(byName).map((entry) => {
					const stored = plugin?.tools[entry.name];
					return {
						entry,
						enabled: stored?.enabled ?? false,
						approval: stored?.approval ?? true,
					};
				}),
			};
		});
};

/** Pure: how many of a plugin's tools the chat offers now. */
export const offeredCount = (group: PluginGroup, access: PluginToolAccess): number =>
	group.tools.filter((row) => toolAccess(access, group.pluginId, row.entry.name) !== null).length;
