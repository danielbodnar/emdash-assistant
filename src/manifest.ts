/**
 * What EmDash needs to know about the plugin, shared by the plugin entry
 * (plugin.ts) and the descriptor in astro.config (index.ts). Kept free of
 * runtime imports so astro.config can load it without EmDash's runtime.
 */
import type { PluginAdminPage, PluginCapability } from "emdash";
import { PLUGIN_ID } from "./types.ts";

export const DISPLAY_NAME = "Assistant";
export const DESCRIPTION =
	"AI chat in the admin: reads content, writes drafts, and publishes or opens pull requests after approval.";

/** Package exports EmDash imports: the native plugin and the React admin entry. */
export const PLUGIN_ENTRYPOINT = `${PLUGIN_ID}/plugin`;
export const ADMIN_ENTRY = `${PLUGIN_ID}/admin`;

/**
 * Sidebar pages. Paths match the keys of `pages` in src/admin/index.tsx.
 * Icons are Phosphor names, which the admin resolves.
 */
export const ADMIN_PAGES: readonly PluginAdminPage[] = [
	{ path: "/", label: "Assistant", icon: "chat-circle-dots" },
	{ path: "/settings", label: "Assistant settings", icon: "gear" },
];

/**
 * The plugin's own routes only store settings and talk to the Cloudflare API
 * (AI Gateway provider configs). Content changes don't go through plugin
 * capabilities: the chat endpoint calls EmDash's MCP handler as the signed-in
 * user, so that user's role decides.
 */
export const CAPABILITIES: readonly PluginCapability[] = ["network:request"];
export const ALLOWED_HOSTS: readonly string[] = ["api.cloudflare.com"];
