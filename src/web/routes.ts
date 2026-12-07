/**
 * Web search settings routes, under /_emdash/api/plugins/emdash-assistant/.
 * plugins:manage is enforced by settings/extension-routes.ts.
 *
 * - `web-search` GET: the WebSearchView. POST: save settings, answer the view.
 * - `web-search/key` POST {api, value}: save one search API key, or delete it
 *   when the value is empty. Answers the key's status, never the key.
 */
import { z } from "zod";
import {
	EXTENSION_ROUTES,
	WEB_SEARCH_APIS,
	portError,
	searchSecretName,
	secretValueSchema,
	webSearchSettingsSchema,
	type ExtensionRouteDeps,
	type ExtensionRoutes,
	type SecretStatus,
	type WebSearchApi,
	type WebSearchSettings,
	type WebSearchView,
} from "../types.ts";
import { nativeAvailable } from "./native.ts";
import { browserRenderingConfigured } from "./page.ts";

const keyInputSchema = z.object({
	api: z.enum(WEB_SEARCH_APIS),
	value: secretValueSchema,
});

const keyStatuses = async (
	deps: ExtensionRouteDeps,
): Promise<Record<WebSearchApi, SecretStatus>> => {
	const entries = await Promise.all(
		WEB_SEARCH_APIS.map(
			async (api) => [api, await deps.secrets.status(searchSecretName(api))] as const,
		),
	);
	return Object.fromEntries(entries) as Record<WebSearchApi, SecretStatus>;
};

/** The section's view. Settings, key statuses and two booleans: nothing secret. */
export const webSearchView = async (
	deps: ExtensionRouteDeps,
	settings: WebSearchSettings,
): Promise<WebSearchView> => ({
	settings,
	keys: await keyStatuses(deps),
	nativeAvailable: deps.provider === null ? false : nativeAvailable(deps.provider),
	browserRendering: browserRenderingConfigured(deps.env, deps.options),
});

export const webSearchRoutes: ExtensionRoutes = {
	[EXTENSION_ROUTES.webSearch]: {
		methods: ["GET", "POST"],
		handler: async (deps, input, method) => {
			if (method === "GET") return webSearchView(deps, await deps.config.webSearch.get());
			const parsed = webSearchSettingsSchema.safeParse(input);
			if (!parsed.success) throw portError("invalid", "Those web search settings aren't valid.");
			return webSearchView(deps, await deps.config.webSearch.set(parsed.data));
		},
	},
	[EXTENSION_ROUTES.webSearchKey]: {
		methods: ["POST"],
		handler: async (deps, input): Promise<SecretStatus> => {
			const parsed = keyInputSchema.safeParse(input);
			if (!parsed.success) throw portError("invalid", "Choose a search API and enter its key.");
			const name = searchSecretName(parsed.data.api);
			const value = parsed.data.value.trim();
			if (value === "") {
				await deps.secrets.delete(name);
				return deps.secrets.status(name);
			}
			return deps.secrets.put(name, value);
		},
	},
};
