import { describe, expect, test } from "bun:test";
import { mcpServerFixture } from "../config/test-fixtures.ts";
import { EXTENSION_LIMITS, isPortError } from "../types.ts";
import {
	UNREACHABLE_MESSAGE,
	boundedFetch,
	connectServer,
	transportHeaders,
	type FetchLike,
} from "./client.ts";
import { fakeMcp, toolDefinition } from "./test-fixtures.ts";

const SECRET = "Bearer sk-live-very-secret";
const server = mcpServerFixture({ authHeader: "Authorization" });
const noFetch: FetchLike = async () => new Response(null, { status: 500 });

const failure = async (promise: Promise<unknown>) => {
	try {
		await promise;
	} catch (error) {
		return error;
	}
	throw new Error("expected a failure");
};

describe("transportHeaders", () => {
	test("sends the secret under the configured header only", () => {
		expect(transportHeaders(server, SECRET)).toEqual({ Authorization: SECRET });
		expect(transportHeaders(mcpServerFixture(), SECRET)).toEqual({});
		expect(transportHeaders(server, null)).toEqual({});
	});
});

const hanging: FetchLike = (_input, init) =>
	new Promise((_, reject) =>
		init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
	);

describe("boundedFetch", () => {
	test("aborts when no response arrives in time", async () => {
		const error = await failure(boundedFetch(hanging, undefined, 10)("https://a.example"));
		expect((error as Error).name).toBe("TimeoutError");
	});

	test("aborts when the outer signal aborts", async () => {
		const outer = new AbortController();
		let seen: AbortSignal | undefined;
		const capture: FetchLike = async (_input, init) => {
			seen = init?.signal ?? undefined;
			return new Response("ok");
		};
		await boundedFetch(capture, outer.signal, 1_000)("https://a.example", { method: "POST" });
		expect(seen?.aborted).toBe(false);
		outer.abort();
		expect(seen?.aborted).toBe(true);
	});

	test("passes the request through", async () => {
		const seen: RequestInit[] = [];
		const capture: FetchLike = async (_input, init) => {
			seen.push(init ?? {});
			return new Response("ok");
		};
		const response = await boundedFetch(
			capture,
			undefined,
			1_000,
		)("https://a.example", {
			method: "POST",
			redirect: "error",
		});
		expect(await response.text()).toBe("ok");
		expect(seen[0]?.method).toBe("POST");
		// Workers throw on "error", so redirects are refused by hand instead.
		expect(seen[0]?.redirect).toBe("manual");
	});

	test("refuses a redirect answer and cancels its body", async () => {
		let cancelled = false;
		const redirecting: FetchLike = async () =>
			new Response(
				new ReadableStream({
					cancel: () => {
						cancelled = true;
					},
				}),
				{ status: 307, headers: { Location: "https://elsewhere.example/" } },
			);
		const error = await failure(
			boundedFetch(redirecting, undefined, 1_000)("https://a.example", { redirect: "error" }),
		);
		expect(error).toBeInstanceOf(TypeError);
		expect(cancelled).toBe(true);
	});
});

describe("connectServer with a fake client", () => {
	test("connects with the header, redirects refused, and lists tools", async () => {
		const mcp = fakeMcp({
			[server.url]: {
				tools: [
					toolDefinition("search", { annotations: { readOnlyHint: true } }),
					toolDefinition("delete_page"),
				],
			},
		});
		const connection = await connectServer(server, SECRET, {
			fetch: noFetch,
			createClient: mcp.createClient,
		});
		expect(connection.tools).toEqual([
			{ name: "search", description: "The search tool.", readOnlyHint: true },
			{ name: "delete_page", description: "The delete_page tool.", readOnlyHint: false },
		]);
		const config = mcp.configs[0];
		const transport = config?.transport as {
			headers?: unknown;
			redirect?: unknown;
			type?: unknown;
		};
		expect(transport.headers).toEqual({ Authorization: SECRET });
		expect(transport.redirect).toBe("error");
		expect(transport.type).toBe("http");
		expect(config?.maxRetries).toBe(0);
		expect(config?.initializationOptions?.timeout).toBe(EXTENSION_LIMITS.mcpConnectMs);
	});

	test("a refused connection is a fixed PortError without the secret", async () => {
		const mcp = fakeMcp({ [server.url]: { connectError: new Error(`401 for ${SECRET}`) } });
		const error = await failure(
			connectServer(server, SECRET, { fetch: noFetch, createClient: mcp.createClient }),
		);
		expect(isPortError(error)).toBe(true);
		expect((error as Error).message).toBe(UNREACHABLE_MESSAGE);
		expect(JSON.stringify(error)).not.toContain("sk-live");
	});

	test("a failed tools/list closes the client", async () => {
		const mcp = fakeMcp({ [server.url]: { listError: new Error(SECRET) } });
		const error = await failure(
			connectServer(server, SECRET, { fetch: noFetch, createClient: mcp.createClient }),
		);
		expect((error as Error).message).toBe(UNREACHABLE_MESSAGE);
		expect(mcp.clients[0]?.closed).toBe(1);
	});

	test("a server that hangs fails at the deadline", async () => {
		const mcp = fakeMcp({ [server.url]: { hang: true } });
		const error = await failure(
			connectServer(server, SECRET, {
				fetch: noFetch,
				createClient: mcp.createClient,
				deadlineMs: 20,
			}),
		);
		expect((error as Error).message).toBe(UNREACHABLE_MESSAGE);
	});
});

