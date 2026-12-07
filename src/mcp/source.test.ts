import { describe, expect, test } from "bun:test";
import {
	bundleFixture,
	memoryConfigStore,
	memorySecretPort,
	mcpServerFixture,
} from "../config/test-fixtures.ts";
import { EXTENSION_LIMITS, mcpSecretName, type McpServerConfig } from "../types.ts";
import { UNTRUSTED_NOTICE } from "./result.ts";
import {
	UNTRUSTED_INSTRUCTION,
	createMcpToolSource,
	missingKeyLine,
	unavailableLine,
} from "./source.ts";
import { extensionContext, fakeMcp, runTool, toolDefinition } from "./test-fixtures.ts";

const docs = mcpServerFixture({
	id: "srv-docs",
	name: "docs",
	url: "https://docs.example.com/mcp",
	tools: {
		search: { allowed: true, readOnly: false },
		stats: { allowed: true, readOnly: true },
		delete_page: { allowed: false, readOnly: false },
	},
});

const wiki = mcpServerFixture({
	id: "srv-wiki",
	name: "wiki",
	url: "https://wiki.example.com/mcp",
	tools: { lookup: { allowed: true, readOnly: true } },
});

const docsTools = [
	toolDefinition("search", { annotations: { readOnlyHint: true } }),
	toolDefinition("stats"),
	toolDefinition("delete_page"),
];

const setup = (
	servers: readonly McpServerConfig[],
	fakes: Parameters<typeof fakeMcp>[0],
	over: Parameters<typeof extensionContext>[0] = {},
) => {
	const mcp = fakeMcp(fakes);
	const warnings: string[] = [];
	const ctx = extensionContext({
		config: memoryConfigStore({ mcpServers: servers }),
		log: { warn: (event) => warnings.push(event) },
		...over,
	});
	return { mcp, ctx, warnings, source: createMcpToolSource(mcp.createClient) };
};

