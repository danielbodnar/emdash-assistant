/**
 * Search APIs behind the `webSearch` tool: Brave Search, Tavily and Exa.
 *
 * `searchRequest` and `parseSearchResponse` are pure. `runSearch` is the one
 * call that does I/O. The hosts are fixed, so it uses `fetch` directly with
 * the key in a header, a timeout, and a cap on the response size. Every
 * failure becomes SEARCH_FAILED: the key, the request URL and the response
 * body never reach the model, a log or the browser.
 */
import { decodeUtf8, readCapped } from "../net/safe-fetch.ts";
import { checkPublicUrl } from "../net/url-policy.ts";
import { EXTENSION_LIMITS, type WebSearchApi } from "../types.ts";
import { inlineText } from "./html-text.ts";

export interface SearchResult {
	title: string;
	url: string;
	snippet: string;
}

export interface SearchRequest {
	url: string;
	method: "GET" | "POST";
	headers: Record<string, string>;
	body?: string;
}

/** What the model sees when a search API call fails, whatever the cause. */
export const SEARCH_FAILED = "The search service couldn't answer.";

export const SNIPPET_CHARS = 500;
const TITLE_CHARS = 300;
/** Search API answers are small; anything bigger is refused, not parsed. */
export const SEARCH_RESPONSE_BYTES = 1_048_576;

export const SEARCH_API_LABELS: Readonly<Record<WebSearchApi, string>> = {
	brave: "Brave Search",
	tavily: "Tavily",
	exa: "Exa",
};

/** Pure: cuts text to `max` characters on a word boundary where it can, with an ellipsis. */
export const clip = (text: string, max: number): string => {
	if (text.length <= max) return text;
	const cut = text.slice(0, max - 1);
	const space = cut.lastIndexOf(" ");
	return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

const clampResults = (n: number): number =>
	Math.min(Math.max(Math.trunc(n), 1), EXTENSION_LIMITS.searchResultsMax);

/** Pure: the HTTP request for one search. */
export const searchRequest = (
	api: WebSearchApi,
	key: string,
	query: string,
	maxResults: number,
): SearchRequest => {
	const count = clampResults(maxResults);
	switch (api) {
		case "brave": {
			const params = new URLSearchParams({ q: query, count: String(count) });
			return {
				url: `https://api.search.brave.com/res/v1/web/search?${params}`,
				method: "GET",
				headers: { Accept: "application/json", "X-Subscription-Token": key },
			};
		}
		case "tavily":
			return {
				url: "https://api.tavily.com/search",
				method: "POST",
				headers: {
					Accept: "application/json",
					"Content-Type": "application/json",
					Authorization: `Bearer ${key}`,
				},
				body: JSON.stringify({ query, max_results: count, search_depth: "basic" }),
			};
		case "exa":
			return {
				url: "https://api.exa.ai/search",
				method: "POST",
				headers: {
					Accept: "application/json",
					"Content-Type": "application/json",
					"x-api-key": key,
				},
				body: JSON.stringify({
					query,
					type: "auto",
					numResults: count,
					contents: { highlights: true, text: { maxCharacters: SNIPPET_CHARS * 2 } },
				}),
			};
	}
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The raw rows of each API's answer: where the results live and which field is the snippet. */
const rows = (api: WebSearchApi, body: unknown): readonly Record<string, unknown>[] => {
	if (!isRecord(body)) return [];
	const list = api === "brave" ? (isRecord(body.web) ? body.web.results : undefined) : body.results;
	return Array.isArray(list) ? list.filter(isRecord) : [];
};

const snippetOf = (api: WebSearchApi, row: Record<string, unknown>): string => {
	switch (api) {
		case "brave":
			return text(row.description);
		case "tavily":
			return text(row.content);
		case "exa": {
			const highlights = Array.isArray(row.highlights) ? row.highlights.map(text) : [];
			return highlights.find((h) => h.trim() !== "") ?? (text(row.text) || text(row.summary));
		}
	}
};

/**
 * Pure: an API answer → at most `maxResults` results with http(s) URLs, plain
 * titles, and snippets cut to about SNIPPET_CHARS characters. Rows without a
 * usable URL are skipped.
 */
export const parseSearchResponse = (
	api: WebSearchApi,
	body: unknown,
	maxResults: number,
): SearchResult[] =>
	rows(api, body)
		.flatMap((row): SearchResult[] => {
			const url = text(row.url).trim();
			if (!checkPublicUrl(url, { schemes: ["http:", "https:"] }).ok) return [];
			const title = clip(inlineText(text(row.title)), TITLE_CHARS) || url;
			return [{ title, url, snippet: clip(inlineText(snippetOf(api, row)), SNIPPET_CHARS) }];
		})
		.slice(0, clampResults(maxResults));

export type SearchOutcome =
	| { ok: true; results: SearchResult[] }
	/** `status` is the API's HTTP status when it answered; null for a timeout or network failure. */
	| { ok: false; message: typeof SEARCH_FAILED; status: number | null };

export interface RunSearchOptions {
	fetch: typeof fetch;
	maxResults: number;
	signal?: AbortSignal;
	/** Defaults to EXTENSION_LIMITS.searchApiMs. */
	timeoutMs?: number;
}

const failed = (status: number | null): SearchOutcome => ({
	ok: false,
	message: SEARCH_FAILED,
	status,
});

/** Calls one search API. Never throws; never puts the key or the body in its answer. */
export const runSearch = async (
	api: WebSearchApi,
	key: string,
	query: string,
	options: RunSearchOptions,
): Promise<SearchOutcome> => {
	const timeout = AbortSignal.timeout(options.timeoutMs ?? EXTENSION_LIMITS.searchApiMs);
	const signal =
		options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]);
	const request = searchRequest(api, key, query, options.maxResults);
	let response: Response;
	try {
		response = await options.fetch(request.url, {
			method: request.method,
			headers: request.headers,
			...(request.body === undefined ? {} : { body: request.body }),
			redirect: "manual",
			signal,
		});
	} catch {
		return failed(null);
	}
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		return failed(response.status);
	}
	try {
		const { bytes, truncated } = await readCapped(response.body, SEARCH_RESPONSE_BYTES);
		if (truncated) return failed(response.status);
		const decoded = decodeUtf8(bytes);
		if (decoded === null) return failed(response.status);
		return { ok: true, results: parseSearchResponse(api, JSON.parse(decoded), options.maxResults) };
	} catch {
		return failed(signal.aborted ? null : response.status);
	}
};
