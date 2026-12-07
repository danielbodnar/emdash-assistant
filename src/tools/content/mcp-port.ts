/**
 * ContentPort over EmDash's own MCP handler, called in-process with the
 * signed-in user's locals, so EmDash's RBAC applies to every call.
 *
 * Each call is a synthetic JSON-RPC tools/call POST to the handler exported
 * at emdash/internal/routes/api/mcp. The handler is stateless and needs no
 * initialize. It reads locals.emdash, locals.user and, for token-authenticated
 * requests, locals.tokenScopes; with session auth those scopes are unset and
 * EmDash's role checks decide. mcp-port.test.ts runs it against the installed
 * EmDash so an upgrade that moves or changes the route fails the tests.
 */
import { POST } from "emdash/internal/routes/api/mcp";
import { portError, type ContentPort } from "../../types.ts";
import { createContentPort, type McpToolCaller } from "./emdash-port.ts";
import { MCP_REQUEST_HEADERS, readRpcResponse, toolCallBody, toolResultData } from "./rpc.ts";

export interface McpPortDeps {
	locals: App.Locals;
	cache: unknown;
	/** Origin of the incoming request; the synthetic request uses it. */
	origin: string;
	adminBase: string;
}

/** Path EmDash serves its MCP endpoint on; used only as the synthetic request URL. */
const MCP_PATH = "/_emdash/api/mcp";

type McpRouteContext = Parameters<typeof POST>[0];

/** Sends tools/call requests through EmDash's MCP route handler, in-process. */
export const createMcpCaller = (deps: McpPortDeps): McpToolCaller => {
	let nextId = 1;
	const url = new URL(MCP_PATH, deps.origin).toString();

	return async (name, args) => {
		if (!(deps.locals as { user?: unknown }).user)
			throw portError("forbidden", "Sign in to use the assistant.");
		const id = nextId++;
		const request = new Request(url, {
			method: "POST",
			headers: MCP_REQUEST_HEADERS,
			body: toolCallBody(id, name, args),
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
			throw portError("unavailable", `EmDash couldn't complete ${name}. Try again later.`);
		}
		if (response.status === 401 || response.status === 403) {
			throw portError("forbidden", "Your session can't use EmDash's content tools. Sign in again.");
		}
		return toolResultData(readRpcResponse(await response.text(), id), name);
	};
};

export const createMcpContentPort = (deps: McpPortDeps): ContentPort =>
	createContentPort(createMcpCaller(deps), deps.adminBase);
