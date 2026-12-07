/**
 * Connects to one configured MCP server and lists its tools.
 *
 * Remote transports only (`http`, `sse`). The auth header carries the stored
 * secret, redirects are refused, and every request is bounded: connecting
 * and listing share a deadline, and each HTTP request must answer with
 * headers in time. Every failure becomes the same PortError, so neither the
 * secret nor the server's own error text reaches a caller.
 */
import { createMCPClient, type ListToolsResult, type MCPClientConfig } from "@ai-sdk/mcp";
import type { ToolSet } from "ai";
import {
	EXTENSION_LIMITS,
	PLUGIN_ID,
	PLUGIN_VERSION,
	portError,
	type McpServerConfig,
	type McpToolInfo,
	type PortError,
} from "../types.ts";
import { toToolInfo } from "./policy.ts";

/** Pages of `tools/list` read before stopping. */
export const LIST_PAGES_MAX = 5;
/** Tools kept from a server's list. */
export const LISTED_TOOLS_MAX = 256;
/**
 * Connecting plus listing, together. Kept under the chat's tool-source
 * budget, so a server that uses all of it still leaves time to answer.
 */
export const CONNECT_DEADLINE_MS = Math.min(
	EXTENSION_LIMITS.mcpConnectMs * 2,
	EXTENSION_LIMITS.toolSourceBudgetMs - 1_500,
);

export const UNREACHABLE_MESSAGE = "The MCP server couldn't be reached.";

interface RequestBounds {
	signal?: AbortSignal;
	timeout?: number;
}

/** The part of the AI SDK's MCPClient used here; tests pass a fake. */
export interface McpClientLike {
	listTools(options?: {
		params?: { cursor?: string };
		options?: RequestBounds;
	}): Promise<ListToolsResult>;
	toolsFromDefinitions(definitions: ListToolsResult): ToolSet;
	close(): Promise<void>;
}

export type CreateMcpClient = (config: MCPClientConfig) => Promise<McpClientLike>;

export interface ConnectDeps {
	fetch: FetchLike;
	/** Lifetime of the connection: the chat request, or the test route's call. */
	signal?: AbortSignal;
	createClient?: CreateMcpClient;
	/** Defaults to CONNECT_DEADLINE_MS. */
	deadlineMs?: number;
	/** Time a request may take to answer with headers. Defaults to mcpCallMs. */
	responseMs?: number;
}

export interface McpConnection {
	client: McpClientLike;
	tools: McpToolInfo[];
	/** The listed definitions, for `toolsFromDefinitions`. */
	definitions: ListToolsResult;
}

const signals = (...list: (AbortSignal | null | undefined)[]): AbortSignal[] =>
	list.filter((signal): signal is AbortSignal => signal instanceof AbortSignal);

/**
 * A fetch whose request is aborted by `signal`, and whose response headers
 * must arrive within `responseMs`. The body isn't timed, so an SSE stream
 * stays open for as long as `signal` allows.
 */
export type FetchLike = (
	input: Parameters<typeof fetch>[0],
	init?: Parameters<typeof fetch>[1],
) => Promise<Response>;

/** Pure: true when a response answered with a redirect that wasn't followed. */
export const isRedirect = (response: Response): boolean =>
	response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400);

/** Time the session-ending DELETE gets once a connection closes. */
export const SESSION_CLOSE_MS = 2_000;

/**
 * Redirects are always refused. Workers don't implement `redirect: "error"`
 * (constructing such a request throws), so every request goes out with
 * `"manual"` and a 3xx answer is turned into an error here.
 *
 * The DELETE that ends a session is sent when the connection closes, which
 * is usually after `signal` has aborted. It isn't tied to `signal`, and has
 * a short timer of its own instead.
 */
export const boundedFetch =
	(base: FetchLike, signal: AbortSignal | undefined, responseMs: number): FetchLike =>
	async (input, init) => {
		const closing = init?.method?.toUpperCase() === "DELETE";
		const timer = new AbortController();
		const handle = setTimeout(
			() => timer.abort(new DOMException("No response in time.", "TimeoutError")),
			closing ? Math.min(responseMs, SESSION_CLOSE_MS) : responseMs,
		);
		try {
			const response = await base(input, {
				...init,
				redirect: "manual",
				signal: AbortSignal.any(signals(timer.signal, init?.signal, closing ? null : signal)),
			});
			if (isRedirect(response)) {
				await response.body?.cancel().catch(() => undefined);
				throw new TypeError("The server answered with a redirect, which isn't followed.");
			}
			return response;
		} finally {
			clearTimeout(handle);
		}
	};

/** Pure: the transport headers. The secret is sent only under the configured header. */
export const transportHeaders = (
	config: Pick<McpServerConfig, "authHeader">,
	secret: string | null,
): Record<string, string> => (config.authHeader && secret ? { [config.authHeader]: secret } : {});

const unreachable = (): PortError => portError("unavailable", UNREACHABLE_MESSAGE);

export const closeQuietly = async (client: McpClientLike): Promise<void> => {
	try {
		await client.close();
	} catch {
		// Closing is best effort; the connection is dropped either way.
	}
};

const listAllTools = async (
	client: McpClientLike,
	signal: AbortSignal,
): Promise<ListToolsResult> => {
	const tools: ListToolsResult["tools"] = [];
	let cursor: string | undefined;
	for (let page = 0; page < LIST_PAGES_MAX && tools.length < LISTED_TOOLS_MAX; page += 1) {
		const result = await client.listTools({
			...(cursor === undefined ? {} : { params: { cursor } }),
			options: { signal, timeout: EXTENSION_LIMITS.mcpConnectMs },
		});
		tools.push(...result.tools);
		cursor = result.nextCursor;
		if (!cursor) break;
	}
	return {
		tools: tools
			.filter((tool, index) => tools.findIndex((other) => other.name === tool.name) === index)
			.slice(0, LISTED_TOOLS_MAX),
	};
};

/**
 * Connects and lists the server's tools. The caller closes `client`.
 * Throws PortError "unavailable" with a fixed message on any failure.
 */
export const connectServer = async (
	config: Pick<McpServerConfig, "url" | "transport" | "authHeader">,
	secret: string | null,
	deps: ConnectDeps,
): Promise<McpConnection> => {
	const createClient = deps.createClient ?? createMCPClient;
	const deadline = AbortSignal.any(
		signals(AbortSignal.timeout(deps.deadlineMs ?? CONNECT_DEADLINE_MS), deps.signal),
	);
	let client: McpClientLike;
	try {
		client = await createClient({
			transport: {
				type: config.transport,
				url: config.url,
				headers: transportHeaders(config, secret),
				redirect: "error",
				// Bun types `fetch` with an extra `preconnect`; the transport only calls it.
				fetch: boundedFetch(
					deps.fetch,
					deps.signal,
					deps.responseMs ?? EXTENSION_LIMITS.mcpCallMs,
				) as typeof fetch,
			},
			clientName: PLUGIN_ID,
			version: PLUGIN_VERSION,
			initializationOptions: { signal: deadline, timeout: EXTENSION_LIMITS.mcpConnectMs },
			maxRetries: 0,
			onUncaughtError: () => undefined,
		});
	} catch {
		throw unreachable();
	}
	try {
		const definitions = await listAllTools(client, deadline);
		return { client, definitions, tools: definitions.tools.map(toToolInfo) };
	} catch {
		await closeQuietly(client);
		throw unreachable();
	}
};
