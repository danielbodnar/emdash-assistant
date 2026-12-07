import { describe, expect, test } from "bun:test";
import { decodeUtf8, plainHeaders, readCapped, safeFetch } from "./safe-fetch.ts";

interface Call {
	url: string;
	init: RequestInit | undefined;
}

const fakeFetch = (routes: Record<string, () => Response>) => {
	const calls: Call[] = [];
	const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		calls.push({ url, init });
		const route = routes[url];
		if (route === undefined) throw new TypeError("network");
		return route();
	}) as typeof fetch;
	return { impl, calls };
};

const redirect =
	(to: string, status = 302) =>
	() =>
		new Response(null, { status, headers: { location: to } });

const base = { maxBytes: 1024, timeoutMs: 1000 };

describe("safeFetch", () => {
	test("fetches a public page without credentials", async () => {
		const { impl, calls } = fakeFetch({
			"https://example.com/": () =>
				new Response("hello", { headers: { "content-type": "text/plain" } }),
		});
		const result = await safeFetch("https://example.com/", {
			...base,
			fetch: impl,
			headers: { Accept: "text/html", Authorization: "Bearer x", Cookie: "a=b" },
		});
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(decodeUtf8(result.bytes)).toBe("hello");
			expect(result.contentType).toBe("text/plain");
		}
		const init = calls[0]?.init;
		expect(init?.credentials).toBe("omit");
		expect(init?.redirect).toBe("manual");
		expect(init?.headers).toEqual({ Accept: "text/html" });
	});

	test("refuses a private URL before any request", async () => {
		const { impl, calls } = fakeFetch({});
		const result = await safeFetch("http://169.254.169.254/latest/meta-data", {
			...base,
			fetch: impl,
			schemes: ["http:", "https:"],
		});
		expect(result).toMatchObject({ ok: false, reason: "url" });
		expect(calls).toHaveLength(0);
	});

	test("refuses a redirect to a private address without following it", async () => {
		const { impl, calls } = fakeFetch({
			"http://example.com/": redirect("http://10.0.0.1/"),
		});
		const result = await safeFetch("http://example.com/", {
			...base,
			fetch: impl,
			schemes: ["http:", "https:"],
		});
		expect(result).toMatchObject({ ok: false, reason: "redirect" });
		expect(calls.map((c) => c.url)).toEqual(["http://example.com/"]);
	});

	test("follows relative redirects up to the limit", async () => {
		const { impl } = fakeFetch({
			"https://example.com/a": redirect("/b"),
			"https://example.com/b": redirect("https://other.example.org/c", 301),
			"https://other.example.org/c": () => new Response("done"),
		});
		const result = await safeFetch("https://example.com/a", { ...base, fetch: impl });
		expect(result).toMatchObject({ ok: true, url: "https://other.example.org/c" });
	});

	test("stops after too many redirects", async () => {
		const { impl } = fakeFetch({
			"https://example.com/1": redirect("/2"),
			"https://example.com/2": redirect("/3"),
			"https://example.com/3": redirect("/4"),
			"https://example.com/4": redirect("/5"),
		});
		const result = await safeFetch("https://example.com/1", { ...base, fetch: impl });
		expect(result).toMatchObject({ ok: false, reason: "too-many-redirects" });
	});

	test("cuts the body at maxBytes", async () => {
		const { impl } = fakeFetch({ "https://example.com/": () => new Response("x".repeat(5000)) });
		const result = await safeFetch("https://example.com/", { ...base, fetch: impl });
		expect(result).toMatchObject({ ok: true, truncated: true });
		if (result.ok) expect(result.bytes.byteLength).toBe(1024);
	});

	test("reports error statuses without the body", async () => {
		const { impl } = fakeFetch({
			"https://example.com/": () => new Response("secret detail", { status: 500 }),
		});
		const result = await safeFetch("https://example.com/", { ...base, fetch: impl });
		expect(result).toMatchObject({ ok: false, reason: "status", status: 500 });
		if (!result.ok) expect(result.message).not.toContain("secret");
	});

	test("network errors become a fixed message", async () => {
		const { impl } = fakeFetch({});
		const result = await safeFetch("https://example.com/", { ...base, fetch: impl });
		expect(result).toMatchObject({ ok: false, reason: "network" });
	});
});

describe("helpers", () => {
	test("plainHeaders drops credential headers in any case", () => {
		expect(plainHeaders({ AUTHORIZATION: "x", "Proxy-Authorization": "y", Accept: "a" })).toEqual({
			Accept: "a",
		});
	});

	test("readCapped handles a null body", async () => {
		expect(await readCapped(null, 10)).toEqual({ bytes: new Uint8Array(0), truncated: false });
	});

	test("decodeUtf8 refuses binary and drops a cut final character", () => {
		expect(decodeUtf8(new Uint8Array([0xff, 0xfe]))).toBeNull();
		const euro = new TextEncoder().encode("a€");
		expect(decodeUtf8(euro.subarray(0, 3), true)).toBe("a");
	});
});
