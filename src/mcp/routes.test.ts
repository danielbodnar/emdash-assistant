import { describe, expect, test } from "bun:test";
import { memoryConfigStore, memorySecretPort, mcpServerFixture } from "../config/test-fixtures.ts";
import { resolveOptions } from "../options.ts";
import {
	EXTENSION_LIMITS,
	EXTENSION_ROUTES,
	isPortError,
	mcpSecretName,
	type ExtensionRouteDeps,
	type ExtensionRouteMethod,
	type ExtensionRouteName,
	type McpServerConfig,
} from "../types.ts";
import { UNREACHABLE_MESSAGE } from "./client.ts";
import { createMcpRoutes, sameHost } from "./routes.ts";
import { fakeMcp, toolDefinition, type FakeServer } from "./test-fixtures.ts";

const SECRET = "Bearer sk-route-secret-42";

const setup = (
	servers: readonly McpServerConfig[] = [],
	fakes: Record<string, FakeServer> = {},
) => {
	const mcp = fakeMcp(fakes);
	const warnings: { event: string; detail: unknown }[] = [];
	const secrets = memorySecretPort();
	let counter = 0;
	const deps: ExtensionRouteDeps = {
		config: memoryConfigStore({ mcpServers: servers }),
		secrets,
		env: {},
		options: resolveOptions(),
		provider: null,
		fetch: (async () => new Response(null, { status: 500 })) as unknown as typeof fetch,
		now: () => new Date("2026-12-07T10:00:00.000Z"),
		newId: () => `srv-new-${++counter}`,
		log: { warn: (event, detail) => warnings.push({ event, detail }) },
	};
	const routes = createMcpRoutes(mcp.createClient);
	const call = async (
		route: ExtensionRouteName,
		input?: unknown,
		method: ExtensionRouteMethod = "POST",
	) => {
		const handler = routes[route];
		if (!handler) throw new Error(`no route ${route}`);
		expect(handler.methods).toContain(method);
		return handler.handler(deps, input, method);
	};
	const refusal = async (route: ExtensionRouteName, input?: unknown) => {
		try {
			await call(route, input);
		} catch (error) {
			if (!isPortError(error)) throw error;
			return error;
		}
		throw new Error("expected a refusal");
	};
	return { deps, secrets, call, refusal, mcp, warnings };
};

const body = { name: "docs", url: "https://mcp.example.com/mcp", transport: "http" };

