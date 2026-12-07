import { describe, expect, test } from "bun:test";
import { isPortError } from "../types.ts";
import { configStatus, createGatewayKeyStore, gatewayError } from "./gateway.ts";

const KEY = "sk-ant-test-0123456789";
const PREVIEW = "sk-...6789";
const BASE =
	"https://api.cloudflare.com/client/v4/accounts/acct-1/ai-gateway/gateways/site-gw/provider_configs";

interface Call {
	url: string;
	method: string;
	headers: Record<string, string>;
	body: unknown;
}

/** Recorded provider_configs entry, in the shape the Cloudflare API returns. */
const config = (over: Record<string, unknown> = {}) => ({
	id: "cfg-1",
	provider_slug: "anthropic",
	alias: "default",
	default_config: true,
	gateway_id: "site-gw",
	modified_at: "2026-12-06T10:00:00.000Z",
	secret_id: "secret-1",
	secret_preview: PREVIEW,
	last_used_at: null,
	...over,
});

const envelope = (result: unknown) =>
	Response.json({ success: true, errors: [], messages: [], result });

/** A fetch that records calls and answers from a queue. */
const recorder = (answers: Array<() => Response>) => {
	const calls: Call[] = [];
	const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const headers = Object.fromEntries(new Headers(init?.headers).entries());
		calls.push({
			url: String(input),
			method: init?.method ?? "GET",
			headers,
			body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
		});
		const next = answers.shift();
		if (!next) throw new Error("unexpected request");
		return next();
	}) as typeof fetch;
	return { calls, fetch: fetchFn };
};

const store = (answers: Array<() => Response>) => {
	const rec = recorder(answers);
	return {
		...rec,
		port: createGatewayKeyStore({ accountId: "acct-1", apiToken: "cf-token", fetch: rec.fetch }),
	};
};

const target = { provider: "anthropic", gateway: "site-gw" } as const;

describe("put", () => {
	test("creates a provider config when none exists", async () => {
		const { port, calls } = store([() => envelope([]), () => envelope(config())]);
		const status = await port.put(target, KEY);

		expect(calls).toHaveLength(2);
		expect(calls[0]).toEqual({
			url: `${BASE}?page=1&per_page=50`,
			method: "GET",
			headers: { authorization: "Bearer cf-token" },
			body: undefined,
		});
		expect(calls[1]).toEqual({
			url: BASE,
			method: "POST",
			headers: { authorization: "Bearer cf-token", "content-type": "application/json" },
			body: { provider_slug: "anthropic", alias: "default", default_config: true, secret: KEY },
		});
		expect(status).toEqual({
			set: true,
			store: "secrets-store",
			updatedAt: "2026-12-06T10:00:00.000Z",
		});
	});

	test("rotates the existing alias with PUT", async () => {
		const { port, calls } = store([
			() => envelope([config({ provider_slug: "openai", id: "other" }), config()]),
			() => envelope(config({ modified_at: "2026-12-07T00:00:00.000Z" })),
		]);
		const status = await port.put(target, KEY);

		expect(calls[1]).toEqual({
			url: `${BASE}/cfg-1`,
			method: "PUT",
			headers: { authorization: "Bearer cf-token", "content-type": "application/json" },
			body: { secret: KEY },
		});
		expect(status.updatedAt).toBe("2026-12-07T00:00:00.000Z");
	});

	test("uses the Google AI Studio slug for google", async () => {
		const { port, calls } = store([
			() => envelope([]),
			() => envelope(config({ provider_slug: "google-ai-studio" })),
		]);
		await port.put({ provider: "google", gateway: "site-gw" }, KEY);
		expect(calls[1]?.body).toMatchObject({ provider_slug: "google-ai-studio" });
	});

	test("never returns the key or its preview", async () => {
		const { port } = store([() => envelope([]), () => envelope(config())]);
		const text = JSON.stringify(await port.put(target, KEY));
		expect(text).not.toContain(KEY);
		expect(text).not.toContain(PREVIEW);
		expect(text).not.toContain("secret_id");
		expect(text).not.toContain("secret_preview");
	});

	test("refuses providers AI Gateway can't hold keys for, without a request", async () => {
		const { port, calls } = store([]);
		const err = await port
			.put({ provider: "openai-compatible", gateway: "gw" }, KEY)
			.catch((e) => e);
		expect(isPortError(err) && err.code).toBe("invalid");
		const noGateway = await port.put({ provider: "anthropic" }, KEY).catch((e) => e);
		expect(isPortError(noGateway) && noGateway.code).toBe("invalid");
		expect(calls).toHaveLength(0);
	});
});

