/**
 * Astro integration: injects the chat endpoint and the plugin tool catalog
 * endpoint (`${chatPath}/plugin-tools`), and serves two Vite virtual
 * modules.
 *
 * - `virtual:emdash-assistant/options`: the resolved options, for the
 *   endpoint (server only).
 * - `virtual:emdash-assistant/client`: ClientOptions, for the admin bundle.
 *   It holds the chat path and nothing else, so env var names and the repo
 *   don't reach the browser.
 *
 * Both are imported from inside this package, so Vite has to transform the
 * package instead of pre-bundling or externalising it: the package is in
 * ssr.noExternal and out of the dependency optimiser.
 */
import type { AstroIntegration } from "astro";
import {
	CLIENT_OPTIONS_MODULE_ID,
	OPTIONS_MODULE_ID,
	PLUGIN_ID,
	pluginToolsPathFor,
	type ClientOptions,
	type ResolvedAssistantOptions,
} from "./types.ts";

/** Package export Astro loads for the injected route. */
export const ENDPOINT_ENTRYPOINT = `${PLUGIN_ID}/endpoint`;
/** Package export for the plugin tool catalog route (admin only). */
export const PLUGIN_TOOLS_ENTRYPOINT = `${PLUGIN_ID}/plugin-tools-endpoint`;

const RESOLVED_OPTIONS_ID = `\0${OPTIONS_MODULE_ID}`;
const RESOLVED_CLIENT_ID = `\0${CLIENT_OPTIONS_MODULE_ID}`;

/** Pure: the subset of options the admin bundle may see. */
export const clientOptions = (options: ResolvedAssistantOptions): ClientOptions => ({
	chatPath: options.chatPath,
	pluginToolsPath: pluginToolsPathFor(options.chatPath),
});

/** Pure: the server options module's source. */
export const optionsModuleSource = (options: ResolvedAssistantOptions): string =>
	`export default ${JSON.stringify(options)};\n`;

/** Pure: the client options module's source. */
export const clientModuleSource = (options: ResolvedAssistantOptions): string =>
	`export default ${JSON.stringify(clientOptions(options))};\n`;

export interface OptionsPlugin {
	name: string;
	resolveId(id: string): string | undefined;
	load(id: string): string | undefined;
}

const RESOLVE: Readonly<Record<string, string>> = {
	[OPTIONS_MODULE_ID]: RESOLVED_OPTIONS_ID,
	[CLIENT_OPTIONS_MODULE_ID]: RESOLVED_CLIENT_ID,
};

export const optionsVitePlugin = (options: ResolvedAssistantOptions): OptionsPlugin => {
	const sources: Readonly<Record<string, string>> = {
		[RESOLVED_OPTIONS_ID]: optionsModuleSource(options),
		[RESOLVED_CLIENT_ID]: clientModuleSource(options),
	};
	return {
		name: `${PLUGIN_ID}:options`,
		resolveId: (id) => (Object.hasOwn(RESOLVE, id) ? RESOLVE[id] : undefined),
		load: (id) => (Object.hasOwn(sources, id) ? sources[id] : undefined),
	};
};

const EXCLUDE = [OPTIONS_MODULE_ID, CLIENT_OPTIONS_MODULE_ID, PLUGIN_ID];

export const assistantIntegration = (options: ResolvedAssistantOptions): AstroIntegration => ({
	name: PLUGIN_ID,
	hooks: {
		"astro:config:setup": ({ injectRoute, updateConfig }) => {
			injectRoute({ pattern: options.chatPath, entrypoint: ENDPOINT_ENTRYPOINT, prerender: false });
			injectRoute({
				pattern: pluginToolsPathFor(options.chatPath),
				entrypoint: PLUGIN_TOOLS_ENTRYPOINT,
				prerender: false,
			});
			updateConfig({
				vite: {
					plugins: [optionsVitePlugin(options)],
					optimizeDeps: { exclude: EXCLUDE },
					ssr: {
						noExternal: [PLUGIN_ID],
						optimizeDeps: { exclude: EXCLUDE },
					},
				},
			});
		},
	},
});
