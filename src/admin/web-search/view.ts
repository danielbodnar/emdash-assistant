/**
 * Pure parts of the web search section: response schemas, choices, and the
 * notes that say what the chat will do with the settings on screen.
 */
import { z } from "zod";
import {
	EXTENSION_LIMITS,
	WEB_SEARCH_APIS,
	WEB_SEARCH_MODES,
	webSearchSettingsSchema,
	type SecretStatus,
	type WebSearchApi,
	type WebSearchMode,
	type WebSearchSettings,
	type WebSearchView,
} from "../../types.ts";

export const secretStatusSchema = z.object({
	set: z.boolean(),
	updatedAt: z.string().nullable(),
}) satisfies z.ZodType<SecretStatus>;

export const webSearchViewSchema = z.object({
	settings: webSearchSettingsSchema,
	keys: z.object({
		brave: secretStatusSchema,
		tavily: secretStatusSchema,
		exa: secretStatusSchema,
	}),
	nativeAvailable: z.boolean(),
	browserRendering: z.boolean(),
}) satisfies z.ZodType<WebSearchView>;

export const API_LABELS: Readonly<Record<WebSearchApi, string>> = {
	brave: "Brave Search",
	tavily: "Tavily",
	exa: "Exa",
};

export const MODE_LABELS: Readonly<Record<WebSearchMode, string>> = {
	auto: "Auto: the provider's search, else the search API",
	native: "Provider's built-in search only",
	api: "Search API only",
};

export const MODE_OPTIONS = WEB_SEARCH_MODES.map((value) => ({ value, label: MODE_LABELS[value] }));
export const API_OPTIONS = WEB_SEARCH_APIS.map((value) => ({ value, label: API_LABELS[value] }));

/** "1" to "10", for the two count selects. */
export const countOptions = (max: number) =>
	Array.from({ length: max }, (_, i) => {
		const value = String(i + 1);
		return { value, label: value };
	});
export const RESULT_COUNT_OPTIONS = countOptions(EXTENSION_LIMITS.searchResultsMax);
export const CALL_COUNT_OPTIONS = countOptions(EXTENSION_LIMITS.webCallsMax);

/** Pure: a count select's value back to a number in range. */
export const parseCount = (value: string, max: number): number => {
	const n = Number.parseInt(value, 10);
	return Number.isFinite(n) ? Math.min(Math.max(n, 1), max) : 1;
};

export type SearchPlan = "off" | "native" | "api" | "none";

/** Pure: which search the chat gets with these settings, as the endpoint decides it. */
export const searchPlan = (
	settings: WebSearchSettings,
	view: Pick<WebSearchView, "nativeAvailable" | "keys">,
): SearchPlan => {
	if (!settings.enabled) return "off";
	const api: SearchPlan = view.keys[settings.api].set ? "api" : "none";
	const native: SearchPlan = view.nativeAvailable ? "native" : "none";
	switch (settings.mode) {
		case "native":
			return native;
		case "api":
			return api;
		case "auto":
			return view.nativeAvailable ? "native" : api;
	}
};

/** Pure: one sentence on what the chat will do. */
export const planText = (
	settings: WebSearchSettings,
	view: Pick<WebSearchView, "nativeAvailable" | "keys">,
): { text: string; tone: "info" | "success" | "error" } => {
	const label = API_LABELS[settings.api];
	switch (searchPlan(settings, view)) {
		case "off":
			return { text: "Web search is off. The assistant can't search or read pages.", tone: "info" };
		case "native":
			return {
				text: "Chats use the provider's built-in web search. The provider bills each search.",
				tone: "success",
			};
		case "api":
			return { text: `Chats search the web with ${label}.`, tone: "success" };
		case "none":
			return {
				text:
					settings.mode === "native"
						? "No search: the current provider or model has no built-in web search."
						: `No search: save a ${label} key${settings.mode === "auto" ? ", or use a provider with built-in search" : ""}.`,
				tone: "error",
			};
	}
};

/** Pure: whether the configured provider and model have built-in search. */
export const nativeNote = (nativeAvailable: boolean): string =>
	nativeAvailable
		? "The configured provider and model have built-in web search."
		: "The configured provider or model has no built-in web search. Workers AI and OpenAI-compatible providers never do.";

/** Pure: how readPage gets pages. */
export const browserRenderingNote = (configured: boolean): string =>
	configured
		? "readPage renders pages with Cloudflare Browser Rendering, and fetches them directly if that fails."
		: "readPage fetches pages directly, without running their scripts. To render pages, set the Cloudflare account id and an API token with Browser Rendering Edit on the Worker.";