describe("status", () => {
	test("matches provider slug and alias, reads only modified_at", async () => {
		const { port } = store([
			() => envelope([config({ alias: "other" }), config({ provider_slug: "openai" }), config()]),
		]);
		const status = await port.status(target);
		expect(status).toEqual({
			set: true,
			store: "secrets-store",
			updatedAt: "2026-12-06T10:00:00.000Z",
		});
		expect(JSON.stringify(status)).not.toContain(PREVIEW);
	});

	test("not set when no config matches", async () => {
		const { port } = store([() => envelope([config({ provider_slug: "openai" })])]);
		expect(await port.status(target)).toEqual({ set: false, store: null, updatedAt: null });
	});

	test("pages through the list", async () => {
		const full = Array.from({ length: 50 }, (_, i) => config({ id: `x${i}`, alias: `a${i}` }));
		const { port, calls } = store([() => envelope(full), () => envelope([config()])]);
		expect((await port.status(target)).set).toBe(true);
		expect(calls[1]?.url).toBe(`${BASE}?page=2&per_page=50`);
	});
});

describe("resolve", () => {
	test("names the gateway and alias without a request", async () => {
		const { port, calls } = store([]);
		expect(await port.resolve(target)).toEqual({
			kind: "gateway-byok",
			gateway: "site-gw",
			alias: "default",
		});
		expect(calls).toHaveLength(0);
	});
});

describe("errors", () => {
	const upstream = "upstream detail with sk-ant-leaked";

	test.each([
		[401, "forbidden"],
		[403, "forbidden"],
		[404, "not-found"],
		[409, "conflict"],
		[400, "invalid"],
		[500, "unavailable"],
	] as const)("HTTP %i → %s, without the upstream body", async (status, code) => {
		const { port } = store([() => new Response(upstream, { status })]);
		const err = await port.status(target).catch((e) => e);
		expect(isPortError(err)).toBe(true);
		expect(err.code).toBe(code);
		expect(err.message).not.toContain("leaked");
	});

	test("a network failure is unavailable", async () => {
		const failing = (async () => {
			throw new Error("connect ECONNREFUSED sk-ant-leaked");
		}) as unknown as typeof fetch;
		const port = createGatewayKeyStore({ accountId: "a", apiToken: "t", fetch: failing });
		const err = await port.status(target).catch((e) => e);
		expect(err.code).toBe("unavailable");
		expect(err.message).not.toContain("leaked");
	});

	test("an envelope with success false is unavailable", async () => {
		const { port } = store([
			() => Response.json({ success: false, errors: [{ message: upstream }] }),
		]);
		const err = await port.status(target).catch((e) => e);
		expect(err.code).toBe("unavailable");
		expect(err.message).not.toContain("leaked");
	});

	test("the key never appears in an error", async () => {
		const { port } = store([() => envelope([]), () => new Response(KEY, { status: 400 })]);
		const err = await port.put(target, KEY).catch((e) => e);
		expect(err.message).not.toContain(KEY);
	});
});

describe("pure helpers", () => {
	test("configStatus", () => {
		expect(configStatus(null)).toEqual({ set: false, store: null, updatedAt: null });
	});

	test("gatewayError messages name no upstream detail", () => {
		for (const s of [400, 401, 403, 404, 409, 422, 500, 503]) {
			expect(gatewayError(s).message.length).toBeGreaterThan(0);
		}
	});
});
