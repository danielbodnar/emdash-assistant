import { describe, expect, test } from "bun:test";
import { PluginRouteError, type RouteContext } from "emdash";
import { memoryConfigStore, memorySecretPort } from "../config/test-fixtures.ts";
import { resolveOptions } from "../options.ts";
import {
	EXTENSION_ROUTES,
	portError,
	type ExtensionRouteDeps,
	type ExtensionRoutes,
} from "../types.ts";
import { extensionPluginRoutes, routeMethod } from "./extension-routes.ts";

const ADMIN = 50;
const EDITOR = 40;

const ctxFor = (method: string, input: unknown, role: number | null) =>
	({
		input,
		request: new Request("https://site.test/_emdash/api/plugins/emdash-assistant/x", { method }),
		user:
			role === null
				? undefined
				: { id: "u1", email: "admin@site.test", name: null, role, createdAt: "2026-01-01" },
	}) as unknown as RouteContext;

const setup = (routes: ExtensionRoutes) => {
	const warnings: unknown[] = [];
	let built = 0;
	const deps: ExtensionRouteDeps = {
		config: memoryConfigStore(),
		secrets: memorySecretPort(),
		env: {},
		options: resolveOptions(),
		provider: null,
		fetch: (async () => new Response(null)) as unknown as typeof fetch,
		now: () => new Date("2026-12-06T00:00:00.000Z"),
		newId: () => "id-1",
		log: { warn: (event, detail) => warnings.push({ event, detail }) },
	};
	const plugin = extensionPluginRoutes(routes, async () => {
		built += 1;
		return deps;
	});
	return { plugin, deps, warnings, built: () => built };
};

const errorOf = async (p: Promise<unknown>): Promise<PluginRouteError> => {
	try {
		await p;
	} catch (error) {
		if (error instanceof PluginRouteError) return error;
		throw error;
	}
	throw new Error("expected a route error");
};

const echo: ExtensionRoutes = {
	[EXTENSION_ROUTES.presets]: {
		methods: ["GET", "POST"],
		handler: async (_deps, input, method) => ({ method, input }),
	},
	[EXTENSION_ROUTES.presetsDelete]: {
		methods: ["POST"],
		handler: async () => ({ deleted: true }),
	},
};

describe("extensionPluginRoutes", () => {
	test("registers each route under its name with plugins:manage and its methods", () => {
		const { plugin } = setup(echo);
		expect(Object.keys(plugin).toSorted()).toEqual(["presets", "presets/delete"]);
		expect(plugin.presets?.permission).toBe("plugins:manage");
		expect(plugin["presets/delete"]?.permission).toBe("plugins:manage");
		expect(plugin.presets?.methods).toEqual(["GET", "POST"]);
		expect(plugin["presets/delete"]?.methods).toEqual(["POST"]);
	});

	test("passes the method and input through to the handler", async () => {
		const { plugin } = setup(echo);
		expect(await plugin.presets?.handler(ctxFor("post", { a: 1 }, ADMIN))).toEqual({
			method: "POST",
			input: { a: 1 },
		});
		expect(await plugin.presets?.handler(ctxFor("GET", {}, ADMIN))).toEqual({
			method: "GET",
			input: {},
		});
	});

	test("a caller without plugins:manage gets 403 before any deps are built", async () => {
		const { plugin, built } = setup(echo);
		const editor = await errorOf(plugin.presets!.handler(ctxFor("GET", {}, EDITOR)));
		expect(editor.status).toBe(403);
		const anonymous = await errorOf(plugin.presets!.handler(ctxFor("GET", {}, null)));
		expect(anonymous.status).toBe(403);
		expect(built()).toBe(0);
	});

	test("a method the route doesn't take is 405", async () => {
		const { plugin, built } = setup(echo);
		const err = await errorOf(plugin["presets/delete"]!.handler(ctxFor("GET", {}, ADMIN)));
		expect(err.status).toBe(405);
		expect(built()).toBe(0);
	});

	test("PortErrors become route errors with their status and safe message", async () => {
		const cases = [
			["invalid", 400],
			["forbidden", 403],
			["not-found", 404],
			["conflict", 409],
			["unavailable", 503],
		] as const;
		for (const [code, status] of cases) {
			const { plugin } = setup({
				[EXTENSION_ROUTES.skills]: {
					methods: ["POST"],
					handler: async () => {
						throw portError(code, `Refused: ${code}.`);
					},
				},
			});
			const err = await errorOf(plugin.skills!.handler(ctxFor("POST", {}, ADMIN)));
			expect(err.status).toBe(status);
			expect(err.message).toBe(`Refused: ${code}.`);
		}
	});

	test("a route error thrown by a handler passes through unchanged", async () => {
		const { plugin } = setup({
			[EXTENSION_ROUTES.skills]: {
				methods: ["POST"],
				handler: async () => {
					throw PluginRouteError.badRequest("Name is required.");
				},
			},
		});
		const err = await errorOf(plugin.skills!.handler(ctxFor("POST", {}, ADMIN)));
		expect(err.status).toBe(400);
		expect(err.message).toBe("Name is required.");
	});

	test("any other error is a generic 500 that doesn't echo the error or the input", async () => {
		const { plugin, warnings } = setup({
			[EXTENSION_ROUTES.webSearchKey]: {
				methods: ["POST"],
				handler: async () => {
					throw new Error("upstream said sk-secret-value");
				},
			},
		});
		const err = await errorOf(
			plugin["web-search/key"]!.handler(ctxFor("POST", { value: "sk-secret-value" }, ADMIN)),
		);
		expect(err.status).toBe(500);
		expect(err.message).not.toContain("sk-secret");
		expect(JSON.stringify(warnings)).not.toContain("sk-secret");
	});

	test("a failing deps factory is mapped the same way", async () => {
		const plugin = extensionPluginRoutes(echo, async () => {
			throw portError("unavailable", "The assistant's storage isn't set up on this site.");
		});
		const err = await errorOf(plugin.presets!.handler(ctxFor("GET", {}, ADMIN)));
		expect(err.status).toBe(503);
	});
});

describe("routeMethod", () => {
	test("normalises case and refuses methods the route doesn't take", () => {
		const route = { methods: ["POST"] as const, handler: async () => null };
		expect(routeMethod(route, "post")).toBe("POST");
		expect(routeMethod(route, "GET")).toBeNull();
		expect(routeMethod(route, "DELETE")).toBeNull();
	});
});
