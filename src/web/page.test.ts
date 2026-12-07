import { describe, expect, test } from "bun:test";
import { resolveOptions } from "../options.ts";
import {
	PAGE_MESSAGES,
	browserRenderingConfigured,
	cutText,
	mediaKind,
	readPage,
	type ReadPageDeps,
} from "./page.ts";
import { htmlResponse, jsonResponse, recordingFetch, serialized } from "./test-fetch.ts";

const options = resolveOptions();
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "fixture-cf-token-5678";
const cfEnv = {
	[options.cloudflare.accountIdEnv]: ACCOUNT,
	[options.cloudflare.apiTokenEnv]: TOKEN,
};
const RENDER_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/browser-rendering/markdown`;

const deps = (
	fetch: typeof globalThis.fetch,
	env: Record<string, unknown> = {},
	limits?: ReadPageDeps["limits"],
): ReadPageDeps => ({ env, options, fetch, ...(limits === undefined ? {} : { limits }) });

const ARTICLE = `<html><head><title>Fish &amp; chips</title><script>track()</script></head>
	<body><h1>Fish</h1><p>Batter, then fry.</p></body></html>`;

describe("readPage: URL policy", () => {
	for (const url of [
		"http://169.254.169.254/latest/meta-data",
		"http://localhost:8787/",
		"http://printer.local/",
		"http://db.internal/",
		"http://[::1]/",
		"https://example.com:8443/",
		"https://user:pass@example.com/",
		"file:///etc/passwd",
		"not a url",
	]) {
		test(`refuses ${url} with no request`, async () => {
			const { fetch, requests } = recordingFetch(() => htmlResponse(ARTICLE));
			const result = await readPage(url, deps(fetch, cfEnv));
			expect(result.ok).toBe(false);
			expect(requests).toHaveLength(0);
		});
	}
});

describe("readPage: plain fetch", () => {
	test("reads HTML as text with its title, sending no credentials", async () => {
		const { fetch, requests } = recordingFetch(() => htmlResponse(ARTICLE));
		const result = await readPage("https://example.com/fish", deps(fetch));
		expect(result).toEqual({
			ok: true,
			url: "https://example.com/fish",
			title: "Fish & chips",
			text: "# Fish\n\nBatter, then fry.",
			truncated: false,
			via: "fetch",
		});
		expect(requests[0]?.credentials).toBe("omit");
		expect(requests[0]?.headers.authorization).toBeUndefined();
		expect(requests[0]?.headers.cookie).toBeUndefined();
	});

	test("a redirect to a private address stops with a refusal", async () => {
		const { fetch, requests } = recordingFetch((request) =>
			request.url === "https://example.com/go"
				? new Response(null, { status: 302, headers: { location: "http://10.0.0.1/" } })
				: htmlResponse(ARTICLE),
		);
		const result = await readPage("https://example.com/go", deps(fetch));
		expect(result).toEqual({ ok: false, message: PAGE_MESSAGES.redirect });
		expect(requests.map((r) => r.url)).toEqual(["https://example.com/go"]);
	});

	test("stops after three redirects", async () => {
		let hop = 0;
		const { fetch, requests } = recordingFetch(() => {
			hop += 1;
			return new Response(null, {
				status: 301,
				headers: { location: `https://example.com/${hop}` },
			});
		});
		const result = await readPage("https://example.com/0", deps(fetch));
		expect(result.ok).toBe(false);
		expect(requests).toHaveLength(4);
	});

	test("a long page is cut at the text limit and says so", async () => {
		const body = `<p>${"word ".repeat(400)}</p>`;
		const { fetch } = recordingFetch(() => htmlResponse(body));
		const result = await readPage(
			"https://example.com/long",
			deps(fetch, {}, { pageTextChars: 100 }),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.truncated).toBe(true);
		expect(result.text.startsWith("word word")).toBe(true);
		expect(result.text).toContain("the text was cut at 100 characters");
	});

	test("a body over the byte cap is read up to the cap and marked cut", async () => {
		const { fetch } = recordingFetch(
			() => new Response("a".repeat(5000), { headers: { "content-type": "text/plain" } }),
		);
		const result = await readPage(
			"https://example.com/big.txt",
			deps(fetch, {}, { pageFetchBytes: 1000 }),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.truncated).toBe(true);
		expect(result.text.startsWith("a".repeat(1000))).toBe(true);
		expect(result.text).not.toContain("a".repeat(1001));
	});

	test("refuses binary content", async () => {
		const { fetch } = recordingFetch(
			() => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }),
		);
		expect(await readPage("https://example.com/a.png", deps(fetch))).toEqual({
			ok: false,
			message: PAGE_MESSAGES.notText,
		});
	});

	test("an error status gives a fixed message without the body", async () => {
		const { fetch } = recordingFetch(() => htmlResponse("<p>secret upstream detail</p>", 500));
		const result = await readPage("https://example.com/", deps(fetch));
		expect(result.ok).toBe(false);
		expect(serialized(result)).not.toContain("secret upstream detail");
	});
});

