/**
 * Which plugin tools the chat may offer, from the admin's access settings.
 *
 * Pure. A plugin missing from the settings is off, and so is a tool missing
 * from an enabled plugin, so a tool a plugin adds later stays off until an
 * admin turns it on. Approval defaults to on. This plugin's own tools are
 * never offered.
 */
import {
	PLUGIN_ID,
	type PluginToolAccess,
	type PluginToolCatalogEntry,
	type PluginToolInfo,
} from "../types.ts";

export interface OfferedTool {
	info: PluginToolInfo;
	/** Whether the chat must ask before calling it. */
	approval: boolean;
}

type ToolAccess = PluginToolAccess["plugins"][string]["tools"][string];
type PluginAccess = PluginToolAccess["plugins"][string];

const own = (pluginId: string): boolean => pluginId === PLUGIN_ID;

/** Pure: the access entry for one tool, or null when it's off. */
export const toolAccess = (
	access: PluginToolAccess,
	pluginId: string,
	name: string,
): ToolAccess | null => {
	if (own(pluginId)) return null;
	const plugin = access.plugins[pluginId];
	if (!plugin?.enabled) return null;
	const tool = plugin.tools[name];
	return tool?.enabled ? tool : null;
};

/** Pure: the catalog tools the chat may offer, each with its approval flag. */
export const offered = (
	access: PluginToolAccess,
	catalog: readonly PluginToolInfo[],
): OfferedTool[] =>
	catalog.flatMap((info) => {
		const tool = toolAccess(access, info.pluginId, info.name);
		return tool ? [{ info, approval: tool.approval }] : [];
	});

const withPlugin = (
	access: PluginToolAccess,
	pluginId: string,
	plugin: PluginAccess,
): PluginToolAccess => ({ plugins: { ...access.plugins, [pluginId]: plugin } });

const pluginOf = (access: PluginToolAccess, pluginId: string): PluginAccess =>
	access.plugins[pluginId] ?? { enabled: false, tools: {} };

/**
 * Pure: turns a plugin on with every tool it has now enabled and needing
 * approval. Tools it adds later stay off.
 */
export const enablePlugin = (
	access: PluginToolAccess,
	pluginId: string,
	tools: readonly Pick<PluginToolCatalogEntry, "name">[],
): PluginToolAccess => {
	if (own(pluginId)) return access;
	const current = pluginOf(access, pluginId);
	const on = Object.fromEntries(
		tools.map((tool) => [tool.name, { enabled: true, approval: true }] as const),
	);
	return withPlugin(access, pluginId, { enabled: true, tools: { ...current.tools, ...on } });
};

/** Pure: turns a plugin off. Its tool choices stay for when it's turned on again. */
export const disablePlugin = (access: PluginToolAccess, pluginId: string): PluginToolAccess => {
	const current = access.plugins[pluginId];
	if (!current) return access;
	return withPlugin(access, pluginId, { ...current, enabled: false });
};

/** Pure: changes one tool's switches; a tool not yet stored starts off with approval on. */
export const setToolAccess = (
	access: PluginToolAccess,
	pluginId: string,
	name: string,
	patch: Partial<ToolAccess>,
): PluginToolAccess => {
	if (own(pluginId)) return access;
	const current = pluginOf(access, pluginId);
	const tool = current.tools[name] ?? { enabled: false, approval: true };
	return withPlugin(access, pluginId, {
		...current,
		tools: { ...current.tools, [name]: { ...tool, ...patch } },
	});
};
