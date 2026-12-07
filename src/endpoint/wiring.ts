/**
 * Production dependencies for the chat handler: Worker env from
 * cloudflare:workers, plugin settings from EmDash's options table, the key
 * store the settings name, EmDash's MCP handler for content, and the GitHub
 * client when code proposals are enabled.
 */
import { hasPermission } from "@emdash-cms/auth";
import { dbStorage } from "../config/storage.ts";
import { createConfigStore } from "../config/store.ts";
import { createGitHubPort } from "../github/client.ts";
import { boundFetch } from "../net/bound-fetch.ts";
import { createPluginToolsPort } from "../plugin-tools/port.ts";
import { createSecretPort } from "../secrets/named.ts";
import { resolveModel } from "../providers/model.ts";
import { availableKeyStores } from "../secrets/available.ts";
import { selectKeyStore } from "../secrets/select.ts";
import { pluginSettingsAccess, type EmDashDb } from "../settings/access.ts";
import { createSettingsPort } from "../settings/store.ts";
import { createMcpContentPort } from "../tools/content/mcp-port.ts";
import { contentTools } from "../tools/content/index.ts";
import { codeProposalsEnabled } from "../tools/github/available.ts";
import { githubTools } from "../tools/github/index.ts";
import { buildToolsWith } from "../tools/index.ts";
import { portError, type ResolvedAssistantOptions } from "../types.ts";
import type { SettingsAccess } from "emdash";
import type { LogEntry } from "./errors.ts";
import type { ChatContext, ChatDeps, ChatEnv } from "./handler.ts";
import { rateLimiterFromBinding } from "./rate-limit.ts";
import { EXTENSION_SOURCES } from "./sources.ts";

const loadEnv = async (): Promise<ChatEnv> => {
	const { env } = await import("cloudflare:workers");
	return env as unknown as ChatEnv;
};

const dbOf = (ctx: ChatContext): EmDashDb => {
	const db = (ctx.locals as { emdash?: { db?: EmDashDb } }).emdash?.db;
	if (!db) throw portError("unavailable", "EmDash isn't initialised on the assistant route.");
	return db;
};

/** One settings accessor per request, shared by the settings and key reads. */
const settingsAccessFor = (() => {
	const cache = new WeakMap<ChatContext, SettingsAccess>();
	return (ctx: ChatContext): SettingsAccess => {
		const cached = cache.get(ctx);
		if (cached) return cached;
		const access = pluginSettingsAccess(dbOf(ctx));
		cache.set(ctx, access);
		return access;
	};
})();

const tokenOf = (env: ChatEnv, name: string): string | null => {
	const value = env[name];
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
};

const log = (entry: LogEntry): void => console.warn(entry);

export const productionDeps = (options: ResolvedAssistantOptions): ChatDeps => ({
	options,
	env: loadEnv,
	loadSettings: async (ctx) => createSettingsPort(settingsAccessFor(ctx)).get(),
	keyStore: async (settings, env, ctx) => {
		if (!availableKeyStores(env, options, settings).includes(settings.keyStore)) return null;
		return selectKeyStore({ settings, env, options, settingsAccess: settingsAccessFor(ctx) });
	},
	rateLimiter: (env) =>
		options.rateLimitBinding === null
			? null
			: rateLimiterFromBinding(env[options.rateLimitBinding]),
	resolveModel,
	contentPort: (ctx, adminBase) =>
		createMcpContentPort({
			locals: ctx.locals,
			cache: ctx.cache,
			origin: new URL(ctx.request.url).origin,
			adminBase,
		}),
	githubPort: (env) => {
		const { github } = options;
		const token = github ? tokenOf(env, github.tokenEnv) : null;
		// The handler checks plugins:manage before calling this.
		if (!github || !codeProposalsEnabled({ github, token, can: () => true }) || token === null) {
			return null;
		}
		return createGitHubPort({ owner: github.owner, name: github.name, token });
	},
	buildTools: buildToolsWith({
		content: contentTools,
		github: (ctx) => githubTools(ctx, { baseBranch: options.github?.baseBranch ?? null }),
	}),
	can: (user, permission) => hasPermission(user, permission),
	log,
	extensions: {
		sources: EXTENSION_SOURCES,
		base: async (ctx) => {
			const settings = settingsAccessFor(ctx);
			return {
				config: createConfigStore({ storage: dbStorage(dbOf(ctx)), settings }),
				secrets: createSecretPort(settings),
				pluginTools: createPluginToolsPort({
					locals: ctx.locals,
					cache: ctx.cache,
					origin: new URL(ctx.request.url).origin,
				}),
				fetch: boundFetch,
			};
		},
	},
});
