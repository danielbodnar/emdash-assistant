import { describe, expect, test } from "bun:test";
import { EXTENSION_LIMITS } from "../types.ts";
import { fetchManifest } from "./fetch.ts";
import { manifestText } from "./test-fixtures.ts";

type Answer = { status?: number; body?: BodyInit | null; headers?: Record<string, string> };

/** A fetch that answers each call in turn and records what it was asked. */
const scripted = (...answers: Answer[]) => {
	const calls: { url: string; init: RequestInit | undefined }[] = [];
	const impl = async (input: RequestInfo | URL, init?: RequestInit) => {
		calls.push({ url: String(input), init });
		const answer = answers[calls.length - 1] ?? { status: 500 };
		return new Response(answer.body ?? null, {
			status: answer.status ?? 200,
			headers: answer.headers ?? {},
		});
	};
	return { calls, fetch: impl as typeof fetch };
};

const URL_OK = "https://example.com/bundles/newsletter.json";

describe("fetchManifest", () => {
	test("fetches, validates and returns the manifest", async () => {
		const { calls, fetch } = scripted({ body: manifestText() });
		const result = await fetchManifest(URL_OK, { fetch });
		expect(result.ok).toBe(true);
		if (result.ok) expect(result.manifest.name).toBe("newsletter-kit");
		const headers = new Headers(calls[0]?.init?.headers);
		expect(headers.get("accept")).toBe("application/json");
		expect(calls[0]?.init?.credentials).toBe("omit");
	});

	test("refuses http and private hosts without a request", async () => {
		const { calls, fetch } = scripted();
		expect((await fetchManifest("http://example.com/b.json", { fetch })).ok).toBe(false);
		expect((await fetchManifest("https://127.0.0.1/b.json", { fetch })).ok).toBe(false);
		expect(calls).toHaveLength(0);
	});

	test("refuses a redirect to a private host", async () => {
		const { calls, fetch } = scripted({
			status: 302,
			headers: { location: "https://localhost/b.json" },
		});
		const result = await fetchManifest(URL_OK, { fetch });
		expect(result.ok).toBe(false);
		expect(calls).toHaveLength(1);
	});

	test("fails an oversized manifest with the limit", async () => {
		const { fetch } = scripted({ body: "x".repeat(EXTENSION_LIMITS.bundleManifestBytes + 1) });
		const result = await fetchManifest(URL_OK, { fetch });
		expect(result).toEqual({
			ok: false,
			message: "The manifest is too large. Manifests can be at most 900 kB.",
		});
	});

	test("reports the status of an error answer", async () => {
		const { fetch } = scripted({ status: 404, body: "secret page body" });
		const result = await fetchManifest(URL_OK, { fetch });
		expect(result).toEqual({ ok: false, message: "The manifest URL answered with status 404." });
	});

	test("refuses bytes that aren't UTF-8", async () => {
		const { fetch } = scripted({ body: new Uint8Array([0xff, 0xfe, 0x00]) });
		expect(await fetchManifest(URL_OK, { fetch })).toEqual({
			ok: false,
			message: "The manifest isn't UTF-8 text.",
		});
	});

	test("accepts a byte order mark", async () => {
		const { fetch } = scripted({ body: `﻿${manifestText()}` });
		expect((await fetchManifest(URL_OK, { fetch })).ok).toBe(true);
	});

	test("passes manifest refusals through", async () => {
		const { fetch } = scripted({ body: '{"name":"a","version":"1","token":"t"}' });
		const result = await fetchManifest(URL_OK, { fetch });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.message).toContain("can't contain secrets: token");
	});
});
