/**
 * emdashAssistant(options): the plugin descriptor for `emdash({ plugins })`
 * and the Astro integration for `integrations`. Both get the same resolved
 * options, so the plugin and the chat endpoint agree on paths and env names.
 *
 * astro.config loads this module, so it imports no EmDash runtime code.
 */
import type { AstroIntegration } from "astro";
import type { PluginDescriptor } from "emdash";
import { assistantIntegration } from "./integration.ts";
import {
	ADMIN_ENTRY,
	ADMIN_PAGES,
	ALLOWED_HOSTS,
	CAPABILITIES,
	DESCRIPTION,
	DISPLAY_NAME,
	PLUGIN_ENTRYPOINT,
	storageDeclaration,
} from "./manifest.ts";
import { resolveOptions } from "./options.ts";
import {
	PLUGIN_ID,
	PLUGIN_VERSION,
	type AssistantOptions,
	type ResolvedAssistantOptions,
} from "./types.ts";

export interface EmdashAssistant {
	plugin: PluginDescriptor<ResolvedAssistantOptions>;
	integration: AstroIntegration;
}

/** Pure: the descriptor EmDash reads from astro.config. */
export const pluginDescriptor = (
	options: ResolvedAssistantOptions,
): PluginDescriptor<ResolvedAssistantOptions> => ({
	id: PLUGIN_ID,
	displayName: DISPLAY_NAME,
	description: DESCRIPTION,
	version: PLUGIN_VERSION,
	entrypoint: PLUGIN_ENTRYPOINT,
	format: "native",
	adminEntry: ADMIN_ENTRY,
	adminPages: ADMIN_PAGES.map((page) => ({ ...page })),
	capabilities: [...CAPABILITIES],
	allowedHosts: [...ALLOWED_HOSTS],
	storage: storageDeclaration(),
	options,
});

/** Validates the options (throws on bad input) and returns both halves. */
export const emdashAssistant = (options: AssistantOptions = {}): EmdashAssistant => {
	const resolved = resolveOptions(options);
	return { plugin: pluginDescriptor(resolved), integration: assistantIntegration(resolved) };
};

export { assistantIntegration, resolveOptions };
export * from "./types.ts";
