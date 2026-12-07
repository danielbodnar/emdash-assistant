/**
 * A fake MCP client factory and an ExtensionContext builder, for tests.
 *
 * Each fake server is keyed by URL. It can refuse to connect, fail to list,
 * hang until the connect deadline, and answer tool calls. The factory records
 * every config it was given and every client it made, so tests can check
 * headers and whether clients were closed.
 */
import type { ListToolsResult, MCPClientConfig } from "@ai-sdk/mcp";
import { dynamicTool, jsonSchema, type Tool, type ToolSet } from "ai";
import { memoryConfigStore, memorySecretPort } from "../config/test-fixtures.ts";
import { makeUser } from "../endpoint/test-fixtures.ts";
import { resolveOptions } from "../options.ts";
import { providerSettingsSchema, type ExtensionContext } from "../types.ts";
import type { CreateMcpClient, McpClientLike } from "./client.ts";

export type FakeToolDefinition = ListToolsResult["tools"][number];

export interface FakeServer {
	tools?: readonly FakeToolDefinition[];
	/** Thrown by connect. */
	connectError?: Error;
	/** Thrown by tools/list. */
	listError?: Error;
	/** Connect waits for the init signal to abort. */
	hang?: boolean;
	call?: (name: string, args: unknown, signal?: AbortSignal) => Promise<unknown>;
}

export interface FakeClient extends McpClientLike {
	url: string;
	closed: number;
}

export const toolDefinition = (
	name: string,
	over: Partial<FakeToolDefinition> = {},
): FakeToolDefinition => ({
	name,
	description: `The ${name} tool.`,
	inputSchema: { type: "object", properties: { q: { type: "string" } } },
	...over,
});

const urlOf = (config: MCPClientConfig): string =>
	"url" in config.transport ? config.transport.url : "";

const waitForAbort = (signal: AbortSignal | undefined): Promise<never> =>
	new Promise((_, reject) => {
		signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
	});

const toolsFor = (server: FakeServer, definitions: ListToolsResult): Record<string, Tool> =>
	Object.fromEntries(
		definitions.tools.map((definition) => [
			definition.name,
			dynamicTool({
				inputSchema: jsonSchema(definition.inputSchema as Parameters<typeof jsonSchema>[0]),
				execute: async (args, options) =>
					server.call
						? server.call(definition.name, args, options.abortSignal)
						: { content: [{ type: "text", text: `${definition.name} ran` }] },
			}),
		]),
	);

export const fakeMcp = (servers: Readonly<Record<string, FakeServer>>) => {
	const configs: MCPClientConfig[] = [];
	const clients: FakeClient[] = [];
	const createClient: CreateMcpClient = async (config) => {
		configs.push(config);
		const url = urlOf(config);
		const server = servers[url];
		if (!server) throw new Error(`connection refused by ${url}`);
		if (server.connectError) throw server.connectError;
		if (server.hang) await waitForAbort(config.initializationOptions?.signal);
		const client: FakeClient = {
			url,
			closed: 0,
			listTools: async () => {
				if (server.listError) throw server.listError;
				return { tools: [...(server.tools ?? [])] };
			},
			toolsFromDefinitions: (definitions) => toolsFor(server, definitions),
			close: async () => {
				client.closed += 1;
			},
		};
		clients.push(client);
		return client;
	};
	return { createClient, configs, clients };
};

export const extensionContext = (over: Partial<ExtensionContext> = {}): ExtensionContext => ({
	user: makeUser("admin"),
	can: () => true,
	provider: providerSettingsSchema.parse({ provider: "anthropic", model: "claude" }),
	config: memoryConfigStore(),
	secrets: memorySecretPort(),
	env: {},
	options: resolveOptions(),
	fetch: (async () => new Response(null)) as unknown as typeof fetch,
	signal: new AbortController().signal,
	now: () => new Date("2026-12-06T00:00:00.000Z"),
	enabledBundleIds: new Set(),
	enabledBundles: [],
	pluginTools: null,
	approvalsAvailable: true,
	log: { warn: () => undefined },
	...over,
});

/** Runs a tool the way the AI SDK would. */
export const runTool = (
	tool: ToolSet[string] | undefined,
	input: unknown,
	abortSignal?: AbortSignal,
) =>
	tool?.execute?.(input, {
		toolCallId: "call-1",
		messages: [],
		context: {},
		...(abortSignal ? { abortSignal } : {}),
	} as never);