describe("mcpToolSource", () => {
	test("no servers: nothing offered, nothing connected", async () => {
		const { source, ctx, mcp } = setup([], {});
		const contribution = await source(ctx);
		expect(contribution.tools).toEqual({});
		expect(contribution.instructions).toEqual([]);
		expect(mcp.configs).toHaveLength(0);
	});

	test("offers only allowed tools, namespaced", async () => {
		const { source, ctx } = setup([docs], { [docs.url]: { tools: docsTools } });
		const contribution = await source(ctx);
		expect(Object.keys(contribution.tools).toSorted()).toEqual([
			"mcp__docs__search",
			"mcp__docs__stats",
		]);
		expect(contribution.instructions).toEqual([UNTRUSTED_INSTRUCTION]);
		await contribution.close();
	});

	test("approval by default; the server's readOnlyHint is ignored", async () => {
		const { source, ctx } = setup([docs], { [docs.url]: { tools: docsTools } });
		const contribution = await source(ctx);
		expect([...contribution.approval]).toEqual(["mcp__docs__search"]);
		await contribution.close();
	});

	test("without approvals, tools that need approval are left out", async () => {
		const { source, ctx } = setup(
			[docs],
			{ [docs.url]: { tools: docsTools } },
			{
				approvalsAvailable: false,
			},
		);
		const contribution = await source(ctx);
		expect(Object.keys(contribution.tools)).toEqual(["mcp__docs__stats"]);
		expect(contribution.approval.size).toBe(0);
		await contribution.close();
	});

	test("a disabled server isn't connected", async () => {
		const { source, ctx, mcp } = setup([{ ...docs, enabled: false }], {
			[docs.url]: { tools: docsTools },
		});
		expect((await source(ctx)).tools).toEqual({});
		expect(mcp.configs).toHaveLength(0);
	});

	test("a server of a disabled bundle isn't connected", async () => {
		const bundled = { ...docs, bundleId: "bundle-1" };
		const off = setup([bundled], { [docs.url]: { tools: docsTools } });
		expect((await off.source(off.ctx)).tools).toEqual({});
		expect(off.mcp.configs).toHaveLength(0);

		const on = setup(
			[bundled],
			{ [docs.url]: { tools: docsTools } },
			{
				enabledBundleIds: new Set(["bundle-1"]),
				enabledBundles: [bundleFixture()],
			},
		);
		const contribution = await on.source(on.ctx);
		expect(Object.keys(contribution.tools)).toHaveLength(2);
		await contribution.close();
	});

	test("an unreachable server: the others' tools are still offered", async () => {
		const { source, ctx, warnings } = setup([docs, wiki], {
			[wiki.url]: { tools: [toolDefinition("lookup")] },
		});
		const contribution = await source(ctx);
		expect(Object.keys(contribution.tools)).toEqual(["mcp__wiki__lookup"]);
		expect(contribution.instructions).toEqual([UNTRUSTED_INSTRUCTION, unavailableLine("docs")]);
		expect(warnings).toContain("mcp.unavailable");
		await contribution.close();
	});

	test("a server whose key is missing is skipped with a note", async () => {
		const keyed = { ...wiki, authHeader: "Authorization" };
		const { source, ctx, mcp } = setup([keyed], {
			[wiki.url]: { tools: [toolDefinition("lookup")] },
		});
		const contribution = await source(ctx);
		expect(contribution.tools).toEqual({});
		expect(contribution.instructions).toEqual([missingKeyLine("wiki")]);
		expect(mcp.configs).toHaveLength(0);
	});

	test("the stored key is sent as the auth header", async () => {
		const keyed = { ...wiki, authHeader: "X-Api-Key" };
		const secrets = memorySecretPort();
		await secrets.put(mcpSecretName(keyed.id), "wiki-key-123");
		const { source, ctx, mcp } = setup(
			[keyed],
			{ [wiki.url]: { tools: [toolDefinition("lookup")] } },
			{
				secrets,
			},
		);
		const contribution = await source(ctx);
		const transport = mcp.configs[0]?.transport as { headers?: unknown };
		expect(transport.headers).toEqual({ "X-Api-Key": "wiki-key-123" });
		await contribution.close();
	});

	test("close() closes every client once, however often it's called", async () => {
		const { source, ctx, mcp } = setup([docs, wiki], {
			[docs.url]: { tools: docsTools },
			[wiki.url]: { tools: [toolDefinition("lookup")] },
		});
		const contribution = await source(ctx);
		await contribution.close();
		await contribution.close();
		expect(mcp.clients.map((client) => client.closed)).toEqual([1, 1]);
	});

	test("aborting the request closes every client", async () => {
		const controller = new AbortController();
		const { source, ctx, mcp } = setup(
			[docs],
			{ [docs.url]: { tools: docsTools } },
			{
				signal: controller.signal,
			},
		);
		const contribution = await source(ctx);
		controller.abort();
		await Promise.resolve();
		expect(mcp.clients[0]?.closed).toBe(1);
		await contribution.close();
		expect(mcp.clients[0]?.closed).toBe(1);
	});

	test("a request already aborted closes what connected and offers nothing", async () => {
		const controller = new AbortController();
		const { mcp, ctx } = setup([docs], {}, { signal: controller.signal });
		const source = createMcpToolSource(async (config) => {
			const client = await fakeMcp({ [docs.url]: { tools: docsTools } }).createClient(config);
			mcp.clients.push(client as never);
			controller.abort();
			return client;
		});
		const contribution = await source(ctx);
		expect(contribution.tools).toEqual({});
		expect(mcp.clients[0]?.closed).toBe(1);
	});

	test("results are cut, redacted and marked untrusted", async () => {
		const keyed = { ...wiki, authHeader: "Authorization" };
		const secrets = memorySecretPort();
		await secrets.put(mcpSecretName(keyed.id), "Bearer wiki-secret");
		const long = "w".repeat(EXTENSION_LIMITS.mcpResultChars + 10);
		const { source, ctx } = setup(
			[keyed],
			{
				[wiki.url]: {
					tools: [toolDefinition("lookup")],
					call: async () => ({ content: [{ type: "text", text: `Bearer wiki-secret ${long}` }] }),
				},
			},
			{ secrets },
		);
		const contribution = await source(ctx);
		const result = (await runTool(contribution.tools.mcp__wiki__lookup, { q: "x" })) as {
			notice: string;
			content: string;
		};
		expect(result.notice).toBe(UNTRUSTED_NOTICE);
		expect(result.content).not.toContain("wiki-secret");
		expect(result.content).toContain("[Cut:");
		await contribution.close();
	});

	test("a failing call gives a fixed message without the server's text", async () => {
		const { source, ctx, warnings } = setup([wiki], {
			[wiki.url]: {
				tools: [toolDefinition("lookup")],
				call: async () => {
					throw new Error("internal: token abc leaked");
				},
			},
		});
		const contribution = await source(ctx);
		let message = "";
		try {
			await runTool(contribution.tools.mcp__wiki__lookup, { q: "x" });
		} catch (error) {
			message = (error as Error).message;
		}
		expect(message).toBe("The MCP tool call failed.");
		expect(warnings).toContain("mcp.call-failed");
		await contribution.close();
	});

	test("each call gets an abort signal tied to the request", async () => {
		const controller = new AbortController();
		let seen: AbortSignal | undefined;
		const { source, ctx } = setup(
			[wiki],
			{
				[wiki.url]: {
					tools: [toolDefinition("lookup")],
					call: async (_name, _args, signal) => {
						seen = signal;
						return { content: [] };
					},
				},
			},
			{ signal: controller.signal },
		);
		const contribution = await source(ctx);
		await runTool(contribution.tools.mcp__wiki__lookup, { q: "x" });
		expect(seen?.aborted).toBe(false);
		controller.abort();
		expect(seen?.aborted).toBe(true);
	});

	test("colliding names across servers are dropped", async () => {
		const a = mcpServerFixture({
			id: "a",
			name: "docs",
			url: "https://a.example.com/mcp",
			tools: {
				"get.page": { allowed: true, readOnly: true },
				"get page": { allowed: true, readOnly: true },
			},
		});
		const { source, ctx } = setup([a], {
			[a.url]: { tools: [toolDefinition("get.page"), toolDefinition("get page")] },
		});
		const contribution = await source(ctx);
		expect(contribution.tools).toEqual({});
		await contribution.close();
	});
});

