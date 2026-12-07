/**
 * PluginToolsPort over EmDash's in-process MCP handler, as the signed-in user.
 *
 * The tool list comes from locals.emdash.getEnabledPluginMcpTools(), so a
 * plugin whose MCP tools are off in EmDash never shows up. Input schemas come
 * from a synthetic tools/list request to the MCP route, and calls are
 * synthetic tools/call requests, both built as the content port builds them
 * (src/tools/content/mcp-port.ts). EmDash checks the user's role, token scopes
 * and each tool's permission on every call. port.test.ts runs this against
 * the installed EmDash.
 */
import { POST } from "emdash/internal/routes/api/mcp";
import { portError, type PluginToolInfo, type PluginToolsPort } from "../types.ts";
import {
	MCP_REQUEST_HEADERS,
	readRpcResponse,
	toolCallBody,
	toolResultData,
} from "../tools/content/rpc.ts";
import {
	schemasFromToolsList,
	toPluginToolInfos,
	toolsListBody,
	type EmDashPluginTool,
} from "./map.ts";

export interface PluginToolsPortDeps {
	locals: App.Locals;
	cache: unknown;
	/** Origin of the incoming request; the synthetic MCP request uses it. */
	origin: string;
}

/** Path EmDash serves its MCP endpoint on; used only as the synthetic request URL. */
const MCP_PATH = "/_emdash/api/mcp";

type McpRouteContext = Parameters<typeof POST>[0];

interface EmDashToolSource {
	getEnabledPluginMcpTools(): Promise<readonly EmDashPluginTool[]>;
}

const toolSourceOf = (locals: App.Locals): EmDashToolSource | null => {
	const emdash = (locals as { emdash?: Partial<EmDashToolSource> | undefined }).emdash;
	return emdash && typeof emdash.getEnabledPluginMcpTools === "function"
		? (emdash as EmDashToolSource)
		: null;
};

const cancelled = () => portError("unavailable", "The plugin tool call was cancelled.");

/** Rejects as soon as `signal` aborts; the in-process handler itself can't be stopped. */
const abortable = <T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> => {
	if (!signal) return work;
	if (signal.aborted) return Promise.reject(cancelled());
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(cancelled());
		signal.addEventListener("abort", onAbort, { once: true });
		work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
	});
};

/** Null when EmDash's plugin MCP tools aren't available on this request. */
export const createPluginToolsPort = (deps: PluginToolsPortDeps): PluginToolsPort | null => {
	const source = toolSourceOf(deps.locals);
	if (!source) return null;
	const url = new URL(MCP_PATH, deps.origin).toString();
	let nextId = 1;

	const requireUser = () => {
		if (!(deps.locals as { user?: unknown }).user)
			throw portError("forbidden", "Sign in to use plugin tools.");
	};

	/** Sends one JSON-RPC request through EmDash's MCP route and returns its reply. */
	const send = async (body: (id: number) => string, label: string) => {
		const id = nextId++;
		const request = new Request(url, {
			method: "POST",
			headers: MCP_REQUEST_HEADERS,
			body: body(id),
		});
		// The handler reads only request, locals and cache from the context.
		const context = {
			request,
			locals: deps.locals,
			cache: deps.cache,
		} as unknown as McpRouteContext;
		let response: Response;
		try {
			response = await POST(context);
		} catch {
			throw portError("unavailable", `EmDash couldn't complete ${label}. Try again later.`);
		}
		if (response.status === 401 || response.status === 403) {
			throw portError("forbidden", "Your session can't use plugin tools. Sign in again.");
		}
		return readRpcResponse(await response.text(), id);
	};

	const load = async (): Promise<readonly PluginToolInfo[]> => {
		requireUser();
		const [tools, listed] = await Promise.all([
			source.getEnabledPluginMcpTools().catch(() => {
				throw portError("unavailable", "EmDash couldn't list plugin tools. Try again later.");
			}),
			send(toolsListBody, "tools/list"),
		]);
		return toPluginToolInfos(tools, schemasFromToolsList(listed));
	};

	// One list per port: the port lives for one request, and call() checks names against it.
	let listed: Promise<readonly PluginToolInfo[]> | null = null;
	const list = (): Promise<readonly PluginToolInfo[]> => {
		listed ??= load().catch((error: unknown) => {
			listed = null;
			throw error;
		});
		return listed;
	};

	const call = async (
		mcpName: string,
		args: Record<string, unknown>,
		signal?: AbortSignal,
	): Promise<unknown> => {
		requireUser();
		const known = await abortable(list(), signal);
		// Only other plugins' tools go through this port, never EmDash's core tools.
		if (!known.some((tool) => tool.mcpName === mcpName)) {
			throw portError("not-found", `${mcpName} isn't an enabled plugin tool.`);
		}
		const reply = await abortable(
			send((id) => toolCallBody(id, mcpName, args), mcpName),
			signal,
		);
		return toolResultData(reply, mcpName);
	};

	return { list, call };
};
