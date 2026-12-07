/**
 * Every feature's extension routes in one map, for the plugin entry and the
 * plugin tests. Route names come from EXTENSION_ROUTES; no two features share
 * one.
 */
import { bundleRoutes } from "../bundles/routes.ts";
import { mcpRoutes } from "../mcp/routes.ts";
import { pluginToolRoutes } from "../plugin-tools/routes.ts";
import { presetRoutes } from "../presets/routes.ts";
import { skillRoutes } from "../skills/routes.ts";
import type { ExtensionRoutes } from "../types.ts";
import { webSearchRoutes } from "../web/routes.ts";

export const allExtensionRoutes: ExtensionRoutes = {
	...mcpRoutes,
	...skillRoutes,
	...presetRoutes,
	...bundleRoutes,
	...pluginToolRoutes,
	...webSearchRoutes,
};