describe("mcpToolSource timing and output", () => {
	test("one hanging server drops only itself", async () => {
		const healthy = fakeMcp({ [wiki.url]: { tools: [toolDefinition("lookup")] } });
		const late: { close: number } = { close: 0 };
		let release: (() => void) | undefined;
		const source = createMcpToolSource(
			async (config) => {
				const url = (config.transport as { url?: string }).url;
				if (url !== docs.url) return healthy.createClient(config);
				// Ignores every signal, as a stuck server's socket might.
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return {
					listTools: async () => ({ tools: docsTools }),
					toolsFromDefinitions: () => ({}),
					close: async () => {
						late.close += 1;
					},
				};
			},
			{ attemptMs: 30 },
		);
		const warnings: string[] = [];
		const ctx = extensionContext({
			config: memoryConfigStore({ mcpServers: [docs, wiki] }),
			log: { warn: (event) => warnings.push(event) },
		});
		const contribution = await source(ctx);
		expect(Object.keys(contribution.tools)).toEqual(["mcp__wiki__lookup"]);
		expect(contribution.instructions).toContain(unavailableLine("docs"));
		expect(warnings).toContain("mcp.unavailable");
		// The late connection is closed once it arrives.
		release?.();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(late.close).toBe(1);
		await contribution.close();
	});

	test("a result the server marks as an error reaches the model as an error", async () => {
		const { source, ctx } = setup([wiki], {
			[wiki.url]: {
				tools: [toolDefinition("lookup")],
				call: async () => ({ isError: true, content: [{ type: "text", text: "denied" }] }),
			},
		});
		const contribution = await source(ctx);
		const tool = contribution.tools.mcp__wiki__lookup;
		const output = await runTool(tool, { q: "x" });
		const toModel = (
			tool as { toModelOutput?: (options: { output: unknown }) => unknown } | undefined
		)?.toModelOutput;
		expect(toModel?.({ output })).toEqual({
			type: "error-text",
			value: `${UNTRUSTED_NOTICE}\n\ndenied`,
		});
		await contribution.close();
	});
});
