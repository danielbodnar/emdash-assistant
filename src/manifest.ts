/**
 * What EmDash needs to know about the plugin, shared by the plugin entry
 * (plugin.ts) and the descriptor in astro.config (index.ts). Kept free of
 * runtime imports so astro.config can load it without EmDash's runtime.
 */
import type { PluginAdminPage, PluginCapability } from "emdash";
import { CONFIG_COLLECTIONS, PLUGIN_ID, type ConfigCollection } from "./types.ts";

export const DISPLAY_NAME = "Assistant";
export const DESCRIPTION =
	"AI chat in the admin: reads content, writes drafts, searches the web, uses configured MCP servers and skills, and publishes or opens pull requests after approval.";

/** Package exports EmDash imports: the native plugin and the React admin entry. */
export const PLUGIN_ENTRYPOINT = `${PLUGIN_ID}/plugin`;
export const ADMIN_ENTRY = `${PLUGIN_ID}/admin`;

/**
 * Sidebar pages. Paths match the keys of `pages` in src/admin/index.tsx.
 * Icons are Phosphor names, which the admin resolves. Settings sections
 * (MCP servers, skills, presets, bundles, plugin tools, web search) are
 * hash routes inside the settings page.
 */
export const ADMIN_PAGES: readonly PluginAdminPage[] = [
	{ path: "/", label: "Assistant", icon: "chat-circle-dots" },
	{ path: "/settings", label: "Assistant settings", icon: "gear" },
];

/**
 * The plugin's routes store settings and call hosts an admin chooses: MCP
 * servers ("test connection"), skill and bundle imports, and search APIs.
 * Those hosts aren't known at build time, so the plugin asks for
 * unrestricted requests. Every admin- or manifest-chosen URL still passes
 * the public-URL policy (src/net/url-policy.ts) before any request.
 *
 * Content changes don't go through plugin capabilities: the chat endpoint
 * calls EmDash's MCP handler as the signed-in user, so that user's role
 * decides.
 */
// definePlugin adds "network:request" because the unrestricted capability
// implies it; listing it here keeps the descriptor and the plugin equal.
export const CAPABILITIES: readonly PluginCapability[] = [
	"network:request:unrestricted",
	"network:request",
];
/** Unrestricted requests make an allowlist meaningless. */
export const ALLOWED_HOSTS: readonly string[] = [];

/** Pure: the storage declaration for the descriptor and definePlugin. */
export const storageDeclaration = (): Record<
	ConfigCollection,
	{ indexes: string[]; uniqueIndexes: string[] }
> =>
	Object.fromEntries(
		Object.entries(CONFIG_COLLECTIONS).map(([name, spec]) => [
			name,
			{ indexes: [...spec.indexes], uniqueIndexes: [...spec.uniqueIndexes] },
		]),
	) as Record<ConfigCollection, { indexes: string[]; uniqueIndexes: string[] }>;