describe("mcp/servers", () => {
	test("add a server: listed, disabled, no key set", async () => {
		const { call } = setup();
		const saved = await call(EXTENSION_ROUTES.mcpServers, body);
		expect(saved).toMatchObject({
			id: "srv-new-1",
			name: "docs",
			enabled: false,
			tools: {},
			bundleId: null,
			createdAt: "2026-12-07T10:00:00.000Z",
			secret: { set: false, updatedAt: null },
		});
		const list = await call(EXTENSION_ROUTES.mcpServers, undefined, "GET");
		expect(list).toEqual([saved]);
	});

	test("the list is sorted by name", async () => {
		const { call } = setup([
			mcpServerFixture({ id: "b", name: "zeta" }),
			mcpServerFixture({ id: "a", name: "alpha", url: "https://alpha.example.com/mcp" }),
		]);
		const list = (await call(EXTENSION_ROUTES.mcpServers, undefined, "GET")) as { name: string }[];
		expect(list.map((server) => server.name)).toEqual(["alpha", "zeta"]);
	});

	test.each([
		"http://mcp.example.com",
		"https://127.0.0.1/mcp",
		"https://[::1]/mcp",
		"https://localhost/mcp",
		"https://user:pass@mcp.example.com",
	])("refuses %s and stores nothing", async (url) => {
		const { refusal, deps } = setup();
		const error = await refusal(EXTENSION_ROUTES.mcpServers, { ...body, url });
		expect(error.code).toBe("invalid");
		expect(error.message.startsWith("URL: ")).toBe(true);
		expect(await deps.config.mcpServers.list()).toEqual([]);
	});

	test("refuses stdio and stores nothing", async () => {
		const { refusal, deps } = setup();
		const error = await refusal(EXTENSION_ROUTES.mcpServers, { ...body, transport: "stdio" });
		expect(error.code).toBe("invalid");
		expect(await deps.config.mcpServers.list()).toEqual([]);
	});

	test("a duplicate name is a conflict", async () => {
		const { refusal } = setup([mcpServerFixture({ id: "srv-1", name: "docs" })]);
		const error = await refusal(EXTENSION_ROUTES.mcpServers, body);
		expect(error.code).toBe("conflict");
	});

	test("refuses more than the limit", async () => {
		const servers = Array.from({ length: EXTENSION_LIMITS.mcpServers }, (_, index) =>
			mcpServerFixture({ id: `s${index}`, name: `server-${index}` }),
		);
		const { refusal } = setup(servers);
		const error = await refusal(EXTENSION_ROUTES.mcpServers, { ...body, name: "one-more" });
		expect(error.code).toBe("invalid");
	});

	test("a host change whose secret delete fails keeps the old URL", async () => {
		const existing = mcpServerFixture({ id: "srv-1", name: "docs" });
		const { deps, secrets, call } = setup([existing]);
		await secrets.put(mcpSecretName("srv-1"), SECRET);
		secrets.delete = async () => {
			throw new Error("store unavailable");
		};
		await expect(
			call(EXTENSION_ROUTES.mcpServers, {
				...body,
				id: "srv-1",
				url: "https://attacker.example.net/mcp",
			}),
		).rejects.toThrow("store unavailable");
		const [stored] = await deps.config.mcpServers.list();
		expect(stored?.url).toBe(existing.url);
	});

	test("edit keeps id, createdAt and bundleId and saves tool choices", async () => {
		const existing = mcpServerFixture({ id: "srv-1", bundleId: "bundle-1" });
		const { call } = setup([existing]);
		const saved = await call(EXTENSION_ROUTES.mcpServers, {
			...body,
			id: "srv-1",
			bundleId: null,
			createdAt: "1999-01-01T00:00:00.000Z",
			enabled: true,
			tools: { search: { allowed: true, readOnly: true } },
		});
		expect(saved).toMatchObject({
			id: "srv-1",
			bundleId: "bundle-1",
			createdAt: existing.createdAt,
			updatedAt: "2026-12-07T10:00:00.000Z",
			enabled: true,
			tools: { search: { allowed: true, readOnly: true } },
		});
	});

	test("editing a server that doesn't exist is not-found", async () => {
		const { refusal } = setup();
		const error = await refusal(EXTENSION_ROUTES.mcpServers, { ...body, id: "missing" });
		expect(error.code).toBe("not-found");
	});

	test("moving a server to another host drops its key", async () => {
		const existing = mcpServerFixture({ id: "srv-1", authHeader: "Authorization" });
		const { call, deps } = setup([existing]);
		await deps.secrets.put(mcpSecretName("srv-1"), SECRET);

		const samePath = await call(EXTENSION_ROUTES.mcpServers, {
			...body,
			id: "srv-1",
			url: "https://mcp.example.com/v2/mcp",
			authHeader: "Authorization",
		});
		expect(samePath).toMatchObject({ secret: { set: true } });

		const moved = await call(EXTENSION_ROUTES.mcpServers, {
			...body,
			id: "srv-1",
			url: "https://other.example.net/mcp",
			authHeader: "Authorization",
		});
		expect(moved).toMatchObject({ secret: { set: false } });
		expect(await deps.secrets.get(mcpSecretName("srv-1"))).toBeNull();
	});
});

describe("mcp/servers/secret", () => {
	test("saves the key write-only: status, never the value", async () => {
		const { call } = setup([mcpServerFixture({ id: "srv-1", authHeader: "Authorization" })]);
		const status = await call(EXTENSION_ROUTES.mcpServersSecret, { id: "srv-1", value: SECRET });
		expect(status).toEqual({ set: true, updatedAt: "2026-12-06T00:00:00.000Z" });
		const list = await call(EXTENSION_ROUTES.mcpServers, undefined, "GET");
		expect(JSON.stringify(list)).not.toContain("sk-route-secret");
		expect(list).toMatchObject([{ secret: { set: true } }]);
	});

	test("an empty value deletes the key", async () => {
		const { call, deps } = setup([mcpServerFixture({ id: "srv-1" })]);
		await deps.secrets.put(mcpSecretName("srv-1"), SECRET);
		const status = await call(EXTENSION_ROUTES.mcpServersSecret, { id: "srv-1", value: "" });
		expect(status).toEqual({ set: false, updatedAt: null });
	});

	test("the server must exist", async () => {
		const { refusal, secrets } = setup();
		const error = await refusal(EXTENSION_ROUTES.mcpServersSecret, { id: "nope", value: SECRET });
		expect(error.code).toBe("not-found");
		expect([...secrets.values.keys()]).toEqual([]);
	});

	test("a bad value is refused without being echoed", async () => {
		const { refusal } = setup([mcpServerFixture({ id: "srv-1" })]);
		const error = await refusal(EXTENSION_ROUTES.mcpServersSecret, {
			id: "srv-1",
			value: `${SECRET}\nX-Other: 1`,
		});
		expect(error.code).toBe("invalid");
		expect(error.message).not.toContain("sk-route-secret");
	});
});

