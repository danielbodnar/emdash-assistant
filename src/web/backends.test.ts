import { describe, expect, test } from "bun:test";
import brave from "./fixtures/brave.json" with { type: "json" };
import exa from "./fixtures/exa.json" with { type: "json" };
import tavily from "./fixtures/tavily.json" with { type: "json" };
import {
	SEARCH_FAILED,
	SNIPPET_CHARS,
	clip,
	parseSearchResponse,
	runSearch,
	searchRequest,
} from "./backends.ts";
import { jsonResponse, recordingFetch, serialized } from "./test-fetch.ts";

const KEY = "fixture-search-key-1234";

describe("searchRequest", () => {
	test("brave: GET with the subscription token header", () => {
		const request = searchRequest("brave", KEY, "fish & chips", 3);
		expect(request.method).toBe("GET");
		const url = new URL(request.url);
		expect(url.origin + url.pathname).toBe("https://api.search.brave.com/res/v1/web/search");
		expect(url.searchParams.get("q")).toBe("fish & chips");
		expect(url.searchParams.get("count")).toBe("3");
		expect(request.headers["X-Subscription-Token"]).toBe(KEY);
		expect(request.url).not.toContain(KEY);
	});

	test("tavily: POST with a bearer token", () => {
		const request = searchRequest("tavily", KEY, "q", 5);
		expect(request.url).toBe("https://api.tavily.com/search");
		expect(request.headers.Authorization).toBe(`Bearer ${KEY}`);
		expect(JSON.parse(request.body ?? "")).toEqual({
			query: "q",
			max_results: 5,
			search_depth: "basic",
		});
	});

	test("exa: POST with x-api-key", () => {
		const request = searchRequest("exa", KEY, "q", 4);
		expect(request.url).toBe("https://api.exa.ai/search");
		expect(request.headers["x-api-key"]).toBe(KEY);
		expect(JSON.parse(request.body ?? "")).toMatchObject({ query: "q", numResults: 4 });
	});

	test("result count is clamped to 1..10", () => {
		expect(new URL(searchRequest("brave", KEY, "q", 50).url).searchParams.get("count")).toBe("10");
		expect(new URL(searchRequest("brave", KEY, "q", 0).url).searchParams.get("count")).toBe("1");
	});
});

describe("parseSearchResponse", () => {
	test("brave: plain titles and snippets, IP-address results skipped, capped", () => {
		expect(parseSearchResponse("brave", brave, 2)).toEqual([
			{
				title: "Plugins & extensions | EmDash docs",
				url: "https://docs.example.org/plugins/",
				snippet: "Build plugins for EmDash: hooks, storage, admin pages and API routes.",
			},
			{
				title: "Writing a native plugin",
				url: "https://blog.example.net/native-plugin",
				snippet: "A walkthrough of a native plugin with a React admin page.",
			},
		]);
		expect(parseSearchResponse("brave", brave, 10)).toHaveLength(3);
	});

	test("tavily: long snippets are cut, empty titles fall back to the URL, non-web links skipped", () => {
		const results = parseSearchResponse("tavily", tavily, 10);
		expect(results).toHaveLength(2);
		expect(results[0]?.snippet.length).toBeLessThanOrEqual(SNIPPET_CHARS);
		expect(results[0]?.snippet.endsWith("…")).toBe(true);
		expect(results[1]?.title).toBe("https://blog.example.net/native-plugin");
	});

	test("exa: highlights first, then text", () => {
		const results = parseSearchResponse("exa", exa, 10);
		expect(results.map((r) => r.snippet)).toEqual([
			"Build plugins for EmDash: hooks, storage, admin pages and API routes.",
			"A walkthrough of a native plugin with a React admin page.",
		]);
	});

	test("unexpected shapes give no results", () => {
		expect(parseSearchResponse("brave", null, 5)).toEqual([]);
		expect(parseSearchResponse("tavily", { results: "nope" }, 5)).toEqual([]);
		expect(parseSearchResponse("exa", [1, 2], 5)).toEqual([]);
	});
});

describe("clip", () => {
	test("cuts on a word boundary with an ellipsis", () => {
		expect(clip("one two three four", 10)).toBe("one two…");
		expect(clip("short", 10)).toBe("short");
	});
});

describe("runSearch", () => {
	test("returns parsed results", async () => {
		const { fetch, requests } = recordingFetch(() => jsonResponse(tavily));
		const outcome = await runSearch("tavily", KEY, "plugins", { fetch, maxResults: 1 });
		expect(outcome).toMatchObject({
			ok: true,
			results: [{ url: "https://docs.example.org/plugins/" }],
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]?.redirect).toBe("manual");
	});

	test("an error status becomes the fixed message, without key, URL or body", async () => {
		const { fetch } = recordingFetch(() =>
			jsonResponse({ error: `invalid key ${KEY}`, detail: "upstream body" }, 401),
		);
		const outcome = await runSearch("brave", KEY, "plugins", { fetch, maxResults: 5 });
		expect(outcome).toEqual({ ok: false, message: SEARCH_FAILED, status: 401 });
		const text = serialized(outcome);
		expect(text).not.toContain(KEY);
		expect(text).not.toContain("api.search.brave.com");
		expect(text).not.toContain("upstream body");
	});

	test("a network failure becomes the fixed message", async () => {
		const { fetch } = recordingFetch(() => {
			throw new Error(`connect failed to https://api.exa.ai with ${KEY}`);
		});
		const outcome = await runSearch("exa", KEY, "plugins", { fetch, maxResults: 5 });
		expect(outcome).toEqual({ ok: false, message: SEARCH_FAILED, status: null });
	});

	test("a redirect answer isn't followed and becomes the fixed message", async () => {
		const { fetch, requests } = recordingFetch(
			() =>
				new Response(null, { status: 302, headers: { Location: "https://elsewhere.example/" } }),
		);
		const outcome = await runSearch("brave", KEY, "plugins", { fetch, maxResults: 5 });
		expect(outcome).toEqual({ ok: false, message: SEARCH_FAILED, status: 302 });
		expect(requests).toHaveLength(1);
	});

	test("a body that isn't JSON becomes the fixed message", async () => {
		const { fetch } = recordingFetch(() => new Response("<html>gateway error</html>"));
		const outcome = await runSearch("exa", KEY, "plugins", { fetch, maxResults: 5 });
		expect(outcome).toMatchObject({ ok: false, message: SEARCH_FAILED });
	});

	test("times out", async () => {
		const fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
			})) as typeof globalThis.fetch;
		const outcome = await runSearch("brave", KEY, "q", { fetch, maxResults: 5, timeoutMs: 20 });
		expect(outcome).toEqual({ ok: false, message: SEARCH_FAILED, status: null });
	});
});
