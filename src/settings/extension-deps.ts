/**
 * Production dependencies for the extension routes (MCP servers, skills,
 * presets, bundles, plugin tools, web search), built per request from the
 * plugin route context. Config lives in the plugin's storage collections and
 * settings; secrets in EmDash's encrypted plugin settings.
 */
import { ulid, type RouteContext } from "emdash";
import { createConfigStore } from "../config/store.ts";
import { routeStorage } from "../config/storage.ts";
import { boundFetch } from "../net/bound-fetch.ts";
import { createSecretPort } from "../secrets/named.ts";
import type { ExtensionLogger, ResolvedAssistantOptions } from "../types.ts";
import type { ExtensionDepsFactory } from "./extension-routes.ts";
import { workerEnv } from "./routes.ts";
import { createSettingsPort } from "./store.ts";

/** Logs carry event names and codes only; ExtensionLogger callers never pass values. */
export const consoleExtensionLogger: ExtensionLogger = {
	warn: (event, detail) => console.warn({ event, ...detail }),
};

export interface ExtensionDepsOptions {
	options: ResolvedAssistantOptions;
	/** Worker env. Defaults to `env` from "cloudflare:workers". */
	env?: () => Promise<Record<string, unknown>>;
	fetch?: typeof fetch;
}

export const extensionDepsFactory =
	(deps: ExtensionDepsOptions): ExtensionDepsFactory =>
	async (ctx: RouteContext) => ({
		config: createConfigStore({ storage: routeStorage(ctx.storage), settings: ctx.settings }),
		secrets: createSecretPort(ctx.settings),
		env: await (deps.env ?? workerEnv)(),
		options: deps.options,
		provider: await createSettingsPort(ctx.settings).get(),
		fetch: deps.fetch ?? boundFetch,
		now: () => new Date(),
		newId: () => ulid(),
		log: consoleExtensionLogger,
	});