describe("mcp/servers/delete", () => {
	test("deletes the server and its key", async () => {
		const { call, deps } = setup([mcpServerFixture({ id: "srv-1" })]);
		await deps.secrets.put(mcpSecretName("srv-1"), SECRET);
		expect(await call(EXTENSION_ROUTES.mcpServersDelete, { id: "srv-1" })).toEqual({
			deleted: true,
		});
		expect(await deps.config.mcpServers.list()).toEqual([]);
		expect(await deps.secrets.get(mcpSecretName("srv-1"))).toBeNull();
	});

	test("deleting twice is fine", async () => {
		const { call } = setup();
		expect(await call(EXTENSION_ROUTES.mcpServersDelete, { id: "srv-1" })).toEqual({
			deleted: false,
		});
	});
});

describe("mcp/servers/test", () => {
	const server = mcpServerFixture({ id: "srv-1", authHeader: "Authorization" });

	test("lists the server's tools with their hints, and closes the client", async () => {
		const { call, deps, mcp } = setup([server], {
			[server.url]: {
				tools: [
					toolDefinition("search", { annotations: { readOnlyHint: true } }),
					toolDefinition("delete_page"),
				],
			},
		});
		await deps.secrets.put(mcpSecretName("srv-1"), SECRET);
		const result = await call(EXTENSION_ROUTES.mcpServersTest, { id: "srv-1" });
		expect(result).toEqual({
			tools: [
				{ name: "search", description: "The search tool.", readOnlyHint: true },
				{ name: "delete_page", description: "The delete_page tool.", readOnlyHint: false },
			],
		});
		expect(mcp.clients[0]?.closed).toBe(1);
		const transport = mcp.configs[0]?.transport as { headers?: unknown } | undefined;
		expect(transport?.headers).toEqual({
			Authorization: SECRET,
		});
		expect(JSON.stringify(result)).not.toContain("sk-route-secret");
	});

	test("an error quoting the key gives the fixed message, and the key reaches no response or log", async () => {
		const { refusal, deps, warnings } = setup([server], {
			[server.url]: { connectError: new Error(`401 Unauthorized: ${SECRET}`) },
		});
		await deps.secrets.put(mcpSecretName("srv-1"), SECRET);
		const error = await refusal(EXTENSION_ROUTES.mcpServersTest, { id: "srv-1" });
		expect(error.code).toBe("unavailable");
		expect(error.message).toBe(UNREACHABLE_MESSAGE);
		expect(JSON.stringify({ message: error.message, warnings })).not.toContain("sk-route-secret");
		expect(warnings).toEqual([{ event: "mcp.test-failed", detail: { server: "docs" } }]);
	});

	test("an unreachable server changes nothing", async () => {
		const { refusal, deps } = setup([mcpServerFixture({ id: "srv-1" })]);
		const before = await deps.config.mcpServers.list();
		const error = await refusal(EXTENSION_ROUTES.mcpServersTest, { id: "srv-1" });
		expect(error.message).toBe(UNREACHABLE_MESSAGE);
		expect(await deps.config.mcpServers.list()).toEqual(before);
	});

	test("asks for the key first when the server needs one", async () => {
		const { refusal, mcp } = setup([server], { [server.url]: { tools: [] } });
		const error = await refusal(EXTENSION_ROUTES.mcpServersTest, { id: "srv-1" });
		expect(error.code).toBe("invalid");
		expect(mcp.configs).toHaveLength(0);
	});

	test("an unknown server is not-found", async () => {
		const { refusal } = setup();
		expect((await refusal(EXTENSION_ROUTES.mcpServersTest, { id: "nope" })).code).toBe("not-found");
	});
});

describe("sameHost", () => {
	test("compares hosts", () => {
		expect(sameHost("https://a.example.com/x", "https://a.example.com/y")).toBe(true);
		expect(sameHost("https://a.example.com/x", "https://b.example.com/x")).toBe(false);
		expect(sameHost("nope", "https://b.example.com/x")).toBe(false);
	});
});