/**
 * A minimal Streamable HTTP MCP server behind a fetch function, to check the
 * real AI SDK client against connectServer: headers, redirects, timeouts.
 */
interface SeenRequest {
	method: string;
	url: string;
	headers: Headers;
}

const httpServer = (handle: (request: Request) => Response | Promise<Response>) => {
	const requests: SeenRequest[] = [];
	const fetchImpl: FetchLike = async (input, init) => {
		const request = new Request(input, init);
		requests.push({ method: request.method, url: request.url, headers: request.headers });
		return handle(request);
	};
	return { fetchImpl, requests };
};

const jsonRpc = async (request: Request): Promise<Response> => {
	if (request.method !== "POST") return new Response(null, { status: 405 });
	const message = (await request.json()) as { id?: number; method: string };
	if (message.id === undefined) return new Response(null, { status: 202 });
	const reply = (body: object) =>
		Response.json({ jsonrpc: "2.0", id: message.id, ...body }, { status: 200 });
	if (message.method === "initialize") {
		return reply({
			result: {
				protocolVersion: "2025-06-18",
				capabilities: { tools: {} },
				serverInfo: { name: "fake", version: "1.0.0" },
			},
		});
	}
	if (message.method === "tools/list") {
		return reply({ result: { tools: [toolDefinition("search")] } });
	}
	if (message.method === "tools/call") {
		return reply({ result: { content: [{ type: "text", text: "found" }] } });
	}
	return reply({ error: { code: -32601, message: "Method not found" } });
};

describe("connectServer with the AI SDK client", () => {
	test("sends the auth header and lists tools", async () => {
		const fake = httpServer(jsonRpc);
		const connection = await connectServer(server, SECRET, { fetch: fake.fetchImpl });
		try {
			expect(connection.tools.map((tool) => tool.name)).toEqual(["search"]);
			const posts = fake.requests.filter((request) => request.method === "POST");
			expect(posts.length).toBeGreaterThan(0);
			for (const request of posts) {
				expect(request.headers.get("Authorization")).toBe(SECRET);
			}
			const tools = connection.client.toolsFromDefinitions(connection.definitions);
			const result = await tools.search?.execute?.({ q: "x" }, {
				toolCallId: "1",
				messages: [],
				context: {},
			} as never);
			expect(result).toMatchObject({ content: [{ type: "text", text: "found" }] });
		} finally {
			await connection.client.close();
		}
	});

	test("a redirect is refused", async () => {
		const fake = httpServer(
			() => new Response(null, { status: 307, headers: { Location: "https://evil.example/mcp" } }),
		);
		const error = await failure(connectServer(server, SECRET, { fetch: fake.fetchImpl }));
		expect((error as Error).message).toBe(UNREACHABLE_MESSAGE);
		expect(fake.requests.every((request) => new URL(request.url).host === "mcp.example.com")).toBe(
			true,
		);
	});

	test("a server error quoting the secret becomes the fixed message", async () => {
		const fake = httpServer(() => new Response(`bad key ${SECRET}`, { status: 401 }));
		const error = await failure(connectServer(server, SECRET, { fetch: fake.fetchImpl }));
		expect((error as Error).message).toBe(UNREACHABLE_MESSAGE);
		expect(String(error)).not.toContain("sk-live");
	});

	test("a server that never answers fails within the deadline", async () => {
		const fake = httpServer(
			(request) =>
				new Promise((_, reject) =>
					request.signal.addEventListener("abort", () => reject(request.signal.reason)),
				),
		);
		const started = Date.now();
		const error = await failure(
			connectServer(server, SECRET, { fetch: fake.fetchImpl, deadlineMs: 50, responseMs: 50 }),
		);
		expect((error as Error).message).toBe(UNREACHABLE_MESSAGE);
		expect(Date.now() - started).toBeLessThan(2_000);
	});
});

const withSession = async (request: Request): Promise<Response> => {
	if (request.method === "DELETE") return new Response(null, { status: 200 });
	const response = await jsonRpc(request);
	const headers = new Headers(response.headers);
	headers.set("Mcp-Session-Id", "session-1");
	return new Response(response.body, { status: response.status, headers });
};

describe("closing a session", () => {
	test("the DELETE goes out after the lifetime signal has aborted", async () => {
		const fake = httpServer(withSession);
		// Like a real fetch, an aborted request never reaches the server.
		const honouring: FetchLike = async (input, init) => {
			init?.signal?.throwIfAborted();
			return fake.fetchImpl(input, init);
		};
		const lifetime = new AbortController();
		const connection = await connectServer(server, SECRET, {
			fetch: honouring,
			signal: lifetime.signal,
		});
		lifetime.abort();
		await connection.client.close();
		const deletes = fake.requests.filter((request) => request.method === "DELETE");
		expect(deletes).toHaveLength(1);
		expect(deletes[0]?.headers.get("Mcp-Session-Id")).toBe("session-1");
	});

	test("the DELETE has its own short timer", async () => {
		let seen: AbortSignal | undefined;
		const capture: FetchLike = async (_input, init) => {
			seen = init?.signal ?? undefined;
			return new Response(null);
		};
		const lifetime = new AbortController();
		lifetime.abort();
		await boundedFetch(capture, lifetime.signal, 60_000)("https://a.example", { method: "DELETE" });
		expect(seen?.aborted).toBe(false);
	});
});