describe("readPage: Browser Rendering", () => {
	test("uses the markdown endpoint with the token", async () => {
		const { fetch, requests } = recordingFetch(() =>
			jsonResponse({
				success: true,
				result: "# Fish\n\nBatter, then fry.",
				meta: { status: 200, title: "Fish & chips", finalUrl: "https://example.com/fish" },
			}),
		);
		const result = await readPage("https://example.com/fish", deps(fetch, cfEnv));
		expect(result).toEqual({
			ok: true,
			url: "https://example.com/fish",
			title: "Fish & chips",
			text: "# Fish\n\nBatter, then fry.",
			truncated: false,
			via: "browser-rendering",
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]?.url).toBe(RENDER_URL);
		expect(requests[0]?.method).toBe("POST");
		// Workers throw on redirect "error"; a 3xx is handled as a fallback instead.
		expect(requests[0]?.redirect).toBe("manual");
		expect(requests[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
		expect(JSON.parse(requests[0]?.body ?? "")).toEqual({ url: "https://example.com/fish" });
		expect(serialized(result)).not.toContain(TOKEN);
	});

	for (const status of [302, 401, 403, 500]) {
		test(`falls back to a plain fetch when Browser Rendering answers ${status}`, async () => {
			const { fetch, requests } = recordingFetch((request) =>
				request.url === RENDER_URL
					? jsonResponse({ success: false, errors: [{ code: 10000, message: "Auth" }] }, status)
					: htmlResponse(ARTICLE),
			);
			const result = await readPage("https://example.com/fish", deps(fetch, cfEnv));
			expect(result).toMatchObject({ ok: true, via: "fetch", text: "# Fish\n\nBatter, then fry." });
			expect(requests.map((r) => r.url)).toEqual([RENDER_URL, "https://example.com/fish"]);
			expect(requests[1]?.headers.authorization).toBeUndefined();
		});
	}

	test("refuses when the browser was redirected to a private address", async () => {
		const { fetch, requests } = recordingFetch(() =>
			jsonResponse({
				success: true,
				result: "metadata",
				meta: {
					status: 200,
					finalUrl: "http://169.254.169.254/latest/meta-data",
					redirectChain: [{ url: "https://example.com/go", status: 302, headers: {} }],
				},
			}),
		);
		const result = await readPage("https://example.com/go", deps(fetch, cfEnv));
		expect(result).toEqual({ ok: false, message: PAGE_MESSAGES.redirect });
		expect(requests).toHaveLength(1);
	});

	test("a page error status is refused", async () => {
		const { fetch } = recordingFetch(() =>
			jsonResponse({ success: true, result: "Not found", meta: { status: 404 } }),
		);
		expect(await readPage("https://example.com/missing", deps(fetch, cfEnv))).toEqual({
			ok: false,
			message: PAGE_MESSAGES.status,
		});
	});

	test("long markdown is cut", async () => {
		const { fetch } = recordingFetch(() =>
			jsonResponse({ success: true, result: "x".repeat(300), meta: { status: 200 } }),
		);
		const result = await readPage(
			"https://example.com/",
			deps(fetch, cfEnv, { pageTextChars: 50 }),
		);
		expect(result).toMatchObject({ ok: true, truncated: true });
	});
});

describe("helpers", () => {
	test("browserRenderingConfigured needs both values and a real account id", () => {
		expect(browserRenderingConfigured(cfEnv, options)).toBe(true);
		expect(browserRenderingConfigured({}, options)).toBe(false);
		expect(
			browserRenderingConfigured({ ...cfEnv, [options.cloudflare.apiTokenEnv]: " " }, options),
		).toBe(false);
		expect(
			browserRenderingConfigured(
				{ ...cfEnv, [options.cloudflare.accountIdEnv]: "../../zones" },
				options,
			),
		).toBe(false);
	});

	test("cutText doesn't split a surrogate pair", () => {
		expect(cutText("ab😀", 3)).toEqual({ text: "ab", cut: true });
		expect(cutText("abc", 3)).toEqual({ text: "abc", cut: false });
	});

	test("mediaKind", () => {
		expect(mediaKind("text/html; charset=utf-8", "")).toBe("html");
		expect(mediaKind("application/xhtml+xml", "")).toBe("html");
		expect(mediaKind("text/markdown", "")).toBe("text");
		expect(mediaKind(null, "  <!doctype html>")).toBe("html");
		expect(mediaKind(null, "plain")).toBe("text");
		expect(mediaKind("application/pdf", "")).toBe("other");
	});
});
