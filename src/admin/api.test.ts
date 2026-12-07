import { describe, expect, test } from "bun:test";
import { createAdminApi, pluginPageHref, pluginRoutePath, readBody } from "./api.ts";
import type { Fetch } from "./api.ts";
import type { KeyStatus } from "../types.ts";

interface Call {
	url: string;
	init: RequestInit | undefined;
}

const fakeFetch = (status: number, body: unknown): { fetch: Fetch; calls: Call[] } => {
	const calls: Call[] = [];
	return {
		calls,
		fetch: async (url, init) => {
			calls.push({ url, init });
			return new Response(JSON.stringify(body), {
				status,
				headers: { "Content-Type": "application/json" },
			});
		},
	};
};

const view = {
	settings: {
		provider: "anthropic",
		model: "claude-sonnet-5-5",
		keyStore: "settings",
		systemPrompt: "",
		minRole: "editor",
	},
	key: { set: true, store: "settings", updatedAt: "2026-12-06T18:00:00.000Z" },
	availableKeyStores: ["settings"],
	cloudflareConfigured: false,
	minRoleFloor: "editor",
};

const header = (init: RequestInit | undefined, name: string): string | null =>
	new Headers(init?.headers).get(name);

describe("paths", () => {
	test("plugin routes and pages", () => {
		expect(pluginRoutePath("settings")).toBe("/_emdash/api/plugins/emdash-assistant/settings");
		expect(pluginPageHref("/settings")).toBe("/_emdash/admin/plugins/emdash-assistant/settings");
		expect(pluginPageHref("/")).toBe("/_emdash/admin/plugins/emdash-assistant");
	});
});

describe("readBody", () => {
	test("unwraps a success envelope", () => {
		expect(readBody(200, { success: true, data: { a: 1 } })).toEqual({ ok: true, value: { a: 1 } });
	});

	test("accepts a bare JSON body", () => {
		expect(readBody(200, { configured: true })).toEqual({ ok: true, value: { configured: true } });
	});

	test("keeps a short 4xx message from the server", () => {
		expect(
			readBody(400, { success: false, error: { code: "INVALID", message: "Model is required" } }),
		).toEqual({ ok: false, status: 400, message: "Model is required" });
	});

	test("replaces 5xx messages with generic text", () => {
		const r = readBody(500, { success: false, error: { message: "stack trace with secrets" } });
		expect(r).toEqual({
			ok: false,
			status: 500,
			message: "The server couldn't complete the request. Try again.",
		});
	});

	test("a 403 without a body gets the permission text", () => {
		expect(readBody(403, null)).toEqual({
			ok: false,
			status: 403,
			message: "Your account doesn't have permission for this.",
		});
	});
});

describe("createAdminApi", () => {
	test("getSettings sends the CSRF header with same-origin credentials", async () => {
		const { fetch, calls } = fakeFetch(200, { success: true, data: view });
		const result = await createAdminApi(fetch).getSettings();
		expect(result.ok).toBe(true);
		expect(calls[0]?.url).toBe("/_emdash/api/plugins/emdash-assistant/settings");
		expect(calls[0]?.init?.method).toBe("GET");
		expect(calls[0]?.init?.credentials).toBe("same-origin");
		expect(header(calls[0]?.init, "X-EmDash-Request")).toBe("1");
		expect(calls[0]?.init?.body).toBeUndefined();
	});

	test("saveKey posts the key once and returns only its status", async () => {
		const status: KeyStatus = {
			set: true,
			store: "settings",
			updatedAt: "2026-12-06T18:00:00.000Z",
		};
		const { fetch, calls } = fakeFetch(200, { success: true, data: status });
		const result = await createAdminApi(fetch).saveKey("sk-test-0123456789");
		expect(result).toEqual({ ok: true, value: status });
		expect(calls[0]?.url).toBe("/_emdash/api/plugins/emdash-assistant/key");
		expect(calls[0]?.init?.method).toBe("POST");
		expect(header(calls[0]?.init, "X-EmDash-Request")).toBe("1");
		expect(header(calls[0]?.init, "Content-Type")).toBe("application/json");
		expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ key: "sk-test-0123456789" });
	});

	test("a settings answer that carries a key field is still parsed without it", async () => {
		const leaky = { ...view, settings: { ...view.settings, apiKey: "sk-leak" } };
		const { fetch } = fakeFetch(200, { success: true, data: leaky });
		const result = await createAdminApi(fetch).getSettings();
		expect(result.ok && JSON.stringify(result.value)).not.toContain("sk-leak");
	});

	test("an unexpected answer shape is an error", async () => {
		const { fetch } = fakeFetch(200, { success: true, data: { nope: true } });
		const result = await createAdminApi(fetch).getSettings();
		expect(result).toEqual({
			ok: false,
			status: 502,
			message: "The server sent an unexpected answer.",
		});
	});

	test("chatStatus reads the chat path and drops an absent reason", async () => {
		const { fetch, calls } = fakeFetch(200, { configured: false, reason: "no-key" });
		const api = createAdminApi(fetch);
		expect(await api.chatStatus("/_emdash-assistant/chat")).toEqual({
			ok: true,
			value: { configured: false, reason: "no-key" },
		});
		expect(calls[0]?.url).toBe("/_emdash-assistant/chat");
		expect(header(calls[0]?.init, "X-EmDash-Request")).toBe("1");

		const ready = await createAdminApi(fakeFetch(200, { configured: true }).fetch).chatStatus("/c");
		expect(ready.ok && Object.keys(ready.value)).toEqual(["configured"]);
	});

	test("a network failure becomes a result, not a throw", async () => {
		const api = createAdminApi(async () => {
			throw new TypeError("offline");
		});
		expect(await api.chatStatus("/c")).toEqual({
			ok: false,
			status: 0,
			message: "Couldn't reach the server. Check the connection.",
		});
	});
});
