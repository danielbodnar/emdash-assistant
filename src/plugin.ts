/**
 * Native EmDash plugin entry. EmDash's generated plugins module imports the
 * named `createPlugin` export and calls it with the descriptor's options.
 *
 * The plugin holds the settings routes, the extension routes (MCP servers,
 * skills, presets, bundles, plugin tools, web search), the storage
 * collections behind them, and the admin pages. Chat itself runs in the
 * Astro endpoint the integration injects, because plugin routes buffer their
 * responses and can't stream.
 *
 * No `admin.settingsSchema`: EmDash would render its own settings form, and a
 * `secret` field there would make EmDash expect a plain string where the key
 * store writes an encrypted envelope (src/secrets/settings-key.ts).
 */
import { definePlugin, type ResolvedPlugin } from "emdash";
import {
	ADMIN_ENTRY,
	ADMIN_PAGES,
	ALLOWED_HOSTS,
	CAPABILITIES,
	DESCRIPTION,
	DISPLAY_NAME,
	storageDeclaration,
} from "./manifest.ts";
import { allExtensionRoutes } from "./settings/all-extension-routes.ts";
import { extensionDepsFactory } from "./settings/extension-deps.ts";
import { extensionPluginRoutes } from "./settings/extension-routes.ts";
import { settingsRoutes } from "./settings/routes.ts";
import { PLUGIN_ID, PLUGIN_VERSION, type ResolvedAssistantOptions } from "./types.ts";

export const createPlugin = (options: ResolvedAssistantOptions): ResolvedPlugin =>
	definePlugin({
		id: PLUGIN_ID,
		displayName: DISPLAY_NAME,
		description: DESCRIPTION,
		version: PLUGIN_VERSION,
		capabilities: [...CAPABILITIES],
		allowedHosts: [...ALLOWED_HOSTS],
		storage: storageDeclaration(),
		routes: {
			...settingsRoutes({ options }),
			...extensionPluginRoutes(allExtensionRoutes, extensionDepsFactory({ options })),
		},
		admin: {
			entry: ADMIN_ENTRY,
			pages: ADMIN_PAGES.map((page) => ({ ...page })),
		},
	});

export default createPlugin;
